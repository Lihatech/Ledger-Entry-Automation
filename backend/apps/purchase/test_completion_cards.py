from datetime import date, timedelta
from types import SimpleNamespace

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .completion_cards import completion_cards
from .models import ClientParty, ProductionPhase, PurchaseOrderItem, POPhaseRoute


class CompletionCardsTests(TestCase):
    def setUp(self):
        self.today = timezone.localdate()
        self.client_party = ClientParty.objects.create(name='Card customer')
        self.active = ProductionPhase.objects.create(name='Card CNC')
        self.delivered = ProductionPhase.objects.create(name='Card Delivered', is_terminal=True)
        self.api = APIClient()
        self.api.force_authenticate(get_user_model().objects.create_user(username='cards_admin', role='admin', is_superuser=True))

    def item(self, po, complete=False, offset=-2, **kwargs):
        return PurchaseOrderItem.objects.create(po_number=po, client=self.client_party,
            current_phase=self.delivered if complete else self.active, delivery_date=self.today + timedelta(days=offset),
            drawing_number='CARD-' + po, item_name='Housing', responsible_person='Rakesh', **kwargs)

    def report(self, matched=None, original=None):
        orders = list(PurchaseOrderItem.objects.select_related('client', 'current_phase', 'vendor').prefetch_related('phase_routes__phase', 'phase_routes__vendor', 'phase_routes__vendors'))
        return completion_cards(orders, matched if matched is not None else {item.pk for item in orders}, self.today, original)

    def test_due_cohort_includes_today_and_late_completions_excludes_future(self):
        self.item('COMPLETE', True)
        self.item('PENDING', offset=0)
        self.item('EARLY-COMPLETE', True, offset=4)
        self.item('FUTURE', offset=8)
        customer = self.report()['customers'][0]
        self.assertEqual((customer['due_pos'], customer['completed_due_pos'], customer['pending_due_pos'], customer['score']), (2, 1, 1, 50))
        self.assertEqual(customer['future_pos'], 2)

    def test_whole_po_counts_once_and_search_cannot_hide_pending_line(self):
        first = self.item('MULTI', True, line_number='1')
        self.item('MULTI', line_number='2')
        result = self.report({first.pk})
        self.assertEqual(len(result['items']), 2)
        self.assertEqual(result['customers'][0]['total_pos'], 1)
        self.assertEqual(result['customers'][0]['score'], 0)

    def test_latest_line_original_deadline_defines_whole_po_due(self):
        first = self.item('MULTI', True, line_number='1')
        second = self.item('MULTI', True, offset=3, line_number='2')
        self.assertIsNone(self.report()['customers'][0]['score'])
        result = self.report(original={second.pk: self.today - timedelta(days=1)})
        self.assertEqual(result['customers'][0]['score'], 100)
        self.assertEqual(result['items'][0]['po_due_date'], self.today.isoformat() if first.delivery_date == self.today else (self.today - timedelta(days=1)).isoformat())

    def test_person_route_assignments_deduplicate_a_po_across_lines(self):
        first = self.item('MULTI', True, line_number='1')
        second = self.item('MULTI', True, line_number='2')
        for item in (first, second):
            POPhaseRoute.objects.create(po_item=item, phase=self.active, sequence=1, responsible_person=' RAKESH ')
            POPhaseRoute.objects.create(po_item=item, phase=self.active, sequence=2, responsible_person='Priya')
        result = self.report()
        self.assertEqual(len(result['people']), 2)
        self.assertTrue(all(person['due_pos'] == 1 and person['score'] == 100 for person in result['people']))

    def test_same_po_different_customers_stays_separate(self):
        self.item('SAME', True)
        other = self.item('SAME')
        other.client = ClientParty.objects.create(name='Second customer')
        other.save()
        self.assertEqual(len(self.report()['customers']), 2)
        self.assertEqual(self.report()['people'][0]['score'], 50)

    def test_endpoint_auth_and_lookup_preserve_whole_po(self):
        first = self.item('CARD-PO', True, line_number='1')
        second = self.item('CARD-PO', line_number='2')
        second.drawing_number = 'OTHER-DRAWING'
        second.save()
        self.assertEqual(APIClient().get('/api/purchase/items/completion_cards/').status_code, 401)
        response = self.api.get('/api/purchase/items/completion_cards/', {'lookup': first.drawing_number})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(len(response.data['items']), 2)
        self.assertEqual(response.data['customers'][0]['score'], 0)
        self.assertEqual(self.api.get('/api/purchase/items/completion_cards/', {'lookup': 'absent-value'}).data['customers'], [])

    def test_date_range_is_inclusive_filters_entries_and_scores_and_validates(self):
        self.item('BEFORE', True, offset=-6)
        self.item('START', True, offset=-5)
        self.item('END', offset=-2)
        self.item('AFTER', offset=-1)
        params = {'start': (self.today - timedelta(days=5)).isoformat(), 'end': (self.today - timedelta(days=2)).isoformat()}
        result = self.api.get('/api/purchase/items/completion_cards/', params)
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual({row['po_number'] for row in result.data['items']}, {'START', 'END'})
        self.assertEqual(result.data['customers'][0]['score'], 50)
        self.assertEqual(result.data['people'][0]['score'], 50)
        self.assertEqual(result.data['start'], params['start'])
        for invalid in [{'start': 'bad-date'}, {'end': '2026-02-30'}, {'start': '2027-01-01', 'end': '2026-01-01'}]:
            self.assertEqual(self.api.get('/api/purchase/items/completion_cards/', invalid).status_code, 400)

    def test_future_range_shows_upcoming_with_no_due_score(self):
        self.item('FUTURE', True, offset=5)
        params = {'start': (self.today + timedelta(days=1)).isoformat()}
        result = self.api.get('/api/purchase/items/completion_cards/', params)
        self.assertEqual(result.status_code, 200, result.data)
        row = result.data['customers'][0]
        self.assertEqual((row['total_pos'], row['future_pos'], row['due_pos']), (1, 1, 0))
        self.assertIsNone(row['score'])

    def test_attention_counts_pending_whole_pos_only_for_customer_and_person(self):
        self.item('OVERDUE', line_number='1')
        self.item('OVERDUE', line_number='2')
        self.item('TODAY', offset=0)
        self.item('COMPLETE', True)
        self.item('FUTURE', offset=5)
        result = self.report()
        for row in [result['customers'][0], result['people'][0]]:
            self.assertEqual(row['overdue_pending_pos'], 1)
            self.assertEqual(row['due_today_pending_pos'], 1)
            self.assertEqual(row['pending_due_pos'], 2)

    def test_po_list_reuses_prefetched_route_and_vendor_data(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        from .models import Vendor
        vendor = Vendor.objects.create(name='Route vendor')
        for index in range(12):
            item = self.item(f'PERFORMANCE-{index}')
            for sequence in (1, 2, 3):
                route = POPhaseRoute.objects.create(po_item=item, phase=self.active,
                    sequence=sequence, sub_sequence=sequence, responsible_person='Rakesh', vendor=vendor)
                route.vendors.add(vendor)
        with CaptureQueriesContext(connection) as queries:
            response = self.api.get('/api/purchase/items/')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(len(response.data), 12)
        self.assertEqual(response.data[0]['vendor_name'], vendor.name)
        self.assertEqual(len(response.data[0]['phase_routes']), 3)
        self.assertLessEqual(len(queries), 12, '\n'.join(query['sql'] for query in queries))
