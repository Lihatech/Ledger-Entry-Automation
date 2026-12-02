from django.test import TestCase
from rest_framework.test import APITestCase
from rest_framework import status
from django.contrib.auth import get_user_model
from apps.machines.models import Machine
from apps.parts.models import Part
from apps.inspections.models import DailyProductionReport, DowntimeReport

User = get_user_model()


class DowntimeReportTestCase(TestCase):
    def setUp(self):
        self.supervisor = User.objects.create_user(username='sup1', password='pass123', role='supervisor')
        self.operator1 = User.objects.create_user(username='sa', first_name='Sa', password='pass123', role='operator')
        self.operator2 = User.objects.create_user(username='shahid', first_name='Shahid', password='pass123', role='operator')

        self.machine1 = Machine.objects.create(machine_code='CNC-01', name='CNC Lathe 1', status='active')
        self.machine2 = Machine.objects.create(machine_code='CNC-02', name='CNC Lathe 2', status='active')

        self.part = Part.objects.create(machine=self.machine1, part_number='P-001', part_name='Shaft')

        # Submitted Production Report 1
        self.prod1 = DailyProductionReport.objects.create(
            date='2026-08-29',
            shift='General',
            machine=self.machine1,
            part=self.part,
            operator=self.operator1,
            production_target=60,
            jobs_completed=50,
            correct_jobs=45,
            incorrect_jobs=5,
            cr_count=2,
            mr_count=1,
            rw_count=2,
            status=DailyProductionReport.Status.SUBMITTED
        )

        # Submitted Production Report 2
        self.prod2 = DailyProductionReport.objects.create(
            date='2026-08-29',
            shift='General',
            machine=self.machine2,
            part=self.part,
            operator=self.operator2,
            production_target=70,
            jobs_completed=65,
            correct_jobs=60,
            incorrect_jobs=5,
            cr_count=1,
            mr_count=2,
            rw_count=2,
            status=DailyProductionReport.Status.SUBMITTED
        )

        # Draft Production Report (Should NOT appear in Downtime Reports)
        self.prod_draft = DailyProductionReport.objects.create(
            date='2026-08-29',
            shift='General',
            machine=self.machine1,
            part=self.part,
            operator=self.operator1,
            production_target=50,
            jobs_completed=10,
            correct_jobs=10,
            incorrect_jobs=0,
            status=DailyProductionReport.Status.DRAFT
        )

    def test_total_downtime_calculation(self):
        downtime = DowntimeReport.objects.get(production_report=self.prod1)
        downtime.no_load = 10
        downtime.no_operator = 0
        downtime.um = 5
        downtime.setting = 10
        downtime.inspection_wait = 5
        downtime.tool_change = 8
        downtime.power_off = 0
        downtime.rework = 3
        downtime.tool_problem = 4
        downtime.save()
        self.assertEqual(downtime.total_downtime, 45)

    def test_one_to_one_constraint(self):
        downtime = DowntimeReport.objects.get(production_report=self.prod1)
        downtime.no_load = 10
        downtime.save()
        from django.db import IntegrityError
        with self.assertRaises(IntegrityError):
            DowntimeReport.objects.create(production_report=self.prod1, no_load=20)

    def test_negative_value_validation(self):
        from django.core.exceptions import ValidationError
        dt = DowntimeReport(production_report=self.prod2, no_load=-10)
        with self.assertRaises(ValidationError):
            dt.full_clean()


