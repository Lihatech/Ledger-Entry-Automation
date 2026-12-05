"""Document-family history and a printable change register."""
from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle

from ..models import Document, DocumentChangeRequest
from .revisions import actor


def version_history(document):
    root_id = document.parent_document_id or document.pk
    versions = Document.objects.filter(document_number=document.document_number).select_related('uploaded_by', 'reviewed_by', 'approved_by').order_by('revision_number')
    result = []
    for version in versions:
        dcr = DocumentChangeRequest.objects.filter(implemented_revision=version).select_related('raised_by').first()
        approval = next((event for event in reversed(dcr.audit_log) if event['action'] == 'approved_and_published'), {}) if dcr else {}
        submission = next((event for event in reversed(dcr.audit_log) if event['action'] == 'submitted'), {}) if dcr else {}
        uploaded = next((file for file in submission.get('files', []) if file['kind'] == 'revised'), {})
        result.append({
            'id': str(version.pk), 'version': version.revision_number, 'revision': version.revision,
            'is_current': version.is_latest_revision, 'status': version.status, 'file_name': version.file_name,
            'uploaded_by': uploaded.get('uploaded_by') or actor(version.uploaded_by),
            'uploaded_at': uploaded.get('uploaded_at') or version.created_at.isoformat(),
            'reviewed_by': submission.get('reviewer') or actor(version.reviewed_by),
            'reviewed_at': version.reviewed_at.isoformat() if version.reviewed_at else None,
            'approved_by': approval.get('actor') or actor(version.approved_by),
            'approved_at': version.approved_at.isoformat() if version.approved_at else None,
            'dcr_id': str(dcr.pk) if dcr else None, 'dcr_number': dcr.dcr_number if dcr else None,
            'what': submission.get('what', dcr.change_summary if dcr else 'Initial document'),
            'why': submission.get('why', dcr.basis_for_change if dcr else ''),
            'sha256': approval.get('sha256', ''),
            'published_by': approval.get('actor'), 'published_at': approval.get('at'),
            'review_remark': dcr.review_remark if dcr else '', 'approval_remark': dcr.mr_remarks if dcr else '',
            'supporting_files': [file['file_name'] for file in submission.get('files', []) if file['kind'] == 'evidence'],
        })
    return {'document_number': document.document_number, 'title': document.title, 'root_id': str(root_id), 'versions': result}


def history_pdf(history):
    output = BytesIO()
    styles = getSampleStyleSheet()
    def p(value, style='BodyText'):
        return Paragraph(escape(str(value or '—')).replace('\n', '<br/>'), styles[style])
    story = [p('Document Change Report', 'Title'), p(f"{history['document_number']} — {history['title']}"), Spacer(1, 14)]
    for version in history['versions']:
        story.extend([p(f"V{version['version']} ({version['revision']}) — {'Current' if version['is_current'] else 'Previous'}", 'Heading2')])
        rows = [
            ['DCR', version['dcr_number'] or 'Initial upload'], ['File', version['file_name']],
            ['What changed', version['what']], ['Reason', version['why']],
            ['Uploaded', f"{(version['uploaded_by'] or {}).get('name', '')} / {version['uploaded_at']}"],
            ['Reviewed', f"{(version['reviewed_by'] or {}).get('name', '')} / {version['reviewed_at'] or ''}"],
            ['Approved / published', f"{(version['approved_by'] or {}).get('name', '')} / {version['approved_at'] or ''}"],
            ['Review remarks', version['review_remark']], ['Approval remarks', version['approval_remark']],
            ['Evidence', ', '.join(version['supporting_files'])], ['Approved file SHA-256', version['sha256']],
        ]
        table = Table([[p(key), p(value)] for key, value in rows], colWidths=[125, 370])
        table.setStyle(TableStyle([('VALIGN', (0,0),(-1,-1),'TOP'), ('GRID',(0,0),(-1,-1),0.3,colors.lightgrey), ('BACKGROUND',(0,0),(0,-1),colors.whitesmoke), ('BOTTOMPADDING',(0,0),(-1,-1),7)]))
        story.extend([table, Spacer(1, 14)])
    SimpleDocTemplate(output, pagesize=A4, rightMargin=40, leftMargin=40).build(story)
    return output.getvalue()
