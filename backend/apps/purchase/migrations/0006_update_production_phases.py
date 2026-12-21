from django.db import migrations


NEW_PHASES = [
    ('Pattern Manufacturing', 'pattern-manufacturing', '#7C3AED', True, 5, 10, False),
    ('Casting Manufacturing', 'casting-manufacturing', '#DC2626', True, 8, 20, False),
    ('Roughing', 'roughing', '#EA580C', False, 3, 30, False),
    ('Machining', 'machining', '#2563EB', False, 10, 40, False),
    ('Painting', 'painting', '#0284C7', True, 4, 50, False),
    ('Inspection and Packaging', 'inspection-and-packaging', '#16A34A', False, 2, 60, False),
    ('Ready for Delivery', 'ready-for-delivery', '#64748B', False, 0, 90, False),
    ('Delivered', 'delivered', '#475569', False, 0, 100, True),
]

KEEP_SLUGS = {row[1] for row in NEW_PHASES}


def apply_new_phases(apps, schema_editor):
    ProductionPhase = apps.get_model('purchase', 'ProductionPhase')
    for name, slug, color, outsourced, lead_days, sort_order, is_terminal in NEW_PHASES:
        ProductionPhase.objects.update_or_create(
            slug=slug,
            defaults={
                'name': name,
                'color': color,
                'default_is_outsourced': outsourced,
                'default_lead_days': lead_days,
                'sort_order': sort_order,
                'is_terminal': is_terminal,
                'is_active': True,
            },
        )

    for old in ProductionPhase.objects.exclude(slug__in=KEEP_SLUGS):
        try:
            old.delete()
        except Exception:
            old.is_active = False
            old.save(update_fields=['is_active'])


class Migration(migrations.Migration):
    dependencies = [
        ('purchase', '0005_productionphase_default_responsible_person_and_more'),
    ]

    operations = [
        migrations.RunPython(apply_new_phases, migrations.RunPython.noop),
    ]
