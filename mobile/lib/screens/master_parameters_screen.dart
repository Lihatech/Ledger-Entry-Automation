import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../services/master_parameters_service.dart';
import '../widgets/localized_text.dart';
import '../widgets/master_parameters/entity_form_sheets.dart';
import '../widgets/master_parameters/parameter_form_sheet.dart';
import '../widgets/master_parameters/bulk_parameter_sheet.dart';
import '../widgets/master_parameters/workflow_sheets.dart';

const _kBg = Color(0xFFF8FAFC);
const _kDark = Color(0xFF0F172A);
const _kMuted = Color(0xFF64748B);
const _kBorder = Color(0xFFE2E8F0);
const _kPrimary = Color(0xFF2563EB);

class MasterParametersScreen extends StatefulWidget {
  const MasterParametersScreen({super.key});

  @override
  State<MasterParametersScreen> createState() => _MasterParametersScreenState();
}

class _MasterParametersScreenState extends State<MasterParametersScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabController;

  List<Map<String, dynamic>> _machines = [];
  List<Map<String, dynamic>> _parts = [];
  List<Map<String, dynamic>> _templates = [];
  List<Map<String, dynamic>> _productParams = [];
  List<Map<String, dynamic>> _processParams = [];
  List<Map<String, dynamic>> _dcrs = [];
  List<Map<String, dynamic>> _users = [];

  int? _selectedMachineId;
  String? _selectedPartNumber;
  int? _selectedTemplateId;

  bool _loadingHierarchy = true;
  bool _loadingTemplateData = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    _loadInitial();
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  Map<String, dynamic>? get _selectedMachine => _machines.cast<Map<String, dynamic>?>().firstWhere(
        (m) => m?['id'] == _selectedMachineId,
        orElse: () => null,
      );

  Map<String, dynamic>? get _selectedPart => _parts.cast<Map<String, dynamic>?>().firstWhere(
        (p) => p?['part_number'] == _selectedPartNumber,
        orElse: () => null,
      );

  Map<String, dynamic>? get _selectedTemplate => _templates.cast<Map<String, dynamic>?>().firstWhere(
        (t) => t?['id'] == _selectedTemplateId,
        orElse: () => null,
      );

  bool get _isApproved =>
      (_selectedTemplate?['status']?.toString().toLowerCase() ?? '') == 'approved';

  void _snack(String message, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: isError ? const Color(0xFFDC2626) : const Color(0xFF059669),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  Future<bool> _confirm(String title, String message, {String actionLabel = 'Delete'}) async {
    final res = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFFDC2626),
              foregroundColor: Colors.white,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(actionLabel),
          ),
        ],
      ),
    );
    return res == true;
  }

  Future<void> _loadInitial() async {
    setState(() {
      _loadingHierarchy = true;
      _error = null;
    });
    try {
      final machines = await MasterParametersService.getMachines();
      final users = await MasterParametersService.getUsers().catchError((_) => <Map<String, dynamic>>[]);
      final currentUserId = Provider.of<AuthProvider>(context, listen: false).userId;
      final filteredUsers = users.where((u) => u['id'] != currentUserId).toList();

      if (!mounted) return;
      setState(() {
        _machines = machines;
        _users = filteredUsers;
        if (_selectedMachineId == null || !machines.any((m) => m['id'] == _selectedMachineId)) {
          _selectedMachineId = machines.isNotEmpty ? machines.first['id'] as int? : null;
        }
      });

      await _loadParts();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loadingHierarchy = false);
    }
  }

  Future<void> _loadParts() async {
    final parts = await MasterParametersService.getParts(
      machineId: _selectedMachineId,
      includeAll: true,
    );
    if (!mounted) return;
    setState(() {
      _parts = parts;
      if (_selectedPartNumber == null ||
          !parts.any((p) => p['part_number'] == _selectedPartNumber)) {
        _selectedPartNumber = parts.isNotEmpty ? parts.first['part_number']?.toString() : null;
      }
    });
    await _loadTemplates();
  }

  List<Map<String, dynamic>> _dedupeOperations(
    List<Map<String, dynamic>> raw,
  ) {
    int priority(Map<String, dynamic> t) {
      final type = (t['inspection_type'] ?? '').toString().toLowerCase();
      if (type == 'first_piece') return 0;
      if (type == 'final') return 1;
      if (type == 'hourly') return 2;
      return 3;
    }

    final byName = <String, Map<String, dynamic>>{};
    for (final t in raw) {
      final key = (t['name'] ?? '').toString().trim().toLowerCase();
      final existing = byName[key];
      if (existing == null || priority(t) < priority(existing)) {
        byName[key] = t;
      }
    }
    return byName.values.toList();
  }

  Future<void> _loadTemplates() async {
    if (_selectedPartNumber == null) {
      setState(() {
        _templates = [];
        _selectedTemplateId = null;
        _productParams = [];
        _processParams = [];
        _dcrs = [];
      });
      return;
    }

    final rawTemplates = await MasterParametersService.getTemplates(
      _selectedPartNumber!,
      machineId: _selectedMachineId,
      type: 'all',
    );
    final templates = _dedupeOperations(rawTemplates);
    if (!mounted) return;
    setState(() {
      _templates = templates;
      if (_selectedTemplateId == null ||
          !templates.any((t) => t['id'] == _selectedTemplateId)) {
        _selectedTemplateId = templates.isNotEmpty ? templates.first['id'] as int? : null;
      }
    });
    await _loadTemplateData();
  }

  Future<void> _loadTemplateData() async {
    if (_selectedTemplateId == null) {
      setState(() {
        _productParams = [];
        _processParams = [];
        _dcrs = [];
      });
      return;
    }
    setState(() => _loadingTemplateData = true);
    try {
      final tid = _selectedTemplateId!;
      final results = await Future.wait([
        MasterParametersService.getParameters(tid),
        MasterParametersService.getProcessParameters(tid),
        MasterParametersService.getTemplateDCRs(tid).catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      setState(() {
        _productParams = results[0];
        _processParams = results[1];
        _dcrs = results[2];
      });
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), isError: true);
    } finally {
      if (mounted) setState(() => _loadingTemplateData = false);
    }
  }

  // ── Actions ─────────────────────────────────────────────────────────────────
  Future<void> _run(Future<void> Function() task, String successMsg) async {
    try {
      await task();
      _snack(successMsg);
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), isError: true);
    }
  }

  Future<void> _handleAddOrEditMachine({Map<String, dynamic>? existing}) async {
    final data = await showMachineFormSheet(context, existing: existing);
    if (data == null) return;
    await _run(() async {
      if (existing == null) {
        final created = await MasterParametersService.createMachine(data);
        _selectedMachineId = created['id'] as int?;
      } else {
        await MasterParametersService.updateMachine(existing['id'] as int, data);
      }
      await _loadInitial();
    }, existing == null ? 'Machine created' : 'Machine updated');
  }

  Future<void> _handleDeleteMachine() async {
    final m = _selectedMachine;
    if (m == null) return;
    final ok = await _confirm(
      'Delete Machine',
      'Delete machine ${m['machine_code']}?',
    );
    if (!ok) return;
    await _run(() async {
      await MasterParametersService.deleteMachine(m['id'] as int);
      _selectedMachineId = null;
      await _loadInitial();
    }, 'Machine deleted');
  }

  Future<void> _handleAddOrEditPart({Map<String, dynamic>? existing}) async {
    final data = await showPartFormSheet(
      context,
      existing: existing,
      defaultMachineId: _selectedMachineId,
    );
    if (data == null) return;
    await _run(() async {
      if (existing == null) {
        final created = await MasterParametersService.createPart(data);
        _selectedPartNumber = created['part_number']?.toString();
      } else {
        await MasterParametersService.updatePart(existing['part_number'].toString(), data);
      }
      await _loadParts();
    }, existing == null ? 'Part created' : 'Part updated');
  }

  Future<void> _handleDeletePart() async {
    final p = _selectedPart;
    if (p == null) return;
    final ok = await _confirm('Delete Part', 'Delete part ${p['part_number']}?');
    if (!ok) return;
    await _run(() async {
      await MasterParametersService.deletePart(p['part_number'].toString());
      _selectedPartNumber = null;
      await _loadParts();
    }, 'Part deleted');
  }

  Future<void> _handleAddOperation() async {
    if (_selectedPartNumber == null) return;
    final data = await showOperationFormSheet(
      context,
      partNumber: _selectedPartNumber!,
      machineId: _selectedMachineId,
    );
    if (data == null) return;
    await _run(() async {
      final created = await MasterParametersService.createTemplate(_selectedPartNumber!, data);
      _selectedTemplateId = created['id'] as int?;
      await _loadTemplates();
    }, 'Operation created');
  }

  Future<void> _handleOperationSettings() async {
    final t = _selectedTemplate;
    if (t == null) return;
    final data = await showOperationSettingsSheet(context, template: t);
    if (data == null) return;
    await _run(() async {
      await MasterParametersService.updateTemplate(t['id'] as int, data);
      await _loadTemplates();
    }, 'Operation settings updated');
  }

  Future<void> _handleDeleteOperation() async {
    final t = _selectedTemplate;
    if (t == null) return;
    final ok = await _confirm('Delete Operation', 'Delete operation "${t['name']}"?');
    if (!ok) return;
    await _run(() async {
      await MasterParametersService.deleteTemplate(t['id'] as int);
      _selectedTemplateId = null;
      await _loadTemplates();
    }, 'Operation deleted');
  }

  Future<void> _handleAddOrEditParam({
    required bool isProcess,
    Map<String, dynamic>? existing,
  }) async {
    final t = _selectedTemplate;
    if (t == null) return;

    if (_isApproved) {
      await _handleRaiseDcr(
        initialChangeType: existing == null ? 'addition' : 'modification',
        initialTargetType: isProcess ? 'process' : 'product',
        initialParam: existing,
      );
      return;
    }

    final list = isProcess ? _processParams : _productParams;
    final data = await showParameterFormSheet(
      context,
      isProcess: isProcess,
      inspectionType: (t['inspection_type'] ?? 'first_piece').toString(),
      nextSeq: list.length + 1,
      existing: existing,
    );
    if (data == null) return;

    await _run(() async {
      if (existing == null) {
        if (isProcess) {
          await MasterParametersService.createProcessParameter(t['id'] as int, data);
        } else {
          await MasterParametersService.createParameter(t['id'] as int, data);
        }
      } else {
        if (isProcess) {
          await MasterParametersService.updateProcessParameter(existing['id'] as int, data);
        } else {
          await MasterParametersService.updateParameter(existing['id'] as int, data);
        }
      }
      await _loadTemplateData();
    }, existing == null ? 'Parameter added' : 'Parameter updated');
  }

  Future<void> _handleDeleteParam({
    required bool isProcess,
    required Map<String, dynamic> param,
  }) async {
    if (_isApproved) {
      await _handleRaiseDcr(
        initialChangeType: 'deletion',
        initialTargetType: isProcess ? 'process' : 'product',
        initialParam: param,
      );
      return;
    }
    final ok = await _confirm(
      'Delete Parameter',
      'Delete ${param['parameter_code']} ${param['parameter_name']}?',
    );
    if (!ok) return;
    await _run(() async {
      if (isProcess) {
        await MasterParametersService.deleteProcessParameter(param['id'] as int);
      } else {
        await MasterParametersService.deleteParameter(param['id'] as int);
      }
      await _loadTemplateData();
    }, 'Parameter deleted');
  }

  Future<void> _handleBulkAdd() async {
    final t = _selectedTemplate;
    if (t == null) return;
    final rows = await showBulkParameterSheet(
      context,
      inspectionType: (t['inspection_type'] ?? 'first_piece').toString(),
      startSeq: _productParams.length + 1,
    );
    if (rows == null || rows.isEmpty) return;
    await _run(() async {
      await MasterParametersService.bulkCreateParameters(t['id'] as int, rows);
      await _loadTemplateData();
    }, 'Added ${rows.length} parameter(s)');
  }

  Future<void> _handleSubmitReview() async {
    final t = _selectedTemplate;
    if (t == null) return;
    final payload = await showTemplateSubmitReviewSheet(
      context,
      opName: t['name']?.toString() ?? 'Operation',
      users: _users,
    );
    if (payload == null) return;
    await _run(() async {
      await MasterParametersService.submitTemplateReview(t['id'] as int, payload);
      await _loadTemplates();
    }, 'Submitted for review');
  }

  Future<void> _handleReviewTemplate() async {
    final t = _selectedTemplate;
    if (t == null) return;
    final payload = await showSignoffActionSheet(
      context,
      title: 'Review Operation',
      subtitle: t['name']?.toString() ?? 'Operation',
      positiveAction: 'recommend',
      positiveLabel: 'Recommend',
    );
    if (payload == null) return;
    await _run(() async {
      await MasterParametersService.reviewTemplate(t['id'] as int, payload);
      await _loadTemplates();
    }, payload['action'] == 'reject' ? 'Operation rejected' : 'Operation reviewed');
  }

  Future<void> _handleApproveTemplate() async {
    final t = _selectedTemplate;
    if (t == null) return;
    final payload = await showSignoffActionSheet(
      context,
      title: 'Final Approve & Publish',
      subtitle: t['name']?.toString() ?? 'Operation',
      positiveAction: 'approve',
      positiveLabel: 'Approve & Publish',
    );
    if (payload == null) return;
    await _run(() async {
      await MasterParametersService.approveTemplate(t['id'] as int, payload);
      await _loadTemplates();
    }, payload['action'] == 'reject' ? 'Operation rejected' : 'Approved & published');
  }

  Future<void> _handlePublishTemplate() async {
    final t = _selectedTemplate;
    if (t == null) return;
    await _run(() async {
      await MasterParametersService.publishTemplate(t['id'] as int);
      await _loadTemplates();
    }, 'Published to mobile');
  }

  Future<void> _handleRaiseDcr({
    String initialChangeType = 'modification',
    String initialTargetType = 'product',
    Map<String, dynamic>? initialParam,
  }) async {
    final t = _selectedTemplate;
    if (t == null || _selectedPartNumber == null) return;
    final payload = await showDcrFormSheet(
      context,
      partNumber: _selectedPartNumber!,
      opName: t['name']?.toString() ?? 'Operation',
      productParams: _productParams,
      processParams: _processParams,
      users: _users,
      initialChangeType: initialChangeType,
      initialTargetType: initialTargetType,
      initialParam: initialParam,
    );
    if (payload == null) return;
    await _run(() async {
      await MasterParametersService.submitTemplateDCR(t['id'] as int, payload);
      await _loadTemplateData();
      _tabController.animateTo(2);
    }, 'DCR submitted (Form DKI/MR/F/05)');
  }

  Future<void> _handleDcrAction(Map<String, dynamic> dcr, {required bool isApprove}) async {
    final payload = await showSignoffActionSheet(
      context,
      title: isApprove ? 'Approve DCR' : 'Review DCR',
      subtitle: '${dcr['dcr_number'] ?? 'DCR'} · ${dcr['parameter_name'] ?? ''}',
      positiveAction: isApprove ? 'approve' : 'recommend',
      positiveLabel: isApprove ? 'Approve & Apply' : 'Recommend',
    );
    if (payload == null) return;
    await _run(() async {
      if (isApprove) {
        await MasterParametersService.approveTemplateDCR(dcr['id'] as int, payload);
      } else {
        await MasterParametersService.reviewTemplateDCR(dcr['id'] as int, payload);
      }
      await _loadTemplateData();
    }, isApprove ? 'DCR processed' : 'DCR reviewed');
  }

  // ── UI Helpers ──────────────────────────────────────────────────────────────
  Color _statusColor(String status) {
    switch (status.toLowerCase()) {
      case 'approved':
        return const Color(0xFF059669);
      case 'reviewed':
        return const Color(0xFF2563EB);
      case 'under_review':
        return const Color(0xFFD97706);
      case 'rejected':
        return const Color(0xFFDC2626);
      default:
        return const Color(0xFF64748B);
    }
  }

  String _statusLabel(String status) {
    switch (status.toLowerCase()) {
      case 'approved':
        return 'Approved';
      case 'reviewed':
        return 'Reviewed';
      case 'under_review':
        return 'Under Review';
      case 'rejected':
        return 'Rejected';
      default:
        return 'Draft';
    }
  }

  String _typeLabel(String type) {
    switch (type.toLowerCase()) {
      case 'hourly':
        return 'Hourly';
      case 'final':
        return 'Final';
      default:
        return '1st Piece';
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = Provider.of<AuthProvider>(context);
    final canManage = auth.hasAccess('development.parameters.manage') ||
        auth.hasAccess('quality.parameters.manage');
    final canManageParts = auth.hasAccess('quality.parts.manage') ||
        auth.hasAccess('development.parameters.manage');
    final canManageTemplates = auth.hasAccess('quality.templates.manage') ||
        auth.hasAccess('development.parameters.manage');
    final canManageMachines = auth.hasAccess('quality.machines.manage') ||
        auth.hasAccess('development.parameters.manage');

    return Scaffold(
      backgroundColor: _kBg,
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.white,
        elevation: 0,
        title: const LocalizedText(
          'Master Parameters',
          style: TextStyle(fontWeight: FontWeight.w800, color: _kDark, fontSize: 18),
        ),
        actions: [
          IconButton(
            tooltip: 'Refresh',
            onPressed: _loadInitial,
            icon: const Icon(Icons.refresh_rounded, color: _kDark),
          ),
        ],
      ),
      body: _loadingHierarchy
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? _buildErrorState()
              : Column(
                  children: [
                    _buildHierarchyCard(
                      canManageMachines: canManageMachines,
                      canManageParts: canManageParts,
                      canManageTemplates: canManageTemplates,
                    ),
                    if (_selectedTemplate != null) ...[
                      _buildStatusStrip(),
                      Container(
                        color: Colors.white,
                        child: TabBar(
                          controller: _tabController,
                          labelColor: _kPrimary,
                          unselectedLabelColor: _kMuted,
                          indicatorColor: _kPrimary,
                          labelStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                          tabs: [
                            Tab(text: 'Product (${_productParams.length})'),
                            Tab(text: 'Process (${_processParams.length})'),
                            Tab(text: 'DCR (${_dcrs.length})'),
                          ],
                        ),
                      ),
                      const Divider(height: 1, color: _kBorder),
                      Expanded(
                        child: _loadingTemplateData
                            ? const Center(child: CircularProgressIndicator())
                            : TabBarView(
                                controller: _tabController,
                                children: [
                                  _buildParamTab(isProcess: false, canManage: canManage),
                                  _buildParamTab(isProcess: true, canManage: canManage),
                                  _buildDcrTab(canManage: canManage),
                                ],
                              ),
                      ),
                      if (canManage) _buildBottomActionBar(),
                    ] else
                      const Expanded(
                        child: Center(
                          child: Padding(
                            padding: EdgeInsets.all(24),
                            child: LocalizedText(
                              'Select or create a Machine, Part, and Operation to manage parameters.',
                              textAlign: TextAlign.center,
                              style: TextStyle(color: _kMuted, fontSize: 14),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
    );
  }

  Widget _buildErrorState() {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.error_outline_rounded, size: 44, color: Color(0xFFDC2626)),
            const SizedBox(height: 12),
            Text(_error ?? 'Error loading data', textAlign: TextAlign.center),
            const SizedBox(height: 12),
            ElevatedButton(onPressed: _loadInitial, child: const LocalizedText('Retry')),
          ],
        ),
      ),
    );
  }

  Widget _buildHierarchyCard({
    required bool canManageMachines,
    required bool canManageParts,
    required bool canManageTemplates,
  }) {
    return Container(
      color: Colors.white,
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
      child: Column(
        children: [
          _selectorRow(
            label: 'Machine',
            value: _selectedMachineId,
            options: _machines
                .map((m) => (
                      value: m['id'] as dynamic,
                      label: '${m['machine_code']} · ${m['name']}',
                    ))
                .toList(),
            onChanged: (v) async {
              setState(() {
                _selectedMachineId = v as int?;
                _selectedTemplateId = null;
              });
              await _loadParts();
            },
            menuItems: canManageMachines
                ? [
                    const PopupMenuItem(value: 'add', child: Text('Add Machine')),
                    if (_selectedMachine != null)
                      const PopupMenuItem(value: 'edit', child: Text('Edit Machine')),
                    if (_selectedMachine != null)
                      const PopupMenuItem(
                        value: 'delete',
                        child: Text('Delete Machine', style: TextStyle(color: Color(0xFFDC2626))),
                      ),
                  ]
                : null,
            onMenu: (action) {
              if (action == 'add') _handleAddOrEditMachine();
              if (action == 'edit') _handleAddOrEditMachine(existing: _selectedMachine);
              if (action == 'delete') _handleDeleteMachine();
            },
          ),
          const SizedBox(height: 8),
          _selectorRow(
            label: 'Part',
            value: _selectedPartNumber,
            options: _parts
                .map((p) => (
                      value: p['part_number']?.toString() as dynamic,
                      label: '${p['part_number']} · ${p['part_name']}',
                    ))
                .toList(),
            onChanged: (v) async {
              setState(() {
                _selectedPartNumber = v?.toString();
                _selectedTemplateId = null;
              });
              await _loadTemplates();
            },
            menuItems: canManageParts
                ? [
                    const PopupMenuItem(value: 'add', child: Text('Add Part')),
                    if (_selectedPart != null)
                      const PopupMenuItem(value: 'edit', child: Text('Edit Part')),
                    if (_selectedPart != null)
                      const PopupMenuItem(
                        value: 'delete',
                        child: Text('Delete Part', style: TextStyle(color: Color(0xFFDC2626))),
                      ),
                  ]
                : null,
            onMenu: (action) {
              if (action == 'add') _handleAddOrEditPart();
              if (action == 'edit') _handleAddOrEditPart(existing: _selectedPart);
              if (action == 'delete') _handleDeletePart();
            },
          ),
          const SizedBox(height: 8),
          _selectorRow(
            label: 'Operation',
            value: _selectedTemplateId,
            options: _templates
                .map((t) {
                  final name = (t['name'] ?? '').toString();
                  final isFinal =
                      (t['inspection_type'] ?? '').toString().toLowerCase() ==
                          'final';
                  return (
                    value: t['id'] as dynamic,
                    label: isFinal ? '$name (Final)' : name,
                  );
                })
                .toList(),
            onChanged: (v) async {
              setState(() => _selectedTemplateId = v as int?);
              await _loadTemplateData();
            },
            menuItems: canManageTemplates
                ? [
                    if (_selectedPart != null)
                      const PopupMenuItem(value: 'add', child: Text('Add Operation')),
                    if (_selectedTemplate != null)
                      const PopupMenuItem(value: 'settings', child: Text('Operation Settings')),
                    if (_selectedTemplate != null)
                      const PopupMenuItem(
                        value: 'delete',
                        child: Text('Delete Operation', style: TextStyle(color: Color(0xFFDC2626))),
                      ),
                  ]
                : null,
            onMenu: (action) {
              if (action == 'add') _handleAddOperation();
              if (action == 'settings') _handleOperationSettings();
              if (action == 'delete') _handleDeleteOperation();
            },
          ),
        ],
      ),
    );
  }

  Future<void> _openSearchablePicker({
    required String label,
    required dynamic selectedValue,
    required List<({dynamic value, String label})> options,
    required ValueChanged<dynamic> onSelected,
  }) async {
    final searchCtrl = TextEditingController();
    final picked = await showModalBottomSheet<dynamic>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) {
          final query = searchCtrl.text.trim().toLowerCase();
          final filtered = query.isEmpty
              ? options
              : options.where((o) => o.label.toLowerCase().contains(query)).toList();

          return Padding(
            padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom),
            child: Container(
              constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.78),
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
                              'Select $label (${filtered.length})',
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
                          hintText: 'Search ${label.toLowerCase()}...',
                          prefixIcon: const Icon(Icons.search_rounded, color: _kMuted, size: 20),
                          suffixIcon: query.isNotEmpty
                              ? IconButton(
                                  icon: const Icon(Icons.clear_rounded, size: 18, color: _kMuted),
                                  onPressed: () {
                                    searchCtrl.clear();
                                    setLocal(() {});
                                  },
                                )
                              : null,
                          isDense: true,
                          filled: true,
                          fillColor: _kBg,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: const BorderSide(color: _kBorder),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: const BorderSide(color: _kBorder),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: const BorderSide(color: _kPrimary, width: 1.5),
                          ),
                        ),
                      ),
                    ),
                    const Divider(height: 1, color: _kBorder),
                    Flexible(
                      child: filtered.isEmpty
                          ? Padding(
                              padding: const EdgeInsets.all(28),
                              child: Text(
                                'No ${label.toLowerCase()} matching "$query"',
                                style: const TextStyle(color: _kMuted),
                              ),
                            )
                          : ListView.separated(
                              shrinkWrap: true,
                              itemCount: filtered.length,
                              separatorBuilder: (_, __) =>
                                  const Divider(height: 1, color: Color(0xFFF1F5F9)),
                              itemBuilder: (_, idx) {
                                final item = filtered[idx];
                                final isSelected = item.value == selectedValue;
                                return ListTile(
                                  dense: true,
                                  title: Text(
                                    item.label,
                                    style: TextStyle(
                                      fontSize: 14,
                                      fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                                      color: isSelected ? _kPrimary : _kDark,
                                    ),
                                  ),
                                  trailing: isSelected
                                      ? const Icon(Icons.check_rounded, color: _kPrimary, size: 20)
                                      : null,
                                  onTap: () => Navigator.pop(ctx, item.value),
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
    if (picked != null && picked != selectedValue) {
      onSelected(picked);
    }
  }

  Widget _selectorRow({
    required String label,
    required dynamic value,
    required List<({dynamic value, String label})> options,
    required ValueChanged<dynamic> onChanged,
    List<PopupMenuEntry<String>>? menuItems,
    ValueChanged<String>? onMenu,
  }) {
    final selected = options.cast<({dynamic value, String label})?>().firstWhere(
          (o) => o?.value == value,
          orElse: () => null,
        );
    final displayText = selected?.label ?? (options.isEmpty ? 'No ${label.toLowerCase()}s' : 'Select $label');

    return Row(
      children: [
        Expanded(
          child: InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: options.isEmpty
                ? null
                : () => _openSearchablePicker(
                      label: label,
                      selectedValue: value,
                      options: options,
                      onSelected: onChanged,
                    ),
            child: InputDecorator(
              decoration: InputDecoration(
                labelText: label,
                isDense: true,
                contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
                filled: true,
                fillColor: _kBg,
                suffixIcon: const Icon(Icons.search_rounded, size: 19, color: _kMuted),
                suffixIconConstraints: const BoxConstraints(minWidth: 36, minHeight: 36),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: _kBorder),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: _kBorder),
                ),
              ),
              child: Text(
                displayText,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 14,
                  color: selected != null ? _kDark : _kMuted,
                  fontWeight: selected != null ? FontWeight.w500 : FontWeight.w400,
                ),
              ),
            ),
          ),
        ),
        if (menuItems != null && menuItems.isNotEmpty)
          PopupMenuButton<String>(
            icon: const Icon(Icons.more_vert_rounded, color: _kDark),
            onSelected: onMenu,
            itemBuilder: (_) => menuItems,
          ),
      ],
    );
  }

  Widget _buildStatusStrip() {
    final t = _selectedTemplate!;
    final status = (t['status'] ?? 'draft').toString();
    final type = (t['inspection_type'] ?? 'first_piece').toString();
    final target = int.tryParse(t['target_parameter_count']?.toString() ?? '') ?? 0;
    final cycle = t['cycle_time_mins']?.toString() ?? '0';
    final progress = target > 0 ? (_productParams.length / target).clamp(0.0, 1.0) : 0.0;
    final sColor = _statusColor(status);

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
      color: const Color(0xFFF1F5F9),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: sColor.withOpacity(0.12),
                  borderRadius: BorderRadius.circular(99),
                  border: Border.all(color: sColor.withOpacity(0.35)),
                ),
                child: Text(
                  _statusLabel(status),
                  style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: sColor),
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(99),
                  border: Border.all(color: _kBorder),
                ),
                child: Text(
                  _typeLabel(type),
                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: _kDark),
                ),
              ),
              Text(
                'Cycle: $cycle min',
                style: const TextStyle(fontSize: 12, color: _kMuted, fontWeight: FontWeight.w600),
              ),
              Text(
                '${_productParams.length}/${target > 0 ? target : '-'} params',
                style: const TextStyle(fontSize: 12, color: _kMuted, fontWeight: FontWeight.w600),
              ),
            ],
          ),
          if (target > 0) ...[
            const SizedBox(height: 6),
            ClipRRect(
              borderRadius: BorderRadius.circular(99),
              child: LinearProgressIndicator(
                value: progress,
                minHeight: 5,
                backgroundColor: _kBorder,
                color: progress >= 1.0 ? const Color(0xFF059669) : _kPrimary,
              ),
            ),
          ],
          if (_isApproved) ...[
            const SizedBox(height: 6),
            const Row(
              children: [
                Icon(Icons.lock_outline_rounded, size: 14, color: Color(0xFF0369A1)),
                SizedBox(width: 4),
                Expanded(
                  child: Text(
                    'Approved & locked. Any change opens a DCR (Form DKI/MR/F/05).',
                    style: TextStyle(fontSize: 11.5, color: Color(0xFF0369A1), fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildParamTab({required bool isProcess, required bool canManage}) {
    final list = isProcess ? _processParams : _productParams;
    return RefreshIndicator(
      onRefresh: _loadTemplateData,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          if (canManage)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Row(
                children: [
                  Expanded(
                    child: ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: _kPrimary,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 11),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      onPressed: () => _handleAddOrEditParam(isProcess: isProcess),
                      icon: const Icon(Icons.add_rounded, size: 18),
                      label: LocalizedText(
                        _isApproved
                            ? 'Request New via DCR'
                            : (isProcess ? 'Add Process Param' : 'Add Parameter'),
                      ),
                    ),
                  ),
                  if (!isProcess && !_isApproved) ...[
                    const SizedBox(width: 8),
                    OutlinedButton.icon(
                      style: OutlinedButton.styleFrom(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      onPressed: _handleBulkAdd,
                      icon: const Icon(Icons.playlist_add_rounded, size: 18),
                      label: const LocalizedText('Bulk'),
                    ),
                  ],
                ],
              ),
            ),
          if (list.isEmpty)
            Container(
              padding: const EdgeInsets.all(28),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: _kBorder),
              ),
              child: LocalizedText(
                isProcess ? 'No process parameters added yet.' : 'No product parameters added yet.',
                textAlign: TextAlign.center,
                style: const TextStyle(color: _kMuted),
              ),
            )
          else
            ...list.map((p) => _buildParamCard(p, isProcess: isProcess, canManage: canManage)),
        ],
      ),
    );
  }

  Widget _buildParamCard(
    Map<String, dynamic> p, {
    required bool isProcess,
    required bool canManage,
  }) {
    final mType = (p['measurement_type'] ?? 'dimensional').toString().toLowerCase();
    final isVisual = mType == 'visual' || mType == 'boolean';
    final nom = p['nominal_value'] ?? 0;
    final up = p['upper_tolerance'] ?? 0;
    final low = p['lower_tolerance'] ?? 0;
    final unit = (p['unit'] ?? '').toString();
    final lowerLim = p['lower_limit'];
    final upperLim = p['upper_limit'];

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
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: const Color(0xFFEFF6FF),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  (p['parameter_code'] ?? '').toString(),
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 12,
                    color: _kPrimary,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  (p['parameter_name'] ?? '').toString(),
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 15,
                    color: _kDark,
                  ),
                ),
              ),
              if (canManage) ...[
                IconButton(
                  tooltip: _isApproved ? 'Request Edit (DCR)' : 'Edit',
                  onPressed: () => _handleAddOrEditParam(isProcess: isProcess, existing: p),
                  icon: const Icon(Icons.edit_outlined, size: 19, color: _kPrimary),
                  visualDensity: VisualDensity.compact,
                ),
                IconButton(
                  tooltip: _isApproved ? 'Request Delete (DCR)' : 'Delete',
                  onPressed: () => _handleDeleteParam(isProcess: isProcess, param: p),
                  icon: const Icon(Icons.delete_outline_rounded, size: 19, color: Color(0xFFDC2626)),
                  visualDensity: VisualDensity.compact,
                ),
              ],
            ],
          ),
          const SizedBox(height: 6),
          Text(
            isVisual
                ? (unit.isNotEmpty && unit != 'Pass'
                    ? 'Visual Check (OK / Not OK)  ·  Spec: $unit'
                    : 'Visual Check (OK / Not OK)')
                : 'Nom: $nom $unit   Tol: +$up / $low   Limits: ${lowerLim ?? '-'} .. ${upperLim ?? '-'}',
            style: const TextStyle(fontSize: 12.5, color: _kDark, fontWeight: FontWeight.w500),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 6,
            runSpacing: 4,
            children: [
              if (p['is_critical'] == true)
                _badge('Critical', const Color(0xFFDC2626)),
              if (!isProcess && p['send_to_operator'] == true)
                _badge('Operator Sheet', const Color(0xFF059669)),
              if ((p['measurement_technique'] ?? '').toString().isNotEmpty)
                _badge(p['measurement_technique'].toString(), _kMuted),
            ],
          ),
        ],
      ),
    );
  }

  Widget _badge(String text, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: color.withOpacity(0.1),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Text(
        text,
        style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: color),
      ),
    );
  }

  Widget _buildDcrTab({required bool canManage}) {
    return RefreshIndicator(
      onRefresh: _loadTemplateData,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          if (canManage)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: _kDark,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                onPressed: () => _handleRaiseDcr(),
                icon: const Icon(Icons.note_add_outlined, size: 18),
                label: const LocalizedText('Raise DCR (Form DKI/MR/F/05)'),
              ),
            ),
          if (_dcrs.isEmpty)
            Container(
              padding: const EdgeInsets.all(28),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: _kBorder),
              ),
              child: const LocalizedText(
                'No Document Change Requests for this operation.',
                textAlign: TextAlign.center,
                style: TextStyle(color: _kMuted),
              ),
            )
          else
            ..._dcrs.map((dcr) {
              final st = (dcr['status'] ?? 'pending').toString().toLowerCase();
              final c = _statusColor(
                st == 'pending_review' || st == 'pending' ? 'under_review' : st,
              );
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
                            '${dcr['dcr_number'] ?? 'DCR'} · ${(dcr['change_type'] ?? '').toString().toUpperCase()}',
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 13.5,
                              color: _kDark,
                            ),
                          ),
                        ),
                        _badge(st.replaceAll('_', ' ').toUpperCase(), c),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      '${dcr['parameter_code'] != null && dcr['parameter_code'].toString().isNotEmpty ? '[${dcr['parameter_code']}] ' : ''}${dcr['parameter_name'] ?? ''}',
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                    ),
                    if ((dcr['current_specification'] ?? '').toString().isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        'Current: ${dcr['current_specification']}',
                        style: const TextStyle(fontSize: 12, color: _kMuted),
                      ),
                    ],
                    if ((dcr['proposed_specification'] ?? '').toString().isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(
                        'Proposed: ${dcr['proposed_specification']}',
                        style: const TextStyle(fontSize: 12, color: _kPrimary, fontWeight: FontWeight.w600),
                      ),
                    ],
                    if ((dcr['basis_for_change'] ?? '').toString().isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        'Reason: ${dcr['basis_for_change']}',
                        style: const TextStyle(fontSize: 12, color: _kDark),
                      ),
                    ],
                    if (canManage && (st == 'pending' || st == 'pending_review' || st == 'reviewed')) ...[
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          if (st == 'pending' || st == 'pending_review')
                            Expanded(
                              child: OutlinedButton(
                                onPressed: () => _handleDcrAction(dcr, isApprove: false),
                                child: const LocalizedText('Review'),
                              ),
                            ),
                          if (st == 'reviewed')
                            Expanded(
                              child: ElevatedButton(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: const Color(0xFF059669),
                                  foregroundColor: Colors.white,
                                ),
                                onPressed: () => _handleDcrAction(dcr, isApprove: true),
                                child: const LocalizedText('Approve & Apply'),
                              ),
                            ),
                        ],
                      ),
                    ],
                  ],
                ),
              );
            }),
        ],
      ),
    );
  }

  Widget _buildBottomActionBar() {
    final status = (_selectedTemplate?['status'] ?? 'draft').toString().toLowerCase();
    String label = 'Submit for Review';
    Color bg = _kDark;
    VoidCallback onTap = _handleSubmitReview;

    if (status == 'under_review') {
      label = 'Review & Recommend';
      bg = const Color(0xFFD97706);
      onTap = _handleReviewTemplate;
    } else if (status == 'reviewed') {
      label = 'Approve & Publish';
      bg = const Color(0xFF059669);
      onTap = _handleApproveTemplate;
    } else if (status == 'approved') {
      label = 'Raise Change Request (DCR)';
      bg = _kDark;
      onTap = () => _handleRaiseDcr();
    }

    return Container(
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: _kBorder)),
      ),
      child: SafeArea(
        top: false,
        child: Row(
          children: [
            Expanded(
              child: ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: bg,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                onPressed: onTap,
                child: LocalizedText(
                  label,
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
              ),
            ),
            const SizedBox(width: 8),
            IconButton.outlined(
              tooltip: 'Publish to Mobile',
              onPressed: _handlePublishTemplate,
              icon: const Icon(Icons.publish_rounded),
            ),
          ],
        ),
      ),
    );
  }
}
