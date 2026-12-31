import 'dart:convert';
import 'dart:typed_data';
import 'package:file_saver/file_saver.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:intl/intl.dart';
import 'package:open_filex/open_filex.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../providers/company_provider.dart';
import '../services/api_service.dart';
import '../widgets/localized_text.dart';

const _kBg = Color(0xFFF8FAFC);
const _kDark = Color(0xFF0F172A);
const _kMuted = Color(0xFF64748B);
const _kBorder = Color(0xFFE2E8F0);
const _kAccent = Color(0xFFEA580C);
const _kAccentSoft = Color(0xFFFFF7ED);
const _kAccentBorder = Color(0xFFFFEDD5);

class DailyProductionReportsScreen extends StatefulWidget {
  const DailyProductionReportsScreen({super.key});

  @override
  State<DailyProductionReportsScreen> createState() =>
      _DailyProductionReportsScreenState();
}

class _DailyProductionReportsScreenState
    extends State<DailyProductionReportsScreen> {
  List<Map<String, dynamic>> _reports = [];
  List<Map<String, dynamic>> _machines = [];
  List<Map<String, dynamic>> _parts = [];

  DateTime? _selectedDate = DateTime.now();
  int? _selectedMachineId;
  int? _selectedPartId;
  String _selectedShift = '';

  bool _loading = true;
  bool _exporting = false;
  dynamic _deletingId;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadMetadata();
    _loadReports();
  }

  List<Map<String, dynamic>> _extractList(dynamic decoded) {
    if (decoded is List) {
      return decoded
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    }
    if (decoded is Map && decoded['results'] is List) {
      return (decoded['results'] as List)
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    }
    return [];
  }

  String _formatDateParam(DateTime d) => DateFormat('yyyy-MM-dd').format(d);

  Future<void> _loadMetadata() async {
    try {
      final results = await Future.wait([
        ApiService.authenticatedRequest(
          (headers) => http.get(
            Uri.parse('${ApiService.baseUrl}/machines/'),
            headers: headers,
          ),
        ),
        ApiService.authenticatedRequest(
          (headers) => http.get(
            Uri.parse('${ApiService.baseUrl}/parts/'),
            headers: headers,
          ),
        ),
      ]);
      if (!mounted) return;
      setState(() {
        if (results[0].statusCode == 200) {
          _machines = _extractList(jsonDecode(results[0].body));
        }
        if (results[1].statusCode == 200) {
          _parts = _extractList(jsonDecode(results[1].body));
        }
      });
    } catch (_) {}
  }

  Future<void> _loadReports() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final params = <String, String>{};
      if (_selectedDate != null) params['date'] = _formatDateParam(_selectedDate!);
      if (_selectedMachineId != null) params['machine'] = '$_selectedMachineId';
      if (_selectedPartId != null) params['part'] = '$_selectedPartId';
      if (_selectedShift.isNotEmpty) params['shift'] = _selectedShift;

      final uri = Uri.parse(
        '${ApiService.baseUrl}/inspections/daily-production-reports/',
      ).replace(queryParameters: params.isEmpty ? null : params);

      final res = await ApiService.authenticatedRequest(
        (headers) => http.get(uri, headers: headers),
      );
      if (res.statusCode >= 200 && res.statusCode < 300) {
        if (!mounted) return;
        setState(() {
          _reports = _extractList(jsonDecode(res.body));
        });
      } else {
        throw Exception('Failed to load reports (HTTP ${res.statusCode})');
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _snack(String msg, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        backgroundColor:
            isError ? const Color(0xFFDC2626) : const Color(0xFF059669),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _selectedDate ?? DateTime.now(),
      firstDate: DateTime(2024),
      lastDate: DateTime.now().add(const Duration(days: 1)),
    );
    if (picked != null) {
      setState(() => _selectedDate = picked);
      _loadReports();
    }
  }

  Future<void> _openFiltersSheet() async {
    final availableShifts =
        Provider.of<CompanyProvider>(context, listen: false).availableShifts;
    int? tempMachine = _selectedMachineId;
    int? tempPart = _selectedPartId;
    String tempShift = _selectedShift;

    final applied = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => Container(
          decoration: const BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
          ),
          child: SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Center(
                    child: Container(
                      width: 40,
                      height: 4,
                      decoration: BoxDecoration(
                        color: _kBorder,
                        borderRadius: BorderRadius.circular(99),
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      const Expanded(
                        child: LocalizedText(
                          'Filter Reports',
                          style: TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w800,
                            color: _kDark,
                          ),
                        ),
                      ),
                      TextButton(
                        onPressed: () => setLocal(() {
                          tempMachine = null;
                          tempPart = null;
                          tempShift = '';
                        }),
                        child: const LocalizedText('Clear'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  DropdownButtonFormField<int?>(
                    initialValue: tempMachine,
                    isExpanded: true,
                    decoration: InputDecoration(
                      labelText: 'Machine',
                      isDense: true,
                      filled: true,
                      fillColor: _kBg,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: const BorderSide(color: _kBorder),
                      ),
                    ),
                    items: [
                      const DropdownMenuItem<int?>(
                        value: null,
                        child: Text('All Machines'),
                      ),
                      ..._machines.map(
                        (m) => DropdownMenuItem<int?>(
                          value: m['id'] as int?,
                          child: Text(
                            '${m['machine_code']} · ${m['name']}',
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                    ],
                    onChanged: (v) => setLocal(() => tempMachine = v),
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<int?>(
                    initialValue: tempPart,
                    isExpanded: true,
                    decoration: InputDecoration(
                      labelText: 'Part',
                      isDense: true,
                      filled: true,
                      fillColor: _kBg,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: const BorderSide(color: _kBorder),
                      ),
                    ),
                    items: [
                      const DropdownMenuItem<int?>(
                        value: null,
                        child: Text('All Parts'),
                      ),
                      ..._parts.map(
                        (p) => DropdownMenuItem<int?>(
                          value: p['id'] as int?,
                          child: Text(
                            '${p['part_number']} · ${p['part_name']}',
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                    ],
                    onChanged: (v) => setLocal(() => tempPart = v),
                  ),
                  const SizedBox(height: 12),
                  const LocalizedText(
                    'Shift',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: _kMuted,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 8,
                    children: [
                      for (final s in [
                        ('', 'All'),
                        ...availableShifts.map((sh) => (sh, 'Shift $sh')),
                      ])
                        ChoiceChip(
                          label: Text(s.$2),
                          selected: tempShift == s.$1,
                          onSelected: (_) => setLocal(() => tempShift = s.$1),
                        ),
                    ],
                  ),
                  const SizedBox(height: 18),
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: _kAccent,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      ),
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const LocalizedText('Apply Filters'),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );

    if (applied == true) {
      setState(() {
        _selectedMachineId = tempMachine;
        _selectedPartId = tempPart;
        _selectedShift = tempShift;
      });
      _loadReports();
    }
  }

  Future<void> _exportCsv() async {
    if (_exporting) return;
    setState(() => _exporting = true);
    try {
      final params = <String, String>{};
      if (_selectedDate != null) params['date'] = _formatDateParam(_selectedDate!);
      if (_selectedMachineId != null) params['machine'] = '$_selectedMachineId';
      if (_selectedPartId != null) params['part'] = '$_selectedPartId';
      if (_selectedShift.isNotEmpty) params['shift'] = _selectedShift;

      final uri = Uri.parse(
        '${ApiService.baseUrl}/inspections/daily-production-reports/export_excel/',
      ).replace(queryParameters: params.isEmpty ? null : params);

      final res = await ApiService.authenticatedRequest(
        (headers) => http.get(uri, headers: headers),
      );
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw Exception('Export failed (HTTP ${res.statusCode})');
      }
      final name =
          'Daily_Production_Reports_${_selectedDate != null ? _formatDateParam(_selectedDate!) : 'All'}';
      await FileSaver.instance.saveFile(
        name: name,
        bytes: Uint8List.fromList(res.bodyBytes),
        ext: 'csv',
        mimeType: MimeType.csv,
      );
      _snack('CSV exported');
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), isError: true);
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  Future<void> _downloadPdf(Map<String, dynamic> row) async {
    final id = row['id'] ?? row['report_id'];
    if (id == null) return;
    try {
      final uri = Uri.parse(
        '${ApiService.baseUrl}/inspections/daily-production-reports/$id/export_pdf/',
      );
      final res = await ApiService.authenticatedRequest(
        (headers) => http.get(uri, headers: headers),
      );
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw Exception('PDF download failed (HTTP ${res.statusCode})');
      }
      final path = await FileSaver.instance.saveFile(
        name: 'DPR_${row['machine_code'] ?? 'report'}_${row['date'] ?? ''}',
        bytes: Uint8List.fromList(res.bodyBytes),
        ext: 'pdf',
        mimeType: MimeType.pdf,
      );
      if (path.isNotEmpty) {
        await OpenFilex.open(path);
      }
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), isError: true);
    }
  }

  Future<void> _deleteReport(Map<String, dynamic> row) async {
    final id = row['id'] ?? row['report_id'];
    if (id == null || _deletingId != null) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const LocalizedText('Delete Report?'),
        content: Text(
          'Delete Daily Production Report for ${row['machine_code'] ?? ''} · ${row['date'] ?? ''} (Shift ${row['shift'] ?? ''})? The operator will be able to submit it again.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const LocalizedText('Cancel'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFFDC2626),
              foregroundColor: Colors.white,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const LocalizedText('Delete'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;

    setState(() => _deletingId = id);
    try {
      final res = await ApiService.authenticatedRequest(
        (headers) => http.delete(
          Uri.parse(
            '${ApiService.baseUrl}/inspections/daily-production-reports/$id/',
          ),
          headers: headers,
        ),
      );
      if (res.statusCode >= 200 && res.statusCode < 300) {
        if (!mounted) return;
        setState(() {
          _reports.removeWhere((r) => (r['id'] ?? r['report_id']) == id);
        });
        _snack('Report deleted');
      } else {
        throw Exception('Delete failed (HTTP ${res.statusCode})');
      }
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), isError: true);
    } finally {
      if (mounted) setState(() => _deletingId = null);
    }
  }

  void _showDetailSheet(Map<String, dynamic> row, bool canManage) {
    final ach = num.tryParse('${row['achievement_percentage'] ?? 0}') ?? 0;
    final met = ach >= 100;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => Container(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(ctx).size.height * 0.85,
        ),
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
        child: SafeArea(
          top: false,
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Center(
                  child: Container(
                    width: 40,
                    height: 4,
                    decoration: BoxDecoration(
                      color: _kBorder,
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${row['machine_code'] ?? ''} · ${row['machine_name'] ?? ''}',
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w800,
                              color: _kDark,
                            ),
                          ),
                          Text(
                            '${row['date'] ?? ''} · Shift ${row['shift'] ?? ''}',
                            style: const TextStyle(fontSize: 12.5, color: _kMuted),
                          ),
                        ],
                      ),
                    ),
                    _pill(
                      '$ach%',
                      met ? const Color(0xFF059669) : const Color(0xFFD97706),
                    ),
                  ],
                ),
                const Divider(height: 22, color: _kBorder),
                _detailRow('Part', '${row['part_number'] ?? ''} · ${row['part_name'] ?? ''}'),
                _detailRow('Operation', (row['operation'] ?? '-').toString()),
                _detailRow('Operator', (row['operator_name'] ?? '-').toString()),
                _detailRow('Target Qty', '${row['production_target'] ?? 0}'),
                _detailRow('Completed Qty', '${row['jobs_completed'] ?? 0}'),
                _detailRow('Correct / Pass', '${row['correct_jobs'] ?? 0}'),
                _detailRow('Incorrect / Fail', '${row['incorrect_jobs'] ?? 0}'),
                _detailRow(
                  'CR / MR / RW',
                  '${row['cr_count'] ?? 0} / ${row['mr_count'] ?? 0} / ${row['rw_count'] ?? 0}',
                ),
                if ((row['remarks'] ?? '').toString().trim().isNotEmpty)
                  _detailRow('Remarks', row['remarks'].toString()),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: ElevatedButton.icon(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFF059669),
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(vertical: 12),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        onPressed: () => _downloadPdf(row),
                        icon: const Icon(Icons.download_rounded, size: 18),
                        label: const LocalizedText('Download PDF'),
                      ),
                    ),
                    if (canManage) ...[
                      const SizedBox(width: 8),
                      IconButton.outlined(
                        style: IconButton.styleFrom(
                          foregroundColor: const Color(0xFFDC2626),
                          side: const BorderSide(color: Color(0xFFFCA5A5)),
                          padding: const EdgeInsets.all(12),
                        ),
                        onPressed: () {
                          Navigator.pop(ctx);
                          _deleteReport(row);
                        },
                        icon: const Icon(Icons.delete_outline_rounded),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _detailRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 120,
            child: Text(
              label,
              style: const TextStyle(fontSize: 12.5, color: _kMuted, fontWeight: FontWeight.w600),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: const TextStyle(fontSize: 13, color: _kDark, fontWeight: FontWeight.w700),
            ),
          ),
        ],
      ),
    );
  }

  Widget _pill(String text, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Text(
        text,
        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: color),
      ),
    );
  }

  int _sum(String key) => _reports.fold<int>(
        0,
        (acc, r) => acc + (int.tryParse('${r[key] ?? 0}') ?? 0),
      );

  @override
  Widget build(BuildContext context) {
    final auth = Provider.of<AuthProvider>(context);
    final canManage = auth.hasAccess('production.daily.manage');

    final totalTarget = _sum('production_target');
    final totalDone = _sum('jobs_completed');
    final totalPass = _sum('correct_jobs');
    final totalFail = _sum('incorrect_jobs');
    final activeFiltersCount =
        (_selectedMachineId != null ? 1 : 0) +
        (_selectedPartId != null ? 1 : 0) +
        (_selectedShift.isNotEmpty ? 1 : 0);

    return Scaffold(
      backgroundColor: _kBg,
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.white,
        foregroundColor: _kDark,
        elevation: 0,
        title: const LocalizedText(
          'Daily Production Reports',
          style: TextStyle(fontWeight: FontWeight.w800, fontSize: 17, color: _kDark),
        ),
        actions: [
          IconButton(
            tooltip: 'Export CSV',
            onPressed: _exporting ? null : _exportCsv,
            icon: _exporting
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.file_download_outlined, color: _kDark),
          ),
          IconButton(
            tooltip: 'Refresh',
            onPressed: _loadReports,
            icon: const Icon(Icons.refresh_rounded, color: _kDark),
          ),
        ],
      ),
      body: Column(
        children: [
          // Filter bar
          Container(
            color: Colors.white,
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
            child: Row(
              children: [
                Expanded(
                  child: InkWell(
                    onTap: _pickDate,
                    borderRadius: BorderRadius.circular(12),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                      decoration: BoxDecoration(
                        color: _kBg,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: _kBorder),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.calendar_today_rounded, size: 15, color: _kAccent),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              _selectedDate != null
                                  ? DateFormat('dd MMM yyyy').format(_selectedDate!)
                                  : 'All Dates',
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                color: _kDark,
                              ),
                            ),
                          ),
                          if (_selectedDate != null)
                            GestureDetector(
                              onTap: () {
                                setState(() => _selectedDate = null);
                                _loadReports();
                              },
                              child: const Icon(Icons.close_rounded, size: 16, color: _kMuted),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: activeFiltersCount > 0 ? _kAccent : _kDark,
                    side: BorderSide(
                      color: activeFiltersCount > 0 ? _kAccent : _kBorder,
                    ),
                    backgroundColor: activeFiltersCount > 0 ? _kAccentSoft : Colors.white,
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  onPressed: _openFiltersSheet,
                  icon: const Icon(Icons.tune_rounded, size: 17),
                  label: Text(
                    activeFiltersCount > 0 ? 'Filters ($activeFiltersCount)' : 'Filters',
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ),
          ),
          const Divider(height: 1, color: _kBorder),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                    ? Center(
                        child: Padding(
                          padding: const EdgeInsets.all(24),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(Icons.error_outline_rounded, size: 42, color: Color(0xFFDC2626)),
                              const SizedBox(height: 10),
                              Text(_error!, textAlign: TextAlign.center),
                              const SizedBox(height: 12),
                              ElevatedButton(
                                onPressed: _loadReports,
                                child: const LocalizedText('Retry'),
                              ),
                            ],
                          ),
                        ),
                      )
                    : RefreshIndicator(
                        onRefresh: _loadReports,
                        child: ListView(
                          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
                          children: [
                            // 2x2 Summary KPI Strip
                            Row(
                              children: [
                                Expanded(child: _kpiCard('Target', '$totalTarget', _kDark)),
                                const SizedBox(width: 8),
                                Expanded(child: _kpiCard('Completed', '$totalDone', const Color(0xFF2563EB))),
                              ],
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                Expanded(child: _kpiCard('Correct / Pass', '$totalPass', const Color(0xFF059669))),
                                const SizedBox(width: 8),
                                Expanded(child: _kpiCard('Incorrect / Fail', '$totalFail', const Color(0xFFDC2626))),
                              ],
                            ),
                            const SizedBox(height: 14),
                            Text(
                              'Records (${_reports.length})',
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w800,
                                color: _kMuted,
                              ),
                            ),
                            const SizedBox(height: 8),
                            if (_reports.isEmpty)
                              Container(
                                padding: const EdgeInsets.all(28),
                                decoration: BoxDecoration(
                                  color: Colors.white,
                                  borderRadius: BorderRadius.circular(16),
                                  border: Border.all(color: _kBorder),
                                ),
                                child: const LocalizedText(
                                  'No daily production reports found for the selected filters.',
                                  textAlign: TextAlign.center,
                                  style: TextStyle(color: _kMuted),
                                ),
                              )
                            else
                              ..._reports.map((row) => _buildReportCard(row, canManage)),
                          ],
                        ),
                      ),
          ),
        ],
      ),
    );
  }

  Widget _kpiCard(String label, String value, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: _kBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: const TextStyle(fontSize: 11.5, color: _kMuted, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 2),
          Text(
            value,
            style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: color),
          ),
        ],
      ),
    );
  }

  Widget _buildReportCard(Map<String, dynamic> row, bool canManage) {
    final id = row['id'] ?? row['report_id'];
    final ach = num.tryParse('${row['achievement_percentage'] ?? 0}') ?? 0;
    final met = ach >= 100;

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _kBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '${row['machine_code'] ?? ''} · ${row['part_number'] ?? ''}',
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                    color: _kDark,
                  ),
                ),
              ),
              _pill('Shift ${row['shift'] ?? ''}', const Color(0xFF2563EB)),
              const SizedBox(width: 6),
              _pill(
                '$ach%',
                met ? const Color(0xFF059669) : const Color(0xFFD97706),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            '${row['part_name'] ?? ''}${(row['operation'] ?? '').toString().isNotEmpty ? ' • ${row['operation']}' : ''}',
            style: const TextStyle(fontSize: 12.5, color: _kDark, fontWeight: FontWeight.w500),
          ),
          const SizedBox(height: 2),
          Text(
            '${row['operator_name'] ?? '-'}  ·  ${row['date'] ?? ''}',
            style: const TextStyle(fontSize: 11.5, color: _kMuted),
          ),
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            decoration: BoxDecoration(
              color: _kAccentSoft,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: _kAccentBorder),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                _miniMetric('Target', '${row['production_target'] ?? 0}', _kDark),
                _miniMetric('Done', '${row['jobs_completed'] ?? 0}', const Color(0xFF2563EB)),
                _miniMetric('Pass', '${row['correct_jobs'] ?? 0}', const Color(0xFF059669)),
                _miniMetric('Fail', '${row['incorrect_jobs'] ?? 0}', const Color(0xFFDC2626)),
                _miniMetric(
                  'CR/MR/RW',
                  '${row['cr_count'] ?? 0}/${row['mr_count'] ?? 0}/${row['rw_count'] ?? 0}',
                  _kMuted,
                ),
              ],
            ),
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              TextButton.icon(
                onPressed: () => _showDetailSheet(row, canManage),
                icon: const Icon(Icons.visibility_outlined, size: 17),
                label: const LocalizedText('View'),
              ),
              TextButton.icon(
                style: TextButton.styleFrom(foregroundColor: const Color(0xFF059669)),
                onPressed: () => _downloadPdf(row),
                icon: const Icon(Icons.download_rounded, size: 17),
                label: const LocalizedText('PDF'),
              ),
              if (canManage)
                IconButton(
                  tooltip: 'Delete Entry',
                  onPressed: _deletingId == id ? null : () => _deleteReport(row),
                  icon: const Icon(
                    Icons.delete_outline_rounded,
                    size: 19,
                    color: Color(0xFFDC2626),
                  ),
                  visualDensity: VisualDensity.compact,
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _miniMetric(String label, String value, Color color) {
    return Column(
      children: [
        Text(label, style: const TextStyle(fontSize: 9.5, color: _kMuted, fontWeight: FontWeight.w600)),
        const SizedBox(height: 1),
        Text(value, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: color)),
      ],
    );
  }
}
