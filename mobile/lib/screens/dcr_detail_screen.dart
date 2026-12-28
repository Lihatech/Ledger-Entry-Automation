import '../widgets/localized_text.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../providers/auth_provider.dart';
import '../services/document_control_service.dart';
import '../widgets/dcr_action_dialog.dart';
import '../widgets/dcr_submission_sheet.dart';

class DCRDetailScreen extends StatefulWidget {
  final String id;
  const DCRDetailScreen({super.key, required this.id});
  @override
  State<DCRDetailScreen> createState() => _DCRDetailScreenState();
}

class _DCRDetailScreenState extends State<DCRDetailScreen> {
  final _service = DocumentControlService();
  DocumentChangeRequest? _dcr;
  String? _error;
  bool _busy = false;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final dcr = await _service.getDCRById(widget.id);
      if (mounted) {
        setState(() {
          _dcr = dcr;
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _edit() async {
    var dcr = _dcr!;
    if (dcr.status != 'draft') {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const LocalizedText('Reopen DCR?'),
          content: const LocalizedText(
            'Old submissions remain in history. Attach the revised file again and complete fresh review and approval.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const LocalizedText('Cancel'),
            ),
            TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const LocalizedText('Reopen'),
            ),
          ],
        ),
      );
      if (confirmed != true || !mounted) return;
    }
    setState(() => _busy = true);
    try {
      if (dcr.status != 'draft') dcr = await _service.reopenDCR(dcr.id);
      if (mounted) setState(() => _dcr = dcr);
      final doc = await _service.getDocumentById(dcr.documentId);
      if (!mounted) return;
      await DCRSubmissionSheet.show(context, document: doc, dcr: dcr);
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _open(String? url) async {
    if (url == null) return;
    try {
      if (!await launchUrl(
        Uri.parse(url),
        mode: LaunchMode.externalApplication,
      )) {
        throw Exception('Could not open file.');
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    final dcr = _dcr;
    final canReview =
        dcr != null &&
        !auth.isOperator &&
        dcr.reviewerId == auth.userId &&
        (auth.isInspector || auth.hasAccess('document.dcr.review')) &&
        dcr.status == 'awaiting_review';
    final canApprove =
        dcr != null &&
        !auth.isOperator &&
        dcr.approverId == auth.userId &&
        (auth.isInspector || auth.hasAccess('document.dcr.approve')) &&
        dcr.status == 'awaiting_approval';
    return Scaffold(
      appBar: AppBar(title: Text(dcr?.dcrNumber ?? 'DCR details')),
      body: dcr == null
          ? Center(
              child: _error != null
                  ? TextButton(onPressed: _load, child: Text(_error!))
                  : const CircularProgressIndicator(),
            )
          : ListView(
              padding: const EdgeInsets.all(20),
              children: [
                Text(
                  dcr.documentTitle,
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                Text(
                  '${dcr.existingRevision} → ${dcr.proposedRevision} · ${dcr.status.replaceAll('_', ' ')}',
                ),
                if (_error != null)
                  Text(_error!, style: const TextStyle(color: Colors.red)),
                const SizedBox(height: 16),
                LocalizedText('What changed: ${dcr.changeSummary}'),
                LocalizedText('Reason: ${dcr.reasonForChange}'),
                LocalizedText('Current content: ${dcr.natureOfChange}'),
                TextButton(
                  onPressed: () => _open(dcr.documentCloudinaryUrl),
                  child: const LocalizedText('Open source document'),
                ),
                const Divider(),
                const LocalizedText('Proposed document and supporting evidence'),
                ...dcr.attachments
                    .where((file) => file['generation'] == dcr.submissionNumber)
                    .map(
                      (file) => ListTile(
                        title: Text(file['file_name'] as String),
                        subtitle: Text(
                          file['kind'] == 'revised'
                              ? 'Revised document — will be published'
                              : 'Supporting evidence',
                        ),
                        trailing: const Icon(Icons.open_in_new),
                        onTap: () => _open(file['url'] as String?),
                      ),
                    ),
                if (!dcr.attachments.any(
                  (file) =>
                      file['generation'] == dcr.submissionNumber &&
                      file['kind'] == 'revised',
                ))
                  const LocalizedText(
                    'No revised file. The requester must edit and resubmit before publication.',
                  ),
                if (dcr.status == 'implemented')
                  const LocalizedText('Approved revised file published successfully.'),
                if (canReview || canApprove)
                  FilledButton(
                    onPressed: () async {
                      await DCRActionDialog.show(
                        context,
                        dcr: dcr,
                        actionType: canReview ? 'review' : 'approval',
                      );
                      await _load();
                    },
                    child: Text(
                      canReview
                          ? 'Review / recommend / reject'
                          : 'Approve and publish / reject',
                    ),
                  ),
                if (dcr.raisedById == auth.userId &&
                    dcr.status != 'implemented')
                  OutlinedButton(
                    onPressed: _busy ? null : _edit,
                    child: Text(
                      dcr.status == 'draft'
                          ? 'Edit draft / submit'
                          : 'Reopen and revise',
                    ),
                  ),
                const Divider(),
                const LocalizedText('Submission and decision history'),
                ...dcr.auditLog.map(
                  (event) => ListTile(
                    title: Text(
                      '${event['action']} — ${(event['actor'] as Map?)?['name'] ?? ''}',
                    ),
                    subtitle: Text(
                      '${event['at']} · submission ${event['submission']}\n${event['remarks'] ?? ''}',
                    ),
                  ),
                ),
                ...dcr.attachments
                    .where((file) => file['generation'] != dcr.submissionNumber)
                    .map(
                      (file) => TextButton(
                        onPressed: () => _open(file['url'] as String?),
                        child: Text(
                          'Submission ${file['generation']}: ${file['file_name']}',
                        ),
                      ),
                    ),
              ],
            ),
    );
  }
}
