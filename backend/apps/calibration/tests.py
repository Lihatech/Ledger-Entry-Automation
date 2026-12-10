from datetime import date, timedelta
from io import StringIO
import re
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core import signing
from django.core.management import call_command
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.document_control.models import DCRNotification

from .models import CalibrationEmailLog, CalibrationEquipment, CalibrationPlanEntry, CalibrationRecord
from .notification_service import check_calibration_email_notifications
from .serializers import CalibrationEquipmentSerializer


class CalibrationDemoDataTests(TestCase):
    @patch(
        'apps.calibration.management.commands.seed_calibration_demo.timezone.localdate',
        return_value=date(2026, 9, 3),
    )
    def test_demo_seed_is_complete_and_idempotent(self, _localdate):
        output = StringIO()
        call_command('seed_calibration_demo', stdout=output)
        call_command('seed_calibration_demo', stdout=output)

        demo = CalibrationEquipment.objects.filter(equipment_id__startswith='CAL-')
        self.assertEqual(demo.count(), 36)
        self.assertEqual(demo.filter(is_failed=True).count(), 2)
        self.assertEqual(demo.filter(state='repair').count(), 1)
        self.assertEqual(demo.filter(state='scrapped').count(), 1)
        self.assertEqual(CalibrationPlanEntry.objects.filter(
            equipment__in=demo, planned_date__year=2025,
        ).count(), 36)
        self.assertEqual(CalibrationPlanEntry.objects.filter(
            equipment__in=demo, planned_date__year=2026,
        ).count(), 36)
        self.assertEqual(CalibrationRecord.objects.filter(
            equipment__in=demo, calibration_date__year=2025, result='accepted',
        ).count(), 36)
        self.assertEqual(CalibrationRecord.objects.filter(
            equipment__in=demo, calibration_date__year=2026, result='accepted',
        ).count(), 24)
        self.assertEqual(CalibrationRecord.objects.filter(
            equipment__in=demo, calibration_date__year=2026, result='rejected',
        ).count(), 2)
        workflow = CalibrationEquipment.objects.filter(equipment_id__startswith='DEMO-')
        self.assertEqual(workflow.count(), 8)
        self.assertEqual(workflow.filter(state='active').count(), 7)
        self.assertEqual(workflow.filter(state='rejected').count(), 1)
        self.assertEqual(workflow.filter(state='repair').count(), 0)
        self.assertEqual(workflow.filter(state='scrapped').count(), 0)
        self.assertEqual(CalibrationRecord.objects.filter(
            equipment__in=workflow, result='rejected',
        ).count(), 1)


