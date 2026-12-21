from django.db import migrations


def backfill_route_completed_qty(apps, schema_editor):
    PurchaseOrderItem = apps.get_model('purchase', 'PurchaseOrderItem')
    for item in PurchaseOrderItem.objects.select_related('current_phase').prefetch_related('phase_routes'):
        routes = list(item.phase_routes.order_by('sequence', 'id'))
        if not routes:
            continue
        curr_idx = -1
        for idx, r in enumerate(routes):
            if r.phase_id == item.current_phase_id:
                curr_idx = idx
                break
        if item.current_phase and item.current_phase.is_terminal:
            for r in routes:
                if (r.completed_qty or 0) == 0:
                    r.completed_qty = item.ordered_qty or 0
                    r.save(update_fields=['completed_qty'])
        elif curr_idx >= 0:
            for idx, r in enumerate(routes):
                if idx < curr_idx and (r.completed_qty or 0) == 0:
                    r.completed_qty = item.ordered_qty or 0
                    r.save(update_fields=['completed_qty'])
                elif idx == curr_idx and (r.completed_qty or 0) == 0 and (item.phase_completed_qty or 0) > 0:
                    r.completed_qty = min(item.ordered_qty or 0, item.phase_completed_qty or 0)
                    r.save(update_fields=['completed_qty'])


class Migration(migrations.Migration):
    dependencies = [
        ('purchase', '0008_pophaseroute_completed_qty'),
    ]

    operations = [
        migrations.RunPython(backfill_route_completed_qty, migrations.RunPython.noop),
    ]
