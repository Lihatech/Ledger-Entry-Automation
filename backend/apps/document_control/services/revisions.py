"""DCR submission and atomic publication of the exact reviewed file."""
import hashlib

from django.core.files.storage import default_storage
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from common.file_storage import save_uploaded_file, delete_stored_file
from ..models import Document, DocumentChangeRequest, DocumentActivity, DocumentUserPermission, DCRAttachment
from ..workflow import can_review_dcr, can_approve_dcr


def actor(user):
    return {'id': user.pk, 'name': user.get_full_name() or user.username, 'role': user.role} if user else None


def record_event(dcr, user, action, **details):
    dcr.audit_log = [*dcr.audit_log, {
        'action': action, 'at': timezone.now().isoformat(), 'actor': actor(user),
        'submission': dcr.submission_number, **details,
    }]


def current_files(dcr):
    return dcr.attachments.filter(generation=dcr.submission_number).order_by('id')


def require_current_source(dcr):
    if not dcr.document.is_latest_revision or dcr.document.status != Document.Status.APPROVED:
        raise ValidationError({'error': 'The source is no longer the current approved version. Create a DCR against the current version.'})


def validate_submission(dcr, has_new_file=False):
    require_current_source(dcr)
    errors = {}
    for field in ('change_summary', 'document_description', 'basis_for_change'):
        if not getattr(dcr, field).strip():
            errors[field] = 'This field is required before submission.'
    if not can_review_dcr(dcr.assigned_cft_reviewer):
        errors['assigned_cft_reviewer'] = 'Select an eligible reviewer.'
    if not can_approve_dcr(dcr.assigned_approver):
        errors['assigned_approver'] = 'An eligible approver is required.'
    if dcr.raised_by_id in (dcr.assigned_cft_reviewer_id, dcr.assigned_approver_id):
        errors['assignments'] = 'The requester cannot review or approve their own DCR.'
    if not has_new_file and not current_files(dcr).filter(kind='revised').exists():
        errors['revised_file'] = 'Attach the revised document before submitting for review.'
    if errors:
        raise ValidationError(errors)


def store_files(dcr, user, revised, evidence):
    from ..views import _validate_document_upload, _detect_mime
    uploads = ([('revised', revised)] if revised else []) + [('evidence', file) for file in evidence]
    if len(evidence) + current_files(dcr).filter(kind='evidence').count() > 10:
        raise ValidationError({'evidence_files': 'A submission may have at most 10 supporting files.'})
    for _, file in uploads:
        error = _validate_document_upload(file)
        if error:
            raise ValidationError({'file': error})
    keys = []
    try:
        for kind, file in uploads:
            digest = hashlib.sha256()
            for chunk in file.chunks():
                digest.update(chunk)
            file.seek(0)
            mime = _detect_mime(file)
            stored = save_uploaded_file(file, f'document_control/dcr/{dcr.pk}/{dcr.submission_number}')
            keys.append(stored.key)
            if kind == 'revised':
                # Only drafts can reach this function. Submitted generations stay intact.
                previous_keys = list(current_files(dcr).filter(kind='revised').values_list('storage_key', flat=True))
                current_files(dcr).filter(kind='revised').delete()
                for previous_key in previous_keys:
                    transaction.on_commit(lambda key=previous_key: delete_stored_file(key))
            DCRAttachment.objects.create(
                dcr=dcr, generation=dcr.submission_number, kind=kind, storage_key=stored.key,
                file_name=file.name, file_type=mime, file_size=file.size,
                sha256=digest.hexdigest(), uploaded_by=user,
            )
    except Exception:
        for key in keys:
            delete_stored_file(key)
        raise
    return keys


def submit_draft(dcr, user):
    validate_submission(dcr)
    dcr.status = DocumentChangeRequest.Status.AWAITING_REVIEW
    dcr.submitted_at = timezone.now()
    record_event(dcr, user, 'submitted',
        source=str(dcr.document_id), source_version=dcr.document.revision_number,
        what=dcr.change_summary, why=dcr.basis_for_change,
        reviewer=actor(dcr.assigned_cft_reviewer), approver=actor(dcr.assigned_approver),
        files=[{'id': file.pk, 'file_name': file.file_name, 'sha256': file.sha256, 'kind': file.kind,
                'uploaded_by': actor(file.uploaded_by), 'uploaded_at': file.uploaded_at.isoformat()}
               for file in current_files(dcr).select_related('uploaded_by')])
    dcr.save()
    DocumentActivity.objects.create(document=dcr.document, action='submitted_review', performed_by=user,
                                    comment=f'{dcr.dcr_number}: {dcr.change_summary}')


