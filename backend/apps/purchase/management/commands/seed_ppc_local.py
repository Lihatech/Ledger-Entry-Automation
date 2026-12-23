"""Populate the dedicated local PPC database with realistic local development orders."""
from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.purchase.models import ClientParty, POItemPhaseLog, POPhaseRoute, ProductionPhase, PurchaseOrderItem, Vendor

MARKER = '[LOCAL-PPC-FIXTURE]'
OWNERS = ['Rakesh Patil', 'Sanjay Kulkarni', 'Amit Deshmukh', 'Priya Shah']


class Command(BaseCommand):
    help = 'Create or refresh 32 sample PPC lines in the dedicated local development database.'
    requires_system_checks = []

    def handle(self, *args, **options):
        database = settings.DATABASES['default']
        if (
            database.get('HOST') not in ('localhost', '127.0.0.1', '::1')
            or not database.get('NAME', '').startswith('ledger_store_po_local')
            or str(database.get('PORT') or '5432') != '5432'
            or not settings.DEBUG
        ):
            raise CommandError('This seed is restricted to the local ledger_store_po_local development database.')
        self._seed()

    @transaction.atomic
    def _seed(self):
        today = timezone.localdate()
        now = timezone.now()
        clients = [ClientParty.objects.get_or_create(name=name, defaults={'code': f'LP-{index + 1}'})[0]
                   for index, name in enumerate(['Apex Pumps', 'Orion Auto', 'Nova Process', 'Summit Equipment'])]
        vendors = [Vendor.objects.get_or_create(name=name, defaults={'specialty': specialty})[0]
                   for name, specialty in [('North Foundry', 'Casting'), ('West Foundry', 'Casting'), ('Surface Finish', 'Painting'), ('Precision Grinding', 'Grinding')]]
        names = ['Casting', 'Roughing', 'CNC', 'Grinding', 'Inspection and Packaging',
                 'Pattern Manufacturing', 'Casting Manufacturing', 'VMC', 'Painting', 'Machining', 'Drilling']
        phases = {}
        for index, name in enumerate(names):
            phases[name] = ProductionPhase.objects.get_or_create(
                name=name, defaults={'default_lead_days': 4 if name == 'Painting' else 3, 'sort_order': 10 + index},
            )[0]
        ready = ProductionPhase.objects.get_or_create(name='Ready for Delivery', defaults={'slug': 'ready-for-delivery', 'default_lead_days': 0, 'sort_order': 90})[0]
        delivered = ProductionPhase.objects.get_or_create(name='Delivered', defaults={'slug': 'delivered', 'is_terminal': True, 'default_lead_days': 0, 'sort_order': 100})[0]
        if not delivered.is_terminal:
            raise CommandError('The existing Delivered phase is not terminal; no records were changed.')
        variants = [
            ['Casting', 'Roughing', 'CNC', 'Grinding', 'Inspection and Packaging'],
            ['Pattern Manufacturing', 'Casting Manufacturing', 'VMC', 'Painting', 'Inspection and Packaging'],
            ['Casting', 'Machining', 'Drilling', 'Painting', 'Inspection and Packaging'],
            ['Roughing', 'VMC', 'Grinding', 'Inspection and Packaging'],
        ]
        due_offsets = [-24, -16, -12, -9, -7, -4, -3, -1, 0, 0, 1, 3, 6, 7, 8, 10, 13, 14, 18, 21, 25, 27, 35, 42]
        held_days = [28, 20, 15, 12, 10, 9, 8, 7, 6, 4, 2, 5, 3, 1, 9, 7, 4, 2, 12, 6, 3, 1, 8, 2]
        quantities = [120, 240, 180, 300, 80, 160, 200, 100]
        part_names = ['Pump casing', 'Valve body', 'Bearing housing', 'Flange coupling', 'Drive sleeve', 'Mounting bracket', 'Impeller hub', 'Inspection cover']
        created = updated = 0

        def vendor_for(phase, index):
            if phase.name in ('Casting', 'Casting Manufacturing'):
                return vendors[(index // 2) % 2]
            if phase.name == 'Painting':
                return vendors[2]
            if phase.name == 'Grinding':
                return vendors[3]
            return None

        for index in range(32):
            route = [phases[name] for name in variants[index % len(variants)]]
            quantity = quantities[index % len(quantities)]
            terminal = index in (28, 29)
            dispatch_ready = index in (24, 25, 26, 27)
            legacy = index in (30, 31)
            if index < 24:
                due_offset = due_offsets[index]
                held = held_days[index]
                step_index = (index // 4) % (len(route) - 1)
                if index % 6 == 5:
                    step_index = len(route) - 1
                current_phase = route[step_index]
            elif dispatch_ready:
                due_offset = [-2, 0, 3, 12][index - 24]
                held = [2, 1, 3, 4][index - 24]
                current_phase = ready
                step_index = len(route)
            elif terminal:
                due_offset = [-7, -2][index - 28]
                held = [4, 1][index - 28]
                current_phase = delivered
                step_index = len(route)
            else:
                due_offset = 11 if index == 30 else 36
                held = 9 if index == 30 else 2
                current_phase = phases['CNC' if index == 30 else 'Machining']
                step_index = 0
            entered = now - timedelta(days=held)
            owner = '' if index == 30 else OWNERS[(index + min(step_index, len(route) - 1)) % len(OWNERS)]
            vendor = None if legacy or terminal or dispatch_ready else vendor_for(current_phase, index)
            forward = max(1, quantity * (index % 4 + 1) * 15 // 100)
            completed = []
            for position in range(len(route)):
                value = quantity if position < step_index else forward if position == step_index else forward // 3 if position == step_index + 1 else 0
                if terminal or dispatch_ready:
                    value = quantity
                completed.append(value)
            phase_done = 20 if index == 31 else 0 if legacy or terminal or dispatch_ready else completed[step_index]
            stock_received = quantity if terminal or dispatch_ready else 10 if index == 31 else completed[-1] if not legacy else 0
            po_number = f'PO-26-{7100 + index}'
            existing = PurchaseOrderItem.objects.filter(po_number=po_number, line_number='1').first()
            if existing and not existing.notes.startswith(MARKER):
                raise CommandError(f'{po_number} is not marked as local fixture data; refusing to replace it.')
            values = {
                'client': clients[index % len(clients)], 'drawing_number': f'MT-{4200 + index}-02',
                'item_name': part_names[index % len(part_names)],
                'ordered_qty': quantity, 'received_qty': stock_received, 'phase_completed_qty': phase_done,
                'delivery_date': today + timedelta(days=due_offset), 'current_phase': current_phase,
                'phase_entered_at': entered,
                'phase_deadline': None if terminal or dispatch_ready else today + timedelta(days=max(1, current_phase.default_lead_days) - held),
                'responsible_person': owner, 'vendor': vendor, 'is_outsourced': bool(vendor),
                'is_urgent': index in (0, 1, 4, 8, 10, 15),
                'requires_painting': any(phase.name == 'Painting' for phase in route),
                'notes': f'{MARKER} Local development fixture.',
            }
            if existing:
                for field, value in values.items():
                    setattr(existing, field, value)
                existing.save()
                item = existing
                updated += 1
            else:
                item = PurchaseOrderItem.objects.create(po_number=po_number, line_number='1', **values)
                created += 1
            PurchaseOrderItem.objects.filter(pk=item.pk).update(created_at=entered - timedelta(days=7))
            if not legacy:
                item.phase_routes.exclude(phase_id__in=[phase.pk for phase in route]).delete()
                for position, phase in enumerate(route):
                    route_vendor = vendor_for(phase, index + position)
                    step, _ = POPhaseRoute.objects.update_or_create(po_item=item, phase=phase, defaults={
                        'sequence': position + 1, 'completed_qty': completed[position],
                        'responsible_person': OWNERS[(index + position) % len(OWNERS)],
                        'is_outsourced': bool(route_vendor), 'vendor': route_vendor,
                    })
                    step.vendors.set([route_vendor] if route_vendor else [])
                # Match current-step vendor to the route assignment used by the dashboard.
                if vendor:
                    active_step = item.phase_routes.get(phase=current_phase)
                    item.vendor = active_step.vendor
                    item.save(update_fields=['vendor'])
            else:
                item.phase_routes.all().delete()
            log, _ = POItemPhaseLog.objects.update_or_create(po_item=item, remarks=f'{MARKER} Phase entry recorded.', defaults={
                'to_phase': current_phase, 'responsible_person': owner,
                'vendor_name': item.vendor.name if item.vendor else '',
            })
            POItemPhaseLog.objects.filter(pk=log.pk).update(changed_at=entered)
        self._history(clients, phases)
        total = PurchaseOrderItem.objects.filter(notes__startswith=MARKER).count()
        self.stdout.write(self.style.SUCCESS(f'Local PPC data: {created} created, {updated} refreshed, {total} sample lines total.'))
        self.stdout.write('Includes 4 customers, 4 vendors, partial batches, overdue bands, current-phase delays, upcoming weeks, ready stock, and completed examples.')

    def _history(self, clients, phases):
        from datetime import datetime, time
        from apps.purchase.models import POPunctualityCommitment
        def stamp(day):
            return timezone.make_aware(datetime.combine(day, time(12)))
        today = timezone.localdate()
        month = today.replace(day=1)
        months = []
        for _ in range(6):
            months.insert(0, month)
            month = (month - timedelta(days=1)).replace(day=1)
        operations = [phases[name] for name in ('CNC', 'VMC', 'Grinding', 'Painting')]
        for month_index, month in enumerate(months):
            for scope in ('customer', 'phase'):
                groups = clients if scope == 'customer' else operations
                for group_index, group in enumerate(groups):
                    for index in range(12):
                        client = group if scope == 'customer' else clients[(index + group_index) % len(clients)]
                        phase = group if scope == 'phase' else None
                        due = month.replace(day=2 + index * 2)
                        entered = due - timedelta(days=7 + group_index)
                        target = [60, 80, 120, 150, 200, 240][index % 6]
                        # Broad improvement with different customer/operation profiles and a small mid-period dip.
                        threshold = min(11, 6 + month_index - group_index % 3 - (1 if month_index == 3 else 0) - (1 if scope == 'phase' and month_index in (1, 2, 4) else 0))
                        on_time = (index * 5 + group_index) % 12 < threshold
                        completion_day = due - timedelta(days=index % 3) if on_time else due + timedelta(days=1 + (index + group_index) % 6)
                        pending = completion_day >= today or (month_index == 5 and not on_time and index % 4 == 0)
                        completed = None if pending else stamp(completion_day)
                        partial_at = min(due - timedelta(days=3), completion_day - timedelta(days=1))
                        partial = target // 2
                        events = [{'kind': 'partial_completion', 'quantity': partial, 'completed_at': stamp(partial_at).isoformat(), 'recorded_at': stamp(partial_at).isoformat(), 'fixture': 'local-development'}]
                        if completed:
                            events.append({'kind': 'completion', 'quantity': target - partial, 'completed_at': completed.isoformat(), 'recorded_at': completed.isoformat(), 'fixture': 'local-development'})
                        key = f'local-history-{scope}-{month:%Y%m}-{group.pk}-{index}'
                        values = dict(scope=scope, source='demo', client_key=client.pk, client_name=client.name,
                            phase_key=phase.pk if phase else None, phase_name=phase.name if phase else '',
                            po_number=f'PO-{month:%y%m}-{8100 + group_index * 12 + index}', line_number='1',
                            drawing_number=f'MT-{4300 + group_index * 12 + index}-01', responsible_person=OWNERS[group_index],
                            entered_at=stamp(entered), due_date=due, required_qty=target,
                            completed_qty=partial if pending else target, completed_at=completed, events=events)
                        record = POPunctualityCommitment.objects.filter(key=key).first()
                        if record:
                            if record.source != 'demo':
                                raise CommandError('Refusing to overwrite production history.')
                            for field, value in values.items():
                                setattr(record, field, value)
                            record.save()
                        else:
                            POPunctualityCommitment.objects.create(key=key, **values)
        self.stdout.write('576 historical commitments prepared across six months.')
