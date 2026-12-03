from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from .models import Document, DocumentChangeRequest, DCRNotification
from .serializers import DocumentCreateSerializer


class DocumentAssignmentTests(TestCase):
    def setUp(self):
        user_model = get_user_model()
        self.owner = user_model.objects.create(username='doc_owner', role='admin', is_superuser=True)
        self.inspector = user_model.objects.create(username='doc_inspector', role='inspector')
        self.other = user_model.objects.create(username='doc_other', role='inspector')
        self.operator = user_model.objects.create(username='doc_operator', role='operator')
        self.doc = Document.objects.create(document_number='ASSIGN-01', title='Work instruction', uploaded_by=self.owner)
        self.client = APIClient()
        self.client.force_authenticate(self.owner)

    def test_assignment_lists_exclude_operators_and_include_inspectors(self):
        for path in ('documents/assignable-users/', 'change-requests/assignable-users/'):
            response = self.client.get('/api/document-control/' + path)
            self.assertEqual(response.status_code, 200)
            ids = [row['id'] for row in response.data]
            self.assertNotIn(self.operator.id, ids)
            self.assertIn(self.inspector.id, ids)
            self.assertNotIn(self.owner.id, ids)

    def test_upload_assignment_validation_and_fallback(self):
        request = type('Request', (), {'user': self.owner})()
        serializer = DocumentCreateSerializer(data={'title': 'Test', 'status': 'under_review', 'reviewed_by': self.inspector.id}, context={'request': request})
        self.assertTrue(serializer.is_valid(), serializer.errors)
        self.assertEqual(serializer.validated_data['approved_by'], self.inspector)
        for field in ('reviewed_by', 'approved_by'):
            data = {'title': 'Test', 'status': 'under_review', 'reviewed_by': self.inspector.id, field: self.operator.id}
            serializer = DocumentCreateSerializer(data=data, context={'request': request})
            self.assertFalse(serializer.is_valid())
            self.assertIn(field, serializer.errors)

    @patch('apps.document_control.services.doc_mailer._send_async_email')
    def test_direct_document_reviewer_fallback_and_sequential_approval(self, mail):
        self.doc.reviewed_by = self.inspector
        self.doc.status = 'under_review'
        self.doc.save()
        url = f'/api/document-control/documents/{self.doc.pk}/'
        self.client.force_authenticate(self.inspector)
        self.assertNotEqual(self.client.post(url + 'approve/').status_code, 200)
        self.assertEqual(self.client.post(url + 'submit_review/').status_code, 200)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.approved_by, self.inspector)
        self.assertEqual(self.doc.status, 'awaiting_approval')
        self.assertTrue(DCRNotification.objects.filter(document=self.doc, recipient=self.inspector, action_type='doc_approval_requested').exists())
        self.assertEqual(self.client.post(url + 'approve/').status_code, 200)

    @patch('apps.document_control.services.dcr_mailer._send_async_email')
    def test_dcr_inspector_fallback_and_explicit_approver(self, mail):
        for approver in (None, self.other):
            self.client.force_authenticate(self.owner)
            payload = {'document': str(self.doc.pk), 'document_description': 'Existing instruction', 'basis_for_change': 'Process update', 'assigned_cft_reviewer': self.inspector.id}
            if approver:
                payload['assigned_approver'] = approver.id
            response = self.client.post('/api/document-control/change-requests/', payload)
            self.assertEqual(response.status_code, 201, response.data)
            dcr = DocumentChangeRequest.objects.get(pk=response.data['id'])
            self.assertEqual(dcr.assigned_approver, approver or self.inspector)
            url = f'/api/document-control/change-requests/{dcr.pk}/'
            self.client.force_authenticate(self.inspector)
            self.assertEqual(self.client.post(url + 'submit-review/').status_code, 200)
            if approver:
                self.assertEqual(self.client.post(url + 'approve/').status_code, 403)
            self.client.force_authenticate(approver or self.inspector)
            self.assertEqual(self.client.post(url + 'approve/').status_code, 200)

    def test_operator_assignments_and_legacy_operator_actions_are_blocked(self):
        payload = {'document': str(self.doc.pk), 'document_description': 'Existing', 'basis_for_change': 'Update', 'assigned_cft_reviewer': self.inspector.id}
        for field in ('assigned_cft_reviewer', 'assigned_approver'):
            response = self.client.post('/api/document-control/change-requests/', {**payload, field: self.operator.id})
            self.assertEqual(response.status_code, 400)
            self.assertIn(field, response.data)
        self.doc.reviewed_by = self.operator
        self.doc.approved_by = self.operator
        self.doc.status = 'under_review'
        self.doc.save()
        self.client.force_authenticate(self.operator)
        url = f'/api/document-control/documents/{self.doc.pk}/'
        for action in ('submit_review', 'approve', 'reject'):
            self.assertEqual(self.client.post(url + action + '/').status_code, 403)