@transaction.atomic
def publish(dcr_id, user, remarks):
    source_id = DocumentChangeRequest.objects.values_list('document_id', flat=True).get(pk=dcr_id)
    source = Document.objects.get(pk=source_id)
    # Lock the stable root first, so two DCRs based on V1 cannot both publish V2.
    root_id = source.parent_document_id or source.pk
    Document.objects.select_for_update().get(pk=root_id)
    # Nullable assignees use outer joins; PostgreSQL must lock only the DCR row.
    dcr = DocumentChangeRequest.objects.select_for_update(of=('self',)).select_related('document', 'raised_by', 'assigned_approver').get(pk=dcr_id)
    source = Document.objects.select_for_update().get(pk=dcr.document_id)
    dcr.document = source
    if dcr.assigned_approver_id != user.pk or not can_approve_dcr(user) or dcr.raised_by_id == user.pk:
        raise ValidationError({'error': 'Only the assigned eligible approver can publish this revision.'})
    if dcr.status != DocumentChangeRequest.Status.AWAITING_APPROVAL or not dcr.date_of_review:
        raise ValidationError({'error': 'Complete review before final approval.'})
    require_current_source(dcr)
    proposed = current_files(dcr).filter(kind='revised').first()
    if not proposed or not dcr.submitted_at:
        raise ValidationError({'error': 'This legacy DCR has no reviewed revised file. Edit and resubmit it with the revised document.'})
    # Copy to an independent immutable version object; retain the submitted file for audit.
    stored = None
    try:
        with default_storage.open(proposed.storage_key, 'rb') as file:
            digest = hashlib.sha256()
            for chunk in file.chunks():
                digest.update(chunk)
            if digest.hexdigest() != proposed.sha256:
                raise ValidationError({'error': 'The proposed file changed after submission. Resubmit for fresh approval.'})
            file.seek(0)
            from django.core.files import File
            stored = save_uploaded_file(File(file, name=proposed.file_name), 'document_control/versions')
        now = timezone.now()
        source.is_latest_revision = False
        source.save(update_fields=['is_latest_revision'])
        version = Document.objects.create(
            document_number=source.document_number, title=source.title, description=source.description,
            doc_level=source.doc_level, status=Document.Status.APPROVED,
            revision=f'V{source.revision_number + 1}', revision_number=source.revision_number + 1,
            parent_document_id=root_id, cloudinary_public_id=stored.key,
            file_name=proposed.file_name, file_type=proposed.file_type, file_size=proposed.file_size,
            # Retain the document owner: an editor uploading a revision must not
            # acquire the uploader's implicit full-access permissions. The actual
            # revision uploader is preserved in the attachment and audit snapshot.
            uploaded_by=source.uploaded_by, reviewed_by=dcr.reviewed_by, approved_by=user,
            reviewed_at=dcr.date_of_review, approved_at=now, revision_date=now.date(), effective_date=now.date(),
            related_part=source.related_part, related_machine=source.related_machine,
        )
        version.allowed_roles.set(source.allowed_roles.all())
        DocumentUserPermission.objects.bulk_create([
            DocumentUserPermission(document=version, user_id=p.user_id, can_preview=p.can_preview,
                can_download=p.can_download, can_print=p.can_print, can_edit=p.can_edit, can_delete=p.can_delete)
            for p in source.user_permissions.all()
        ])
        dcr.mr_remarks = remarks
        dcr.approved_by = user
        dcr.date_of_approval = now
        dcr.status = DocumentChangeRequest.Status.IMPLEMENTED
        dcr.implemented_revision = version
        dcr.implemented_by = user
        dcr.implemented_at = now
        dcr.implemented_notes = dcr.change_summary
        record_event(dcr, user, 'approved_and_published', version=str(version.pk), sha256=proposed.sha256, remarks=remarks)
        dcr.save()
        DocumentActivity.objects.create(document=version, action='revised', performed_by=user,
            comment=f'{dcr.dcr_number}: V{source.revision_number} → V{version.revision_number}. {dcr.change_summary}')
    except Exception:
        if stored:
            delete_stored_file(stored.key)
        raise
    return dcr
