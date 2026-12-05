import 'dart:convert';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile/services/document_control_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test(
    'DCR sends revised file separately from evidence and includes named approver',
    () async {
      final client = MockClient((request) async {
        expect(request.method, 'POST');
        expect(request.url.path, endsWith('/change-requests/'));
        expect(
          request.headers['content-type'],
          startsWith('multipart/form-data;'),
        );
        final body = utf8.decode(request.bodyBytes);
        expect(body, contains('name="revised_file"; filename="v2.pdf"'));
        expect(body, contains('name="evidence_files"; filename="proof.txt"'));
        expect(body, contains('name="assigned_approver"\r\n\r\n13'));
        expect(
          body,
          contains('name="change_summary"\r\n\r\nHourly inspection'),
        );
        expect(body, contains('name="save_draft"\r\n\r\nfalse'));
        return http.Response(
          jsonEncode({
            'id': 'dcr-uuid',
            'document': 'doc-uuid',
            'status': 'awaiting_review',
          }),
          201,
        );
      });
      await http.runWithClient(() async {
        final dcr = await DocumentControlService().submitDCR(
          documentId: 'doc-uuid',
          reasonForChange: 'Customer request',
          changeSummary: 'Hourly inspection',
          natureOfChange: 'Once per shift',
          reviewerId: 12,
          approverId: 13,
          revisedFile: PlatformFile(
            name: 'v2.pdf',
            size: 9,
            bytes: Uint8List.fromList(utf8.encode('%PDF-file')),
          ),
          evidenceFiles: [
            PlatformFile(
              name: 'proof.txt',
              size: 5,
              bytes: Uint8List.fromList(utf8.encode('proof')),
            ),
          ],
        );
        expect(dcr.status, 'awaiting_review');
      }, () => client);
    },
  );

  test(
    'draft update uses PATCH and preserves empty assignees for incomplete drafts',
    () async {
      final client = MockClient((request) async {
        expect(request.method, 'PATCH');
        expect(request.url.path, endsWith('/change-requests/dcr-uuid/'));
        final body = utf8.decode(request.bodyBytes);
        expect(body, contains('name="save_draft"\r\n\r\ntrue'));
        final approverPart = body.substring(
          body.indexOf('name="assigned_approver"'),
        );
        final value = approverPart
            .substring(approverPart.indexOf('\r\n\r\n') + 4)
            .split('\r\n--')
            .first;
        expect(value, isEmpty);
        return http.Response(
          jsonEncode({
            'id': 'dcr-uuid',
            'document': 'doc-uuid',
            'status': 'draft',
          }),
          200,
        );
      });
      await http.runWithClient(() async {
        final dcr = await DocumentControlService().submitDCR(
          documentId: 'doc-uuid',
          dcrId: 'dcr-uuid',
          reasonForChange: '',
          changeSummary: '',
          natureOfChange: '',
          saveDraft: true,
        );
        expect(dcr.status, 'draft');
      }, () => client);
    },
  );

  test(
    'published DCR parses version, attachment generations and audit history',
    () {
      final dcr = DocumentChangeRequest.fromJson({
        'id': 'dcr-uuid',
        'document': 'doc-uuid',
        'document_version': 2,
        'raised_by': 5,
        'status': 'implemented',
        'change_summary': 'Updated limits',
        'submission_number': 2,
        'attachments': [
          {'generation': 1, 'kind': 'revised', 'file_name': 'old-proposal.pdf'},
          {'generation': 2, 'kind': 'revised', 'file_name': 'approved.pdf'},
        ],
        'audit_log': [
          {
            'action': 'approved_and_published',
            'actor': {'name': 'Inspector'},
          },
        ],
      });
      expect(dcr.existingRevision, 'V2');
      expect(dcr.proposedRevision, 'V3');
      expect(dcr.raisedById, '5');
      expect(dcr.attachments.length, 2);
      expect(dcr.auditLog.single['action'], 'approved_and_published');
    },
  );
}
