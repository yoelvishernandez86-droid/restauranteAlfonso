"""Impide escrituras ORM de negocio fuera del protocolo común de servicios."""

from contextlib import contextmanager
from contextvars import ContextVar

from django.db import connection, models, transaction


_locked_restaurant = ContextVar("locked_restaurant", default=None)


def require_write_context():
    if _locked_restaurant.get() is None or not transaction.get_connection().in_atomic_block:
        raise RuntimeError("Las escrituras de negocio deben pasar por un servicio transaccional.")


class ServiceQuerySet(models.QuerySet):
    def update(self, **kwargs):
        require_write_context()
        return super().update(**kwargs)

    def delete(self):
        require_write_context()
        return super().delete()

    def bulk_create(self, objs, **kwargs):
        require_write_context()
        return super().bulk_create(objs, **kwargs)

    def bulk_update(self, objs, fields, **kwargs):
        require_write_context()
        return super().bulk_update(objs, fields, **kwargs)


class ServiceModel(models.Model):
    objects = ServiceQuerySet.as_manager()

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        require_write_context()
        return super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        require_write_context()
        return super().delete(*args, **kwargs)


@contextmanager
def restaurant_transaction(restaurant_id):
    """El bloqueo precede a cualquier lectura que fundamente una decisión."""
    from apps.tables.models import Restaurant

    with transaction.atomic():
        restaurant = Restaurant.objects.select_for_update().get(pk=restaurant_id)
        token = _locked_restaurant.set(restaurant.pk)
        try:
            yield restaurant
        finally:
            _locked_restaurant.reset(token)


@contextmanager
def _initialization_transaction():
    """Solo para crear la fila estable antes de aceptar operaciones."""
    with transaction.atomic():
        token = _locked_restaurant.set("initialization")
        try:
            yield
        finally:
            _locked_restaurant.reset(token)


@contextmanager
def public_read_snapshot():
    """Fotografía PostgreSQL propia, sin heredar lecturas ni bloquear escritores."""
    if connection.vendor != "postgresql" or connection.in_atomic_block:
        raise RuntimeError("La consulta pública requiere una transacción PostgreSQL nueva.")
    with transaction.atomic(durable=True):
        # Debe preceder incluso a la lectura de la versión y de su revisión.
        with connection.cursor() as cursor:
            cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        yield
