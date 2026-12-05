import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/services/document_control_service.dart';

void main() {
  test('DCR preserves UUID and backend assignment and description fields', () {
    final dcr = DocumentChangeRequest.fromJson({
      'id': 'ce492733-379d-442b-b161-c1b56c2dd398',
      'document': 'document-uuid',
      'assigned_cft_reviewer': 12,
      'assigned_approver': 12,
      'status': 'awaiting_review',
      'document_level': 'L3',
      'basis_for_change': 'New process',
      'document_description': 'Old process',
      'raised_by_name': 'Uploader',
      'cft_reviewer_name': 'Inspector',
    });
    expect(dcr.id, 'ce492733-379d-442b-b161-c1b56c2dd398');
    expect(dcr.reviewerId, '12');
    expect(dcr.approverId, '12');
    expect(dcr.status, 'awaiting_review');
    expect(dcr.docLevel, 'L3');
    expect(dcr.reasonForChange, 'New process');
    expect(dcr.natureOfChange, 'Old process');
    expect(dcr.requestorName, 'Uploader');
    expect(dcr.reviewerName, 'Inspector');
  });

  test('notifications accept UUID DCR IDs and direct document alerts', () {
    final dcr = DCRNotification.fromJson({
      'id': 1, 'dcr': 'dcr-uuid', 'document': null,
      'action_type': 'review_requested',
    });
    final doc = DCRNotification.fromJson({
      'id': 2, 'dcr': null, 'document': 'document-uuid',
      'action_type': 'doc_review_requested',
    });
    expect(dcr.dcrId, 'dcr-uuid');
    expect(doc.documentId, 'document-uuid');
    expect(doc.notificationType, 'doc_review_requested');
  });

  test('document retains assignments and review timestamp for action buttons', () {
    final doc = Document.fromJson({
      'id': 'document-uuid', 'reviewed_by': 12, 'approved_by': 13,
      'reviewed_at': '2026-12-03T10:00:00Z', 'status': 'awaiting_approval',
      'revision_number': 2, 'is_latest_revision': false,
      'my_permissions': {'can_edit': false},
    });
    expect(doc.reviewerId, '12');
    expect(doc.approverId, '13');
    expect(doc.reviewedAt, isNotNull);
    expect(doc.versionNumber, 2);
    expect(doc.isLatestRevision, isFalse);
    expect(doc.canEdit, isFalse);
  });
}
