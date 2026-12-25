"""Usuario mínimo para que reservas y personal compartan una identidad futura."""

from django.contrib.auth.models import AbstractUser


class User(AbstractUser):
    """Mantiene los campos y grupos Django sin adelantar roles del restaurante."""
