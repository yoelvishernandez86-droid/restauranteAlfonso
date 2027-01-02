"""Salud técnica y API pública de reservas versionada."""

from django.urls import include, path

from core.health import HealthView

urlpatterns = [
    path("api/health/", HealthView.as_view(), name="health"),
    path("api/v1/", include("apps.reservations.api.urls")),
    path("api/v1/staff/", include("apps.staff.urls")),
    path("api/v1/accounts/", include("apps.accounts.urls")),
    path("api/v1/manager/", include("apps.accounts.manager_urls")),
    path("api/v1/manager/configurations/", include("apps.tables.urls")),
    path("api/v1/reviews/", include("apps.reviews.urls")),
    path("api/v1/manager/reviews/", include("apps.reviews.manager_urls")),
]
