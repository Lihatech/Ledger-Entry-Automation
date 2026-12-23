"""Repeatable local records for the customer/person completion cards."""
from datetime import datetime, time, timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.purchase.models import (ClientParty, POItemPhaseLog, POPhaseRoute,
    POPunctualityCommitment, ProductionPhase, PurchaseOrderItem)

MARKER = '[LOCAL-PPC-COMPLETION]'
PROFILES = [
    ('Bharat Hydraulics', 'Nitin Joshi', 10),
    ('Precision Drives', 'Meera Kulkarni', 7),
    ('Vertex Engineering', 'Vikram Pawar', 4),
    ('Delta Valves', 'Sneha Desai', 0),
]


class Command(BaseCommand):
    help = 'Add 48 local PPC orders with customer/person completion scores of 100%, 70%, 40%, and 0%.'
    requires_system_checks = []

    def handle(self, *args, **options):
        database = settings.DATABASES['default']
        if (not settings.DEBUG or database.get('HOST') not in ('localhost', '127.0.0.1', '::1')
            or not database.get('NAME', '').startswith('ledger_store_po_local')
            or str(database.get('PORT') or '5432') != '5432'):
            raise CommandError('Restricted to the dedicated local ledger_store_po_local development database.')
        self.seed()

    @transaction.atomic
    def seed(self):
        today = timezone.localdate()
        stamp = lambda day: timezone.make_aware(datetime.combine(day, time(12)))
        phases = [ProductionPhase.objects.get_or_create(name=name,
            defaults={'default_lead_days': days, 'sort_order': order})[0]
            for name, days, order in [('Roughing', 3, 20), ('CNC', 5, 30), ('Inspection and Packaging', 2, 80)]]
        delivered = ProductionPhase.objects.get_or_create(name='Delivered',
            defaults={'slug': 'delivered', 'is_terminal': True, 'default_lead_days': 0, 'sort_order': 100})[0]
        if not delivered.is_terminal:
            raise CommandError('Delivered must be a terminal phase.')
        created = skipped = 0
        for group_index, (customer_name, owner, completed_count) in enumerate(PROFILES):
            customer, _ = ClientParty.objects.get_or_create(name=customer_name)
            for index in range(12):
                po = f'PO-{today:%y}-C{group_index + 1}{index + 1:03d}'
                existing = PurchaseOrderItem.objects.filter(po_number=po).first()
                if existing:
                    if not existing.notes.startswith(MARKER):
                        raise CommandError(f'{po} already exists outside this fixture set.')
                    skipped += 1
                    continue
                due = today + timedelta(days=(-18 + index * 2) if index < 10 else (7 if index == 10 else 21))
                complete = index < completed_count
                qty = [60, 80, 100, 120, 150, 200][index % 6]
                stage = index % len(phases)
                # Include late and on-time deliveries without changing the completion score.
                finish = due + timedelta(days=2) if index % 3 == 1 else due - timedelta(days=1)
                finish = min(finish, today)
                start = due - timedelta(days=15)
                phase_entry = finish if complete else today - timedelta(days=[7, 4, 1][stage])
                phase = delivered if complete else phases[stage]
                done = qty if complete else qty * [20, 45, 70][index % 3] // 100
                part_name = ['Pump housing', 'Drive flange', 'Valve spindle', 'Bearing cover'][index % 4]
                item = PurchaseOrderItem.objects.create(po_number=po, line_number='1', client=customer,
                    drawing_number=f'PC-{5100 + group_index * 100 + index}-01', item_name=part_name,
                    ordered_qty=qty, received_qty=qty if complete else 0, phase_completed_qty=done,
                    delivery_date=due, current_phase=phase, phase_entered_at=stamp(phase_entry),
                    phase_deadline=None if complete else phase_entry + timedelta(days=[3, 5, 2][stage]),
                    responsible_person=owner, is_urgent=not complete and index in (2, 5, 8),
                    notes=f'{MARKER} Local development record.')
                PurchaseOrderItem.objects.filter(pk=item.pk).update(created_at=stamp(start))
                for position, route_phase in enumerate(phases):
                    POPhaseRoute.objects.create(po_item=item, phase=route_phase, sequence=position + 1,
                        lead_days=[3, 5, 2][position], responsible_person=owner,
                        completed_qty=qty if complete or position < stage else done if position == stage else 0)
                log = POItemPhaseLog.objects.create(po_item=item, to_phase=phase,
                    responsible_person=owner, qty_received_delta=qty if complete else 0,
                    remarks=f'{MARKER} Recorded phase status.')
                POItemPhaseLog.objects.filter(pk=log.pk).update(changed_at=stamp(phase_entry))
                POPunctualityCommitment.objects.create(key=f'local-card-customer-{item.pk}', source='demo',
                    scope='customer', po_item=item, client_key=customer.pk, client_name=customer.name,
                    po_number=po, line_number='1', drawing_number=item.drawing_number, responsible_person=owner,
                    entered_at=stamp(start), due_date=due, required_qty=qty,
                    completed_qty=qty if complete else 0, completed_at=stamp(finish) if complete else None,
                    events=[{'kind': 'completion' if complete else 'phase_entry', 'fixture': 'local-development',
                        'recorded_at': stamp(phase_entry).isoformat(), 'quantity': qty if complete else 0}])
                created += 1
            self.stdout.write(f'{customer.name} / {owner}: {completed_count}/10 due POs complete ({completed_count * 10}%).')
        self.stdout.write(self.style.SUCCESS(f'{created} local orders added; {skipped} existing fixture orders preserved.'))
