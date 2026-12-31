import 'dart:convert';
import 'dart:typed_data';
import 'package:file_saver/file_saver.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:intl/intl.dart';
import 'package:open_filex/open_filex.dart';
import 'package:provider/provider.dart';
import '../providers/company_provider.dart';
import '../services/api_service.dart';
import '../widgets/localized_text.dart';

const _kBg = Color(0xFFF8FAFC);
const _kDark = Color(0xFF0F172A);
const _kMuted = Color(0xFF64748B);
const _kBorder = Color(0xFFE2E8F0);
const _kEmerald = Color(0xFF059669);
const _kBlue = Color(0xFF2563EB);
const _kAmber = Color(0xFFD97706);
const _kRed = Color(0xFFDC2626);

class OeeReportScreen extends StatefulWidget {
  const OeeReportScreen({super.key});

  @override
  State<OeeReportScreen> createState() => _OeeReportScreenState();
}

class _OeeReportScreenState extends State<OeeReportScreen> {
  List<Map<String, dynamic>> _machines = [];
  List<Map<String, dynamic>> _rows = [];

  String _selectedMachineCode = 'ALL';
  String _selectedShift = '';
  DateTime _fromDate = DateTime(DateTime.now().year, DateTime.now().month, 1);
  DateTime _toDate = DateTime.now();

