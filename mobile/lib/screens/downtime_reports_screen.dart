import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import '../services/api_service.dart';
import 'package:file_saver/file_saver.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../services/app_language.dart';
import '../services/downtime_service.dart';

const downtimeFields = <String, String>{
  'no_load': 'No load',
  'no_operator': 'No operator',
  'um': 'Unplanned maintenance',
  'setting': 'Setting',
  'inspection_wait': 'Inspection wait',
  'tool_change': 'Tool change',
  'power_off': 'Power off',
  'rework': 'Rework',
  'tool_problem': 'Tool problem',
};

Future<void> downloadDowntime(BuildContext context, Map<String, dynamic> row) async {
  final format = await showModalBottomSheet<String>(context: context, showDragHandle: true, builder: (ctx) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
    ListTile(leading: const Icon(Icons.table_chart_outlined), title: const Text('Excel (.xlsx)'), onTap: () => Navigator.pop(ctx, 'excel')),
    ListTile(leading: const Icon(Icons.picture_as_pdf_outlined), title: const Text('PDF (.pdf)'), onTap: () => Navigator.pop(ctx, 'pdf')),
    const SizedBox(height: 12),
  ])));
  if (format == null || !context.mounted) return;
  try {
    final uri = Uri.parse('${ApiService.baseUrl}/inspections/downtime-reports/export_${format}/').replace(queryParameters: {'date': '${row['date']}', 'shift': '${row['shift']}', 'machine_code': '${row['machine_code']}'});
    final response = await ApiService.authenticatedRequest((headers) => http.get(uri, headers: headers).timeout(const Duration(seconds: 60)));
    if (response.statusCode != 200) throw Exception('Export failed');
    final excel = format == 'excel';
    await FileSaver.instance.saveFile(
      name: 'Downtime_${row['id']}_${row['date']}'.replaceAll(RegExp(r'[^a-zA-Z0-9_-]'), '_'),
      bytes: response.bodyBytes,
      ext: excel ? 'xlsx' : 'pdf', mimeType: excel ? MimeType.microsoftExcel : MimeType.pdf,
    );
  } catch (_) {
    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.read<AppLanguage>().translate('Failed to download file'))));
  }
}

class DowntimeReportsScreen extends StatefulWidget {
  const DowntimeReportsScreen({super.key, this.service});
  final DowntimeService? service;
  @override
  State<DowntimeReportsScreen> createState() => _DowntimeReportsScreenState();
}

