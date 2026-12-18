from django.db import migrations


DEFAULT_PHASES = [
    ('Casting', 'casting', '#DC2626', True, 3, 10, False),
    ('Roughing', 'roughing', '#EA580C', False, 3, 20, False),
    ('CNC', 'cnc', '#16A34A', False, 3, 30, False),
    ('VMC', 'vmc', '#059669', False, 3, 40, False),
    ('Drilling', 'drilling', '#0D9488', False, 2, 50, False),
    ('Grinding', 'grinding', '#0284C7', True, 3, 60, False),
    ('Machining', 'machining', '#D97706', False, 3, 70, False),
    ('Painting', 'painting', '#2563EB', True, 8, 80, False),
    ('Ready for Delivery', 'ready-for-delivery', '#7C3AED', False, 0, 90, False),
    ('Delivered', 'delivered', '#475569', False, 0, 100, True),
]


def seed_phases(apps, schema_editor):
    ProductionPhase = apps.get_model('purchase', 'ProductionPhase')
    for name, slug, color, outsourced, lead_days, sort_order, is_terminal in DEFAULT_PHASES:
        ProductionPhase.objects.get_or_create(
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


class Migration(migrations.Migration):
    dependencies = [
        ('purchase', '0001_initial'),
    ]

    operations = [
        migrations.RunPython(seed_phases, migrations.RunPython.noop),
    ]
