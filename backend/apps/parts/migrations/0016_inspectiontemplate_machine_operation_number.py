from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ('machines', '0011_alter_factory_logo'),
        ('parts', '0015_inspectiontemplate_operation_key'),
    ]

    operations = [
        migrations.AddField(
            model_name='inspectiontemplate',
            name='machine',
            field=models.ForeignKey(
                blank=True,
                help_text='Machine assigned to this operation. Blank uses the part primary machine.',
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name='inspection_templates',
                to='machines.machine',
            ),
        ),
        migrations.AddField(
            model_name='inspectiontemplate',
            name='operation_number',
            field=models.PositiveIntegerField(
                blank=True,
                db_index=True,
                help_text='Ordered shop-floor operation number, e.g. 10, 20, 30.',
                null=True,
            ),
        ),
    ]
