"""Autogestión con titularidad del servidor y el mismo motor transaccional."""
from datetime import timedelta
from django.http import Http404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.response import Response

from apps.reservations import public_services, services
from apps.reservations.api.serializers import (ConfirmationSerializer, EmptyQuerySerializer, StrictPositiveIntegerField,
                                              StrictSerializer)
from apps.reservations.api.views import validated
from apps.reservations.domain.types import TablePreference
from apps.reservations.models import NoShowCorrection, Reservation
from apps.staff import views as staff_views
from apps.staff.serializers import StaffEditSerializer, TransitionSerializer, StaffSlotsQuerySerializer, StaffTablesQuerySerializer
from apps.staff.services import receipt
from apps.tables.selectors import public_restaurant
from core.actors import ActorContext
from core.permissions import CanOperateReservations
from core.persistence import public_read_snapshot
from core.public_api import PublicAPIView, idempotency_key
from .permissions import IsCustomer, IsManager, customer_actor


def owned_booking(request, reservation_id):
    user = customer_actor(ActorContext(user=request.user))
    try:
        return Reservation.objects.select_related("resource_block").prefetch_related(
            "resource_block__allocations__table").get(pk=reservation_id, customer_user=user)
    except Reservation.DoesNotExist as error:
        raise Http404 from error


def customer_receipt(snapshot, reference):
    result = dict(ConfirmationSerializer(snapshot).data)
    start = timezone.datetime.fromisoformat(snapshot["starts_at"])
    return {**result, "name": snapshot["contact_name"], "phone": snapshot["contact_phone"], "notes": snapshot["notes"],
            "preference": snapshot["preference"],
            "absence_corrected": snapshot.get("absence_corrected", False),
            "can_modify": snapshot["status"] == "confirmed" and start - reference >= timedelta(hours=1),
            "can_cancel": snapshot["status"] == "confirmed" and reference < start}


def customer_booking_data(booking, reference):
    snapshot = services.reservation_snapshot(booking)
    if booking.status == "no_show":
        absence = booking.events.filter(event_type="no_show").order_by("-revision").first()
        snapshot["absence_corrected"] = absence is not None and NoShowCorrection.objects.filter(absence_event=absence).exists()
    return customer_receipt(snapshot, reference)


class ReservationQuery(StrictSerializer):
    view = serializers.ChoiceField(choices=["upcoming", "history"], default="upcoming", required=False)
    page = StrictPositiveIntegerField(query=True, required=False, default=1, maximum=1000000)


class ReservationsView(PublicAPIView):
    permission_classes = (IsCustomer,)

    def get(self, request):
        values = validated(ReservationQuery, request.query_params)
        with public_read_snapshot():
            reference = timezone.now()
            customer_actor(ActorContext(user=request.user))
            upcoming = Reservation.objects.filter(customer_user=request.user, status__in=["confirmed", "arrived"], starts_at__gte=reference)
            rows = Reservation.objects.filter(customer_user=request.user)
            rows = rows.filter(pk__in=upcoming.values("pk")) if values["view"] == "upcoming" else rows.exclude(pk__in=upcoming.values("pk"))
            rows = rows.select_related("resource_block").prefetch_related("resource_block__allocations__table").order_by(
                "starts_at" if values["view"] == "upcoming" else "-starts_at", "pk")
            start = (values["page"] - 1) * 25
            data = [customer_booking_data(row, reference) for row in rows[start:start + 26]]
        return Response({"reservations": data[:25], "has_more": len(data) > 25, "page": values["page"], "calculated_at": reference.isoformat()})


class ReservationView(ReservationsView):
    def get(self, request, reservation_id):
        validated(EmptyQuerySerializer, request.query_params)
        with public_read_snapshot():
            return Response(customer_booking_data(owned_booking(request, reservation_id), timezone.now()))


class EditView(ReservationsView):
    http_method_names = ["post", "options"]

    def post(self, request, reservation_id):
        validated(EmptyQuerySerializer, request.query_params)
        values = validated(StaffEditSerializer, request.data)
        booking = owned_booking(request, reservation_id)
        result = services.reschedule_reservation(booking.restaurant_id, reservation_id,
            services.ReservationSelection(values["date"], values["time"], values["guest_count"], TablePreference(**values["preference"])),
            contact=services.ReservationContact(values["name"], values["phone"], values["notes"]),
            context=ActorContext(user=request.user), idempotency_key=idempotency_key(request), customer=True,
            expected_revision=values["expected_revision"], expected_configuration_id=values["expected_configuration_id"])
        return Response(customer_receipt(result.snapshot, timezone.now()), status=201)


class CancelView(ReservationsView):
    http_method_names = ["post", "options"]

    def post(self, request, reservation_id):
        validated(EmptyQuerySerializer, request.query_params)
        values = validated(TransitionSerializer, request.data)
        booking = owned_booking(request, reservation_id)
        result = services.cancel_reservation(booking.restaurant_id, reservation_id, **values,
            context=ActorContext(user=request.user), idempotency_key=idempotency_key(request), customer=True)
        return Response(customer_receipt(result.snapshot, timezone.now()), status=201)


class SlotsView(ReservationsView):
    def get(self, request):
        values = validated(StaffSlotsQuerySerializer, request.query_params)
        reservation_id = values.pop("reservation_id", None)
        if reservation_id:
            owned_booking(request, reservation_id)
        return Response(public_services.public_slots(**values, exclude_id=reservation_id))


class TablesView(ReservationsView):
    def get(self, request):
        values = validated(StaffTablesQuerySerializer, request.query_params)
        reservation_id = values.pop("reservation_id", None)
        if reservation_id:
            owned_booking(request, reservation_id)
        values["preference"] = TablePreference(values["preference"], values.pop("table_id", None))
        return Response(public_services.public_tables(**values, exclude_id=reservation_id))


class ManagerAgendaView(staff_views.AgendaView):
    permission_classes = (IsManager, CanOperateReservations)


class ManagerCreateView(staff_views.CreateView):
    permission_classes = (IsManager, CanOperateReservations)


class ManagerEditView(staff_views.EditView):
    permission_classes = (IsManager, CanOperateReservations)


class ManagerTransitionView(staff_views.TransitionView):
    permission_classes = (IsManager, CanOperateReservations)


class ManagerSlotsView(staff_views.SlotsView):
    permission_classes = (IsManager, CanOperateReservations)


class ManagerTablesView(staff_views.TablesView):
    permission_classes = (IsManager, CanOperateReservations)


class CorrectNoShowView(ManagerAgendaView):
    http_method_names = ["post", "options"]

    def post(self, request, reservation_id):
        validated(EmptyQuerySerializer, request.query_params)
        values = validated(TransitionSerializer, request.data)
        result = services.correct_no_show(public_restaurant().pk, reservation_id,
            context=ActorContext(user=request.user), idempotency_key=idempotency_key(request), **values)
        return Response(receipt(result.snapshot, restaurant_id=public_restaurant().pk), status=201)
