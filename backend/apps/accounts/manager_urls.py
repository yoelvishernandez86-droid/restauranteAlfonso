from django.urls import include, path
from . import views
from . import reservation_views

app_name = "manager"
urlpatterns = [
    path("", include("apps.staff.occupancy_urls")),
    path("session/", views.ManagerSessionView.as_view()),
    path("login/", views.ManagerLoginView.as_view()),
    path("logout/", views.ManagerLogoutView.as_view()),
    path("devices/", views.DevicesView.as_view()),
    path("devices/<uuid:device_id>/revoke/", views.RevokeDeviceView.as_view()),
    path("customers/", views.CustomersView.as_view()),
    path("agenda/", reservation_views.ManagerAgendaView.as_view()),
    path("reservations/<uuid:reservation_id>/correct-no-show/", reservation_views.CorrectNoShowView.as_view()),
    path("reservations/", reservation_views.ManagerCreateView.as_view()),
    path("reservations/<uuid:reservation_id>/edit/", reservation_views.ManagerEditView.as_view()),
    path("reservations/<uuid:reservation_id>/<str:action>/", reservation_views.ManagerTransitionView.as_view()),
    path("availability/slots/", reservation_views.ManagerSlotsView.as_view()),
    path("availability/tables/", reservation_views.ManagerTablesView.as_view()),
]
