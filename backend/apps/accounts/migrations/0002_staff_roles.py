"""Roles sin usuarios ni credenciales predeterminados; no modifica is_staff."""
from django.db import migrations


def create_roles(apps, schema_editor):
    ContentType = apps.get_model("contenttypes", "ContentType")
    Permission = apps.get_model("auth", "Permission")
    Group = apps.get_model("auth", "Group")
    database = schema_editor.connection.alias

    def permission(app, model, code, name):
        content_type, _ = ContentType.objects.using(database).get_or_create(app_label=app, model=model)
        result, _ = Permission.objects.using(database).get_or_create(
            content_type=content_type, codename=code, defaults={"name": name},
        )
        return result

    operate = permission("reservations", "reservation", "operate_reservation", "Gestionar reservas y registrar altas del personal")
    history = permission("reservations", "reservation", "view_reservation_history", "Consultar el histórico general de reservas")
    configuration = permission("tables", "restaurantconfigurationversion", "manage_configuration", "Gestionar configuración")
    waiter, _ = Group.objects.using(database).get_or_create(name="Camarero")
    manager, _ = Group.objects.using(database).get_or_create(name="Encargado")
    waiter.permissions.add(operate)
    manager.permissions.add(operate, history, configuration)


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0001_initial"),
        ("reservations", "0003_staff_permissions_and_agenda"),
        ("tables", "0002_protect_configuration_history"),
    ]
    operations = [migrations.RunPython(create_roles, migrations.RunPython.noop)]
