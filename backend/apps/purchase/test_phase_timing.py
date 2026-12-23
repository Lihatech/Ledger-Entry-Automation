from datetime import date, datetime, time, timedelta
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from .models import ClientParty, POPhaseRoute, ProductionPhase, PurchaseOrderItem
from .phase_notifications import check_phase_notifications
from .phase_timing import phase_timing


def stamp(day, hour=12):
    return timezone.make_aware(datetime.combine(day, time(hour)))


class PhaseTimingMathTests(SimpleTestCase):
    today = date(2026, 12, 23)

    def item(self, elapsed, allocated, completed=0):
        entered = self.today - timedelta(days=elapsed)
        return SimpleNamespace(pk=None, phase_entered_at=stamp(entered), phase_deadline=entered + timedelta(days=allocated),
            phase_completed_qty=completed, ordered_qty=100, current_phase=SimpleNamespace(is_terminal=False, slug='cnc', name='CNC'))

    def test_percentage_not_absolute_days_controls_warning(self):
        self.assertEqual(phase_timing(self.item(8, 10), self.today)['status'], 'warning')
        self.assertEqual(phase_timing(self.item(2, 4), self.today)['status'], 'normal')
        self.assertEqual(phase_timing(self.item(74, 100), self.today)['status'], 'normal')
        result = phase_timing(self.item(75, 100, 30), self.today)
        self.assertEqual(result['status'], 'warning')
        self.assertEqual(result['time_used_percent'], 75)
        self.assertEqual(result['completion_percent'], 30)

    def test_deadline_day_and_overdue_take_precedence(self):
        self.assertEqual(phase_timing(self.item(4, 4), self.today)['status'], 'today')
        result = phase_timing(self.item(5, 4), self.today)
        self.assertEqual(result['status'], 'overdue')
        self.assertEqual(result['time_used_percent'], 125)
        self.assertEqual(phase_timing(self.item(5, 4, 100), self.today)['status'], 'completed')

    def test_missing_invalid_and_same_day_plans_do_not_guess(self):
        item = self.item(5, 10)
        item.phase_deadline = None
        self.assertEqual(phase_timing(item, self.today)['status'], 'unplanned')
        self.assertEqual(phase_timing(self.item(1, -2), self.today)['status'], 'unplanned')
        result = phase_timing(self.item(0, 0), self.today)
        self.assertEqual(result['status'], 'today')
        self.assertIsNone(result['time_used_percent'])
        self.assertEqual(phase_timing(self.item(1, 0), self.today)['status'], 'overdue')
        self.assertEqual(phase_timing(self.item(-1, 4), self.today)['time_used_percent'], 0)


class PhaseTimingNotificationTests(TestCase):
    def setUp(self):
        self.today = date(2026, 12, 23)
        self.user = get_user_model().objects.create_user(username='timing_owner', first_name='Timing', last_name='Owner')
        self.party = ClientParty.objects.create(name='Timing Customer')
        self.phase = ProductionPhase.objects.create(name='Timing Milling', default_lead_days=3)

    def order(self, number, elapsed=8, allocated=10):
        entered = self.today - timedelta(days=elapsed)
        return PurchaseOrderItem.objects.create(po_number=number, client=self.party, drawing_number=number,
            item_name='Housing', ordered_qty=100, delivery_date=self.today + timedelta(days=20),
            current_phase=self.phase, phase_entered_at=stamp(entered), phase_deadline=entered + timedelta(days=allocated),
            responsible_person='Timing Owner')

    def test_partial_route_completion_does_not_finish_whole_phase(self):
        item = self.order('PARTIAL')
        POPhaseRoute.objects.create(po_item=item, phase=self.phase, sequence=1, completed_qty=40)
        timing = phase_timing(item, self.today)
        self.assertEqual(timing['status'], 'warning')
        self.assertEqual(timing['completion_percent'], 40)

    @patch('apps.purchase.phase_notifications._broadcast')
    def test_warning_due_today_and_daily_summary_are_deduplicated(self, broadcast):
        from apps.document_control.models import DCRNotification
        self.order('NOTICE')
        now = stamp(self.today)
        self.assertEqual(check_phase_notifications(now), 1)
        self.assertEqual(check_phase_notifications(now), 0)
        due = now + timedelta(days=2)
        self.assertEqual(check_phase_notifications(due), 1)
        self.assertEqual(check_phase_notifications(due), 0)
        self.order('OTHER-LATE', elapsed=12, allocated=10)
        self.assertEqual(check_phase_notifications(due + timedelta(days=1)), 1)
        self.assertEqual(check_phase_notifications(due + timedelta(days=1)), 0)
        notice = DCRNotification.objects.order_by('-id').first()
        self.assertIn('2 overdue', notice.title)
        self.assertEqual(check_phase_notifications(due + timedelta(days=2)), 1)
        self.assertEqual(DCRNotification.objects.count(), 4)

    @patch('apps.purchase.phase_notifications._broadcast')
    def test_completed_unplanned_and_unmatched_owners_do_not_alert(self, broadcast):
        done = self.order('DONE')
        done.phase_completed_qty = 100
        done.save()
        unplanned = self.order('NO-PLAN')
        unplanned.phase_deadline = None
        unplanned.save()
        unmatched = self.order('NO-OWNER')
        unmatched.responsible_person = 'Someone Else'
        unmatched.save()
        self.assertEqual(check_phase_notifications(stamp(self.today)), 0)
