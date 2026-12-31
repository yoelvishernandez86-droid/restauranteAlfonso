"""Persistencia, revisiones, historial, políticas y rollback completo."""

from dataclasses import replace
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.core.exceptions import PermissionDenied

from apps.reservations.domain.types import TablePreference
from apps.reservations.models import IdempotencyRecord, Reservation, ReservationEvent, ResourceBlock, TableAllocation
from apps.reservations.selectors import reservation_inputs
from apps.reservations.services import (
    ReservationContact, ReservationSelection, arrive_reservation, cancel_reservation,
    complete_reservation, create_reservation, mark_no_show, reactivate_reservation,
    reschedule_reservation, reservation_snapshot, update_reservation_contact, validate_reservation_projection,
)
from apps.tables.selectors import configuration_to_domain
from core.actors import ActorContext
from core.exceptions import ServiceError

from .support import CONTACT, DAY, PersistenceCase, small_configuration


class ReservationPersistenceTests(PersistenceCase):
    def test_guest_contact_is_copied_and_not_associated_by_matching_name(self):
        get_user_model().objects.create_user(username="otro", first_name=CONTACT.name)
        booking = self.create()
        self.assertIsNone(booking.customer_user_id)
        self.assertIsNone(booking.created_by_id)
        self.assertEqual(booking.original_name, CONTACT.name)
        self.assertEqual(booking.original_phone, CONTACT.phone)
        self.assertEqual(booking.normalized_phone, "+34600123456")
        self.assertEqual(booking.origin, "online")
        self.assertEqual(booking.events.get().after, reservation_snapshot(booking))
        self.assertEqual(booking.created_at, booking.events.get().occurred_at)
        validate_reservation_projection(booking)

    def test_authenticated_online_customer_is_owner_and_author(self):
        from django.contrib.auth import get_user_model
        from core.actors import ActorContext
        customer = get_user_model().objects.create_user(username="titular-online")
        booking = self.create(context=ActorContext(user=customer))
        self.assertEqual((booking.customer_user_id, booking.created_by_id), (customer.pk, customer.pk))
        self.staff.first_name = "Perfil modificado"
        self.staff.save()
        booking.refresh_from_db()
        self.assertEqual(booking.original_name, CONTACT.name)

    def test_phone_and_manual_keep_employee_separate_from_customer(self):
        phone = self.create(origin="phone", context=self.context)
        customer = get_user_model().objects.create_user(username="titular")
        manual = self.create(origin="staff_manual", context=self.context, customer_user=customer)
        self.assertIsNone(phone.customer_user_id)
        self.assertEqual(phone.created_by_id, self.staff.pk)
        self.assertEqual(manual.customer_user_id, customer.pk)
        self.assertEqual(manual.created_by_id, self.staff.pk)

    def test_online_cannot_assign_another_customer_or_bypass_advance(self):
        other = get_user_model().objects.create_user(username="otro-cliente")
        with self.assertRaisesRegex(ServiceError, "INVALID_CUSTOMER_IDENTITY"):
            self.create(context=self.context, customer_user=other)
        start = self.create(time="14:00").starts_at
        with patch("django.utils.timezone.now", return_value=start - timedelta(minutes=15)):
            with self.assertRaisesRegex(ServiceError, "INVALID_TIME"):
                self.create(time="14:00", context=self.context)
            booking = self.create(time="14:00", context=self.context, origin="phone")
            self.assertEqual(booking.origin, "phone")

    def test_is_staff_flag_and_client_supplied_origin_do_not_grant_permissions(self):
        user = get_user_model().objects.create_user(username="admin-sin-rol", is_staff=True)
        for context in (self.guest, ActorContext(user=user)):
            with self.subTest(context=context), self.assertRaises(PermissionDenied):
                self.create(origin="phone", context=context)
        with self.assertRaises(PermissionDenied):
            create_reservation(self.restaurant.pk, ReservationSelection(DAY, "13:00", 2), CONTACT,
                               context=ActorContext(), idempotency_key="sin-sesion")
        self.assertEqual(Reservation.objects.count(), 0)

    def test_multitable_is_one_reservation_one_block_one_arrival_and_one_chair_count(self):
        booking = self.create(guests=8)
        block = booking.resource_block
        ids = tuple(block.allocations.values_list("table__engine_id", flat=True))
        self.assertGreater(len(ids), 1)
        self.assertEqual((Reservation.objects.count(), ResourceBlock.objects.count()), (1, 1))
        self.assertEqual(block.chair_count, 8)
        self.assertEqual(list(block.allocations.values_list("position", flat=True)), list(range(len(ids))))
        resources, arrivals = reservation_inputs(self.restaurant.pk, booking.starts_at, booking.ends_at)
        self.assertEqual((len(resources), len(arrivals), resources[0].guest_count), (1, 1, 8))
        self.assertEqual(resources[0].table_ids, ids)

    def test_same_key_replays_original_result_even_after_modification(self):
        selection = ReservationSelection(DAY, "13:00", 2)
        kwargs = dict(context=self.guest, idempotency_key="double-click")
        first = create_reservation(self.restaurant.pk, selection, CONTACT, **kwargs)
        update_reservation_contact(self.restaurant.pk, first.reservation_id, ReservationContact("Corregido", "123"), **self.command_kwargs())
        repeated = create_reservation(self.restaurant.pk, selection, CONTACT, **kwargs)
        self.assertEqual(repeated, first)
        self.assertEqual(repeated.snapshot["revision"], 1)
        self.assertEqual((Reservation.objects.count(), ReservationEvent.objects.count()), (1, 2))

    def test_key_content_and_actor_session_scopes_are_checked(self):
        self.create(key="shared")
        with self.assertRaisesRegex(ServiceError, "IDEMPOTENCY_KEY_REUSED"):
            self.create(key="shared", guests=3)
        self.create(key="shared", context=ActorContext(session_id=uuid4()))
        self.assertEqual(IdempotencyRecord.objects.count(), 2)

    def test_explicit_contact_edit_preserves_resources_version_and_originals_even_in_past(self):
        booking = self.create()
        before = reservation_snapshot(booking)
        with patch("django.utils.timezone.now", return_value=booking.ends_at + timedelta(days=1)):
            update_reservation_contact(self.restaurant.pk, booking.pk, ReservationContact("Nuevo", " 777 888 ", "Cambio"), **self.command_kwargs())
        booking.refresh_from_db()
        after = reservation_snapshot(booking)
        for key in ("starts_at", "ends_at", "configuration_id", "duration_minutes", "assignment", "resource_block", "original_name", "original_phone"):
            self.assertEqual(before[key], after[key])
        event = booking.events.get(revision=2)
        self.assertEqual(event.before["contact_name"], CONTACT.name)
        self.assertEqual(event.after["contact_name"], "Nuevo")

    def test_edit_excludes_own_resources_and_arrival_and_checks_revision(self):
        self.activate(small_configuration(max_reservations_per_slot=1))
        booking = self.create(table=1)
        reschedule_reservation(self.restaurant.pk, booking.pk, ReservationSelection(DAY, "13:00", 3, TablePreference("specific", 1)), **self.command_kwargs())
        booking.refresh_from_db()
        self.assertEqual((booking.revision, booking.guest_count), (2, 3))
        self.assertEqual(ResourceBlock.objects.count(), 1)
        with self.assertRaisesRegex(ServiceError, "RESERVATION_CHANGED"):
            update_reservation_contact(self.restaurant.pk, booking.pk, CONTACT, **self.command_kwargs())
        self.assertEqual(booking.events.count(), 2)

    def test_incompatible_edit_rolls_back_entire_previous_reservation(self):
        self.create(table=1)
        booking = self.create(table=2)
        before = reservation_snapshot(booking)
        counts = (TableAllocation.objects.count(), IdempotencyRecord.objects.count())
        with self.assertRaisesRegex(ServiceError, "REQUESTED_TABLE_UNAVAILABLE"):
            reschedule_reservation(self.restaurant.pk, booking.pk, ReservationSelection(DAY, "13:00", 2, TablePreference("specific", 1)), **self.command_kwargs())
        booking.refresh_from_db()
        self.assertEqual(reservation_snapshot(booking), before)
        self.assertEqual((TableAllocation.objects.count(), IdempotencyRecord.objects.count()), counts)

    def test_failure_writing_event_rolls_back_create_and_edit_including_revisions(self):
        self.restaurant.refresh_from_db()
        revision = self.restaurant.availability_revision
        with patch.object(ReservationEvent.objects, "create", side_effect=RuntimeError("event failure")):
            with self.assertRaisesRegex(RuntimeError, "event failure"):
                self.create()
        for model in (Reservation, ResourceBlock, TableAllocation, ReservationEvent, IdempotencyRecord):
            self.assertEqual(model.objects.count(), 0)
        self.restaurant.refresh_from_db()
        self.assertEqual(self.restaurant.availability_revision, revision)
        booking = self.create()
        before = reservation_snapshot(booking)
        with patch.object(ReservationEvent.objects, "create", side_effect=RuntimeError("event failure")):
            with self.assertRaises(RuntimeError):
                reschedule_reservation(self.restaurant.pk, booking.pk, ReservationSelection(DAY, "15:00", 8), **self.command_kwargs())
        booking.refresh_from_db()
        self.assertEqual(reservation_snapshot(booking), before)
        self.assertEqual(IdempotencyRecord.objects.count(), 1)

    def test_failure_writing_allocations_rolls_back_create(self):
        with patch.object(TableAllocation.objects, "bulk_create", side_effect=RuntimeError("allocation failure")):
            with self.assertRaises(RuntimeError):
                self.create(guests=8)
        self.assertEqual(Reservation.objects.count(), 0)
        self.assertEqual(ResourceBlock.objects.count(), 0)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

    def test_failure_writing_idempotency_rolls_back_event_resources_and_restaurant_revision(self):
        self.restaurant.refresh_from_db()
        revision = self.restaurant.availability_revision
        with patch.object(IdempotencyRecord.objects, "create", side_effect=RuntimeError("record failure")):
            with self.assertRaises(RuntimeError):
                self.create()
        for model in (Reservation, ResourceBlock, TableAllocation, ReservationEvent, IdempotencyRecord):
            self.assertEqual(model.objects.count(), 0)
        self.restaurant.refresh_from_db()
        self.assertEqual(self.restaurant.availability_revision, revision)

    def test_expected_configuration_prevents_silent_conditions_change(self):
        previous = self.restaurant.active_configuration_id
        current = configuration_to_domain(self.restaurant.active_configuration)
        self.activate(replace(current, reservation=replace(current.reservation, duration_minutes=120)))
        with self.assertRaisesRegex(ServiceError, "CONFIGURATION_CHANGED"):
            self.create(expected_configuration_id=previous)

    def test_cancellation_releases_resources_and_arrivals_without_deleting_history(self):
        booking = self.create(table=1)
        original_end = booking.ends_at
        kwargs = self.command_kwargs()
        result = cancel_reservation(self.restaurant.pk, booking.pk, **kwargs)
        self.assertEqual(cancel_reservation(self.restaurant.pk, booking.pk, **kwargs), result)
        booking.refresh_from_db()
        self.assertEqual(booking.ends_at, original_end)
        self.assertFalse(booking.resource_block.blocks_availability)
        self.assertFalse(booking.resource_block.allocations.filter(blocks_availability=True).exists())
        self.assertEqual(reservation_inputs(self.restaurant.pk, booking.starts_at, booking.ends_at), ((), ()))
        self.create(table=1)
        self.assertEqual(booking.events.count(), 2)

    def test_completed_frees_physical_resources_but_retains_arrival_and_original_end(self):
        self.activate(small_configuration(max_reservations_per_slot=1))
        booking = self.create(table=1)
        original_end = booking.ends_at
        arrive_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs())
        reference = booking.starts_at + timedelta(minutes=10)
        with patch("django.utils.timezone.now", return_value=reference):
            complete_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs(revision=2))
        booking.refresh_from_db()
        self.assertEqual(booking.ends_at, original_end)
        self.assertEqual(booking.resource_block.ends_at, original_end)
        self.assertFalse(booking.resource_block.blocks_availability)
        self.assertEqual(booking.occupancy.resource_block.ends_at, reference)
        self.assertEqual(booking.occupancy.ended_at, reference)
        resources, arrivals = reservation_inputs(self.restaurant.pk, reference, original_end)
        self.assertEqual((len(resources), len(arrivals)), (0, 1))
        with self.assertRaisesRegex(ServiceError, "SLOT_FULL"):
            self.create(table=2)
        self.create(time="13:30", table=1)

    def test_no_show_is_manual_from_start_and_has_no_personal_counter(self):
        booking = self.create()
        with self.assertRaisesRegex(ServiceError, "RESERVATION_NOT_STARTED"):
            mark_no_show(self.restaurant.pk, booking.pk, **self.command_kwargs())
        with patch("django.utils.timezone.now", return_value=booking.starts_at):
            mark_no_show(self.restaurant.pk, booking.pk, **self.command_kwargs())
        booking.refresh_from_db()
        self.assertEqual(booking.status, "no_show")
        self.assertFalse(booking.resource_block.blocks_availability)
        self.assertEqual(booking.events.count(), 2)

    def test_terminal_state_cannot_be_changed_arbitrarily_and_reactivation_revalidates(self):
        booking = self.create(table=1)
        with self.assertRaisesRegex(ServiceError, "INVALID_TRANSITION"):
            complete_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs())
        cancel_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs())
        with self.assertRaisesRegex(ServiceError, "INVALID_TRANSITION"):
            arrive_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs(revision=2))
        self.create(table=1)
        selection = ReservationSelection(DAY, "13:00", 2, TablePreference("specific", 1))
        with self.assertRaisesRegex(ServiceError, "REQUESTED_TABLE_UNAVAILABLE"):
            reactivate_reservation(self.restaurant.pk, booking.pk, selection, reason="Corrección", **self.command_kwargs(revision=2))
        booking.refresh_from_db()
        self.assertEqual((booking.status, booking.revision), ("cancelled", 2))
        reactivate_reservation(self.restaurant.pk, booking.pk, replace(selection, time="15:00"), reason="Corrección", **self.command_kwargs(revision=2))
        booking.refresh_from_db()
        self.assertEqual((booking.status, booking.revision), ("confirmed", 3))
        self.assertEqual(booking.events.get(revision=3).reason, "Corrección")