class _DowntimeReportsScreenState extends State<DowntimeReportsScreen> {
  late final DowntimeService _service = widget.service ?? DowntimeService();
  List<Map<String, dynamic>> _reports = [];
  bool _loading = false, _requested = false, _history = false;
  String? _error;
  String _search = '', _shift = '';
  int _generation = 0;
  DateTimeRange _range = DateTimeRange(
    start: DateTime.now().subtract(const Duration(days: 30)),
    end: DateTime.now(),
  );
  String copy(String text) => context.read<AppLanguage>().translate(text);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final auth = context.watch<AuthProvider>();
    if (!auth.canViewDowntime) {
      _generation++;
      _reports = [];
      _requested = false;
      _loading = false;
    } else if (!_requested) {
      _requested = true;
      _load();
    }
  }

  Future<void> _load() async {
    if (!context.read<AuthProvider>().canViewDowntime) return;
    final generation = ++_generation;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final reports = await _service.fetch(_range.start, _range.end);
      if (!mounted || generation != _generation) return;
      setState(() => _reports = reports);
    } catch (e) {
      if (mounted && generation == _generation)
        setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted && generation == _generation)
        setState(() => _loading = false);
    }
  }

  Future<void> _dates() async {
    final range = await showDateRangePicker(
      context: context,
      initialDateRange: _range,
      firstDate: DateTime(2020),
      lastDate: DateTime.now(),
    );
    if (range != null && mounted) {
      setState(() => _range = range);
      await _load();
    }
  }

  Future<void> _open(Map<String, dynamic> row) async {
    final changed = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => _DowntimeEntry(row: row, service: _service),
      ),
    );
    if (changed == true && mounted) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    context.watch<AppLanguage>();
    if (!auth.canViewDowntime) {
      return Scaffold(
        appBar: AppBar(title: Text(copy('Downtime Reports'))),
        body: Center(child: Text(copy('Downtime access is not granted.'))),
      );
    }
    final shifts = _reports.map((r) => '${r['shift']}').toSet().toList()
      ..sort();
    final rows = _reports
        .where((r) => (r['status'] == 'COMPLETED') == _history)
        .where((r) => _shift.isEmpty || '${r['shift']}' == _shift)
        .where(
          (r) =>
              '${r['machine_code']} ${r['machine_name']} ${r['operator_name']}'
                  .toLowerCase()
                  .contains(_search.toLowerCase()),
        )
        .toList();
    return Scaffold(
      backgroundColor: const Color(0xFFF3F6FA),
      appBar: AppBar(
        backgroundColor: Colors.white,
        title: Text(copy('Downtime Reports')),
        actions: [
          IconButton(
            onPressed: _loading ? null : _load,
            icon: const Icon(Icons.refresh),
            tooltip: copy('Refresh'),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              children: [
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48), backgroundColor: Colors.white, side: const BorderSide(color: Color(0xFFD9E2ED)), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
                        onPressed: _dates,
                        icon: const Icon(Icons.date_range),
                        label: Text(
                          '${_range.start.toIso8601String().substring(0, 10)} – ${_range.end.toIso8601String().substring(0, 10)}',
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    DropdownButton<String>(
                      value: shifts.contains(_shift) ? _shift : '',
                      items: [
                        DropdownMenuItem(
                          value: '',
                          child: Text(copy('All shifts')),
                        ),
                        ...shifts.map(
                          (s) => DropdownMenuItem(
                            value: s,
                            child: Text('${copy('Shift')} $s'),
                          ),
                        ),
                      ],
                      onChanged: (s) => setState(() => _shift = s ?? ''),
                    ),
                  ],
                ),
                TextField(
                  decoration: InputDecoration(
                    filled: true,
                    fillColor: Colors.white,
                    contentPadding: const EdgeInsets.symmetric(vertical: 16),
                    enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Color(0xFFD9E2ED))),
                    focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: Theme.of(context).colorScheme.primary, width: 2)),
                    prefixIcon: const Icon(Icons.search),
                    hintText: copy('Search machine or operator'),
                  ),
                  onChanged: (value) => setState(() => _search = value),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    ChoiceChip(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      selectedColor: const Color(0xFFDCE8FF),
                      backgroundColor: Colors.white,
                      label: Text(copy('Pending')),
                      selected: !_history,
                      onSelected: (_) => setState(() => _history = false),
                    ),
                    const SizedBox(width: 8),
                    ChoiceChip(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      selectedColor: const Color(0xFFDCE8FF),
                      backgroundColor: Colors.white,
                      label: Text(copy('History')),
                      selected: _history,
                      onSelected: (_) => setState(() => _history = true),
                    ),
                    const Spacer(),
                    Text('${rows.length} ${copy('Reports')}'),
                  ],
                ),
              ],
            ),
          ),
          if (_loading) const LinearProgressIndicator(),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.all(12),
              child: Text(
                copy(_error!),
                style: const TextStyle(color: Colors.red),
              ),
            ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.symmetric(horizontal: 12),
                children: [
                  if (rows.isEmpty && !_loading && _error == null)
                    Padding(
                      padding: const EdgeInsets.all(24),
                      child: Text(copy('No downtime reports in this period.')),
                    ),
                  ...rows.map(
                    (r) => Card(
                      color: Colors.white,
                      elevation: 0,
                      margin: const EdgeInsets.only(bottom: 12),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: Color(0xFFE1E8F0))),
                      child: ListTile(
                        contentPadding: const EdgeInsets.all(16),
                        title: Text(
                          '${r['machine_code']} · ${r['date']} · ${copy('Shift')} ${r['shift']}',
                          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Color(0xFF172B4D)),
                        ),
                        subtitle: Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text('${r['operator_name']}', style: const TextStyle(fontSize: 14, color: Color(0xFF52647A))),
                            const SizedBox(height: 12),
                            Row(children: [
                              Expanded(child: _InfoValue(label: copy('Expected downtime'), value: '${r['expected_downtime']} ${copy('min')}')),
                              Expanded(child: _InfoValue(label: copy('Entered total'), value: '${r['total_downtime']} ${copy('min')}', emphasize: true)),
                            ]),
                          ]),
                        ),
                        isThreeLine: true,
                        trailing: r['status'] == 'COMPLETED' ? IconButton(tooltip: copy('Download report'), onPressed: () => downloadDowntime(context, r), icon: const Icon(Icons.download_outlined)) : Icon(
                          auth.canManageDowntime && r['status'] != 'COMPLETED'
                              ? Icons.edit_outlined
                              : Icons.chevron_right,
                        ),
                        onTap: () => _open(r),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _DowntimeEntry extends StatefulWidget {
  const _DowntimeEntry({required this.row, required this.service});
  final Map<String, dynamic> row;
  final DowntimeService service;
  @override
  State<_DowntimeEntry> createState() => _DowntimeEntryState();
}

