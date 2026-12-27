"""Solo configuración, disponibilidad y alta; ninguna lectura pública de reservas."""

from django.urls import path

from .views import ConfigurationView, ReservationCreateView, SlotsView, TablesView


app_name = "public_reservations"
urlpatterns = [
    path("restaurant/configuration/", ConfigurationView.as_view(), name="configuration"),
    path("availability/slots/", SlotsView.as_view(), name="slots"),
    path("availability/tables/", TablesView.as_view(), name="tables"),
    path("reservations/", ReservationCreateView.as_view(), name="create"),
]
