"""Capture PPC commitments without inferring legacy completion dates."""
from collections import defaultdict
from datetime import timedelta
from functools import wraps

from django.db import transaction
from django.utils import timezone

from .models import POPunctualityCommitment, PurchaseOrderItem


def snapshot(item):
    from .phase_timing import current_phase_route
    routes = list(item.phase_routes.select_related('phase').order_by('sequence', 'sub_sequence', 'id'))
    current_route = current_phase_route(item, routes)
    steps = {}
    entered = item.ordered_qty
    for route in routes:
        steps[f'route-{route.pk}'] = {'phase': route.phase, 'entered': entered, 'completed': route.completed_qty, 'owner': route.responsible_person, 'route_id': route.pk, 'lead_days': route.lead_days}
        entered = route.completed_qty
    if not routes and not item.current_phase.is_terminal and item.current_phase.slug != 'ready-for-delivery':
        steps[item.current_phase_id] = {'phase': item.current_phase, 'entered': item.ordered_qty, 'completed': item.phase_completed_qty, 'owner': item.responsible_person}
    return {'item': item, 'has_routes': bool(routes), 'steps': steps, 'phase_id': item.current_phase_id, 'route_id': current_route.pk if current_route else None, 'deadline': item.phase_deadline, 'delivery': item.delivery_date, 'terminal': item.current_phase.is_terminal}


def _create(item, scope, key, qty, due, at, phase=None, owner='', source='recorded'):
    if qty <= 0 or due is None:
        return None
    record, _ = POPunctualityCommitment.objects.get_or_create(key=key, defaults={
        'scope': scope, 'source': source, 'po_item': item, 'client_key': item.client_id, 'client_name': item.client.name,
        'phase_key': phase.pk if phase else None, 'phase_name': phase.name if phase else '',
        'po_number': item.po_number, 'line_number': item.line_number, 'drawing_number': item.drawing_number,
        'responsible_person': owner, 'entered_at': at, 'due_date': due, 'required_qty': qty,
    })
    return record


def _is_demo(item):
    return item.po_number.startswith('DEMO-') or item.notes.startswith(('[PPC-DASHBOARD-DEMO]', '[LOCAL-PPC-FIXTURE]'))


def _source(item, due, at):
    if _is_demo(item):
        return 'demo'
    return 'baseline' if due < timezone.localtime(at).date() else 'recorded'


def _due(state, step, at):
    if step['phase'].pk == state['phase_id'] and step.get('route_id') == state.get('route_id') and state['deadline']:
        return state['deadline']
    days = step.get('lead_days')
    return timezone.localtime(at).date() + timedelta(days=max(0, days if days is not None else step['phase'].default_lead_days))


def enroll(state, at):
    item = state['item']
    if not state['terminal']:
        _create(item, 'customer', f'customer-{item.pk}', item.ordered_qty, state['delivery'], at, source=_source(item, state['delivery'], at))
    for phase_id, step in state['steps'].items():
        active = max(0, step['entered'] - step['completed'])
        exists = item.punctuality_commitments.filter(scope='phase', phase_key=step['phase'].pk, key__startswith=f'phase-{item.pk}-{phase_id}-').exists()
        if active and not exists:
            due = _due(state, step, at)
            _create(item, 'phase', f'phase-{item.pk}-{phase_id}-baseline', active, due, at, step['phase'], step['owner'], _source(item, due, at))


def _append(record, quantity, at, kind='completion', **extra):
    record.completed_qty += quantity
    record.completed_at = at if record.completed_qty >= record.required_qty else None
    record.events = [*record.events, {'kind': kind, 'quantity': quantity, 'completed_at': at.isoformat(), 'recorded_at': timezone.now().isoformat(), **extra}]
    record.save(update_fields=['completed_qty', 'completed_at', 'events'])


