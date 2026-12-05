from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import Document, DocumentChangeRequest, DocumentUserPermission


@override_settings(STORAGES={'default': {'BACKEND': 'django.core.files.storage.InMemoryStorage'}, 'staticfiles': {'BACKEND': 'django.contrib.staticfiles.storage.StaticFilesStorage'}})
class RevisionWorkflowTests(TestCase):
    def setUp(self):
        users = get_user_model()
        self.owner = users.objects.create(username='revision_owner', role='admin', is_superuser=True)
        self.reviewer = users.objects.create(username='revision_reviewer', role='inspector')
        self.approver = users.objects.create(username='revision_approver', role='inspector')
        self.reader = users.objects.create(username='revision_reader', role='operator')
        key = default_storage.save('source.pdf', ContentFile(b'%PDF-1.4 original'))
        self.doc = Document.objects.create(document_number='REV-01', title='Inspection procedure', uploaded_by=self.owner, status='approved', cloudinary_public_id=key, file_name='source.pdf')
        DocumentUserPermission.objects.create(document=self.doc, user=self.reader, can_preview=True, can_download=True)
        self.client = APIClient()
        self.client.force_authenticate(self.owner)
        self.addCleanup(patch.stopall)
        patch('apps.document_control.services.dcr_mailer._send_async_email').start()

    def payload(self, **extra):
        return {
            'document': str(self.doc.pk), 'document_description': 'Inspect once per shift',
            'change_summary': 'Inspect every hour', 'basis_for_change': 'Customer request',
            'assigned_cft_reviewer': self.reviewer.pk, 'assigned_approver': self.approver.pk,
            'revised_file': SimpleUploadedFile('revised.pdf', b'%PDF-1.4 hourly inspection', content_type='application/pdf'),
            **extra,
        }

    def create(self, **extra):
        self.client.force_authenticate(self.owner)
        response = self.client.post('/api/document-control/change-requests/', self.payload(**extra))
        self.assertEqual(response.status_code, 201, response.data)
        return response.data

    def review(self, record):
        self.client.force_authenticate(self.reviewer)
        response = self.client.post(f"/api/document-control/change-requests/{record['id']}/submit-review/", {'review_remark': 'Verified new frequency'})
        self.assertEqual(response.status_code, 200, response.data)

    def approve(self, record):
        self.client.force_authenticate(self.approver)
        return self.client.post(f"/api/document-control/change-requests/{record['id']}/approve/", {'mr_remarks': 'Release hourly procedure'})

    def test_publication_preserves_original_and_copies_access_and_exact_file(self):
        record = self.create(evidence_files=SimpleUploadedFile('proof.txt', b'Customer instruction'))
        self.assertEqual(record['status'], 'awaiting_review')
        self.assertEqual(len(record['attachments']), 2)
        self.doc.refresh_from_db()
        self.assertTrue(self.doc.is_latest_revision)
        self.assertEqual(self.approve(record).status_code, 400)
        self.review(record)
        response = self.approve(record)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['status'], 'implemented')
        version = Document.objects.get(pk=response.data['implemented_revision'])
        self.assertEqual(version.document_number, self.doc.document_number)
        self.assertEqual(version.revision_number, 2)
        self.assertEqual(default_storage.open(version.cloudinary_public_id).read(), b'%PDF-1.4 hourly inspection')
        self.assertEqual(default_storage.open(self.doc.cloudinary_public_id).read(), b'%PDF-1.4 original')
        self.doc.refresh_from_db()
        self.assertFalse(self.doc.is_latest_revision)
        self.assertTrue(version.user_permissions.get(user=self.reader).can_preview)
        self.assertEqual(Document.objects.filter(document_number='REV-01', is_latest_revision=True).count(), 1)
        self.assertEqual(self.approve(record).status_code, 400)

    def test_approver_and_revised_file_are_required_for_submission(self):
        for field in ('assigned_approver', 'revised_file', 'change_summary'):
            data = self.payload()
            del data[field]
            response = self.client.post('/api/document-control/change-requests/', data)
            self.assertEqual(response.status_code, 400, response.data)
            self.assertIn(field, response.data)

    def test_draft_can_be_incomplete_then_submit(self):
        response = self.client.post('/api/document-control/change-requests/', {'document': str(self.doc.pk), 'save_draft': 'true'})
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['status'], 'draft')
        data = self.payload(save_draft='false')
        response = self.client.patch(f"/api/document-control/change-requests/{response.data['id']}/", data, format='multipart')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['status'], 'awaiting_review')

    def test_draft_can_clear_approver_but_cannot_submit_without_one(self):
        record = self.create(save_draft='true')
        url = f"/api/document-control/change-requests/{record['id']}/"
        response = self.client.patch(url, {'assigned_approver': '', 'save_draft': 'true'}, format='multipart')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIsNone(response.data['assigned_approver'])
        response = self.client.patch(url, {'save_draft': 'false'}, format='multipart')
        self.assertEqual(response.status_code, 400)
        self.assertIn('assigned_approver', response.data)

    def test_report_preserves_actor_names_after_user_rename(self):
        record = self.create()
        self.review(record)
        result = self.approve(record)
        self.approver.username = 'renamed_approver'
        self.approver.save(update_fields=['username'])
        history = self.client.get(f"/api/document-control/documents/{result.data['implemented_revision']}/version-history/")
        self.assertEqual(history.data['versions'][1]['approved_by']['name'], 'revision_approver')

    def test_file_lock_reopen_and_new_review(self):
        record = self.create()
        self.review(record)
        url = f"/api/document-control/change-requests/{record['id']}/"
        self.client.force_authenticate(self.owner)
        self.assertEqual(self.client.patch(url, self.payload(), format='multipart').status_code, 409)
        response = self.client.post(url + 'reopen/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['submission_number'], 2)
        self.assertEqual(len(response.data['attachments']), 1)
        self.assertEqual(response.data['status'], 'draft')
        self.assertEqual(self.approve(record).status_code, 400)
        self.client.force_authenticate(self.owner)
        self.assertEqual(self.client.patch(url, self.payload(save_draft='false'), format='multipart').status_code, 200)
        self.review(record)
        self.assertEqual(self.approve(record).status_code, 200)
        dcr = DocumentChangeRequest.objects.get(pk=record['id'])
        self.assertEqual(dcr.attachments.count(), 2)

    def test_stale_source_and_duplicate_approval_cannot_replace_new_version(self):
        first, second = self.create(), self.create()
        self.review(first)
        self.review(second)
        self.assertEqual(self.approve(first).status_code, 200)
        self.assertEqual(self.approve(second).status_code, 400)
        self.assertEqual(Document.objects.filter(document_number='REV-01').count(), 2)

    def test_changed_storage_bytes_block_publication(self):
        record = self.create()
        self.review(record)
        dcr = DocumentChangeRequest.objects.get(pk=record['id'])
        attachment = dcr.attachments.get(kind='revised')
        default_storage.delete(attachment.storage_key)
        default_storage.save(attachment.storage_key, ContentFile(b'%PDF-1.4 tampered'))
        self.assertEqual(self.approve(record).status_code, 400)
        self.doc.refresh_from_db()
        self.assertTrue(self.doc.is_latest_revision)

    def test_old_versions_cannot_start_dcrs_or_drafts(self):
        record = self.create()
        self.review(record)
        self.assertEqual(self.approve(record).status_code, 200)
        self.client.force_authenticate(self.owner)
        for draft in ('false', 'true'):
            with self.subTest(save_draft=draft):
                response = self.client.post('/api/document-control/change-requests/', self.payload(save_draft=draft))
                self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(DocumentChangeRequest.objects.filter(document=self.doc).count(), 1)

    def test_editor_does_not_acquire_owner_permissions_by_uploading(self):
        editor = get_user_model().objects.create(username='revision_editor', role='supervisor')
        DocumentUserPermission.objects.create(document=self.doc, user=editor, can_edit=True)
        self.client.force_authenticate(editor)
        response = self.client.post('/api/document-control/change-requests/', self.payload())
        self.assertEqual(response.status_code, 201)
        self.review(response.data)
        result = self.approve(response.data)
        self.assertEqual(result.status_code, 200)
        version = Document.objects.get(pk=result.data['implemented_revision'])
        self.assertEqual(version.uploaded_by_id, self.owner.pk)
        permission = version.user_permissions.get(user=editor)
        self.assertTrue(permission.can_edit)
        self.assertFalse(permission.can_download)
        self.assertFalse(permission.can_delete)

    def test_access_control_and_old_version_report(self):
        record = self.create()
        self.client.force_authenticate(self.reader)
        url = f"/api/document-control/change-requests/{record['id']}/"
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(self.client.post(url + 'approve/').status_code, 404)
        self.review(record)
        published = self.approve(record).data
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.get(f'/api/document-control/documents/{self.doc.pk}/').status_code, 200)
        history = self.client.get(f"/api/document-control/documents/{published['implemented_revision']}/version-history/")
        self.assertEqual(history.status_code, 200)
        self.assertEqual(len(history.data['versions']), 2)
        self.assertEqual(history.data['versions'][1]['what'], 'Inspect every hour')
        self.assertEqual(history.data['versions'][1]['approved_by']['name'], self.approver.username)
        report = self.client.get(f"/api/document-control/documents/{published['implemented_revision']}/change-report/")
        self.assertEqual(report.status_code, 200)
        self.assertTrue(report.content.startswith(b'%PDF-'))

    def test_legacy_approved_dcr_must_be_resubmitted_with_a_file(self):
        dcr = DocumentChangeRequest.objects.create(document=self.doc, raised_by=self.owner, document_description='Old', basis_for_change='Update', assigned_cft_reviewer=self.reviewer, assigned_approver=self.approver, status='approved')
        self.assertEqual(self.approve({'id': dcr.pk}).status_code, 400)
        self.client.force_authenticate(self.owner)
        response = self.client.post(f'/api/document-control/change-requests/{dcr.pk}/reopen/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['status'], 'draft')

    def test_rejection_preserves_current_document(self):
        record = self.create()
        self.client.force_authenticate(self.reviewer)
        response = self.client.post(f"/api/document-control/change-requests/{record['id']}/reject-review/", {'rejection_reason': 'Needs correction'})
        self.assertEqual(response.status_code, 200)
        self.doc.refresh_from_db()
        self.assertTrue(self.doc.is_latest_revision)
        self.assertEqual(self.approve(record).status_code, 400)

    def test_storage_failure_rolls_back_publication(self):
        record = self.create()
        self.review(record)
        with patch('apps.document_control.services.revisions.save_uploaded_file', side_effect=OSError('storage unavailable')):
            with self.assertRaises(OSError):
                self.approve(record)
        self.doc.refresh_from_db()
        self.assertTrue(self.doc.is_latest_revision)
        self.assertEqual(Document.objects.filter(document_number='REV-01').count(), 1)
