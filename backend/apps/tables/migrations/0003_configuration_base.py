from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [("tables", "0002_protect_configuration_history")]
    operations = [migrations.AddField(
        model_name="restaurantconfigurationversion",
        name="base_configuration",
        field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT,
                                related_name="prepared_versions", to="tables.restaurantconfigurationversion"),
    )]