def capture(before, after, at):
    item = after['item']
    if before is None:
        enroll(after, at)
        # Existing quantities supplied at creation are not historical completion evidence.
        return
    for phase_id, old in before['steps'].items():
        new = after['steps'].get(phase_id)
        if not new:
            continue
        delta = new['completed'] - old['completed']
        records = item.punctuality_commitments.select_for_update().filter(scope='phase', phase_key=old['phase'].pk, key__startswith=f'phase-{item.pk}-{phase_id}-')
        if delta > 0:
            for record in records.order_by('entered_at', 'id'):
                quantity = min(delta, record.required_qty - record.completed_qty)
                if quantity > 0:
                    _append(record, quantity, at)
                    delta -= quantity
                if not delta:
                    break
        elif delta < 0:
            remaining = -delta
            for record in records.order_by('-entered_at', '-id'):
                quantity = min(remaining, record.completed_qty)
                if quantity:
                    _append(record, -quantity, at, kind='quantity_correction')
                    remaining -= quantity
                if not remaining:
                    break
            if remaining:
                due = _due(before, old, at)
                _create(item, 'phase', f'phase-{item.pk}-{phase_id}-reopened-{at.isoformat()}', remaining, due, at, old['phase'], old['owner'], 'demo' if _is_demo(item) else 'recorded')
    if not after['terminal']:
        for phase_id, step in after['steps'].items():
            previous = before['steps'].get(phase_id, {}).get('entered', 0)
            if phase_id not in before['steps']:
                previous = sum(item.punctuality_commitments.filter(scope='phase', phase_key=step['phase'].pk, key__startswith=f'phase-{item.pk}-{phase_id}-').values_list('required_qty', flat=True))
            arrived = step['entered'] - previous
            if arrived > 0:
                due = _due(after, step, at)
                _create(item, 'phase', f'phase-{item.pk}-{phase_id}-arrival-{step["entered"]}', arrived, due, at, step['phase'], step['owner'], 'demo' if _is_demo(item) else 'recorded')
    if after['terminal'] and not before['terminal']:
        record = item.punctuality_commitments.select_for_update().filter(scope='customer').first()
        if record:
            quantity = min(record.required_qty, item.ordered_qty) - record.completed_qty
            if quantity > 0:
                _append(record, quantity, at, kind='recorded_order_completion')
    for record in item.punctuality_commitments.select_for_update():
        old_due = before['delivery'] if record.scope == 'customer' else before['deadline'] if record.phase_key == before['phase_id'] else None
        new_due = after['delivery'] if record.scope == 'customer' else after['deadline'] if record.phase_key == after['phase_id'] else None
        if old_due and new_due and old_due != new_due:
            record.events = [*record.events, {'kind': 'deadline_changed', 'from': old_due.isoformat(), 'to': new_due.isoformat(), 'original': record.due_date.isoformat(), 'recorded_at': at.isoformat()}]
            record.save(update_fields=['events'])


def track_serializer_change(method):
    @wraps(method)
    def wrapped(self, serializer):
        with transaction.atomic():
            at = timezone.now()
            before = None
            if serializer.instance and serializer.instance.pk:
                item = PurchaseOrderItem.objects.select_for_update().select_related('client', 'current_phase').get(pk=serializer.instance.pk)
                before = snapshot(item)
                enroll(before, at)
                serializer.instance = item
            result = method(self, serializer)
            item = PurchaseOrderItem.objects.select_related('client', 'current_phase').get(pk=serializer.instance.pk)
            capture(before, snapshot(item), at)
            return result
    return wrapped


def track_action_change(method):
    @wraps(method)
    def wrapped(self, request, *args, **kwargs):
        with transaction.atomic():
            at = timezone.now()
            item = self.get_object()
            item = PurchaseOrderItem.objects.select_for_update().select_related('client', 'current_phase').get(pk=item.pk)
            before = snapshot(item)
            enroll(before, at)
            response = method(self, request, *args, **kwargs)
            if response.status_code >= 400:
                transaction.set_rollback(True)
                return response
            item = PurchaseOrderItem.objects.select_related('client', 'current_phase').get(pk=item.pk)
            after = snapshot(item)
            legacy_delta = 0
            if not before['has_routes'] and before['steps']:
                old_phase_id = before['phase_id']
                old_step = before['steps'][old_phase_id]
                if request.data.get('phase_completed_qty') not in (None, ''):
                    legacy_delta = int(request.data['phase_completed_qty']) - old_step['completed']
                else:
                    legacy_delta = int(request.data.get('qty_delta') or 0)
                if old_phase_id not in after['steps'] and legacy_delta:
                    after['steps'][old_phase_id] = {**old_step, 'completed': old_step['completed'] + legacy_delta}
                    if after['phase_id'] in after['steps'] and legacy_delta > 0:
                        after['steps'][after['phase_id']]['entered'] = old_step['completed'] + legacy_delta
            capture(before, after, at)
            next_id = request.data.get('next_phase_id')
            if not before['has_routes'] and legacy_delta > 0 and next_id and before['phase_id'] == after['phase_id']:
                from .models import ProductionPhase
                phase = ProductionPhase.objects.get(pk=next_id)
                if not phase.is_terminal and phase.slug != 'ready-for-delivery':
                    due = timezone.localtime(at).date() + timedelta(days=max(1, phase.default_lead_days))
                    total = sum(item.punctuality_commitments.filter(scope='phase', phase_key=phase.pk).values_list('required_qty', flat=True))
                    _create(item, 'phase', f'phase-{item.pk}-{phase.pk}-legacy-arrival-{total + legacy_delta}', legacy_delta, due, at, phase, str(request.data.get('next_responsible_person') or phase.default_responsible_person), 'demo' if _is_demo(item) else 'recorded')
            return response
    return wrapped