class CalibrationEmailNotificationTests(TestCase):
    def setUp(self):
        self.admin = get_user_model().objects.create_user(
            username='email-admin', email='admin@example.com', password='password',
            role='admin', employee_id='EMP-EMAIL-ADMIN',
        )
        self.calibrator = get_user_model().objects.create_user(
            username='email-calibrator', email='calibrator@example.com', password='password',
            role='calibrator', employee_id='EMP-EMAIL-CALIBRATOR',
        )

    @patch('apps.calibration.notification_service.send_mail')
    def test_monthly_due_list_is_sent_once_from_the_25th(self, send_mail):
        CalibrationEquipment.objects.create(**equipment_data(
            equipment_id='EQ-MONTHLY', serial_number='SN-MONTHLY',
            next_calibration_date=date(2026, 10, 10),
        ))

        check_calibration_email_notifications(date(2026, 9, 25))
        check_calibration_email_notifications(date(2026, 9, 25))

        self.assertEqual(send_mail.call_count, 1)
        self.assertEqual(send_mail.call_args.args[3], [self.calibrator.email])
        self.assertIn('EQ-MONTHLY', send_mail.call_args.args[1])
        self.assertNotIn('CURRENT MONTH ALERTS', send_mail.call_args.args[1])
        self.assertEqual(CalibrationEmailLog.objects.count(), 2)
        notification = DCRNotification.objects.get(recipient=self.calibrator)
        self.assertEqual(notification.title, 'Calibration plan ready for October 2026')
        self.assertEqual(notification.action_url, '/calibration/plan?year=2026')
        self.assertFalse(notification.is_read)

    @patch('apps.calibration.notification_service.send_mail')
    def test_alerts_are_sent_to_admins_and_calibrators(self, send_mail):
        CalibrationEquipment.objects.create(**equipment_data(
            equipment_id='EQ-DUE-SOON', serial_number='SN-DUE-SOON',
            next_calibration_date=date(2026, 8, 30),
        ))
        CalibrationEquipment.objects.create(**equipment_data(
            equipment_id='EQ-REPAIR', serial_number='SN-REPAIR',
            next_calibration_date=date(2026, 12, 30),
            state=CalibrationEquipment.State.REPAIR,
        ))

        check_calibration_email_notifications(date(2026, 8, 24))
        self.assertEqual(send_mail.call_count, 1)
        self.assertEqual(send_mail.call_args.args[3], [self.admin.email, self.calibrator.email])
        self.assertIn('EQ-DUE-SOON', send_mail.call_args.args[1])
        self.assertIn('EQ-REPAIR', send_mail.call_args.args[1])
        notifications = DCRNotification.objects.filter(action_url='/calibration')
        self.assertEqual(notifications.count(), 2)
        self.assertSetEqual(
            set(notifications.values_list('recipient_id', flat=True)),
            {self.admin.id, self.calibrator.id},
        )

    @patch('apps.calibration.notification_service.send_mail')
    def test_bell_retry_does_not_resend_successful_email(self, send_mail):
        CalibrationEquipment.objects.create(**equipment_data(
            equipment_id='EQ-BELL-RETRY', serial_number='SN-BELL-RETRY',
            next_calibration_date=date(2026, 8, 30),
        ))
        real_bulk_create = DCRNotification.objects.bulk_create
        attempts = 0

        def fail_once(*args, **kwargs):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise RuntimeError('bell delivery failed')
            return real_bulk_create(*args, **kwargs)

        with patch(
            'apps.calibration.notification_service.DCRNotification.objects.bulk_create',
        ) as bulk_create:
            bulk_create.side_effect = fail_once

            with self.assertRaises(RuntimeError):
                check_calibration_email_notifications(date(2026, 8, 24))
            check_calibration_email_notifications(date(2026, 8, 24))

        self.assertEqual(send_mail.call_count, 1)
        self.assertEqual(bulk_create.call_count, 2)
        self.assertEqual(DCRNotification.objects.filter(action_url='/calibration').count(), 2)

def equipment_data(**overrides):
    data = {
        'equipment_id': 'EQ-001',
        'equipment_name': 'Digital Vernier Caliper',
        'equipment_type': 'Dimensional',
        'serial_number': 'SN-001',
        'department': 'Quality',
        'location': 'Lab 1',
        'calibration_frequency_days': 365,
        'last_calibration_date': date(2026, 1, 1),
        'next_calibration_date': date(2027, 1, 1),
        'remarks': '',
    }
    data.update(overrides)
    return data


