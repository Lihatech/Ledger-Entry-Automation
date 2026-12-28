import '../widgets/localized_text.dart';
import 'package:flutter/material.dart';

import '../services/api_service.dart';

class PdiReportScreen extends StatefulWidget {
  const PdiReportScreen({super.key});

  @override
  State<PdiReportScreen> createState() => _PdiReportScreenState();
}

class _PdiReportScreenState extends State<PdiReportScreen> {
  static const String _customCompanyKey = '__custom__';

  List<String> _companies = [];
  List<Map<String, dynamic>> _parts = [];
  List<Map<String, dynamic>> _templates = [];
  List<dynamic> _parameters = [];

  String? _selectedCompany;
  int? _partId;
  int? _templateId;
  int? _machineId;
  String? _reportId;
  int _sample = 1;
  final Set<int> _completedSamples = {};
  bool _loading = true;
  bool _saving = false;
  String? _error;

  final TextEditingController _customCompanyController = TextEditingController();
  final TextEditingController _invoiceController = TextEditingController();
  final Map<String, TextEditingController> _controllers = {};
  final Map<String, String> _visualJudgements = {};
  final ScrollController _scrollController = ScrollController();
  int _selectionRequest = 0;

  @override
  void initState() {
    super.initState();
    _loadFinalOptions();
  }

  @override
  void dispose() {
    _scrollController.dispose();
    _customCompanyController.dispose();
    _invoiceController.dispose();
    for (final controller in _controllers.values) {
      controller.dispose();
    }
    super.dispose();
  }

  String get _resolvedCompanyName {
    if (_selectedCompany == _customCompanyKey) {
      return _customCompanyController.text.trim();
    }
    return (_selectedCompany ?? '').trim();
  }

