import 'localized_text.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:file_picker/file_picker.dart';
import '../services/document_control_service.dart';

class DCRSubmissionSheet extends StatefulWidget {
  final Document document;
  final DocumentChangeRequest? dcr;
  final VoidCallback? onSuccess;
  const DCRSubmissionSheet({
    super.key,
    required this.document,
    this.dcr,
    this.onSuccess,
  });
  static Future<void> show(
    BuildContext context, {
    required Document document,
    DocumentChangeRequest? dcr,
    VoidCallback? onSuccess,
  }) {
    return showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      builder: (_) => DCRSubmissionSheet(
        document: document,
        dcr: dcr,
        onSuccess: onSuccess,
      ),
    );
  }

  @override
  State<DCRSubmissionSheet> createState() => _DCRSubmissionSheetState();
}

class _DCRSubmissionSheetState extends State<DCRSubmissionSheet> {
  final _service = DocumentControlService();
  late final TextEditingController _summary;
  late final TextEditingController _reason;
  late final TextEditingController _content;
  Map<String, List<DCRUser>> _users = {};
  int? _reviewer;
  int? _approver;
  PlatformFile? _revised;
  List<PlatformFile> _evidence = [];
  bool _loading = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _summary = TextEditingController(text: widget.dcr?.changeSummary);
    _reason = TextEditingController(text: widget.dcr?.reasonForChange);
    _content = TextEditingController(text: widget.dcr?.natureOfChange);
    _reviewer = int.tryParse(widget.dcr?.reviewerId ?? '');
    _approver = int.tryParse(widget.dcr?.approverId ?? '');
    _load();
  }

  @override
  void dispose() {
    _summary.dispose();
    _reason.dispose();
    _content.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final users = await _service.getAssignableUsers();
      if (mounted) {
        setState(() {
          _users = users;
          _loading = false;
          if (!(users['reviewers'] ?? []).any((user) => user.id == _reviewer)) {
            _reviewer = null;
          }
          if (!(users['approvers'] ?? []).any((user) => user.id == _approver)) {
            _approver = null;
          }
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _error = 'Could not load assignees: $error';
          _loading = false;
        });
      }
    }
  }

  Future<void> _pick(bool revised) async {
    final result = await FilePicker.platform.pickFiles(
      allowMultiple: !revised,
      withData: kIsWeb,
      type: FileType.custom,
      allowedExtensions: [
        'pdf',
        'png',
        'jpg',
        'jpeg',
        'webp',
        'gif',
        'txt',
        'csv',
        'doc',
        'docx',
        'xls',
        'xlsx',
        'ppt',
        'pptx',
      ],
    );
    if (!mounted || result == null) return;
    if (result.files.any(
      (file) => file.size == 0 || file.size > 50 * 1024 * 1024,
    )) {
      setState(() => _error = 'Each file must be between 1 byte and 50 MB.');
      return;
    }
    setState(() {
      if (revised) {
        _revised = result.files.single;
      } else {
        _evidence = result.files;
      }
    });
  }

  List<Map<String, dynamic>> get _savedFiles => (widget.dcr?.attachments ?? [])
      .where((file) => file['generation'] == widget.dcr?.submissionNumber)
      .toList();

  Future<void> _save(bool draft) async {
    if (!draft &&
        (_summary.text.trim().isEmpty ||
            _reason.text.trim().isEmpty ||
            _content.text.trim().isEmpty)) {
      setState(
        () => _error = 'Describe the current content, what changed, and why.',
      );
      return;
    }
    if (!draft && (_reviewer == null || _approver == null)) {
      setState(() => _error = 'Reviewer and approver are required.');
      return;
    }
    if (!draft &&
        _revised == null &&
        !_savedFiles.any((file) => file['kind'] == 'revised')) {
      setState(() => _error = 'Attach the revised document.');
      return;
    }
    if (_evidence.length +
            _savedFiles.where((file) => file['kind'] == 'evidence').length >
        10) {
      setState(() => _error = 'At most 10 supporting files are allowed.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _service.submitDCR(
        documentId: widget.document.id,
        dcrId: widget.dcr?.id,
        changeSummary: _summary.text.trim(),
        reasonForChange: _reason.text.trim(),
        natureOfChange: _content.text.trim(),
        reviewerId: _reviewer,
        approverId: _approver,
        revisedFile: _revised,
        evidenceFiles: _evidence,
        saveDraft: draft,
      );
      if (!mounted) return;
      Navigator.pop(context);
      widget.onSuccess?.call();
    } catch (error) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = error.toString();
        });
      }
    }
  }

  Widget _text(String label, TextEditingController controller) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: TextField(
      controller: controller,
      enabled: !_busy,
      maxLines: 3,
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
      ),
    ),
  );
  Widget _person(
    String label,
    String group,
    int? value,
    ValueChanged<int?> change,
  ) {
    final users = _users[group] ?? [];
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: DropdownButtonFormField<int>(
        initialValue: users.any((user) => user.id == value) ? value : null,
        isExpanded: true,
        decoration: InputDecoration(
          labelText: label,
          border: const OutlineInputBorder(),
        ),
        items: users
            .map(
              (user) => DropdownMenuItem(
                value: user.id,
                child: Text(
                  '${user.fullName} (${user.role})',
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            )
            .toList(),
        onChanged: _busy ? null : change,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          20,
          20,
          20,
          MediaQuery.of(context).viewInsets.bottom + 20,
        ),
        child: SizedBox(
          height: MediaQuery.of(context).size.height * .82,
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : ListView(
                  children: [
                    Text(
                      widget.dcr == null
                          ? 'Request document change'
                          : 'Edit DCR draft',
                      style: Theme.of(context).textTheme.titleLarge,
                    ),
                    const SizedBox(height: 12),
                    Text(
                      '${widget.document.documentNumber} — ${widget.document.title}',
                    ),
                    Text(
                      'Source V${widget.document.versionNumber} → proposed V${widget.document.versionNumber + 1}',
                    ),
                    const LocalizedText(
                      'The current document stays published until the revised file completes review and approval.',
                    ),
                    const SizedBox(height: 16),
                    if (_error != null)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Text(
                          _error!,
                          style: const TextStyle(color: Colors.red),
                        ),
                      ),
                    _text('Current content / section *', _content),
                    _text('What changed *', _summary),
                    _text('Reason for change *', _reason),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _pick(true),
                      icon: const Icon(Icons.upload_file),
                      label: Text(_revised?.name ?? 'Revised document *'),
                    ),
                    const LocalizedText(
                      'This is the file that will become the published document.',
                    ),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _pick(false),
                      icon: const Icon(Icons.attach_file),
                      label: const LocalizedText('Supporting evidence (optional)'),
                    ),
                    ..._evidence.map((file) => Text(file.name)),
                    ..._savedFiles.map(
                      (file) =>
                          LocalizedText('Saved: ${file['file_name']} (${file['kind']})'),
                    ),
                    const SizedBox(height: 16),
                    _person(
                      'Reviewer *',
                      'reviewers',
                      _reviewer,
                      (value) => setState(() => _reviewer = value),
                    ),
                    _person(
                      'Approver *',
                      'approvers',
                      _approver,
                      (value) => setState(() => _approver = value),
                    ),
                    const LocalizedText(
                      'Drafts may be incomplete. Submitted files are locked. Reopening requires a new file and fresh review and approval.',
                    ),
                    const SizedBox(height: 12),
                    Wrap(
                      spacing: 12,
                      runSpacing: 8,
                      children: [
                        TextButton(
                          onPressed: _busy
                              ? null
                              : () => Navigator.pop(context),
                          child: const LocalizedText('Cancel'),
                        ),
                        OutlinedButton(
                          onPressed: _busy ? null : () => _save(true),
                          child: const LocalizedText('Save draft'),
                        ),
                        FilledButton(
                          onPressed: _busy ? null : () => _save(false),
                          child: Text(_busy ? 'Saving…' : 'Submit for review'),
                        ),
                      ],
                    ),
                  ],
                ),
        ),
      ),
    );
  }
}
