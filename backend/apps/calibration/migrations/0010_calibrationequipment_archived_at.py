from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('calibration', '0009_calibrationemaillog')]

    operations = [
        migrations.AddField(
            model_name='calibrationequipment', name='archived_at',
            field=models.DateTimeField(blank=True, null=True, db_index=True),
        ),
    ]
