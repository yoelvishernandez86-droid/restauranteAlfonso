"""Rutas técnicas del paso 2.2; todavía no publica endpoints de reservas."""

from django.urls import path

from core.health import HealthView

urlpatterns = [
    path("api/health/", HealthView.as_view(), name="health"),
]