class _DowntimeEntryState extends State<_DowntimeEntry> {
  final _form = GlobalKey<FormState>();
  late final _controllers = {
    for (final key in downtimeFields.keys)
      key: TextEditingController(text: '${widget.row[key] ?? 0}'),
  };
  late final _remarks = TextEditingController(
    text: '${widget.row['remarks'] ?? ''}',
  );
  bool _saving = false;
  late final List<String> _selectedReasons = [
    ...downtimeFields.keys.where(
      (k) => (int.tryParse(_controllers[k]!.text) ?? 0) > 0,
    ),
  ];

  @override
  void initState() {
    super.initState();
    if (_selectedReasons.isEmpty)
      _selectedReasons.add(downtimeFields.keys.first);
  }

  String? _error;
  String copy(String text) => context.read<AppLanguage>().translate(text);
  int get total => _controllers.values.fold(
    0,
    (sum, c) => sum + (int.tryParse(c.text) ?? 0),
  );
  @override
  void dispose() {
    for (final c in _controllers.values) {
      c.dispose();
    }
    _remarks.dispose();
    super.dispose();
  }

  Future<void> _save(bool submit) async {
    if (!context.read<AuthProvider>().canManageDowntime ||
        _saving ||
        !_form.currentState!.validate())
      return;
    if (submit) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          backgroundColor: Colors.white,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
          icon: const CircleAvatar(radius: 28, backgroundColor: Color(0xFFEAF1FF), child: Icon(Icons.task_alt, color: Color(0xFF245FE5), size: 32)),
          title: Text(copy('Submit downtime report?')),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('${widget.row['machine_code']} · ${widget.row['date']}', style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 16),
            Container(padding: const EdgeInsets.all(16), decoration: BoxDecoration(color: total == widget.row['expected_downtime'] ? const Color(0xFFE8F7EF) : const Color(0xFFFFEEEE), borderRadius: BorderRadius.circular(12)), child: Text('${copy('Entered total')}: $total ${copy('min')}\n${copy('Expected downtime')}: ${widget.row['expected_downtime']} ${copy('min')}', style: const TextStyle(height: 1.6, fontWeight: FontWeight.w600))),
            const SizedBox(height: 16), Text(copy('The report will move to History.')),
          ]),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(copy('Cancel')),
            ),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: const Color(0xFF245FE5), foregroundColor: Colors.white, minimumSize: const Size(120, 48), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(copy('Submit')),
            ),
          ],
        ),
      );
      if (confirmed != true ||
          !mounted ||
          !context.read<AuthProvider>().canManageDowntime)
        return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.service.save(widget.row['id'] as int, {
        for (final e in _controllers.entries) e.key: int.parse(e.value.text),
        'remarks': _remarks.text.trim(),
      }, submit: submit);
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted)
        setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    context.watch<AppLanguage>();
    final editable =
        auth.canManageDowntime &&
        widget.row['status'] != 'COMPLETED' &&
        !_saving;
    final palette = Theme.of(context).colorScheme;
    final entryTheme = Theme.of(context).copyWith(
      scaffoldBackgroundColor: const Color(0xFFF3F6FA),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        labelStyle: const TextStyle(color: Color(0xFF52647A), fontSize: 15),
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 16,
          vertical: 18,
        ),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: Color(0xFFD9E2ED)),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: Color(0xFFD9E2ED)),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: palette.primary, width: 2),
        ),
      ),
      cardTheme: CardThemeData(
        color: Colors.white,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Color(0xFFE1E8F0)),
        ),
      ),
    );
    return Theme(
      data: entryTheme,
      child: Scaffold(
        appBar: AppBar(
          backgroundColor: Colors.white,
          title: Text(
            copy('Downtime Reports'),
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
        ),
        body: !auth.canViewDowntime
            ? Center(child: Text(copy('Downtime access is not granted.')))
            : Form(
                key: _form,
                child: ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Text(
                      '${widget.row['machine_code']} · ${widget.row['date']} · ${copy('Shift')} ${widget.row['shift']}',
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${widget.row['operator_name']}',
                      style: Theme.of(context).textTheme.bodyMedium,
                    ),
                    const SizedBox(height: 12),
                    Card(
                      margin: EdgeInsets.zero,
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Row(
                          children: [
                            Expanded(
                              child: _InfoValue(
                                label: copy('Target'),
                                value: '${widget.row['target']}',
                              ),
                            ),
                            Expanded(
                              child: _InfoValue(
                                label: copy('Produced'),
                                value: '${widget.row['produced']}',
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Card(
                      margin: EdgeInsets.zero,
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Row(
                          children: [
                            Expanded(
                              child: _InfoValue(
                                label: copy('Expected downtime'),
                                value:
                                    '${widget.row['expected_downtime']} ${copy('min')}',
                              ),
                            ),
                            Expanded(
                              child: _InfoValue(
                                label: copy('Entered total'),
                                value: '$total ${copy('min')}',
                                emphasize: true,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: total == (widget.row['expected_downtime'] ?? 0)
                              ? const Color(0xFFE8F7EF)
                              : const Color(0xFFFFEEEE),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text(
                          total == (widget.row['expected_downtime'] ?? 0)
                              ? '✓ ${copy('Time matches expected downtime')}'
                              : '${total > (widget.row['expected_downtime'] ?? 0) ? '+' : ''}${total - ((widget.row['expected_downtime'] ?? 0) as num)} ${copy('min')} · ${copy('Difference from expected time')}',
                          style: TextStyle(
                            fontWeight: FontWeight.w600,
                            color:
                                total == (widget.row['expected_downtime'] ?? 0)
                                ? Colors.green.shade700
                                : Theme.of(context).colorScheme.error,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      copy('Downtime by reason'),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      copy(
                        'Select a reason and enter minutes. Add another reason if needed.',
                      ),
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                    const SizedBox(height: 12),
                    for (final reason in List<String>.from(
                      _selectedReasons,
                    )) ...[
                      DropdownButtonFormField<String>(
                        initialValue: reason,
                        isExpanded: true,
                        decoration: InputDecoration(
                          labelText: copy('Reason'),
                          prefixIcon: const Icon(Icons.category_outlined),
                        ),
                        items: downtimeFields.entries
                            .where(
                              (e) =>
                                  e.key == reason ||
                                  !_selectedReasons.contains(e.key),
                            )
                            .map(
                              (e) => DropdownMenuItem(
                                value: e.key,
                                child: Text(copy(e.value)),
                              ),
                            )
                            .toList(),
                        onChanged: !editable
                            ? null
                            : (value) {
                                if (value == null) return;
                                setState(() {
                                  _controllers[value]!.text =
                                      _controllers[reason]!.text;
                                  _controllers[reason]!.text = '0';
                                  _selectedReasons[_selectedReasons.indexOf(
                                        reason,
                                      )] =
                                      value;
                                });
                              },
                      ),
                      const SizedBox(height: 8),
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: TextFormField(
                          key: ValueKey(reason),
                          controller: _controllers[reason],
                          enabled: editable,
                          decoration: InputDecoration(
                            labelText: copy('Minutes'),
                            hintText: '0',
                            suffixText: copy('min'),
                            filled: true,
                            contentPadding: const EdgeInsets.symmetric(
                              horizontal: 16,
                              vertical: 16,
                            ),
                            prefixIcon: const Icon(Icons.timer_outlined),
                          ),
                          keyboardType: TextInputType.number,
                          inputFormatters: [
                            FilteringTextInputFormatter.digitsOnly,
                          ],
                          validator: (v) => int.tryParse(v ?? '') == null
                              ? copy('Enter whole minutes, zero or more.')
                              : null,
                          onChanged: (_) => setState(() {}),
                        ),
                      ),
                      if (editable && _selectedReasons.length > 1)
                        TextButton.icon(
                          onPressed: () => setState(() {
                            _controllers[reason]!.text = '0';
                            _selectedReasons.remove(reason);
                          }),
                          icon: const Icon(Icons.delete_outline),
                          label: Text(copy('Remove reason')),
                        ),
                      const SizedBox(height: 8),
                    ],
                    if (editable &&
                        _selectedReasons.length < downtimeFields.length)
                      OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size.fromHeight(50),
                          backgroundColor: const Color(0xFFEAF1FF),
                          side: BorderSide.none,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        onPressed: () => setState(
                          () => _selectedReasons.add(
                            downtimeFields.keys.firstWhere(
                              (k) => !_selectedReasons.contains(k),
                            ),
                          ),
                        ),
                        icon: const Icon(Icons.add_circle_outline),
                        label: Text(copy('Add reason')),
                      ),
                    const SizedBox(height: 16),
                    TextFormField(
                      controller: _remarks,
                      enabled: editable,
                      maxLines: 3,
                      decoration: InputDecoration(
                        labelText: copy('Remarks'),
                        hintText: copy('Add a note if needed'),
                        filled: true,
                        contentPadding: const EdgeInsets.all(16),
                      ),
                    ),
                    if (_error != null)
                      Padding(
                        padding: const EdgeInsets.all(8),
                        child: Text(
                          copy(_error!),
                          style: const TextStyle(color: Colors.red),
                        ),
                      ),
                    if (auth.canManageDowntime &&
                        widget.row['status'] != 'COMPLETED') ...[
                      const SizedBox(height: 16),
                      OutlinedButton(
                        onPressed: editable ? () => _save(false) : null,
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size.fromHeight(52),
                          backgroundColor: Colors.white,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        child: Text(copy('Save draft')),
                      ),
                      const SizedBox(height: 10),
                      FilledButton.icon(
                        icon: const Icon(Icons.check_circle_outline),
                        onPressed: editable ? () => _save(true) : null,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size.fromHeight(52),
                          backgroundColor: const Color(0xFF245FE5),
                          foregroundColor: Colors.white,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        label: Text(
                          copy('Submit Report'),
                          style: const TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 16,
                          ),
                        ),
                      ),
                    ],
                    if (_saving)
                      const Center(child: CircularProgressIndicator()),
                  ],
                ),
              ),
      ),
    );
  }
}

class _InfoValue extends StatelessWidget {
  const _InfoValue({
    required this.label,
    required this.value,
    this.emphasize = false,
  });
  final String label;
  final String value;
  final bool emphasize;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(label, style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 4),
      Text(
        value,
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
          fontWeight: emphasize ? FontWeight.w700 : FontWeight.w500,
        ),
      ),
    ],
  );
}
