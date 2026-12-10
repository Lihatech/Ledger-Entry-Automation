from django.db import migrations


def merge_no_machine_hourly_into_final(apps, schema_editor):
    InspectionTemplate = apps.get_model('parts', 'InspectionTemplate')
    InspectionParameter = apps.get_model('parts', 'InspectionParameter')

    hourly_no_machine = InspectionTemplate.objects.filter(
        machine__isnull=True,
        inspection_type='hourly',
    )
    for src in hourly_no_machine:
        target = (
            InspectionTemplate.objects.filter(
                part_id=src.part_id,
                operation_number=src.operation_number,
                inspection_type='final',
            )
            .order_by('-is_active', '-version')
            .first()
        )

        if target:
            existing_names = {
                name.strip().lower()
                for name in InspectionParameter.objects.filter(template=target).values_list('parameter_name', flat=True)
            }
            max_seq = (
                InspectionParameter.objects.filter(template=target)
                .order_by('-sequence_order')
                .values_list('sequence_order', flat=True)
                .first()
                or 0
            )
            for param in InspectionParameter.objects.filter(template=src).order_by('sequence_order', 'id'):
                if param.parameter_name.strip().lower() in existing_names:
                    continue
                max_seq += 1
                param.template = target
                param.sequence_order = max_seq
                param.save(update_fields=['template', 'sequence_order'])
                existing_names.add(param.parameter_name.strip().lower())
            if not InspectionParameter.objects.filter(template=src).exists():
                src.is_active = False
                src.is_published = False
                src.save(update_fields=['is_active', 'is_published'])
        else:
            src.inspection_type = 'final'
            src.save(update_fields=['inspection_type'])


class Migration(migrations.Migration):

    dependencies = [
        ('parts', '0017_inspectiontemplate_operation_scope'),
    ]

    operations = [
        migrations.RunPython(merge_no_machine_hourly_into_final, migrations.RunPython.noop),
    ]
