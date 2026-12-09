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
  bool _loading = true;
  bool _saving = false;
  String? _error;

  final TextEditingController _customCompanyController = TextEditingController();
  final TextEditingController _invoiceController = TextEditingController();
  final TextEditingController _qtyController = TextEditingController();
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
    _qtyController.dispose();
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
      _loading = true;
      _error = null;
    });

    try {
      final qty = int.tryParse(_qtyController.text.trim());
      final report = await ApiService.createPdiReport(
        machineId: machineId,
        templateId: templateId,
        customerName: _resolvedCompanyName,
        invoiceNumber: _invoiceController.text.trim(),
        suppliedQuantity: qty,
      );
      if (!mounted) return;
      if (request != _selectionRequest || _templateId != templateId) return;

      final parameters = (report['parameter_snapshot'] as List<dynamic>?) ??
          ((tmpl['parameters'] as List<dynamic>?) ?? []);
      _restoreReadings(parameters, report['readings'] as List<dynamic>? ?? const []);
      setState(() {
        _parameters = parameters;
        _reportId = report['report_id']?.toString();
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
        if (value.isEmpty) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(content: Text('Enter value for ${parameter['parameter_code']} (X$sampleNumber)')),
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
        const SnackBar(content: Text('Please select or enter Company Name')),
      );
      return;
    }
    setState(() => _saving = true);
    try {
      // Ensure latest company_name, invoice_number, and supplied_quantity are saved on the draft report
      final qty = int.tryParse(_qtyController.text.trim());
      await ApiService.createPdiReport(
        machineId: _machineId,
        templateId: _templateId!,
        customerName: company,
        invoiceNumber: _invoiceController.text.trim(),
        suppliedQuantity: qty,
      );

      final saved = await _saveCurrentJobReadings();
      if (!saved || !mounted) return;

      if (_sample < 5) {
        setState(() => _sample += 1);
        if (_scrollController.hasClients) {
          _scrollController.animateTo(
            0,
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOut,
          );
        }
      } else {
        await ApiService.submitPdiReport(_reportId!);
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Complete PDI report (X1–X5) submitted for review')),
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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('PDI Report')),
      body: _loading && _parts.isEmpty && _error == null
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _loadFinalOptions,
              child: ListView(
                controller: _scrollController,
                padding: const EdgeInsets.all(16),
                children: [
                  const Text('Pre-Dispatch Inspection', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 6),
                  const Text('Select Company Name and Part to load Final Inspection parameters (X1 to X5).'),
                  const SizedBox(height: 16),
                  if (_error != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Text(_error!, style: const TextStyle(color: Colors.red)),
                    ),
                  DropdownButtonFormField<String>(
                    value: _selectedCompany,
                    decoration: const InputDecoration(labelText: 'Company Name *', border: OutlineInputBorder()),
                    items: [
                      ..._companies.map((company) => DropdownMenuItem<String>(
                            value: company,
                            child: Text(company),
                          )),
                      const DropdownMenuItem<String>(
                        value: _customCompanyKey,
                        child: Text('+ Enter other company...'),
                      ),
                    ],
                    onChanged: (value) => setState(() => _selectedCompany = value),
                  ),
                  if (_selectedCompany == _customCompanyKey) ...[
                    const SizedBox(height: 10),
                    TextField(
                      controller: _customCompanyController,
                      decoration: const InputDecoration(
                        labelText: 'Enter Company Name *',
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ],
                  const SizedBox(height: 12),
                  DropdownButtonFormField<int>(
                    value: _partId,
                    decoration: const InputDecoration(labelText: 'Part *', border: OutlineInputBorder()),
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
                      decoration: const InputDecoration(labelText: 'Final Inspection Operation', border: OutlineInputBorder()),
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
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _invoiceController,
                          decoration: const InputDecoration(
                            labelText: 'Invoice No. (optional)',
                            border: OutlineInputBorder(),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _qtyController,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(
                            labelText: 'Lot Qty (optional)',
                            border: OutlineInputBorder(),
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (_parts.isEmpty && !_loading) ...[
                    const SizedBox(height: 16),
                    const Card(
                      child: Padding(
                        padding: EdgeInsets.all(14),
                        child: Text(
                          'No Final Inspection parameters found. Upload and approve a Control Plan with "No Machine (PDI / Final)" assigned to Final Inspection operations.',
                        ),
                      ),
                    ),
                  ],
                  if (_loading && _parts.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    const LinearProgressIndicator(),
                  ],
                  if (_parameters.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    SegmentedButton<int>(
                      segments: List.generate(5, (index) => ButtonSegment(value: index + 1, label: Text('X${index + 1}'))),
                      selected: {_sample},
                      onSelectionChanged: (value) => setState(() => _sample = value.first),
                    ),
                    const SizedBox(height: 16),
                    ..._parameters.map((raw) {
                      final parameter = Map<String, dynamic>.from(raw as Map);
                      final id = parameter['id'] as int;
                      final key = '${id}_$_sample';
                      final visual = _isVisualParam(parameter);
                      final controller = _controllers.putIfAbsent(key, () => TextEditingController());
                      return Card(
                        margin: const EdgeInsets.only(bottom: 10),
                        child: Padding(
                          padding: const EdgeInsets.all(12),
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text('${parameter['parameter_code']} — ${parameter['parameter_name']}', style: const TextStyle(fontWeight: FontWeight.bold)),
                            Text('${parameter['specification'] ?? ''} ${parameter['inspection_method'] ?? ''}', style: const TextStyle(color: Colors.grey)),
                            const SizedBox(height: 8),
                            visual
                                ? DropdownButtonFormField<String>(
                                    key: ValueKey('pdi_visual_${id}_$_sample'),
                                    value: _visualJudgements[key] ?? 'pass',
                                    decoration: const InputDecoration(labelText: 'Judgement', border: OutlineInputBorder()),
                                    items: const [
                                      DropdownMenuItem(value: 'pass', child: Text('Pass')),
                                      DropdownMenuItem(value: 'fail', child: Text('Fail')),
                                      DropdownMenuItem(value: 'na', child: Text('Not applicable')),
                                    ],
                                    onChanged: (value) => setState(() => _visualJudgements[key] = value ?? 'pass'),
                                  )
                                : TextField(
                                    controller: controller,
                                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                    decoration: InputDecoration(labelText: 'X$_sample value (${parameter['unit'] ?? ''})', border: const OutlineInputBorder()),
                                  ),
                          ]),
                        ),
                      );
                    }),
                    const SizedBox(height: 8),
                    FilledButton.icon(
                      onPressed: _saving ? null : _nextOrSubmit,
                      icon: Icon(_sample < 5 ? Icons.arrow_forward : Icons.send),
                      label: Text(
                        _saving
                            ? 'Saving...'
                            : _sample < 5
                                ? 'Go to Next Report (X${_sample + 1})'
                                : 'Submit Complete Report',
                      ),
                    ),
                  ],
                ],
              ),
            ),
    );
  }
}
