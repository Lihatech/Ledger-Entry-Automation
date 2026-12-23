from datetime import date, datetime, time, timedelta
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import POPunctualityCommitment
from .performance import completed_performance


def stamp(value):
    return timezone.make_aware(datetime.combine(value, time(12)))


class CompletedPerformanceTests(SimpleTestCase):
    start = date(2026, 12, 1)
    end = date(2026, 12, 31)
    today = date(2026, 12, 23)

    def record(self, pk, **fields):
        values = dict(pk=pk, key=f'entry-{pk}', source='recorded', scope='customer', client_key=1, client_name='Customer A',
            po_number='PO-A', line_number=str(pk), drawing_number=f'DRW-{pk}', responsible_person='Rakesh',
            po_item_id=None, po_item=None, required_qty=10, completed_qty=10, entered_at=stamp(date(2026, 12, 10)),
            due_date=date(2026, 12, 20), completed_at=stamp(date(2026, 12, 20)), phase_key=1, phase_name='CNC')
        values.update(fields)
        return SimpleNamespace(**values)

    def report(self, rows, orders=None, **kwargs):
        return completed_performance(rows, orders or [], self.start, self.end, self.today, minimum=1, **kwargs)

    def test_whole_po_is_one_vote_and_one_late_line_makes_the_po_late(self):
        rows = [self.record(1), self.record(2, completed_at=stamp(date(2026, 12, 21))),
                self.record(3, po_number='PO-B'), self.record(4, po_number='PENDING', completed_at=None, completed_qty=5)]
        result = self.report(rows)
        self.assertEqual(result['customer']['completed_pos'], 2)
        self.assertEqual(result['customer']['score'], 50)
        self.assertEqual(result['customer']['late_pos'], 1)
        self.assertEqual(result['customer']['avg_delay'], 1)
        self.assertEqual(next(row for row in result['completed_pos'] if row['po'] == 'PO-A')['lines'], 2)

    def test_same_po_number_for_different_customers_is_not_combined(self):
        result = self.report([self.record(1), self.record(2, client_key=2, client_name='Customer B')])
        self.assertEqual(result['customer']['completed_pos'], 2)
        self.assertEqual(len(result['customers']), 2)

    def test_pending_live_lines_or_missing_line_history_prevent_whole_po_completion(self):
        route_manager = SimpleNamespace(all=lambda: [])
        common = dict(client_id=1, po_number='PO-A', drawing_number='DRW', item_name='Part',
            client=SimpleNamespace(name='Customer A'), responsible_person='Rakesh', phase_routes=route_manager)
        first = SimpleNamespace(pk=1, current_phase=SimpleNamespace(is_terminal=True), **common)
        second = SimpleNamespace(pk=2, current_phase=SimpleNamespace(is_terminal=False), **common)
        record = self.record(1, po_item_id=1)
        self.assertEqual(self.report([record], [first, second])['customer']['completed_pos'], 0)
        second.current_phase.is_terminal = True
        result = self.report([record], [first, second])
        self.assertEqual(result['customer']['completed_pos'], 0)
        self.assertEqual(result['coverage']['untracked_completed_pos'], 1)

    def test_completion_month_owns_early_delivery_and_future_completion_is_excluded(self):
        rows = [self.record(1, due_date=date(2027, 1, 3)), self.record(2, po_number='FUTURE', completed_at=stamp(date(2026, 12, 25)))]
        result = self.report(rows)
        self.assertEqual(result['customer']['completed_pos'], 1)
        self.assertEqual(result['monthly'][0]['score'], 100)

    def test_actual_phase_turnaround_uses_completed_batches_and_same_comparison_cohort(self):
        rows = [self.record(1, scope='phase', due_date=date(2026, 12, 14), completed_at=stamp(date(2026, 12, 16))),
                self.record(2, scope='phase', due_date=date(2026, 12, 16), completed_at=stamp(date(2026, 12, 18))),
                self.record(3, scope='phase', completed_at=None, completed_qty=5)]
        phase = self.report(rows)['phases'][0]
        self.assertEqual(phase['batches'], 2)
        self.assertEqual(phase['planned_days'], 5)
        self.assertEqual(phase['actual_days'], 7)
        self.assertEqual(phase['variance_days'], 2)
        self.assertEqual(phase['variance_percent'], 40)

    def test_same_day_phase_plans_and_unknown_legacy_starts_are_not_misreported(self):
        rows = [self.record(1, scope='phase', due_date=date(2026, 12, 10), completed_at=stamp(date(2026, 12, 10))),
                self.record(2, scope='phase', key='phase-2-baseline')]
        result = self.report(rows)
        self.assertEqual(result['phases'][0]['batches'], 1)
        self.assertEqual(result['phases'][0]['actual_days'], 0)
        self.assertIsNone(result['phases'][0]['variance_percent'])
        self.assertEqual(result['coverage']['unknown_phase_starts'], 1)


class PerformanceEndpointTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(get_user_model().objects.create_user(username='performance_admin', role='admin', is_superuser=True))

    def test_permissions_validation_and_local_fixture_isolation(self):
        self.assertEqual(APIClient().get('/api/purchase/items/performance/').status_code, 401)
        self.assertEqual(self.api.get('/api/purchase/items/performance/', {'minimum': 0}).status_code, 400)
        self.assertEqual(self.api.get('/api/purchase/items/performance/', {'client': 'invalid'}).status_code, 400)
        today = timezone.localdate()
        due = today - timedelta(days=2)
        for key, source in [('real-performance', 'recorded'), ('local-history-performance', 'demo')]:
            POPunctualityCommitment.objects.create(key=key, scope='customer', source=source, client_key=1,
                client_name='Customer', po_number=key, entered_at=stamp(due - timedelta(days=4)), due_date=due,
                required_qty=10, completed_qty=10, completed_at=stamp(due))
        config = SimpleNamespace(DEBUG=True, DATABASES={'default': {'HOST': 'localhost', 'NAME': 'ledger_store_po_local_test', 'PORT': '5432'}})
        with patch('apps.purchase.views.settings', config):
            response = self.api.get('/api/purchase/items/performance/')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['customer']['completed_pos'], 2)
        config.DEBUG = False
        with patch('apps.purchase.views.settings', config):
            response = self.api.get('/api/purchase/items/performance/')
        self.assertEqual(response.data['customer']['completed_pos'], 1)
