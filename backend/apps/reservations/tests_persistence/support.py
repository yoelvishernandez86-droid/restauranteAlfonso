"""Fixtures de servicios y configuraciones pequeñas válidas, sin SQL simulado."""

from dataclasses import replace
from datetime import datetime, timezone
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.test import TransactionTestCase

from apps.reservations.domain.configuration import DEFAULT_RESTAURANT_CONFIGURATION, assert_valid_configuration
from apps.reservations.domain.types import RestaurantTable, TablePreference
from apps.reservations.models import Reservation
from apps.reservations.services import ReservationContact, ReservationSelection, create_reservation
from apps.tables.services import activate_configuration_version, create_configuration_version, initialize_restaurant
from core.actors import ActorContext


DAY = "2030-06-15"
REFERENCE = datetime(2030, 6, 15, 9, tzinfo=timezone.utc)
CONTACT = ReservationContact(" Nombre original ", "+34 600 123 456", "Observación")


def small_configuration(*, ids=(1, 2), chairs=6, max_guests=3, zones=None, **reservation):
    positions = {zone: iter(tuple(t for t in DEFAULT_RESTAURANT_CONFIGURATION.tables if t.zone == zone))
                 for zone in ("terraza", "interior")}
    tables = []
    for identity in ids:
        zone = (zones or {}).get(identity, "terraza")
        position = next(positions[zone])
        tables.append(RestaurantTable(identity, identity, zone, position.x, position.y, 3))
    tables = tuple(tables)
    terrace = tuple(t.id for t in tables if t.zone == "terraza")
    interior = tuple(t.id for t in tables if t.zone == "interior")
    assignment = replace(
        DEFAULT_RESTAURANT_CONFIGURATION.assignment,
        terrace_three_table_alternatives=(), terrace_three_person_priority=terrace,
        terrace_small_table_priority=terrace,
        terrace_preferred_sequences=tuple(terrace[:i] for i in range(1, len(terrace) + 1)),
        terrace_origin_two_sequences=(), terrace_pair_tables=(), terrace_eight_person_preferences={},
        interior_table_order=interior, interior_reverse_order_origins=(),
    )
    configuration = replace(
        DEFAULT_RESTAURANT_CONFIGURATION,
        tables=tables, assignment=assignment,
        reservation=replace(DEFAULT_RESTAURANT_CONFIGURATION.reservation,
                            total_chairs=chairs, max_guests=max_guests, **reservation),
    )
    assert_valid_configuration(configuration)
    return configuration


class PersistenceCase(TransactionTestCase):
    def setUp(self):
        clock = patch("django.utils.timezone.now", return_value=REFERENCE)
        clock.start()
        self.addCleanup(clock.stop)
        self.restaurant = initialize_restaurant()
        self.staff = get_user_model().objects.create_user(username="operador", identity_kind="manager")
        self.staff.user_permissions.add(*Permission.objects.filter(codename__in=["operate_reservation", "manage_configuration"]))
        self.context = ActorContext(user=self.staff)
        self.guest = ActorContext(session_id=uuid4())

    def create(self, *, time="13:00", guests=2, table=None, context=None, key=None, **kwargs):
        selection = ReservationSelection(DAY, time, guests, TablePreference() if table is None else TablePreference("specific", table))
        result = create_reservation(self.restaurant.pk, selection, CONTACT, context=context or self.guest,
                                    idempotency_key=key or uuid4().hex, **kwargs)
        return Reservation.objects.get(pk=result.reservation_id)

    def activate(self, configuration):
        version = create_configuration_version(self.restaurant.pk, configuration, context=self.context)
        self.restaurant.refresh_from_db()
        version = activate_configuration_version(self.restaurant.pk, version.pk,
                                       expected_active_version_id=self.restaurant.active_configuration_id,
                                       context=self.context, reason="Prueba explícita de configuración")
        self.restaurant.refresh_from_db()
        return version

    def command_kwargs(self, revision=1):
        return dict(context=self.context, expected_revision=revision, idempotency_key=uuid4().hex)
