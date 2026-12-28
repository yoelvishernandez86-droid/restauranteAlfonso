from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("reservations", "0002_protect_history_and_projection")]
    operations = [
        migrations.AlterModelOptions(
            name="reservation",
            options={"permissions": [
                ("operate_reservation", "Gestionar reservas y registrar altas del personal"),
                ("view_reservation_history", "Consultar el histórico general de reservas"),
            ]},
        ),
        migrations.AddIndex(
            model_name="reservation",
            index=models.Index(fields=["restaurant", "local_date", "local_time"], name="reservation_rest_local_day"),
        ),
    ]
