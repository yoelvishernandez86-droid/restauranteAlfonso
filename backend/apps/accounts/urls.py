from django.urls import path
from . import views
from . import reservation_views

app_name = "accounts"
urlpatterns = [
    path("session/", views.SessionView.as_view()),
    path("register/", views.RegisterView.as_view()),
    path("login/", views.LoginView.as_view()),
    path("logout/", views.LogoutView.as_view()),
    path("verify-email/", views.VerifyView.as_view()),
    path("resend-verification/", views.RecoveryView.as_view(reset=False)),
    path("password-reset/", views.RecoveryView.as_view()),
    path("password-reset/confirm/", views.ResetView.as_view()),
    path("profile/", views.ProfileView.as_view()),
    path("email-change/", views.EmailChangeView.as_view()),
    path("password-change/", views.PasswordChangeView.as_view()),
    path("reservations/", reservation_views.ReservationsView.as_view()),
    path("reservations/<uuid:reservation_id>/", reservation_views.ReservationView.as_view()),
    path("reservations/<uuid:reservation_id>/edit/", reservation_views.EditView.as_view()),
    path("reservations/<uuid:reservation_id>/cancel/", reservation_views.CancelView.as_view()),
    path("availability/slots/", reservation_views.SlotsView.as_view()),
    path("availability/tables/", reservation_views.TablesView.as_view()),
]
