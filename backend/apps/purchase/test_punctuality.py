from datetime import date, datetime, time, timedelta
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import ClientParty, POPunctualityCommitment, POPhaseRoute, ProductionPhase, PurchaseOrderItem, Vendor
from .punctuality import summarize


def stamp(day):
    return timezone.make_aware(datetime.combine(day, time(12)))


class PunctualityMathTests(SimpleTestCase):
    def record(self, key, due, *, scope='customer', client=1, name='Client A', completed=None, quantity=10, owner=''):
        return SimpleNamespace(pk=key, scope=scope, client_key=client, client_name=name, phase_key=client, phase_name=name,
                               due_date=due, entered_at=stamp(due - timedelta(days=5)), completed_at=stamp(completed) if completed else None,
                               completed_qty=quantity if completed else 5, required_qty=quantity, po_number=f'P{key}', line_number='1', responsible_person=owner, events=[])

    def test_unfinished_overdue_is_in_denominator_and_today_is_not_penalized_early(self):
        due = date(2026, 12, 17)
        rows = [self.record(1, due, completed=due), self.record(2, due, completed=due + timedelta(days=4)), self.record(3, due),
                self.record(4, date(2026, 12, 23)), self.record(5, date(2026, 12, 25))]
        result = summarize(rows, date(2026, 12, 1), date(2026, 12, 31), date(2026, 12, 23))
        self.assertEqual(result['customer']['due'], 3)
        self.assertEqual(result['customer']['score'], 33.3)
        self.assertEqual(result['customer']['pending'], 1)
        self.assertEqual(result['customer']['avg_delay'], 5)

    def test_months_without_due_work_have_gaps_and_due_month_owns_completion(self):
        rows = [self.record(1, date(2026, 10, 29), completed=date(2026, 11, 2))]
        result = summarize(rows, date(2026, 10, 1), date(2026, 12, 31), date(2026, 12, 23))
        self.assertEqual([row['customer'] for row in result['monthly']], [0, None, None])
        self.assertEqual(result['monthly'][0]['customer_due'], 1)

    def test_small_samples_have_no_rank_even_if_their_percentage_is_higher(self):
        due = date(2026, 12, 10)
        rows = [self.record(index, due, completed=due if index < 3 else due + timedelta(days=2)) for index in range(5)]
        rows += [self.record(10, due, client=2, name='Small sample', completed=due)]
        result = summarize(rows, date(2026, 12, 1), due, date(2026, 12, 23), 5)
        self.assertEqual(result['customers'][0]['rank'], 1)
        self.assertEqual(result['customers'][0]['score'], 60)
        self.assertIsNone(result['customers'][1]['rank'])
        self.assertTrue(result['customers'][1]['limited'])

    def test_renaming_a_customer_does_not_split_its_history(self):
        rows = [self.record(1, date(2026, 11, 10), name='Old name', completed=date(2026, 11, 9)),
                self.record(2, date(2026, 12, 10), name='New name', completed=date(2026, 12, 9))]
        result = summarize(rows, date(2026, 11, 1), date(2026, 12, 20), date(2026, 12, 23), 1)
        self.assertEqual(len(result['customers']), 1)
        self.assertEqual(result['customers'][0]['name'], 'New name')
        self.assertEqual(result['customers'][0]['due'], 2)


    def test_people_use_assigned_phase_batches_and_normalize_owner_names(self):
        due = date(2026, 12, 10)
        rows = [self.record(1, due, scope='phase', owner=' Rakesh ', completed=due),
                self.record(2, due, scope='phase', owner='rakesh'),
                self.record(3, due, scope='phase', owner='', completed=due),
                self.record(4, due, owner='Rakesh', completed=due)]
        result = summarize(rows, date(2026, 12, 1), due, date(2026, 12, 23), 1)
        self.assertEqual(result['person']['due'], 2)
        self.assertEqual(result['person']['score'], 50)
        self.assertEqual(result['person']['pending'], 1)
        self.assertEqual(len(result['people']), 1)
        self.assertEqual(result['people'][0]['key'], 'rakesh')
        self.assertEqual(result['monthly'][0]['person_due'], 2)
        self.assertEqual(result['monthly'][0]['person'], 50)
        self.assertEqual(result['phase']['due'], 3)


class PunctualityCaptureTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username='history_admin', password='Test-only-password-123!', role='admin', is_superuser=True, is_staff=True)
        self.api = APIClient()
        self.api.force_authenticate(self.user)
        self.party = ClientParty.objects.create(name='History Client')
        self.first = ProductionPhase.objects.create(name='History CNC', default_lead_days=3)
        self.second = ProductionPhase.objects.create(name='History QC', default_lead_days=4)
        self.today = timezone.localdate()

    def create_order(self):
        response = self.api.post('/api/purchase/items/', {
            'po_number': 'HISTORY-001', 'line_number': '1', 'client': self.party.pk, 'drawing_number': 'H-1', 'item_name': 'Test item',
            'ordered_qty': 100, 'delivery_date': (self.today + timedelta(days=5)).isoformat(), 'current_phase': self.first.pk,
            'responsible_person': 'history_admin', 'route_steps': [
                {'phase': self.first.pk, 'responsible_person': 'history_admin'},
                {'phase': self.second.pk, 'responsible_person': 'history_admin'},
            ],
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        return response.data['id']

    def progress(self, pk, phase, **data):
        return self.api.post(f'/api/purchase/items/{pk}/update_phase_qty/', {'phase_id': phase.pk, **data}, format='json')

    def test_original_customer_and_phase_deadlines_survive_edits(self):
        pk = self.create_order()
        customer = POPunctualityCommitment.objects.get(po_item_id=pk, scope='customer')
        phase = POPunctualityCommitment.objects.get(po_item_id=pk, scope='phase')
        original = (customer.due_date, phase.due_date)
        response = self.api.patch(f'/api/purchase/items/{pk}/', {'delivery_date': (self.today + timedelta(days=20)).isoformat(), 'phase_deadline': (self.today + timedelta(days=10)).isoformat()}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        customer.refresh_from_db(); phase.refresh_from_db()
        self.assertEqual((customer.due_date, phase.due_date), original)
        self.assertEqual(customer.events[-1]['kind'], 'deadline_changed')
        customer.due_date += timedelta(days=1)
        with self.assertRaises(ValidationError):
            customer.save()

    @patch('apps.purchase.views.PurchaseOrderItemViewSet._notify_phase_recipient')
    def test_partial_arrivals_create_separate_batches_and_completion_is_fifo(self, notify):
        pk = self.create_order()
        self.assertEqual(self.progress(pk, self.first, qty_delta=30).status_code, 200)
        tomorrow = timezone.now() + timedelta(days=1)
        with patch('apps.purchase.punctuality.timezone.now', return_value=tomorrow):
            self.assertEqual(self.progress(pk, self.first, qty_delta=20).status_code, 200)
        batches = list(POPunctualityCommitment.objects.filter(po_item_id=pk, phase_key=self.second.pk).order_by('entered_at', 'id'))
        self.assertEqual([row.required_qty for row in batches], [30, 20])
        self.assertEqual((batches[1].due_date - batches[0].due_date).days, 1)
        with patch('apps.purchase.punctuality.timezone.now', return_value=tomorrow + timedelta(days=1)):
            response = self.progress(pk, self.second, qty_delta=40)
        self.assertEqual(response.status_code, 200, response.data)
        for row in batches: row.refresh_from_db()
        self.assertEqual([row.completed_qty for row in batches], [30, 10])
        self.assertIsNotNone(batches[0].completed_at)
        self.assertIsNone(batches[1].completed_at)
        self.assertIsNone(POPunctualityCommitment.objects.get(po_item_id=pk, scope='customer').completed_at)

    def test_invalid_transition_rolls_back_both_quantity_and_history(self):
        pk = self.create_order()
        response = self.progress(pk, self.first, qty_delta=5, next_phase_id=999999, next_responsible_person='history_admin')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(POPhaseRoute.objects.get(po_item_id=pk, phase=self.first).completed_qty, 0)
        record = POPunctualityCommitment.objects.get(po_item_id=pk, scope='phase')
        self.assertEqual(record.completed_qty, 0)
        self.assertEqual(record.events, [])

    @patch('apps.purchase.views.PurchaseOrderItemViewSet._notify_phase_recipient')
    def test_quantity_correction_reopens_completion_and_preserves_audit(self, notify):
        pk = self.create_order()
        self.assertEqual(self.progress(pk, self.first, qty_delta=100).status_code, 200)
        response = self.progress(pk, self.first, phase_completed_qty=60)
        self.assertEqual(response.status_code, 200, response.data)
        record = POPunctualityCommitment.objects.get(po_item_id=pk, phase_key=self.first.pk)
        self.assertEqual(record.completed_qty, 60)
        self.assertIsNone(record.completed_at)
        self.assertEqual(record.events[-1]['quantity'], -40)
        self.assertEqual(record.events[-1]['kind'], 'quantity_correction')

    def test_bulk_mark_delivered_records_customer_completion(self):
        pk = self.create_order()
        terminal = ProductionPhase.objects.get(slug='delivered')
        response = self.api.post('/api/purchase/items/bulk_update/', {'ids': [pk], 'current_phase': terminal.pk}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        record = POPunctualityCommitment.objects.get(po_item_id=pk, scope='customer')
        self.assertEqual(record.completed_qty, 100)
        self.assertIsNotNone(record.completed_at)
        phase = POPunctualityCommitment.objects.get(po_item_id=pk, phase_key=self.first.pk)
        self.assertEqual(phase.completed_qty, 0)

    def test_report_permission_validation_and_entity_filter_do_not_reset_rank(self):
        self.assertEqual(APIClient().get('/api/purchase/items/punctuality/').status_code, 401)
        self.assertEqual(self.api.get('/api/purchase/items/punctuality/', {'minimum': 0}).status_code, 400)
        due = self.today - timedelta(days=2)
        for client in [1, 2]:
            for index in range(5):
                on_time = client == 2 or index < 3
                POPunctualityCommitment.objects.create(key=f'rank-{client}-{index}', scope='customer', source='recorded', client_key=client,
                    client_name=f'Client {client}', po_number=f'R{client}{index}', entered_at=stamp(due - timedelta(days=3)), due_date=due,
                    required_qty=10, completed_qty=10, completed_at=stamp(due if on_time else due + timedelta(days=1)))
        response = self.api.get('/api/purchase/items/punctuality/', {'client': 1, 'scope': 'customer', 'start': due.replace(day=1).isoformat(), 'end': self.today.isoformat()})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['customer']['score'], 60)
        self.assertEqual(next(row for row in response.data['customers'] if row['key'] == 1)['rank'], 2)


    def test_person_selection_preserves_ranks_and_customer_context_limits_cohort(self):
        due = self.today - timedelta(days=2)
        for index, (client, owner, completed) in enumerate([(1, ' Rakesh ', True), (1, 'rakesh', False), (1, 'Other', True), (2, 'Other', False), (1, '', True)]):
            POPunctualityCommitment.objects.create(key=f'person-{index}', scope='phase', source='recorded', client_key=client,
                client_name=f'Client {client}', phase_key=self.first.pk, phase_name=self.first.name, responsible_person=owner,
                po_number=f'PERSON-{index}', entered_at=stamp(due - timedelta(days=3)), due_date=due,
                required_qty=10, completed_qty=10 if completed else 0, completed_at=stamp(due) if completed else None)
        params = {'scope': 'person', 'person': ' RAKESH ', 'context_client': 1, 'minimum': 1,
                  'start': (due - timedelta(days=1)).isoformat(), 'end': self.today.isoformat()}
        response = self.api.get('/api/purchase/items/punctuality/', params)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['person']['score'], 50)
        self.assertEqual(response.data['record_count'], 2)
        self.assertEqual(response.data['monthly'][0]['person_due'], 2)
        people = {row['key']: row for row in response.data['people']}
        self.assertEqual(people['other']['score'], 100)
        self.assertEqual(people['rakesh']['rank'], 2)
        self.assertEqual(len(people), 2)

    @patch('apps.purchase.views.PurchaseOrderItemViewSet._notify_phase_recipient')
    def test_legacy_partial_handover_keeps_source_completion_and_separate_arrivals(self, notify):
        order = PurchaseOrderItem.objects.create(po_number='LEGACY-PARTIAL', client=self.party, drawing_number='L1', item_name='Legacy part', ordered_qty=10,
            current_phase=self.first, delivery_date=self.today + timedelta(days=5), phase_deadline=self.today + timedelta(days=3), responsible_person='history_admin')
        for quantity in [4, 6]:
            response = self.api.post(f'/api/purchase/items/{order.pk}/handover_phase/', {'next_phase_id': self.second.pk, 'next_responsible_person': 'history_admin', 'qty_delta': quantity}, format='json')
            self.assertEqual(response.status_code, 200, response.data)
        source = POPunctualityCommitment.objects.get(po_item=order, phase_key=self.first.pk)
        self.assertEqual(source.completed_qty, 10)
        self.assertIsNotNone(source.completed_at)
        batches = POPunctualityCommitment.objects.filter(po_item=order, phase_key=self.second.pk).order_by('id')
        self.assertEqual(list(batches.values_list('required_qty', flat=True)), [4, 6])

    def test_local_history_is_included_only_on_the_dedicated_development_database(self):
        due = self.today - timedelta(days=2)
        for key, source in [('production-history', 'recorded'), ('local-history-customer-1', 'demo'), ('demo-history-old', 'demo')]:
            POPunctualityCommitment.objects.create(key=key, source=source, scope='customer', client_key=self.party.pk,
                client_name=self.party.name, po_number=key, entered_at=stamp(due - timedelta(days=3)), due_date=due,
                required_qty=10, completed_qty=10, completed_at=stamp(due))
        params = {'source': 'local', 'scope': 'customer', 'start': (due - timedelta(days=1)).isoformat(), 'end': self.today.isoformat()}
        local_settings = SimpleNamespace(DEBUG=True, DATABASES={'default': {'HOST': '127.0.0.1', 'NAME': 'ledger_store_po_local_test', 'PORT': '5432'}})
        with patch('apps.purchase.views.settings', local_settings):
            response = self.api.get('/api/purchase/items/punctuality/', params)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['customer']['due'], 2)
        local_settings.DEBUG = False
        with patch('apps.purchase.views.settings', local_settings):
            response = self.api.get('/api/purchase/items/punctuality/', params)
        self.assertEqual(response.data['customer']['due'], 1)
        local_settings.DEBUG = True
        local_settings.DATABASES['default']['HOST'] = 'production.example.com'
        with patch('apps.purchase.views.settings', local_settings):
            response = self.api.get('/api/purchase/items/punctuality/', params)
        self.assertEqual(response.data['customer']['due'], 1)


    def test_sequential_vendor_steps_keep_separate_punctuality_batches(self):
        vendors = [Vendor.objects.create(name=f'History Vendor {index}') for index in range(2)]
        response = self.api.post('/api/purchase/items/', {
            'po_number': 'SUBSTEP-HISTORY', 'client': self.party.pk, 'drawing_number': 'SUB-1', 'item_name': 'Casting',
            'ordered_qty': 100, 'delivery_date': (self.today + timedelta(days=20)).isoformat(),
            'route_steps': [{'phase': self.first.pk, 'vendors': [vendor.pk for vendor in vendors], 'lead_days': 5, 'responsible_person': self.user.username}],
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        pk = response.data['id']
        first, second = response.data['phase_routes']
        moved = self.api.post(f'/api/purchase/items/{pk}/handover_phase/', {
            'source_route_id': first['id'], 'next_route_id': second['id'], 'next_phase_id': self.first.pk,
            'next_responsible_person': self.user.username, 'qty_delta': 40,
        }, format='json')
        self.assertEqual(moved.status_code, 200, moved.data)
        completed = self.api.post(f'/api/purchase/items/{pk}/update_phase_qty/', {
            'source_route_id': second['id'], 'phase_id': self.first.pk, 'qty_delta': 10,
        }, format='json')
        self.assertEqual(completed.status_code, 200, completed.data)
        first_record = POPunctualityCommitment.objects.get(key=f'phase-{pk}-route-{first["id"]}-baseline')
        second_record = POPunctualityCommitment.objects.get(key=f'phase-{pk}-route-{second["id"]}-arrival-40')
        self.assertEqual(first_record.completed_qty, 40)
        self.assertEqual(second_record.required_qty, 40)
        self.assertEqual(second_record.completed_qty, 10)
        self.assertEqual(second_record.due_date, self.today + timedelta(days=5))

    def test_custom_first_route_duration_including_same_day_is_preserved(self):
        for days in (0, 9):
            response = self.api.post('/api/purchase/items/', {
                'po_number': f'LEAD-{days}', 'client': self.party.pk, 'drawing_number': 'LEAD', 'item_name': 'Casting',
                'ordered_qty': 10, 'delivery_date': (self.today + timedelta(days=20)).isoformat(),
                'route_steps': [{'phase': self.first.pk, 'lead_days': days, 'responsible_person': self.user.username}],
            }, format='json')
            self.assertEqual(response.status_code, 201, response.data)
            self.assertEqual(response.data['phase_deadline'], (self.today + timedelta(days=days)).isoformat())
            self.assertEqual(response.data['phase_timing']['allocated_days'], days)
