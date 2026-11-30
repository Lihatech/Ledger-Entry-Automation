from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('parts', '0016_inspectiontemplate_machine_operation_number'),
    ]

    operations = [
        migrations.AlterUniqueTogether(
            name='inspectiontemplate',
            unique_together={('part', 'inspection_type', 'version', 'operation_number')},
        ),
    ]
