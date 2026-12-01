from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from apps.inspections.models import InspectionSession
from apps.machines.models import Machine
from apps.parts.models import InspectionTemplate, Part


User = get_user_model()


class StationTeamViewTests(APITestCase):
    def setUp(self):
        self.inspector = User.objects.create_user(
            username='inspector',
            password='pass123',
            role='inspector',
            assigned_shift='I',
        )
        self.operator = User.objects.create_user(
            username='operator',
            first_name='Asha',
            last_name='Kumar',
            password='pass123',
            role='operator',
            assigned_shift='I',
            employee_id='OP-014',
        )
        self.machine = Machine.objects.create(
            machine_code='BR-01',
            name='Broaching Machine',
        )
        self.part = Part.objects.create(
            machine=self.machine,
            part_number='006520119V1',
            part_name='Plan Gear',
        )
        self.template = InspectionTemplate.objects.create(
            part=self.part,
            machine=self.machine,
            name='Broaching',
            operation_number=40,
            inspection_type='hourly',
        )
        InspectionSession.objects.create(
            part=self.part,
            machine=self.machine,
            operator=self.operator,
            template=self.template,
            inspection_type='hourly',
            shift='I',
            status=InspectionSession.Status.IN_PROGRESS,
        )
        self.client.force_authenticate(self.inspector)

    def test_returns_current_assignment_details(self):
        response = self.client.get('/api/inspections/station-team/?shift=I')

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        member = response.data[0]
        self.assertEqual(member['full_name'], 'Asha Kumar')
        self.assertEqual(member['machine_name'], 'Broaching Machine')
        self.assertEqual(member['part_number'], '006520119V1')
        self.assertEqual(member['operation_number'], 40)
        self.assertEqual(member['operation_name'], 'Broaching')
        self.assertEqual(member['assignment_status'], 'active')

    def test_wrong_shift_is_not_presented_as_assignment(self):
        response = self.client.get('/api/inspections/station-team/?shift=II')

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data, [])

    def test_completed_operator_is_not_live(self):
        completed_operator = User.objects.create_user(
            username='completed-operator',
            password='pass123',
            role='operator',
            assigned_shift='I',
            employee_id='OP-015',
        )
        InspectionSession.objects.create(
            part=self.part,
            machine=self.machine,
            operator=completed_operator,
            template=self.template,
            inspection_type='hourly',
            shift='I',
            status=InspectionSession.Status.COMPLETED,
        )

        response = self.client.get('/api/inspections/station-team/?shift=I')

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual([member['username'] for member in response.data], ['operator'])

