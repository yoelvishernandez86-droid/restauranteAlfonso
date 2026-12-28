"""Asignación explícita de un rol a una cuenta existente desde el servidor."""
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction


class Command(BaseCommand):
    help = "Asigna Camarero o Encargado a una cuenta Django existente; no crea usuarios."

    def add_arguments(self, parser):
        parser.add_argument("username")
        parser.add_argument("--role", required=True, choices=["Camarero", "Encargado"])

    @transaction.atomic
    def handle(self, *args, **options):
        try:
            user = get_user_model().objects.select_for_update().get(username=options["username"], is_active=True)
            group = Group.objects.get(name=options["role"])
        except (get_user_model().DoesNotExist, Group.DoesNotExist) as error:
            raise CommandError("Se requiere una cuenta activa y las migraciones de roles aplicadas.") from error
        user.groups.remove(*Group.objects.filter(name__in=["Camarero", "Encargado"]))
        user.groups.add(group)
        self.stdout.write(self.style.SUCCESS("Rol de personal asignado."))