  Future<void> _loadFinalOptions() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiService.getPdiFinalOptions();
      if (!mounted) return;
      final companies = ((data['companies'] as List<dynamic>?) ?? [])
          .map((e) => e.toString().trim())
          .where((e) => e.isNotEmpty)
          .toList();
      final parts = ((data['parts'] as List<dynamic>?) ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();

      setState(() {
        _companies = companies;
        _parts = parts;
        _selectedCompany = companies.isNotEmpty ? companies.first : _customCompanyKey;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  Future<void> _selectPart(int? partId) async {
    if (partId == null) return;
    final part = _parts.firstWhere(
      (p) => p['id'] == partId,
      orElse: () => <String, dynamic>{},
    );
    if (part.isEmpty) return;

    final templates = ((part['templates'] as List<dynamic>?) ?? [])
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();

    setState(() {
      _partId = partId;
      _templates = templates;
      _templateId = templates.isNotEmpty ? templates.first['id'] as int : null;
      _machineId = (templates.isNotEmpty ? templates.first['machine_id'] : part['machine_id']) as int?;
      _parameters = [];
      _reportId = null;
      _sample = 1;
      _completedSamples.clear();
      _error = null;
    });

    if (templates.isNotEmpty) {
      await _loadTemplateReport(templates.first['id'] as int);
    }
  }

  Future<void> _loadTemplateReport(int? templateId) async {
    if (templateId == null) return;
    final request = ++_selectionRequest;
    final tmpl = _templates.firstWhere(
      (t) => t['id'] == templateId,
      orElse: () => <String, dynamic>{},
    );
    final machineId = (tmpl['machine_id'] ?? _machineId) as int?;

    setState(() {
      _templateId = templateId;
      _machineId = machineId;
      _parameters = [];
      _reportId = null;
      _sample = 1;
      _completedSamples.clear();
      _loading = true;
      _error = null;
    });

    try {
      final report = await ApiService.createPdiReport(
        machineId: machineId,
        templateId: templateId,
        customerName: _resolvedCompanyName,
        invoiceNumber: _invoiceController.text.trim(),
      );
      if (!mounted) return;
      if (request != _selectionRequest || _templateId != templateId) return;

      final parameters = (report['parameter_snapshot'] as List<dynamic>?) ??
          ((tmpl['parameters'] as List<dynamic>?) ?? []);
      _restoreReadings(parameters, report['readings'] as List<dynamic>? ?? const []);

      // Determine which X1..X5 samples already have all readings restored
      final restoredDone = <int>{};
      for (var s = 1; s <= 5; s++) {
        if (_hasAllInputsForSample(parameters, s)) {
          restoredDone.add(s);
        } else {
          break;
        }
      }
      var nextSample = 1;
      for (var s = 1; s <= 5; s++) {
        if (!restoredDone.contains(s)) {
          nextSample = s;
          break;
        }
        nextSample = 5;
      }

      setState(() {
        _parameters = parameters;
        _reportId = report['report_id']?.toString();
        _completedSamples
          ..clear()
          ..addAll(restoredDone);
        _sample = nextSample;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      if (request != _selectionRequest || _templateId != templateId) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  void _restoreReadings(List<dynamic> parameters, List<dynamic> readings) {
    final byId = {for (final raw in readings) '${raw['parameter_id']}_${raw['sample_number']}': raw};
    for (final raw in parameters) {
      final parameter = Map<String, dynamic>.from(raw as Map);
      final id = parameter['id'] as int;
      final isVisual = _isVisualParam(parameter);
      for (var sample = 1; sample <= 5; sample++) {
        final reading = byId['${id}_$sample'];
        if (reading == null) continue;
        final key = '${id}_$sample';
        if (isVisual) {
          _visualJudgements[key] = reading['judgement']?.toString() ?? 'pass';
        } else {
          final controller = _controllers.putIfAbsent(key, () => TextEditingController());
          controller.text = reading['value_text']?.toString() ?? reading['numeric_value']?.toString() ?? '';
        }
      }
    }
  }

  bool _isVisualParam(Map<String, dynamic> parameter) {
    final mt = (parameter['measurement_type'] ?? '').toString().toLowerCase();
    return mt == 'visual' || mt == 'pass_fail' || mt == 'attribute';
  }

  bool _isParamFilled(Map<String, dynamic> parameter, int sampleNum) {
    final id = parameter['id'] as int;
    final key = '${id}_$sampleNum';
    if (_isVisualParam(parameter)) {
      return (_visualJudgements[key] ?? 'pass').isNotEmpty;
    }
    final text = _controllers[key]?.text.trim() ?? '';
    return text.isNotEmpty && double.tryParse(text) != null;
  }

  bool _hasAllInputsForSample(List<dynamic> params, int sampleNum) {
    if (params.isEmpty) return false;
    for (final raw in params) {
      final parameter = Map<String, dynamic>.from(raw as Map);
      if (!_isParamFilled(parameter, sampleNum)) return false;
    }
    return true;
  }

  bool get _isCurrentSampleComplete => _hasAllInputsForSample(_parameters, _sample);

  bool get _isAllFiveComplete {
    if (_parameters.isEmpty) return false;
    for (var s = 1; s <= 5; s++) {
      if (!_hasAllInputsForSample(_parameters, s)) return false;
    }
    return true;
  }

  bool _isSampleUnlocked(int sampleNum) {
    if (sampleNum <= 1) return true;
    return _completedSamples.contains(sampleNum - 1);
  }

  Future<bool> _saveCurrentJobReadings() async {
    if (_reportId == null) return false;
    final reportId = _reportId!;
    final sampleNumber = _sample;
    final tasks = <Future<dynamic>>[];

    for (final raw in _parameters) {
      final parameter = Map<String, dynamic>.from(raw as Map);
      final parameterId = parameter['id'] as int;
      final key = '${parameterId}_$sampleNumber';
      final isVisual = _isVisualParam(parameter);

      if (isVisual) {
        final judgement = _visualJudgements[key] ?? 'pass';
        tasks.add(ApiService.savePdiReading(
          reportId: reportId,
          parameterId: parameterId,
          sampleNumber: sampleNumber,
          judgement: judgement,
        ));
      } else {
        final value = _controllers[key]?.text.trim() ?? '';
        if (value.isEmpty || double.tryParse(value) == null) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text('Enter a valid value for ${parameter['parameter_code']} — ${parameter['parameter_name']} (X$sampleNumber)'),
                backgroundColor: const Color(0xFFD97706),
              ),
            );
          }
          return false;
        }
        tasks.add(ApiService.savePdiReading(
          reportId: reportId,
          parameterId: parameterId,
          sampleNumber: sampleNumber,
          numericValue: value,
        ));
      }
    }

    await Future.wait(tasks);
    return true;
  }

  Future<void> _nextOrSubmit() async {
    if (_reportId == null || _templateId == null || _saving) return;
    final company = _resolvedCompanyName;
    if (company.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: LocalizedText('Please select or enter Company Name')),
      );
      return;
    }
    setState(() => _saving = true);
    try {
      await ApiService.createPdiReport(
        machineId: _machineId,
        templateId: _templateId!,
        customerName: company,
        invoiceNumber: _invoiceController.text.trim(),
      );

      final saved = await _saveCurrentJobReadings();
      if (!saved || !mounted) return;

      _completedSamples.add(_sample);

      if (_sample < 5) {
        setState(() {
          _sample += 1;
        });
        if (_scrollController.hasClients) {
          _scrollController.animateTo(
            0,
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOut,
          );
        }
      } else {
        if (!_isAllFiveComplete) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: LocalizedText('Fill all parameters for all 5 parts (X1–X5) before submitting.'),
              backgroundColor: Color(0xFFD97706),
            ),
          );
          return;
        }
        await ApiService.submitPdiReport(_reportId!);
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: LocalizedText('Complete PDI report (X1–X5) submitted for review'),
            backgroundColor: Color(0xFF059669),
          ),
        );
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _buildHeaderBanner() {
    final selectedPart = _parts.firstWhere(
      (p) => p['id'] == _partId,
      orElse: () => <String, dynamic>{},
    );
    final partLabel = selectedPart.isNotEmpty
        ? '${selectedPart['part_number']} — ${selectedPart['part_name']}'
        : 'Select Company & Part';

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE2E8F0)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.04),
            blurRadius: 10,
            offset: const Offset(0, 3),
          ),
        ],
      ),
      child: Row(
        children: [
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFFEFF6FF),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFBFDBFE)),
            ),
            child: const Icon(
              Icons.fact_check_rounded,
              color: Color(0xFF2563EB),
              size: 26,
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const LocalizedText(
                  'Pre-Dispatch Inspection',
                  style: TextStyle(
                    color: Color(0xFF0F172A),
                    fontWeight: FontWeight.bold,
                    fontSize: 15,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  _parameters.isNotEmpty
                      ? '$partLabel  •  ${_parameters.length} params'
                      : partLabel,
                  style: const TextStyle(color: Color(0xFF64748B), fontSize: 12),
                ),
              ],
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(
              color: const Color(0xFFECFDF5),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: const Color(0xFFA7F3D0)),
            ),
            child: Text(
              '${_completedSamples.length}/5 done',
              style: const TextStyle(
                color: Color(0xFF059669),
                fontSize: 11,
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSampleSelectorRow() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const LocalizedText(
          'PDI PART SAMPLES (X1 - X5)',
          style: TextStyle(
            color: Color(0xFF475569),
            fontSize: 11,
            fontWeight: FontWeight.bold,
            letterSpacing: 1.0,
          ),
        ),
        const SizedBox(height: 10),
        Row(
          children: List.generate(5, (index) {
            final sampleNum = index + 1;
            final isCompleted = _completedSamples.contains(sampleNum);
            final isActive = sampleNum == _sample;
            final isUnlocked = _isSampleUnlocked(sampleNum);

            final Color bgColor;
            final Color borderColor;
            final Color fgColor;
            final IconData iconData;

            if (isActive) {
              bgColor = const Color(0xFFEFF6FF);
              borderColor = const Color(0xFF2563EB);
              fgColor = const Color(0xFF2563EB);
              iconData = Icons.play_circle_fill_rounded;
            } else if (isCompleted) {
              bgColor = const Color(0xFFECFDF5);
              borderColor = const Color(0xFFA7F3D0);
              fgColor = const Color(0xFF059669);
              iconData = Icons.check_circle_rounded;
            } else if (isUnlocked) {
              bgColor = Colors.white;
              borderColor = const Color(0xFFE2E8F0);
              fgColor = const Color(0xFF475569);
              iconData = Icons.play_arrow_rounded;
            } else {
              bgColor = const Color(0xFFF1F5F9);
              borderColor = const Color(0xFFE2E8F0);
              fgColor = const Color(0xFF94A3B8);
              iconData = Icons.lock_outline_rounded;
            }

            return Expanded(
              child: Padding(
                padding: EdgeInsets.only(right: sampleNum < 5 ? 8 : 0),
                child: Material(
                  color: bgColor,
                  borderRadius: BorderRadius.circular(12),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(12),
                    onTap: () {
                      if (!isUnlocked) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(
                            content: Text('Complete all parameters for X${sampleNum - 1} first to unlock X$sampleNum.'),
                            backgroundColor: const Color(0xFF475569),
                            duration: const Duration(seconds: 2),
                          ),
                        );
                        return;
                      }
                      setState(() => _sample = sampleNum);
                    },
                    child: Container(
                      padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: borderColor,
                          width: isActive ? 1.8 : 1.0,
                        ),
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(iconData, size: 18, color: fgColor),
                          const SizedBox(height: 4),
                          Text(
                            'X$sampleNum',
                            style: TextStyle(
                              color: fgColor,
                              fontWeight: FontWeight.bold,
                              fontSize: 12,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            );
          }),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final canProceedCurrent = _isCurrentSampleComplete;
    final canSubmitAll = _sample == 5 && _isAllFiveComplete;

    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      appBar: AppBar(
        backgroundColor: Colors.white,
        elevation: 1,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_rounded, color: Color(0xFF0F172A)),
          onPressed: () => Navigator.pop(context),
        ),
        title: const LocalizedText(
          'PDI Report',
          style: TextStyle(
            color: Color(0xFF0F172A),
            fontWeight: FontWeight.bold,
            fontSize: 18,
          ),
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh_rounded, color: Color(0xFF2563EB)),
            onPressed: _loadFinalOptions,
          ),
        ],
      ),
      body: _loading && _parts.isEmpty && _error == null
          ? const Center(child: CircularProgressIndicator(color: Color(0xFF2563EB)))
          : RefreshIndicator(
              onRefresh: _loadFinalOptions,
              color: const Color(0xFF2563EB),
              child: ListView(
                controller: _scrollController,
                padding: const EdgeInsets.all(20),
                children: [
                  _buildHeaderBanner(),
                  const SizedBox(height: 16),
                  if (_error != null)
                    Container(
                      padding: const EdgeInsets.all(12),
                      margin: const EdgeInsets.only(bottom: 12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFEF2F2),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFFFECACA)),
                      ),
                      child: Text(_error!, style: const TextStyle(color: Color(0xFFB91C1C), fontSize: 13)),
                    ),
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: const Color(0xFFE2E8F0)),
                    ),
                    child: Column(
                      children: [
                        DropdownButtonFormField<String>(
                          value: _selectedCompany,
                          decoration: InputDecoration(
                            label: LocalizedText('Company Name *'),
                            filled: true,
                            fillColor: const Color(0xFFF8FAFC),
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          items: [
                            ..._companies.map((company) => DropdownMenuItem<String>(
                                  value: company,
                                  child: Text(company),
                                )),
                            const DropdownMenuItem<String>(
                              value: _customCompanyKey,
                              child: LocalizedText('+ Enter other company...'),
                            ),
                          ],
                          onChanged: (value) => setState(() => _selectedCompany = value),
                        ),
                        if (_selectedCompany == _customCompanyKey) ...[
                          const SizedBox(height: 12),
                          TextField(
                            controller: _customCompanyController,
                            decoration: InputDecoration(
                              label: LocalizedText('Enter Company Name *'),
                              filled: true,
                              fillColor: const Color(0xFFF8FAFC),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                            ),
                          ),
                        ],
                        const SizedBox(height: 12),
                        DropdownButtonFormField<int>(
                          value: _partId,
                          decoration: InputDecoration(
                            label: LocalizedText('Part *'),
                            filled: true,
                            fillColor: const Color(0xFFF8FAFC),
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          items: _parts.map((part) => DropdownMenuItem<int>(
                            value: part['id'] as int,
                            child: Text('${part['part_number']} — ${part['part_name']}'),
                          )).toList(),
                          onChanged: _selectPart,
                        ),
                        if (_templates.length > 1) ...[
                          const SizedBox(height: 12),
                          DropdownButtonFormField<int>(
                            value: _templateId,
                            decoration: InputDecoration(
                              label: LocalizedText('Final Inspection Operation'),
                              filled: true,
                              fillColor: const Color(0xFFF8FAFC),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                            ),
                            items: _templates.map((op) {
                              final opNum = (op['operation_number'] ?? '').toString().trim();
                              final label = opNum.isNotEmpty ? 'Op $opNum — ${op['name']}' : '${op['name']}';
                              return DropdownMenuItem<int>(
                                value: op['id'] as int,
                                child: Text(label),
                              );
                            }).toList(),
                            onChanged: _loadTemplateReport,
                          ),
                        ],
                        const SizedBox(height: 12),
                        TextField(
                          controller: _invoiceController,
                          decoration: InputDecoration(
                            label: LocalizedText('Invoice / Challan No. (optional)'),
                            filled: true,
                            fillColor: const Color(0xFFF8FAFC),
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (_parts.isEmpty && !_loading) ...[
                    const SizedBox(height: 16),
                    Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: const Color(0xFFE2E8F0)),
                      ),
                      child: const LocalizedText(
                        'No Final Inspection parameters found. Upload and approve a Control Plan with "No Machine (PDI / Final)" assigned to Final Inspection operations.',
                        style: TextStyle(color: Color(0xFF475569), fontSize: 13),
                      ),
                    ),
                  ],
                  if (_loading && _parts.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    const LinearProgressIndicator(color: Color(0xFF2563EB)),
                  ],
                  if (_parameters.isNotEmpty) ...[
                    const SizedBox(height: 20),
                    _buildSampleSelectorRow(),
                    const SizedBox(height: 16),
                    ..._parameters.map((raw) {
                      final parameter = Map<String, dynamic>.from(raw as Map);
                      final id = parameter['id'] as int;
                      final key = '${id}_$_sample';
                      final visual = _isVisualParam(parameter);
                      final filled = _isParamFilled(parameter, _sample);
                      final controller = _controllers.putIfAbsent(key, () => TextEditingController());
                      return Container(
                        margin: const EdgeInsets.only(bottom: 12),
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(
                            color: filled ? const Color(0xFFA7F3D0) : const Color(0xFFE2E8F0),
                            width: filled ? 1.5 : 1.0,
                          ),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withValues(alpha: 0.03),
                              blurRadius: 8,
                              offset: const Offset(0, 2),
                            ),
                          ],
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                  decoration: BoxDecoration(
                                    color: const Color(0xFFEFF6FF),
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  child: Text(
                                    '${parameter['parameter_code']}',
                                    style: const TextStyle(
                                      color: Color(0xFF2563EB),
                                      fontWeight: FontWeight.bold,
                                      fontSize: 11,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    '${parameter['parameter_name']}',
                                    style: const TextStyle(
                                      color: Color(0xFF0F172A),
                                      fontWeight: FontWeight.bold,
                                      fontSize: 14,
                                    ),
                                  ),
                                ),
                                Icon(
                                  filled ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded,
                                  size: 18,
                                  color: filled ? const Color(0xFF059669) : const Color(0xFF94A3B8),
                                ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '${parameter['specification'] ?? ''}  ${parameter['inspection_method'] ?? ''}'.trim(),
                              style: const TextStyle(color: Color(0xFF64748B), fontSize: 12),
                            ),
                            const SizedBox(height: 10),
                            visual
                                ? DropdownButtonFormField<String>(
                                    key: ValueKey('pdi_visual_${id}_$_sample'),
                                    value: _visualJudgements[key] ?? 'pass',
                                    decoration: InputDecoration(
                                      labelText: 'X$_sample Judgement',
                                      filled: true,
                                      fillColor: const Color(0xFFF8FAFC),
                                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                                    ),
                                    items: const [
                                      DropdownMenuItem(value: 'pass', child: LocalizedText('Pass')),
                                      DropdownMenuItem(value: 'fail', child: LocalizedText('Fail')),
                                      DropdownMenuItem(value: 'na', child: LocalizedText('Not applicable')),
                                    ],
                                    onChanged: (value) => setState(() => _visualJudgements[key] = value ?? 'pass'),
                                  )
                                : TextField(
                                    controller: controller,
                                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                    onChanged: (_) => setState(() {}),
                                    decoration: InputDecoration(
                                      labelText: 'X$_sample value (${parameter['unit'] ?? ''})',
                                      filled: true,
                                      fillColor: const Color(0xFFF8FAFC),
                                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                                    ),
                                  ),
                          ],
                        ),
                      );
                    }),
                    const SizedBox(height: 8),
                    if (_sample < 5 && !canProceedCurrent)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Text(
                          'Fill all ${_parameters.length} parameters for X$_sample to unlock X${_sample + 1}.',
                          textAlign: TextAlign.center,
                          style: const TextStyle(color: Color(0xFF64748B), fontSize: 12),
                        ),
                      ),
                    if (_sample == 5 && !canSubmitAll)
                      const Padding(
                        padding: EdgeInsets.only(bottom: 8),
                        child: LocalizedText(
                          'Fill all parameters for all 5 parts (X1–X5) to unlock Submit Report.',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: Color(0xFF64748B), fontSize: 12),
                        ),
                      ),
                    SizedBox(
                      height: 50,
                      child: ElevatedButton.icon(
                        onPressed: _saving
                            ? null
                            : (_sample < 5
                                ? (canProceedCurrent ? _nextOrSubmit : null)
                                : (canSubmitAll ? _nextOrSubmit : null)),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: _sample < 5 ? const Color(0xFF2563EB) : const Color(0xFF059669),
                          disabledBackgroundColor: const Color(0xFFE2E8F0),
                          disabledForegroundColor: const Color(0xFF94A3B8),
                          foregroundColor: Colors.white,
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                        ),
                        icon: Icon(
                          _sample < 5
                              ? (canProceedCurrent ? Icons.lock_open_rounded : Icons.lock_outline_rounded)
                              : (canSubmitAll ? Icons.send_rounded : Icons.lock_outline_rounded),
                        ),
                        label: Text(
                          _saving
                              ? 'Saving...'
                              : _sample < 5
                                  ? 'Save X$_sample & Unlock X${_sample + 1}'
                                  : 'Submit Complete Report',
                          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
    );
  }
}