class CalibrationEquipmentStatusTests(TestCase):
    def test_status_boundaries_and_lifecycle_override(self):
        today = date(2026, 8, 27)
        equipment = CalibrationEquipment(**equipment_data(next_calibration_date=today + timedelta(days=31)))

        with patch('apps.calibration.models.timezone.localdate', return_value=today):
            self.assertEqual(equipment.calibration_status, 'Valid')
            equipment.next_calibration_date = today + timedelta(days=30)
            self.assertEqual(equipment.calibration_status, 'Due Soon')
            equipment.next_calibration_date = today
            self.assertEqual(equipment.calibration_status, 'Due Today')
            equipment.next_calibration_date = today - timedelta(days=1)
            self.assertEqual(equipment.calibration_status, 'Overdue')
            equipment.state = CalibrationEquipment.State.REJECTED
            self.assertEqual(equipment.calibration_status, 'Rejected')
            self.assertIsNone(equipment.days_remaining)

    def test_next_calibration_is_calculated_from_last_date_and_frequency(self):
        serializer = CalibrationEquipmentSerializer(data=equipment_data(
            next_calibration_date=date(2026, 1, 1),
        ))
        self.assertTrue(serializer.is_valid(), serializer.errors)
        self.assertEqual(serializer.validated_data['next_calibration_date'], date(2027, 1, 1))

    def test_frequency_must_be_at_least_one_day(self):
        serializer = CalibrationEquipmentSerializer(data=equipment_data(
            calibration_frequency_days=0,
        ))
        self.assertFalse(serializer.is_valid())
        self.assertIn('calibration_frequency_days', serializer.errors)

    def test_future_last_calibration_date_is_rejected(self):
        serializer = CalibrationEquipmentSerializer(data=equipment_data(
            last_calibration_date=timezone.localdate() + timedelta(days=1),
        ))
        self.assertFalse(serializer.is_valid())
        self.assertIn('last_calibration_date', serializer.errors)

    def test_frequency_that_overflows_supported_dates_is_rejected(self):
        serializer = CalibrationEquipmentSerializer(data=equipment_data(
            calibration_frequency_days=2147483647,
        ))
        self.assertFalse(serializer.is_valid())
        self.assertIn('calibration_frequency_days', serializer.errors)

    def test_equipment_id_must_be_unique_case_insensitively(self):
        CalibrationEquipment.objects.create(**equipment_data())
        serializer = CalibrationEquipmentSerializer(data=equipment_data(
            equipment_id=' eq-001 ',
            serial_number=None,
        ))

        self.assertFalse(serializer.is_valid())
        self.assertIn('equipment_id', serializer.errors)

    def test_registry_hides_legacy_fields_and_allows_optional_assignment(self):
        serializer = CalibrationEquipmentSerializer(data=equipment_data(
            serial_number=None,
            department='',
            location='',
        ))
        self.assertTrue(serializer.is_valid(), serializer.errors)
        equipment = serializer.save()
        self.assertNotIn('serial_number', serializer.data)
        self.assertNotIn('acceptable_error', serializer.data)
        self.assertEqual(equipment.history_card_number, 'HC-EQ-001')
        self.assertEqual(equipment.department, '')
        self.assertEqual(equipment.location, '')


class CalibrationEquipmentApiTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.user = user_model.objects.create_user(
            username='calibration-tester',
            password='test-password',
            email='calibration@example.com',
            employee_id='CAL-TEST-1',
            role=user_model.Role.CALIBRATOR,
        )
        self.client.force_authenticate(self.user)
        self.equipment = CalibrationEquipment.objects.create(**equipment_data())

    def test_remove_preserves_history_and_restore_recovers_schedule(self):
        plan = CalibrationPlanEntry.objects.create(equipment=self.equipment, planned_date=self.equipment.next_calibration_date)
        record = CalibrationRecord.objects.create(
            equipment=self.equipment, planned_date=self.equipment.last_calibration_date,
            calibration_date=self.equipment.last_calibration_date, result='accepted',
            report_file=b'%PDF-1.4 test certificate', report_file_name='certificate.pdf',
        )
        detail = reverse('calibration-equipment-detail', args=[self.equipment.pk])
        for _ in range(2):
            self.assertEqual(self.client.delete(detail).status_code, 204)
        self.equipment.refresh_from_db()
        self.assertIsNotNone(self.equipment.archived_at)
        self.assertEqual(self.equipment.calibration_status, 'Removed')
        self.assertEqual(self.client.get(reverse('calibration-equipment-list')).data, [])
        self.assertEqual(self.client.get(reverse('calibration-summary')).data['total_equipment'], 0)
        removed = self.client.get(reverse('calibration-equipment-list'), {'archived': 'true'})
        self.assertEqual(removed.data[0]['id'], self.equipment.pk)
        self.assertEqual(self.client.get(reverse('calibration-equipment-history', args=[self.equipment.pk])).status_code, 200)
        record.refresh_from_db()
        self.assertEqual(bytes(record.report_file), b'%PDF-1.4 test certificate')
        self.assertTrue(CalibrationPlanEntry.objects.filter(pk=plan.pk).exists())
        restored = self.client.post(reverse('calibration-equipment-restore', args=[self.equipment.pk]))
        self.assertEqual(restored.status_code, 200)
        self.assertIsNone(restored.data['archived_at'])
        self.assertEqual(self.client.get(reverse('calibration-summary')).data['total_equipment'], 1)

    def test_removed_equipment_cannot_be_edited_calibrated_or_scheduled(self):
        self.client.delete(reverse('calibration-equipment-detail', args=[self.equipment.pk]))
        response = self.client.patch(reverse('calibration-equipment-detail', args=[self.equipment.pk]), {'equipment_name': 'Changed'})
        self.assertEqual(response.status_code, 400)
        response = self.client.post(reverse('calibration-equipment-record-result', args=[self.equipment.pk]), {})
        self.assertEqual(response.status_code, 404)
        response = self.client.post(reverse('calibration-plan'), {'equipment': self.equipment.pk, 'planned_date': '2027-01-01'})
        self.assertEqual(response.status_code, 404)

    def test_remove_and_restore_require_manage_permission(self):
        self.user.role = 'operator'
        self.user.save(update_fields=['role'])
        detail = reverse('calibration-equipment-detail', args=[self.equipment.pk])
        self.assertEqual(self.client.delete(detail).status_code, 403)
        self.assertEqual(self.client.post(reverse('calibration-equipment-restore', args=[self.equipment.pk])).status_code, 403)
        self.equipment.refresh_from_db()
        self.assertIsNone(self.equipment.archived_at)

    def test_removed_equipment_excluded_from_alerts_and_uncompleted_plan(self):
        from .notification_service import _calibration_alerts, _next_month_equipment
        from .views import _calibration_plan_rows
        today = timezone.localdate()
        self.equipment.next_calibration_date = today
        self.equipment.save(update_fields=['next_calibration_date'])
        CalibrationPlanEntry.objects.create(equipment=self.equipment, planned_date=today)
        self.assertIn(self.equipment, _calibration_alerts(today))
        self.client.delete(reverse('calibration-equipment-detail', args=[self.equipment.pk]))
        self.assertNotIn(self.equipment, _calibration_alerts(today))
        self.assertEqual(_calibration_plan_rows(today.year), [])
        self.equipment.next_calibration_date = today.replace(day=1) + timedelta(days=32)
        self.equipment.save(update_fields=['next_calibration_date'])
        self.assertNotIn(self.equipment, _next_month_equipment(today)[1])

    def test_rejected_equipment_can_be_sent_for_repair(self):
        response = self.client.post(
            reverse('calibration-equipment-record-result', args=[self.equipment.pk]),
            {
                'result': 'rejected',
                'calibration_date': '2026-08-27',
                'remarks': 'Damaged measuring jaw',
                'calibration_agency': 'ABC Labs',
                'certificate_number': 'REJ-101',
                'report_file': SimpleUploadedFile(
                    'rejection-evidence.pdf', b'%PDF-1.4 rejection evidence', content_type='application/pdf'
                ),
            },
            format='multipart',
        )

        self.assertEqual(response.status_code, 200)
        self.equipment.refresh_from_db()
        self.assertTrue(self.equipment.is_failed)
        self.assertEqual(self.equipment.state, CalibrationEquipment.State.REJECTED)
        self.assertEqual(self.equipment.failure_remark, 'Damaged measuring jaw')
        self.assertTrue(CalibrationEquipment.objects.filter(pk=self.equipment.pk).exists())
        record = CalibrationRecord.objects.get(equipment=self.equipment)
        self.assertEqual(record.result, CalibrationRecord.Result.REJECTED)
        self.assertEqual(record.planned_date, date(2027, 1, 1))
        self.assertEqual(record.calibration_agency, 'ABC Labs')
        self.assertEqual(record.recorded_by, self.user)

        disposition = self.client.post(
            reverse('calibration-equipment-disposition', args=[self.equipment.pk]),
            {'disposition': 'repair'},
            format='json',
        )
        self.assertEqual(disposition.status_code, 200)
        self.equipment.refresh_from_db()
        record.refresh_from_db()
        self.assertEqual(self.equipment.state, CalibrationEquipment.State.REPAIR)
        self.assertEqual(record.disposition, CalibrationRecord.Disposition.REPAIR)

    def test_registering_equipment_creates_its_initial_plan(self):
        response = self.client.post(
            reverse('calibration-equipment-list'),
            equipment_data(
                equipment_id='EQ-AUTO-PLAN',
                serial_number=None,
            ),
            format='json',
        )

        self.assertEqual(response.status_code, 201)
        equipment = CalibrationEquipment.objects.get(equipment_id='EQ-AUTO-PLAN')
        self.assertTrue(CalibrationPlanEntry.objects.filter(
            equipment=equipment,
            planned_date=date(2027, 1, 1),
        ).exists())

    def test_plan_read_does_not_create_missing_entries(self):
        response = self.client.get(reverse('calibration-plan'), {'year': 2027})

        self.assertEqual(response.status_code, 200)
        self.assertFalse(CalibrationPlanEntry.objects.filter(
            equipment=self.equipment,
            planned_date=date(2027, 1, 1),
        ).exists())
        self.assertEqual(response.data['rows'], [])

    def test_plan_matches_results_by_scheduled_date(self):
        january = CalibrationPlanEntry.objects.create(
            equipment=self.equipment, planned_date=date(2027, 1, 1),
        )
        september = CalibrationPlanEntry.objects.create(
            equipment=self.equipment, planned_date=date(2027, 9, 1),
        )
        CalibrationRecord.objects.create(
            equipment=self.equipment,
            planned_date=september.planned_date,
            calibration_date=date(2027, 9, 1),
            result=CalibrationRecord.Result.ACCEPTED,
        )

        response = self.client.get(reverse('calibration-plan'), {'year': 2027})

        self.assertEqual(response.status_code, 200)
        rows = {row['id']: row for row in response.data['rows']}
        self.assertIsNone(rows[january.pk]['actual_date'])
        self.assertEqual(rows[september.pk]['actual_date'], date(2027, 9, 1))

    def test_editing_equipment_keeps_history_card_stable(self):
        original = self.equipment.history_card_number
        response = self.client.patch(
            reverse('calibration-equipment-detail', args=[self.equipment.pk]),
            {'equipment_id': 'EQ-001-RENAMED', 'history_card_number': 'MANUAL-CARD'},
            format='json',
        )

        self.assertEqual(response.status_code, 200)
        self.equipment.refresh_from_db()
        self.assertEqual(self.equipment.history_card_number, original)

    def test_accepting_repaired_equipment_schedules_next_calibration(self):
        self.equipment.is_failed = True
        self.equipment.state = CalibrationEquipment.State.REPAIR
        self.equipment.failed_date = date(2026, 8, 20)
        self.equipment.failure_remark = 'Temporary failure'
        self.equipment.calibration_frequency_days = 30
        self.equipment.save()
        old_plan = CalibrationPlanEntry.objects.create(
            equipment=self.equipment,
            planned_date=self.equipment.next_calibration_date,
        )

        response = self.client.post(
            reverse('calibration-equipment-record-result', args=[self.equipment.pk]),
            {
                'result': 'accepted',
                'calibration_date': '2026-08-27',
                'calibration_agency': 'ABC Labs',
                'certificate_number': 'CERT-101',
                'report_file': SimpleUploadedFile(
                    'calibration-report.pdf', b'%PDF-1.4 test report', content_type='application/pdf'
                ),
            },
            format='multipart',
        )

        self.assertEqual(response.status_code, 200)
        self.equipment.refresh_from_db()
        self.assertFalse(self.equipment.is_failed)
        self.assertEqual(self.equipment.state, CalibrationEquipment.State.ACTIVE)
        self.assertEqual(self.equipment.last_calibration_date, date(2026, 8, 27))
        self.assertEqual(self.equipment.next_calibration_date, date(2026, 9, 26))
        self.assertIsNone(self.equipment.failed_date)
        self.assertEqual(self.equipment.failure_remark, '')
        record = CalibrationRecord.objects.get(equipment=self.equipment)
        self.assertEqual(record.result, CalibrationRecord.Result.ACCEPTED)
        self.assertEqual(record.next_due_date, date(2026, 9, 26))
        self.assertEqual(record.certificate_number, 'CERT-101')
        self.assertEqual(record.report_file_name, 'calibration-report.pdf')
        self.assertEqual(bytes(record.report_file), b'%PDF-1.4 test report')
        self.assertTrue(CalibrationPlanEntry.objects.filter(
            equipment=self.equipment,
            planned_date=date(2026, 9, 26),
        ).exists())
        self.assertFalse(CalibrationPlanEntry.objects.filter(pk=old_plan.pk).exists())

        preview = self.client.get(reverse('calibration-report-download', args=[record.pk]))
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.content, b'%PDF-1.4 test report')
        self.assertIn('inline;', preview['Content-Disposition'])

        download = self.client.get(
            reverse('calibration-report-download', args=[record.pk]),
            {'download': '1'},
        )
        self.assertEqual(download.status_code, 200)
        self.assertIn('attachment;', download['Content-Disposition'])

        self.client.force_authenticate(None)
        signed_preview = self.client.get(
            reverse('calibration-report-download', args=[record.pk]),
            {'token': signing.dumps(record.pk, salt='calibration-report')},
        )
        self.assertEqual(signed_preview.status_code, 200)
        self.assertEqual(signed_preview.content, b'%PDF-1.4 test report')

    def test_result_rejects_unsupported_evidence_file(self):
        response = self.client.post(
            reverse('calibration-equipment-record-result', args=[self.equipment.pk]),
            {
                'result': 'accepted',
                'calibration_date': '2026-08-27',
                'report_file': SimpleUploadedFile(
                    'report.html', b'<script>alert(1)</script>', content_type='text/html'
                ),
            },
            format='multipart',
        )

        self.assertEqual(response.status_code, 400)
        self.assertFalse(CalibrationRecord.objects.filter(equipment=self.equipment).exists())

    def test_accepted_result_requires_agency_certificate_and_evidence(self):
        response = self.client.post(
            reverse('calibration-equipment-record-result', args=[self.equipment.pk]),
            {'result': 'accepted', 'calibration_date': '2026-08-27'},
            format='json',
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            set(response.data),
            {'calibration_agency', 'certificate_number', 'report_file'},
        )

    def test_rejected_result_requires_evidence_and_reason(self):
        response = self.client.post(
            reverse('calibration-equipment-record-result', args=[self.equipment.pk]),
            {'result': 'rejected', 'calibration_date': '2026-08-27'},
            format='json',
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            set(response.data),
            {'calibration_agency', 'certificate_number', 'report_file', 'remarks'},
        )

    def test_history_and_plan_return_permanent_records(self):
        CalibrationPlanEntry.objects.create(
            equipment=self.equipment,
            planned_date=date(2026, 8, 25),
            remarks='Annual calibration',
        )
        record = CalibrationRecord.objects.create(
            equipment=self.equipment,
            planned_date=date(2026, 8, 25),
            calibration_date=date(2026, 8, 27),
            result=CalibrationRecord.Result.ACCEPTED,
            certificate_number='CERT-2026',
            next_due_date=date(2027, 8, 27),
            remarks='Accepted after adjustment',
            recorded_by=self.user,
        )

        history_response = self.client.get(
            reverse('calibration-equipment-history', args=[self.equipment.pk])
        )
        plan_response = self.client.get(reverse('calibration-plan'), {'year': 2026})

        self.assertEqual(history_response.status_code, 200)
        self.assertEqual(history_response.data['records'][0]['id'], record.pk)
        self.assertEqual(history_response.data['equipment']['equipment_id'], 'EQ-001')

        history_pdf_response = self.client.get(
            reverse('calibration-equipment-history-pdf', args=[self.equipment.pk])
        )
        self.assertEqual(history_pdf_response.status_code, 200)
        self.assertEqual(history_pdf_response['Content-Type'], 'application/pdf')
        self.assertIn('attachment;', history_pdf_response['Content-Disposition'])
        history_media_box = re.search(
            rb'/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]',
            history_pdf_response.content,
        )
        self.assertIsNotNone(history_media_box)
        self.assertGreater(float(history_media_box.group(1)), float(history_media_box.group(2)))

        self.assertEqual(plan_response.status_code, 200)
        self.assertEqual(plan_response.data['rows'][0]['certificate_number'], 'CERT-2026')
        self.assertEqual(plan_response.data['rows'][0]['plan_remarks'], 'Annual calibration')
        self.assertEqual(plan_response.data['rows'][0]['record_remarks'], 'Accepted after adjustment')
        self.assertNotIn('remarks', plan_response.data['rows'][0])

        pdf_response = self.client.get(reverse('calibration-plan-pdf'), {'year': 2026})
        self.assertEqual(pdf_response.status_code, 200)
        self.assertEqual(pdf_response['Content-Type'], 'application/pdf')
        self.assertIn('attachment;', pdf_response['Content-Disposition'])
        media_box = re.search(
            rb'/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]',
            pdf_response.content,
        )
        self.assertIsNotNone(media_box)
        self.assertGreater(float(media_box.group(1)), float(media_box.group(2)))

    @patch('apps.calibration.views.timezone.localdate', return_value=date(2026, 8, 27))
    def test_plan_due_window_filters_unresolved_entries(self, _localdate):
        CalibrationPlanEntry.objects.create(
            equipment=self.equipment,
            planned_date=date(2026, 8, 29),
            remarks='Due soon',
        )
        other = CalibrationEquipment.objects.create(**equipment_data(equipment_id='EQ-002', serial_number='SN-002'))
        CalibrationPlanEntry.objects.create(
            equipment=other,
            planned_date=date(2026, 9, 20),
            remarks='Later plan',
        )

        response = self.client.get(reverse('calibration-plan'), {
            'year': 2026,
            'due': 'due3',
        })

        self.assertEqual(response.status_code, 200)
        self.assertEqual([row['equipment_id'] for row in response.data['rows']], ['EQ-001'])

    def test_calibration_plan_entries_can_be_added_edited_and_removed(self):
        create_response = self.client.post(reverse('calibration-plan'), {
            'equipment': self.equipment.pk,
            'planned_date': '2027-03-15',
            'remarks': 'Initial plan',
        }, format='json')

        self.assertEqual(create_response.status_code, 201)
        entry_id = create_response.data['id']
        update_response = self.client.patch(
            reverse('calibration-plan-detail', args=[entry_id]),
            {'planned_date': '2027-04-10', 'remarks': 'Revised plan'},
            format='json',
        )
        self.assertEqual(update_response.status_code, 200)
        self.assertEqual(update_response.data['planned_date'], '2027-04-10')
        self.equipment.refresh_from_db()
        self.assertEqual(self.equipment.next_calibration_date, date(2027, 4, 10))

        duplicate_response = self.client.post(reverse('calibration-plan'), {
            'equipment': self.equipment.pk,
            'planned_date': '2027-04-10',
        }, format='json')
        self.assertEqual(duplicate_response.status_code, 200)
        self.assertEqual(
            CalibrationPlanEntry.objects.filter(equipment=self.equipment).count(), 1,
        )

        delete_response = self.client.delete(
            reverse('calibration-plan-detail', args=[entry_id])
        )
        self.assertEqual(delete_response.status_code, 204)
        self.assertFalse(CalibrationPlanEntry.objects.filter(pk=entry_id).exists())
        self.assertTrue(CalibrationEquipment.objects.filter(pk=self.equipment.pk).exists())

    def test_editing_current_plan_uses_earliest_remaining_due_date(self):
        self.equipment.last_calibration_date = date(2027, 1, 1)
        self.equipment.next_calibration_date = date(2027, 3, 15)
        self.equipment.save(update_fields=['last_calibration_date', 'next_calibration_date'])
        current_entry = CalibrationPlanEntry.objects.create(
            equipment=self.equipment,
            planned_date=date(2027, 3, 15),
        )
        remaining_entry = CalibrationPlanEntry.objects.create(
            equipment=self.equipment,
            planned_date=date(2027, 3, 20),
        )

        response = self.client.patch(
            reverse('calibration-plan-detail', args=[current_entry.pk]),
            {'planned_date': '2027-12-15'},
            format='json',
        )

        self.assertEqual(response.status_code, 200)
        self.equipment.refresh_from_db()
        self.assertEqual(self.equipment.next_calibration_date, remaining_entry.planned_date)

    def test_equipment_delete_archives_instead_of_destroying(self):
        response = self.client.delete(
            reverse('calibration-equipment-detail', args=[self.equipment.pk])
        )
        self.assertEqual(response.status_code, 204)
        self.equipment.refresh_from_db()
        self.assertIsNotNone(self.equipment.archived_at)

    def test_non_calibrator_cannot_access_calibration_api(self):
        user_model = get_user_model()
        operator = user_model.objects.create_user(
            username='operator-test',
            password='test-password',
            employee_id='OP-TEST-1',
            role=user_model.Role.OPERATOR,
        )
        self.client.force_authenticate(operator)

        response = self.client.get(reverse('calibration-equipment-list'))

        self.assertEqual(response.status_code, 403)

    def test_future_rejected_date_is_rejected(self):
        future_date = timezone.localdate() + timedelta(days=1)

        response = self.client.post(
            reverse('calibration-equipment-record-result', args=[self.equipment.pk]),
            {'result': 'rejected', 'calibration_date': future_date.isoformat()},
            format='json',
        )

        self.assertEqual(response.status_code, 400)
        self.equipment.refresh_from_db()
        self.assertFalse(self.equipment.is_failed)

    def test_future_accepted_date_is_rejected(self):
        future_date = timezone.localdate() + timedelta(days=1)

        response = self.client.post(
            reverse('calibration-equipment-record-result', args=[self.equipment.pk]),
            {'result': 'accepted', 'calibration_date': future_date.isoformat()},
            format='json',
        )

        self.assertEqual(response.status_code, 400)
        self.equipment.refresh_from_db()
        self.assertEqual(self.equipment.last_calibration_date, date(2026, 1, 1))

    def test_result_date_cannot_roll_equipment_history_backward(self):
        response = self.client.post(
            reverse('calibration-equipment-record-result', args=[self.equipment.pk]),
            {'result': 'accepted', 'calibration_date': '2025-12-31'},
            format='json',
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn('calibration_date', response.data)
        self.assertFalse(CalibrationRecord.objects.filter(equipment=self.equipment).exists())

    def test_summary_counts_date_groups_and_failed_equipment(self):
        today = date(2026, 8, 27)
        rows = [
            ('EQ-VALID', 'SN-VALID', today + timedelta(days=31), 'active'),
            ('EQ-30', 'SN-30', today + timedelta(days=30), 'active'),
            ('EQ-7', 'SN-7', today + timedelta(days=7), 'active'),
            ('EQ-TODAY', 'SN-TODAY', today, 'active'),
            ('EQ-OVERDUE', 'SN-OVERDUE', today - timedelta(days=1), 'active'),
            ('EQ-FAILED', 'SN-FAILED', today + timedelta(days=100), 'rejected'),
        ]
        for equipment_id, serial_number, due_date, equipment_state in rows:
            CalibrationEquipment.objects.create(**equipment_data(
                equipment_id=equipment_id,
                serial_number=serial_number,
                next_calibration_date=due_date,
                state=equipment_state,
                is_failed=equipment_state != 'active',
            ))

        with patch('apps.calibration.views.timezone.localdate', return_value=today):
            response = self.client.get(reverse('calibration-summary'))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {
            'total_equipment': 7,
            'valid_equipment': 2,
            'due_within_30_days': 3,
            'due_within_7_days': 2,
            'overdue_equipment': 1,
            'failed_equipment': 1,
            'repair_equipment': 0,
            'scrapped_equipment': 0,
            'compliance_percentage': 85.7,
        })