def track_bulk_change(method):
    @wraps(method)
    def wrapped(self, request):
        from rest_framework.exceptions import ValidationError
        ids = request.data.get('ids') or []
        try:
            if not isinstance(ids, list) or any(isinstance(value, bool) for value in ids):
                raise ValueError
            ids = [int(value) for value in ids]
        except (ValueError, TypeError):
            raise ValidationError({'ids': 'Use a list of order IDs.'})
        with transaction.atomic():
            at = timezone.now()
            before = {}
            for item in PurchaseOrderItem.objects.select_for_update().select_related('client', 'current_phase').filter(pk__in=ids):
                before[item.pk] = snapshot(item)
                enroll(before[item.pk], at)
            response = method(self, request)
            if response.status_code >= 400:
                transaction.set_rollback(True)
                return response
            for item in PurchaseOrderItem.objects.select_related('client', 'current_phase').filter(pk__in=before):
                capture(before[item.pk], snapshot(item), at)
            return response
    return wrapped


def summarize(records, start, end, as_of, minimum=5):
    cutoff = min(end, as_of - timedelta(days=1))
    due = [record for record in records if start <= record.due_date <= cutoff]
    def score(group):
        on_time = sum(record.completed_at is not None and timezone.localtime(record.completed_at).date() <= record.due_date for record in group)
        late = len(group) - on_time
        delays = [max(0, ((timezone.localtime(record.completed_at).date() if record.completed_at else as_of) - record.due_date).days) for record in group]
        return {'due': len(group), 'on_time': on_time, 'late': late, 'pending': sum(record.completed_at is None for record in group), 'score': round(on_time / len(group) * 100, 1) if group else None, 'avg_delay': round(sum(delays) / len([delay for delay in delays if delay > 0]), 1) if any(delays) else 0 if group else None}
    def ranking(scope):
        groups = defaultdict(list)
        for record in due:
            if record.scope == ('phase' if scope == 'person' else scope):
                if scope == 'person':
                    name = record.responsible_person.strip()
                    if not name:
                        continue
                    key = name.casefold()
                else:
                    key = record.client_key if scope == 'customer' else record.phase_key
                    name = record.client_name if scope == 'customer' else record.phase_name
                groups[key if key is not None else name].append(record)
        rows = []
        for key, group in groups.items():
            latest = max(group, key=lambda record: record.entered_at)
            rows.append({'key': key, 'name': latest.client_name if scope == 'customer' else latest.responsible_person.strip() if scope == 'person' else latest.phase_name, **score(group)})
        rows.sort(key=lambda row: (row['due'] < minimum, -(row['score'] or 0), row['avg_delay'], -row['due'], row['name']))
        previous = None
        rank = 0
        for index, row in enumerate(rows, 1):
            limited = row['due'] < minimum
            signature = (row['score'], row['avg_delay'])
            if not limited and signature != previous:
                rank = index
                previous = signature
            row['rank'] = None if limited else rank
            row['limited'] = limited
        return rows
    month = start.replace(day=1)
    monthly = []
    while month <= end:
        next_month = (month.replace(day=28) + timedelta(days=4)).replace(day=1)
        selected = [record for record in due if month <= record.due_date < next_month]
        customer = score([record for record in selected if record.scope == 'customer'])
        phase = score([record for record in selected if record.scope == 'phase'])
        person = score([record for record in selected if record.scope == 'phase' and record.responsible_person.strip()])
        monthly.append({'month': month.strftime('%Y-%m'), 'customer': customer['score'], 'phase': phase['score'], 'person': person['score'], 'person_due': person['due'], 'customer_due': customer['due'], 'phase_due': phase['due']})
        month = next_month
    details = []
    for record in sorted(due, key=lambda record: (record.due_date, record.pk), reverse=True)[:100]:
        complete = timezone.localtime(record.completed_at).date() if record.completed_at else None
        details.append({'id': record.pk, 'scope': record.scope, 'po': record.po_number, 'line': record.line_number, 'customer': record.client_name, 'phase': record.phase_name, 'responsible': record.responsible_person, 'due_date': record.due_date.isoformat(), 'required_qty': record.required_qty, 'completed_qty': record.completed_qty, 'completed_date': complete.isoformat() if complete else None, 'status': 'On time' if complete and complete <= record.due_date else 'Completed late' if complete else 'Unfinished overdue', 'delay_days': max(0, ((complete or as_of) - record.due_date).days), 'events': record.events})
    return {'customer': score([record for record in due if record.scope == 'customer']), 'phase': score([record for record in due if record.scope == 'phase']), 'person': score([record for record in due if record.scope == 'phase' and record.responsible_person.strip()]), 'people': ranking('person'), 'customers': ranking('customer'), 'phases': ranking('phase'), 'monthly': monthly, 'records': details, 'record_count': len(due), 'start': start.isoformat(), 'end': end.isoformat(), 'cutoff': cutoff.isoformat(), 'minimum_samples': minimum}
