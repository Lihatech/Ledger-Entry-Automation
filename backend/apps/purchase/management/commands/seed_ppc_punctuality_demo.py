"""Clearly separated synthetic punctuality history, local development only."""
from datetime import datetime, time, timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.purchase.models import ClientParty, POPunctualityCommitment, ProductionPhase


class Command(BaseCommand):
    help = 'Create six months of separately labelled demonstration punctuality history.'
    requires_system_checks = []

    def handle(self, *args, **options):
        database = settings.DATABASES['default']
        if database.get('HOST') not in ('localhost', '127.0.0.1', '::1') or not database.get('NAME', '').startswith('ledger_store_po_local') or str(database.get('PORT') or '5432') != '5432' or not settings.DEBUG:
            raise CommandError('This command is restricted to the dedicated local development database.')
        with transaction.atomic():
            clients = list(ClientParty.objects.filter(name__startswith='DEMO - ').order_by('id')[:4])
            phases = [ProductionPhase.objects.get(name=name) for name in ('CNC', 'VMC', 'Grinding', 'Painting')]
            if len(clients) < 4:
                raise CommandError('Run seed_ppc_dashboard_demo first.')
            today = timezone.localdate()
            month = today.replace(day=1)
            months = []
            for _ in range(6):
                months.append(month)
                month = (month - timedelta(days=1)).replace(day=1)
            total = 0
            def stamp(day):
                return timezone.make_aware(datetime.combine(day, time(12)))
            for month in months:
                for scope in ('customer', 'phase'):
                    groups = clients if scope == 'customer' else phases
                    for group_index, group in enumerate(groups):
                        for index in range(6):
                            client = group if scope == 'customer' else clients[index % len(clients)]
                            phase = group if scope == 'phase' else None
                            due = month.replace(day=6 + index * 2)
                            entered = due - timedelta(days=3 + group_index)
                            target = 100 + index * 20 if scope == 'customer' else 40 + index * 10
                            on_time_count = 5 - group_index
                            completed = due - timedelta(days=index % 2) if index < on_time_count else due + timedelta(days=2 + group_index)
                            pending = group_index > 0 and index == 5 or completed >= today
                            qty = target // 2 if pending else target
                            completed_at = None if pending else stamp(completed)
                            first = {'kind': 'demo_partial_completion', 'quantity': target // 2, 'completed_at': stamp(due - timedelta(days=2)).isoformat(), 'recorded_at': stamp(due - timedelta(days=2)).isoformat()}
                            events = [first]
                            if not pending:
                                events.append({'kind': 'demo_completion', 'quantity': target - target // 2, 'completed_at': completed_at.isoformat(), 'recorded_at': completed_at.isoformat()})
                            key = f'demo-history-{scope}-{month:%Y%m}-{group.pk}-{index}'
                            record = POPunctualityCommitment.objects.filter(key=key).first()
                            if record and record.source != 'demo':
                                raise CommandError('Refusing to replace non-demo history.')
                            values = {'scope': scope, 'source': 'demo', 'client_key': client.pk, 'client_name': client.name,
                                      'phase_key': phase.pk if phase else None, 'phase_name': phase.name if phase else '',
                                      'po_number': f'DEMO-HIST-{month:%y%m}-{scope[0].upper()}{group_index}{index}',
                                      'line_number': '1', 'drawing_number': f'DEMO-HIST-{group_index}-{index}',
                                      'responsible_person': ['DEMO Planner', 'DEMO Operator', 'DEMO Inspector', 'DEMO Supervisor'][group_index],
                                      'entered_at': stamp(entered), 'due_date': due, 'required_qty': target,
                                      'completed_qty': qty, 'completed_at': completed_at, 'events': events}
                            if record:
                                for field, value in values.items():
                                    setattr(record, field, value)
                                record.save()
                            else:
                                POPunctualityCommitment.objects.create(key=key, **values)
                            total += 1
            self.stdout.write(self.style.SUCCESS(f'Created/refreshed {total} DEMO history commitments across six months. Recorded production history was not modified.'))