  bool _loadingMachines = true;
  bool _loadingData = false;
  bool _downloading = false;
  bool _showEmptyDays = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadMachines();
  }

  String _fmtDate(DateTime d) => DateFormat('yyyy-MM-dd').format(d);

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

  double _num(dynamic v) => double.tryParse('${v ?? 0}') ?? 0.0;

  String _fmtDuration(dynamic raw) {
    final total = _num(raw);
    if (total < 60) {
      final isWhole = total == total.roundToDouble();
      final valStr = isWhole ? total.toInt().toString() : total.toStringAsFixed(1);
      return '$valStr ${total == 1 ? 'min' : 'mins'}';
    }
    final wholeMins = total.round();
    final hrs = wholeMins ~/ 60;
    final mins = wholeMins % 60;
    final hrLabel = hrs == 1 ? 'hr' : 'hrs';
    if (mins == 0) return '$hrs $hrLabel';
    final minLabel = mins == 1 ? 'min' : 'mins';
    return '$hrs $hrLabel $mins $minLabel';
  }

  Color _oeeColor(double pct) {
    if (pct >= 85) return _kEmerald;
    if (pct >= 65) return _kAmber;
    return _kRed;
  }

  void _snack(String msg, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        backgroundColor: isError ? _kRed : _kEmerald,
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  Future<void> _loadMachines() async {
    setState(() {
      _loadingMachines = true;
      _error = null;
    });
    try {
      final res = await ApiService.authenticatedRequest(
        (headers) => http.get(
          Uri.parse('${ApiService.baseUrl}/machines/'),
          headers: headers,
        ),
      );
      if (res.statusCode >= 200 && res.statusCode < 300) {
        final list = _extractList(jsonDecode(res.body));
        if (!mounted) return;
        setState(() {
          _machines = list;
        });
        await _loadOeeData();
      } else {
        throw Exception('Failed to load machines (HTTP ${res.statusCode})');
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loadingMachines = false);
    }
  }

  Future<void> _loadOeeData() async {
    setState(() {
      _loadingData = true;
      _error = null;
    });
    try {
      final params = <String, String>{
        'machine': _selectedMachineCode,
        'shift': _selectedShift.isEmpty ? 'ALL' : _selectedShift,
        'start_date': _fmtDate(_fromDate),
        'end_date': _fmtDate(_toDate),
      };
      final uri = Uri.parse(
        '${ApiService.baseUrl}/analytics/oee-report/data/',
      ).replace(queryParameters: params);

      final res = await ApiService.authenticatedRequest(
        (headers) => http.get(uri, headers: headers),
      );
      if (res.statusCode >= 200 && res.statusCode < 300) {
        final decoded = jsonDecode(res.body);
        final rawList = (decoded is Map && decoded['data'] is List)
            ? (decoded['data'] as List)
            : const [];
        if (!mounted) return;
        setState(() {
          _rows = rawList
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList();
        });
      } else {
        throw Exception('Failed to load OEE data (HTTP ${res.statusCode})');
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _rows = [];
      });
    } finally {
      if (mounted) setState(() => _loadingData = false);
    }
  }

  Future<void> _downloadExcel() async {
    if (_downloading) return;
    setState(() => _downloading = true);
    try {
      final params = <String, String>{
        'machine': _selectedMachineCode,
        'shift': _selectedShift.isEmpty ? 'ALL' : _selectedShift,
        'start_date': _fmtDate(_fromDate),
        'end_date': _fmtDate(_toDate),
      };
      final uri = Uri.parse(
        '${ApiService.baseUrl}/analytics/oee-report/export/',
      ).replace(queryParameters: params);

      final res = await ApiService.authenticatedRequest(
        (headers) => http.get(uri, headers: headers),
      );
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw Exception('Excel download failed (HTTP ${res.statusCode})');
      }
      final filename =
          'OEE_Report_${_selectedMachineCode}_${_fmtDate(_fromDate)}_to_${_fmtDate(_toDate)}';
      final path = await FileSaver.instance.saveFile(
        name: filename,
        bytes: Uint8List.fromList(res.bodyBytes),
        ext: 'xlsx',
        mimeType: MimeType.microsoftExcel,
      );
      if (path.isNotEmpty) {
        await OpenFilex.open(path);
      }
      _snack('OEE Excel downloaded');
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), isError: true);
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  Future<void> _pickMachine() async {
    final searchCtrl = TextEditingController();
    final picked = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) {
          final q = searchCtrl.text.trim().toLowerCase();
          final allOptions = <Map<String, dynamic>>[
            {'machine_code': 'ALL', 'name': 'All Machines'},
            ..._machines,
          ];
          final filtered = q.isEmpty
              ? allOptions
              : allOptions.where((m) {
                  final text = '${m['machine_code']} ${m['name']}'.toLowerCase();
                  return text.contains(q);
                }).toList();

          return Padding(
            padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom),
            child: Container(
              constraints: BoxConstraints(
                maxHeight: MediaQuery.of(ctx).size.height * 0.72,
              ),
              decoration: const BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
              ),
              child: SafeArea(
                top: false,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const SizedBox(height: 10),
                    Container(
                      width: 40,
                      height: 4,
                      decoration: BoxDecoration(
                        color: _kBorder,
                        borderRadius: BorderRadius.circular(99),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(20, 12, 12, 8),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              'Select Machine (${filtered.length})',
                              style: const TextStyle(
                                fontSize: 17,
                                fontWeight: FontWeight.w800,
                                color: _kDark,
                              ),
                            ),
                          ),
                          IconButton(
                            onPressed: () => Navigator.pop(ctx),
                            icon: const Icon(Icons.close_rounded, color: _kMuted),
                          ),
                        ],
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                      child: TextField(
                        controller: searchCtrl,
                        autofocus: true,
                        onChanged: (_) => setLocal(() {}),
                        decoration: InputDecoration(
                          hintText: 'Search machine...',
                          prefixIcon: const Icon(Icons.search_rounded, size: 20),
                          isDense: true,
                          filled: true,
                          fillColor: _kBg,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: const BorderSide(color: _kBorder),
                          ),
                        ),
                      ),
                    ),
                    const Divider(height: 1, color: _kBorder),
                    Flexible(
                      child: ListView.separated(
                        shrinkWrap: true,
                        itemCount: filtered.length,
                        separatorBuilder: (_, _) =>
                            const Divider(height: 1, color: Color(0xFFF1F5F9)),
                        itemBuilder: (_, idx) {
                          final m = filtered[idx];
                          final code = m['machine_code']?.toString() ?? '';
                          final sel = code == _selectedMachineCode;
                          return ListTile(
                            dense: true,
                            title: Text(
                              code == 'ALL'
                                  ? 'All Machines'
                                  : '$code · ${m['name'] ?? ''}',
                              style: TextStyle(
                                fontWeight: sel ? FontWeight.w700 : FontWeight.w500,
                                color: sel ? _kEmerald : _kDark,
                              ),
                            ),
                            trailing: sel
                                ? const Icon(Icons.check_rounded, color: _kEmerald)
                                : null,
                            onTap: () => Navigator.pop(ctx, code),
                          );
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
    if (picked != null && picked != _selectedMachineCode) {
      setState(() => _selectedMachineCode = picked);
      _loadOeeData();
    }
  }

  Future<void> _pickDate({required bool isFrom}) async {
    final initial = isFrom ? _fromDate : _toDate;
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(2024),
      lastDate: DateTime.now().add(const Duration(days: 1)),
    );
    if (picked == null) return;
    setState(() {
      if (isFrom) {
        _fromDate = picked;
        if (_fromDate.isAfter(_toDate)) _toDate = _fromDate;
      } else {
        _toDate = picked;
        if (_toDate.isBefore(_fromDate)) _fromDate = _toDate;
      }
    });
    _loadOeeData();
  }

  void _showDayDetail(Map<String, dynamic> row) {
    final dt = row['downtimes'] is Map
        ? Map<String, dynamic>.from(row['downtimes'] as Map)
        : <String, dynamic>{};
    final oee = _num(row['oee']);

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
                            '${row['date'] ?? ''} · Shift ${row['shift'] ?? ''}',
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w800,
                              color: _kDark,
                            ),
                          ),
                          Text(
                            (row['operator_name'] ?? '').toString().isNotEmpty
                                ? '${row['machine_code'] ?? _selectedMachineCode}  ·  Operator: ${row['operator_name']}'
                                : (row['machine_code']?.toString() ?? _selectedMachineCode),
                            style: const TextStyle(fontSize: 12.5, color: _kMuted),
                          ),
                        ],
                      ),
                    ),
                    _pill('${oee.toStringAsFixed(1)}% OEE', _oeeColor(oee)),
                  ],
                ),
                const Divider(height: 22, color: _kBorder),
                _detailRow('Availability', '${row['availability'] ?? 0}%'),
                _detailRow('Performance', '${row['performance'] ?? 0}%'),
                _detailRow('Quality Rate', '${row['quality_rate'] ?? 0}%'),
                const Divider(height: 18, color: _kBorder),
                _detailRow('Total Shift Time', _fmtDuration(row['net_available'])),
                _detailRow('Downtime Losses', _fmtDuration(row['downtime_losses'])),
                _detailRow('Machine Active Time', _fmtDuration(row['operating_time'])),
                const Divider(height: 18, color: _kBorder),
                _detailRow('Total Qty', '${row['total_qty'] ?? 0}'),
                _detailRow('Cycle Time', _fmtDuration(row['cycle_time'])),
                _detailRow('Rejections', '${row['rejection'] ?? 0}'),
                const SizedBox(height: 10),
                const LocalizedText(
                  'Downtime Breakdown',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: _kMuted),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    _pill('ST: ${_fmtDuration(dt['st'])}', _kMuted),
                    _pill('NL: ${_fmtDuration(dt['nl'])}', _kMuted),
                    _pill('NO: ${_fmtDuration(dt['no'])}', _kMuted),
                    _pill('MM: ${_fmtDuration(dt['mm'])}', _kMuted),
                    _pill('OW: ${_fmtDuration(dt['ow'])}', _kMuted),
                    _pill('PF: ${_fmtDuration(dt['pf'])}', _kMuted),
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
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(
            child: Text(label, style: const TextStyle(fontSize: 13, color: _kMuted)),
          ),
          Text(
            value,
            style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, color: _kDark),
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
        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: color),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final availableShifts = Provider.of<CompanyProvider>(context).availableShifts;
    final submitted = _rows.where((r) => r['has_report'] == true).toList();
    double avg(String key) {
      if (submitted.isEmpty) return 0.0;
      final sum = submitted.fold<double>(0, (acc, r) => acc + _num(r[key]));
      return sum / submitted.length;
    }

    final avgOee = avg('oee');
    final avgAvail = avg('availability');
    final avgPerf = avg('performance');
    final avgQual = avg('quality_rate');

    final visibleRows = _showEmptyDays ? _rows : submitted;
    final selectedMachine = _machines.cast<Map<String, dynamic>?>().firstWhere(
          (m) => m?['machine_code']?.toString() == _selectedMachineCode,
          orElse: () => null,
        );

    return Scaffold(
      backgroundColor: _kBg,
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.white,
        foregroundColor: _kDark,
        elevation: 0,
        title: const LocalizedText(
          'OEE Report',
          style: TextStyle(fontWeight: FontWeight.w800, fontSize: 18, color: _kDark),
        ),
        actions: [
          IconButton(
            tooltip: 'Download Excel',
            onPressed: (_downloading || submitted.isEmpty) ? null : _downloadExcel,
            icon: _downloading
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.file_download_outlined, color: _kEmerald),
          ),
          IconButton(
            tooltip: 'Refresh',
            onPressed: _loadOeeData,
            icon: const Icon(Icons.refresh_rounded, color: _kDark),
          ),
        ],
      ),
      body: _loadingMachines
          ? const Center(child: CircularProgressIndicator())
          : Column(
              children: [
                // Compact Filters
                Container(
                  color: Colors.white,
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                  child: Column(
                    children: [
                      InkWell(
                        onTap: _machines.isEmpty ? null : _pickMachine,
                        borderRadius: BorderRadius.circular(12),
                        child: Container(
                          width: double.infinity,
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                          decoration: BoxDecoration(
                            color: _kBg,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: _kBorder),
                          ),
                          child: Row(
                            children: [
                              const Icon(Icons.precision_manufacturing_outlined,
                                  size: 18, color: _kEmerald),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  _selectedMachineCode == 'ALL'
                                      ? 'All Machines'
                                      : (selectedMachine != null
                                          ? '${selectedMachine['machine_code']} · ${selectedMachine['name']}'
                                          : _selectedMachineCode),
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 14,
                                    color: _kDark,
                                  ),
                                ),
                              ),
                              const Icon(Icons.search_rounded, size: 18, color: _kMuted),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(child: _dateButton('From', _fromDate, () => _pickDate(isFrom: true))),
                          const SizedBox(width: 8),
                          Expanded(child: _dateButton('To', _toDate, () => _pickDate(isFrom: false))),
                        ],
                      ),
                      const SizedBox(height: 8),
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          children: [
                            for (final s in [
                              ('', 'All Shifts'),
                              ...availableShifts.map((sh) => (sh, 'Shift $sh')),
                            ])
                              Padding(
                                padding: const EdgeInsets.only(right: 6),
                                child: ChoiceChip(
                                  label: Text(s.$2, style: const TextStyle(fontSize: 12)),
                                  selected: _selectedShift == s.$1,
                                  visualDensity: VisualDensity.compact,
                                  onSelected: (_) {
                                    setState(() => _selectedShift = s.$1);
                                    _loadOeeData();
                                  },
                                ),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1, color: _kBorder),
                Expanded(
                  child: _loadingData
                      ? const Center(child: CircularProgressIndicator())
                      : _error != null
                          ? Center(
                              child: Padding(
                                padding: const EdgeInsets.all(24),
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    const Icon(Icons.error_outline_rounded, size: 42, color: _kRed),
                                    const SizedBox(height: 10),
                                    Text(_error!, textAlign: TextAlign.center),
                                    const SizedBox(height: 12),
                                    ElevatedButton(
                                      onPressed: _loadOeeData,
                                      child: const LocalizedText('Retry'),
                                    ),
                                  ],
                                ),
                              ),
                            )
                          : RefreshIndicator(
                              onRefresh: _loadOeeData,
                              child: ListView(
                                padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
                                children: [
                                  // 2x2 KPI Cards
                                  Row(
                                    children: [
                                      Expanded(child: _kpiCard('OEE', avgOee, _oeeColor(avgOee))),
                                      const SizedBox(width: 8),
                                      Expanded(child: _kpiCard('Availability', avgAvail, _kBlue)),
                                    ],
                                  ),
                                  const SizedBox(height: 8),
                                  Row(
                                    children: [
                                      Expanded(child: _kpiCard('Performance', avgPerf, _kAmber)),
                                      const SizedBox(width: 8),
                                      Expanded(child: _kpiCard('Quality', avgQual, _kEmerald)),
                                    ],
                                  ),
                                  // Scrollable Daily OEE Bar Chart
                                  if (submitted.isNotEmpty) ...[
                                    const SizedBox(height: 14),
                                    _buildOeeBarChart(submitted),
                                  ],
                                  const SizedBox(height: 14),
                                  Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          'Daily Breakdown (${visibleRows.length})',
                                          style: const TextStyle(
                                            fontSize: 13,
                                            fontWeight: FontWeight.w800,
                                            color: _kMuted,
                                          ),
                                        ),
                                      ),
                                      Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          const Text('Empty days', style: TextStyle(fontSize: 11.5, color: _kMuted)),
                                          Switch.adaptive(
                                            value: _showEmptyDays,
                                            onChanged: (v) => setState(() => _showEmptyDays = v),
                                          ),
                                        ],
                                      ),
                                    ],
                                  ),
                                  if (visibleRows.isEmpty)
                                    Container(
                                      padding: const EdgeInsets.all(28),
                                      decoration: BoxDecoration(
                                        color: Colors.white,
                                        borderRadius: BorderRadius.circular(16),
                                        border: Border.all(color: _kBorder),
                                      ),
                                      child: const LocalizedText(
                                        'No submitted OEE records found for this machine and date range.',
                                        textAlign: TextAlign.center,
                                        style: TextStyle(color: _kMuted),
                                      ),
                                    )
                                  else
                                    ...visibleRows.map(_buildDayCard),
                                ],
                              ),
                            ),
                ),
              ],
            ),
    );
  }

  Widget _dateButton(String label, DateTime date, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: _kBg,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: _kBorder),
        ),
        child: Row(
          children: [
            const Icon(Icons.calendar_today_rounded, size: 13, color: _kMuted),
            const SizedBox(width: 6),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(label, style: const TextStyle(fontSize: 9.5, color: _kMuted)),
                  Text(
                    DateFormat('dd MMM yyyy').format(date),
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: _kDark),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _kpiCard(String label, double value, Color color) {
    return Container(
      padding: const EdgeInsets.all(14),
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
            '${value.toStringAsFixed(1)}%',
            style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: color),
          ),
          const SizedBox(height: 6),
          ClipRRect(
            borderRadius: BorderRadius.circular(99),
            child: LinearProgressIndicator(
              value: (value / 100).clamp(0.0, 1.0),
              minHeight: 5,
              backgroundColor: const Color(0xFFF1F5F9),
              color: color,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildOeeBarChart(List<Map<String, dynamic>> submitted) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _kBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const LocalizedText(
            'OEE Trend (tap a bar for details)',
            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: _kDark),
          ),
          const SizedBox(height: 12),
          SizedBox(
            height: 140,
            child: ListView.builder(
              scrollDirection: Axis.horizontal,
              itemCount: submitted.length,
              itemBuilder: (_, idx) {
                final row = submitted[idx];
                final oee = _num(row['oee']).clamp(0.0, 100.0);
                final color = _oeeColor(oee);
                final rawDate = (row['date'] ?? '').toString();
                final shortDate = rawDate.length >= 10 ? rawDate.substring(5) : rawDate;
                return GestureDetector(
                  onTap: () => _showDayDetail(row),
                  child: Container(
                    width: 46,
                    margin: const EdgeInsets.only(right: 8),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        Text(
                          '${oee.toStringAsFixed(0)}%',
                          style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: color),
                        ),
                        const SizedBox(height: 4),
                        Container(
                          height: 82 * (oee / 100),
                          width: 24,
                          decoration: BoxDecoration(
                            color: color,
                            borderRadius: BorderRadius.circular(6),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          '$shortDate\n${row['shift'] ?? ''}',
                          textAlign: TextAlign.center,
                          style: const TextStyle(fontSize: 9, color: _kMuted, height: 1.1),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDayCard(Map<String, dynamic> row) {
    final hasReport = row['has_report'] == true;
    final oee = _num(row['oee']);
    return InkWell(
      onTap: hasReport ? () => _showDayDetail(row) : null,
      borderRadius: BorderRadius.circular(14),
      child: Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: _kBorder),
        ),
        child: hasReport
            ? Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          _selectedMachineCode == 'ALL' &&
                                  (row['machine_code'] ?? '').toString().isNotEmpty
                              ? '${row['machine_code']}  ·  ${row['date'] ?? ''}  ·  Shift ${row['shift'] ?? ''}'
                              : '${row['date'] ?? ''}  ·  Shift ${row['shift'] ?? ''}',
                          style: const TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                            color: _kDark,
                          ),
                        ),
                      ),
                      _pill('${oee.toStringAsFixed(1)}%', _oeeColor(oee)),
                    ],
                  ),
                  if ((row['operator_name'] ?? '').toString().isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(
                      'Operator: ${row['operator_name']}',
                      style: const TextStyle(fontSize: 12, color: _kMuted, fontWeight: FontWeight.w500),
                    ),
                  ],
                  const SizedBox(height: 8),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      _mini('Avail', '${row['availability'] ?? 0}%', _kBlue),
                      _mini('Perf', '${row['performance'] ?? 0}%', _kAmber),
                      _mini('Qual', '${row['quality_rate'] ?? 0}%', _kEmerald),
                      _mini('Qty', '${row['total_qty'] ?? 0}', _kDark),
                      _mini('Loss', _fmtDuration(row['downtime_losses']), _kRed),
                    ],
                  ),
                ],
              )
            : Row(
                children: [
                  Expanded(
                    child: Text(
                      '${row['date'] ?? ''}  ·  Shift ${row['shift'] ?? ''}',
                      style: const TextStyle(fontSize: 13, color: _kMuted, fontWeight: FontWeight.w600),
                    ),
                  ),
                  const Text('No Report', style: TextStyle(fontSize: 11.5, color: _kMuted)),
                ],
              ),
      ),
    );
  }

  Widget _mini(String label, String value, Color color) {
    return Column(
      children: [
        Text(label, style: const TextStyle(fontSize: 10, color: _kMuted, fontWeight: FontWeight.w600)),
        Text(value, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: color)),
      ],
    );
  }
}