class DowntimeReportApiTestCase(APITestCase):
    def setUp(self):
        self.supervisor = User.objects.create_user(username='sup1', password='pass123', role='supervisor')
        self.operator1 = User.objects.create_user(username='sa', first_name='Sa', password='pass123', role='operator')
        self.operator2 = User.objects.create_user(username='shahid', first_name='Shahid', password='pass123', role='operator')

        self.machine1 = Machine.objects.create(machine_code='CNC-01', name='CNC Lathe 1', status='active')
        self.machine2 = Machine.objects.create(machine_code='CNC-02', name='CNC Lathe 2', status='active')

        self.part = Part.objects.create(machine=self.machine1, part_number='P-001', part_name='Shaft')

        self.prod1 = DailyProductionReport.objects.create(
            date='2026-08-29',
            shift='General',
            machine=self.machine1,
            part=self.part,
            operator=self.operator1,
            production_target=60,
            jobs_completed=50,
            correct_jobs=45,
            incorrect_jobs=5,
            cr_count=2,
            mr_count=1,
            rw_count=2,
            status=DailyProductionReport.Status.SUBMITTED
        )

        self.prod2 = DailyProductionReport.objects.create(
            date='2026-08-29',
            shift='General',
            machine=self.machine2,
            part=self.part,
            operator=self.operator2,
            production_target=70,
            jobs_completed=65,
            correct_jobs=60,
            incorrect_jobs=5,
            cr_count=1,
            mr_count=2,
            rw_count=2,
            status=DailyProductionReport.Status.SUBMITTED
        )

        self.prod_draft = DailyProductionReport.objects.create(
            date='2026-08-29',
            shift='General',
            machine=self.machine1,
            part=self.part,
            operator=self.operator1,
            production_target=50,
            jobs_completed=10,
            correct_jobs=10,
            status=DailyProductionReport.Status.DRAFT
        )

        self.client.force_authenticate(user=self.supervisor)

    def test_get_downtime_reports_excludes_drafts(self):
        url = '/api/inspections/downtime-reports/?date=2026-08-29&shift=General'
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        results = response.data.get('results', response.data)
        # Should contain only 2 submitted reports, draft report is excluded
        self.assertEqual(len(results), 2)
        operators = [r['operator_name'] for r in results]
        self.assertIn('Sa', operators)
        self.assertIn('Shahid', operators)

    def test_operator_data_mapping_isolation(self):
        url = '/api/inspections/downtime-reports/?date=2026-08-29&shift=General'
        response = self.client.get(url)
        results = response.data.get('results', response.data)

        # Check row 1: CNC-01 must belong to Sa with 60 target
        row1 = next(r for r in results if r['machine_code'] == 'CNC-01')
        self.assertEqual(row1['operator_name'], 'Sa')
        self.assertEqual(row1['target'], 60)
        self.assertEqual(row1['produced'], 50)
        self.assertEqual(row1['accepted_actual'], 45)

        # Check row 2: CNC-02 must belong to Shahid with 70 target
        row2 = next(r for r in results if r['machine_code'] == 'CNC-02')
        self.assertEqual(row2['operator_name'], 'Shahid')
        self.assertEqual(row2['target'], 70)
        self.assertEqual(row2['produced'], 65)

    def test_bulk_save_downtime_entries(self):
        url = '/api/inspections/downtime-reports/bulk_save/'
        payload = [
            {
                "production_report_id": self.prod1.id,
                "no_load": 10,
                "no_operator": 0,
                "um": 5,
                "setting": 10,
                "inspection_wait": 5,
                "tool_change": 8,
                "power_off": 0,
                "rework": 3,
                "tool_problem": 4,
                "remarks": "Sa Downtime",
                "mark_completed": True
            },
            {
                "production_report_id": self.prod2.id,
                "no_load": 15,
                "no_operator": 5,
                "um": 0,
                "setting": 0,
                "inspection_wait": 0,
                "tool_change": 0,
                "power_off": 0,
                "rework": 0,
                "tool_problem": 0,
                "remarks": "Shahid Downtime",
                "mark_completed": True
            }
        ]
        response = self.client.post(url, payload, format='json')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        
        # Verify persisted calculations
        dt1 = DowntimeReport.objects.get(production_report=self.prod1)
        self.assertEqual(dt1.total_downtime, 45)
        self.assertEqual(dt1.status, 'COMPLETED')
        self.assertEqual(dt1.remarks, 'Sa Downtime')

        dt2 = DowntimeReport.objects.get(production_report=self.prod2)
        self.assertEqual(dt2.total_downtime, 20)
        self.assertEqual(dt2.status, 'COMPLETED')
        self.assertEqual(dt2.remarks, 'Shahid Downtime')

    def test_daily_report_retry_is_idempotent(self):
        payload = {
            'idempotency_key': 'mobile-retry-001',
            'date': '2026-08-30',
            'machine': self.machine1.id,
            'part': self.part.id,
            'operation': 'Facing',
            'shift': 'I',
            'jobs_completed': 10,
            'correct_jobs': 10,
            'incorrect_jobs': 0,
            'cr_count': 0,
            'mr_count': 0,
            'rw_count': 0,
        }
        first = self.client.post('/api/inspections/daily-production-reports/', payload, format='json')
        retry = self.client.post('/api/inspections/daily-production-reports/', payload, format='json')

        self.assertEqual(first.status_code, status.HTTP_201_CREATED)
        self.assertEqual(retry.status_code, status.HTTP_200_OK)
        self.assertEqual(first.data['id'], retry.data['id'])
        self.assertEqual(
            DailyProductionReport.objects.filter(idempotency_key='mobile-retry-001').count(),
            1,
        )

    def test_duplicate_daily_report_same_combination_is_rejected(self):
        base_payload = {
            'date': '2026-08-30',
            'machine': self.machine1.id,
            'part': self.part.id,
            'operation': 'Op 40 - Broaching',
            'shift': 'I',
            'jobs_completed': 40,
            'correct_jobs': 35,
            'incorrect_jobs': 5,
            'cr_count': 2,
            'mr_count': 2,
            'rw_count': 1,
        }
        first = self.client.post(
            '/api/inspections/daily-production-reports/',
            {**base_payload, 'idempotency_key': 'first-submit-001'},
            format='json',
        )
        self.assertEqual(first.status_code, status.HTTP_201_CREATED)

        duplicate = self.client.post(
            '/api/inspections/daily-production-reports/',
            {**base_payload, 'idempotency_key': 'second-submit-002', 'jobs_completed': 10, 'correct_jobs': 10, 'incorrect_jobs': 0, 'cr_count': 0, 'mr_count': 0, 'rw_count': 0},
            format='json',
        )
        self.assertEqual(duplicate.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            DailyProductionReport.objects.filter(
                date='2026-08-30',
                shift='I',
                machine=self.machine1,
                part=self.part,
                operation='Op 40 - Broaching',
            ).count(),
            1,
        )

        # Different operation on the same date/shift/machine/part is allowed
        other_op = self.client.post(
            '/api/inspections/daily-production-reports/',
            {**base_payload, 'operation': 'Op 20 - Turning', 'idempotency_key': 'other-op-003'},
            format='json',
        )
        self.assertEqual(other_op.status_code, status.HTTP_201_CREATED)

        # Operation query filter returns only the matching operation
        filtered = self.client.get(
            '/api/inspections/daily-production-reports/',
            {
                'date': '2026-08-30',
                'shift': 'I',
                'machine': self.machine1.id,
                'part': self.part.id,
                'operation': 'Op 40 - Broaching',
            },
        )
        self.assertEqual(filtered.status_code, status.HTTP_200_OK)
        results = filtered.data.get('results', filtered.data) if isinstance(filtered.data, dict) else filtered.data
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]['operation'], 'Op 40 - Broaching')
        self.assertEqual(results[0]['jobs_completed'], 40)


class RunChartClassifyValueTests(APITestCase):
    def test_exact_limits_are_not_red(self):
        from apps.inspections.run_chart_logic import classify_value

        # Exact boundaries are accepted (yellow, not red); strictly outside is red
        self.assertEqual(classify_value(10, 10, 15, 20), 'yellow')
        self.assertEqual(classify_value(20, 10, 15, 20), 'yellow')
        self.assertEqual(classify_value(9.99, 10, 15, 20), 'red')
        self.assertEqual(classify_value(20.01, 10, 15, 20), 'red')
        self.assertEqual(classify_value(15, 10, 15, 20), 'green')
