"""Restricciones locales, exclusión GiST e integridad histórica al commit."""

from django.db import IntegrityError, connection, transaction

from apps.reservations.models import Reservation, ReservationEvent, ResourceBlock, TableAllocation
from apps.reservations.services import cancel_reservation
from apps.tables.models import Restaurant, RestaurantConfigurationVersion
from core.persistence import restaurant_transaction

from .support import PersistenceCase


class PostgreSQLIntegrityTests(PersistenceCase):
    def execute_rejected(self, query, parameters):
        with self.assertRaises(IntegrityError) as error:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(query, parameters)
                    cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        return error.exception

    def test_orm_writers_and_mass_updates_require_transactional_service_context(self):
        booking = self.create()
        with self.assertRaises(RuntimeError):
            Reservation.objects.filter(pk=booking.pk).update(status="cancelled")
        with self.assertRaises(RuntimeError):
            booking.save()
        with self.assertRaises(RuntimeError):
            booking.resource_block.allocations.all().delete()

    def test_gist_exclusion_rejects_overlap_even_outside_application_protocol(self):
        first = self.create(table=1)
        second = self.create(time="14:30", table=1)
        allocation = second.resource_block.allocations.get()
        error = self.execute_rejected(
            "UPDATE reservations_tableallocation SET starts_at = %s, ends_at = %s WHERE id = %s",
            [first.starts_at, first.ends_at, allocation.pk],
        )
        self.assertEqual(error.__cause__.diag.constraint_name, "allocation_active_table_no_overlap")
        self.assertEqual(Reservation.objects.count(), 2)
        allocation.refresh_from_db()
        self.assertEqual(allocation.starts_at, second.starts_at)

    def test_consecutive_intervals_can_share_same_table_and_inactive_rows_can_overlap(self):
        first = self.create(table=1)
        second = self.create(time="14:30", table=1)
        self.assertEqual(first.ends_at, second.starts_at)
        cancel_reservation(self.restaurant.pk, first.pk, **self.command_kwargs())
        third = self.create(table=1)
        self.assertEqual(first.starts_at, third.starts_at)
        self.assertEqual(TableAllocation.objects.count(), 3)

    def test_intervals_chairs_and_allocation_uniqueness_are_database_constraints(self):
        booking = self.create()
        block = booking.resource_block
        row = block.allocations.first()
        self.execute_rejected("UPDATE reservations_tableallocation SET ends_at = starts_at WHERE id = %s", [row.pk])
        self.execute_rejected("UPDATE reservations_resourceblock SET chair_count = 0 WHERE id = %s", [block.pk])
        self.execute_rejected(
            "INSERT INTO reservations_tableallocation (block_id, table_id, position, starts_at, ends_at, blocks_availability) VALUES (%s, %s, %s, %s, %s, false)",
            [block.pk, row.table_id, row.position + 1, row.starts_at, row.ends_at],
        )

    def test_deferred_projection_checks_reject_mismatch_missing_tables_and_missing_block(self):
        booking = self.create()
        block = booking.resource_block
        self.execute_rejected("UPDATE reservations_resourceblock SET chair_count = chair_count + 1 WHERE id = %s", [block.pk])
        self.execute_rejected("UPDATE reservations_tableallocation SET blocks_availability = false WHERE block_id = %s", [block.pk])
        self.execute_rejected("DELETE FROM reservations_tableallocation WHERE block_id = %s", [block.pk])
        self.execute_rejected("DELETE FROM reservations_resourceblock WHERE id = %s", [block.pk])
        self.assertEqual((ResourceBlock.objects.count(), TableAllocation.objects.count()), (1, 1))

    def test_reservation_revision_needs_matching_append_only_event(self):
        booking = self.create()
        self.execute_rejected("UPDATE reservations_reservation SET revision = revision + 1 WHERE id = %s", [booking.pk])
        self.execute_rejected("UPDATE reservations_reservationevent SET reason = 'rewrite' WHERE reservation_id = %s", [booking.pk])
        self.execute_rejected("DELETE FROM reservations_reservationevent WHERE reservation_id = %s", [booking.pk])
        self.execute_rejected("UPDATE reservations_idempotencyrecord SET request_fingerprint = 'rewrite' WHERE reservation_id = %s", [booking.pk])
        self.assertEqual(ReservationEvent.objects.count(), 1)

    def test_original_contact_and_reservations_cannot_be_overwritten_or_deleted(self):
        booking = self.create()
        self.execute_rejected("UPDATE reservations_reservation SET original_name = 'rewrite', revision = revision + 1 WHERE id = %s", [booking.pk])
        self.execute_rejected("DELETE FROM reservations_reservation WHERE id = %s", [booking.pk])
        self.assertEqual(Reservation.objects.count(), 1)

    def test_activated_versions_inventory_and_table_identity_are_immutable(self):
        version = self.restaurant.active_configuration
        self.execute_rejected("UPDATE tables_restaurantconfigurationversion SET duration_minutes = 60 WHERE id = %s", [version.pk])
        self.execute_rejected("DELETE FROM tables_restaurantconfigurationversion WHERE id = %s", [version.pk])
        self.execute_rejected("UPDATE tables_configurationtable SET x = x + 1 WHERE configuration_id = %s", [version.pk])
        self.execute_rejected("UPDATE tables_restauranttable SET number = 99 WHERE restaurant_id = %s AND engine_id = 1", [self.restaurant.pk])
        with restaurant_transaction(self.restaurant.pk):
            with self.assertRaises(IntegrityError), transaction.atomic():
                RestaurantConfigurationVersion.objects.filter(pk=version.pk).update(total_chairs=1)

    def test_active_configuration_must_be_activated_and_owned_by_restaurant(self):
        with restaurant_transaction(self.restaurant.pk):
            other = Restaurant.objects.create(slug="solo-prueba", name="Otro")
        self.execute_rejected("UPDATE tables_restaurant SET active_configuration_id = %s WHERE id = %s", [self.restaurant.active_configuration_id, other.pk])
