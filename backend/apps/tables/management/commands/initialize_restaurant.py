"""Prepara una única fila estable y activa los valores aprobados una sola vez."""

from django.core.management.base import BaseCommand

from apps.tables.services import initialize_restaurant


class Command(BaseCommand):
    help = "Inicializa Restaurante Alfonso y su configuración aprobada de forma idempotente."

    def handle(self, *args, **options):
        restaurant = initialize_restaurant()
        self.stdout.write(self.style.SUCCESS(
            f"Restaurante {restaurant.pk}; configuración activa {restaurant.active_configuration_id}."
        ))
