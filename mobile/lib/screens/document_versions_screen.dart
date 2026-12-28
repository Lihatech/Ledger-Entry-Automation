import '../widgets/localized_text.dart';
import 'package:flutter/material.dart';
import 'package:open_filex/open_filex.dart';
import '../services/document_control_service.dart';
import 'document_detail_screen.dart';

class DocumentVersionsScreen extends StatefulWidget {
  final String documentId;
  const DocumentVersionsScreen({super.key, required this.documentId});
  @override
  State<DocumentVersionsScreen> createState() => _DocumentVersionsScreenState();
}

class _DocumentVersionsScreenState extends State<DocumentVersionsScreen> {
  final _service = DocumentControlService();
  late final Future<Map<String, dynamic>> _history;
  bool _downloading = false;
  @override
  void initState() {
    super.initState();
    _history = _service.getVersionHistory(widget.documentId);
  }

  Future<void> _download() async {
    setState(() => _downloading = true);
    try {
      final path = await _service.downloadChangeReport(widget.documentId);
      if (path != null) await OpenFilex.open(path);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const LocalizedText('Document version history')),
    body: FutureBuilder<Map<String, dynamic>>(
      future: _history,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return Center(child: Text(snapshot.error.toString()));
        }
        if (!snapshot.hasData) {
          return const Center(child: CircularProgressIndicator());
        }
        final data = snapshot.data!;
        final versions = data['versions'] as List;
        return ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text('${data['document_number']} — ${data['title']}'),
            OutlinedButton(
              onPressed: _downloading ? null : _download,
              child: const LocalizedText('Download change report (PDF)'),
            ),
            ...versions.map(
              (version) => Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'V${version['version']} — ${version['is_current'] == true ? 'Current' : 'Previous'}',
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                      Text(
                        '${version['dcr_number'] ?? 'Initial document'} · ${version['file_name']}',
                      ),
                      LocalizedText('What: ${version['what']}\nWhy: ${version['why']}'),
                      Text(
                        'Uploaded: ${version['uploaded_by']?['name'] ?? ''} · ${version['uploaded_at']}',
                      ),
                      Text(
                        'Reviewed: ${version['reviewed_by']?['name'] ?? ''} · ${version['reviewed_at'] ?? ''}',
                      ),
                      Text(
                        'Approved: ${version['approved_by']?['name'] ?? ''} · ${version['approved_at'] ?? ''}',
                      ),
                      TextButton(
                        onPressed: () => Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => DocumentDetailScreen(
                              documentId: version['id'] as String,
                            ),
                          ),
                        ),
                        child: const LocalizedText('Open this version'),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        );
      },
    ),
  );
}
