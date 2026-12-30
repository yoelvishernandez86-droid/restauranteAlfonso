from django.urls import include, path

from .views import AgendaView, CreateView, EditView, LoginView, LogoutView, SessionView, SlotsView, TablesView, TransitionView

app_name = "staff"
urlpatterns = [
    path("", include("apps.staff.occupancy_urls")),
    path("session/", SessionView.as_view(), name="session"),
    path("login/", LoginView.as_view(), name="login"),
    path("logout/", LogoutView.as_view(), name="logout"),
    path("agenda/", AgendaView.as_view(), name="agenda"),
    path("availability/slots/", SlotsView.as_view(), name="slots"),
    path("availability/tables/", TablesView.as_view(), name="tables"),
    path("reservations/", CreateView.as_view(), name="create"),
    path("reservations/<uuid:reservation_id>/edit/", EditView.as_view(), name="edit"),
    path("reservations/<uuid:reservation_id>/<str:action>/", TransitionView.as_view(), name="transition"),
]
