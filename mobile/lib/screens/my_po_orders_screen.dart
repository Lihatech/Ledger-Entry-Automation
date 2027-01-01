import '../widgets/localized_text.dart';
import 'package:flutter/material.dart';
import '../services/api_service.dart';

class MyPOOrdersScreen extends StatefulWidget {
  const MyPOOrdersScreen({super.key});

  @override
  State<MyPOOrdersScreen> createState() => _MyPOOrdersScreenState();
}

class _MyPOOrdersScreenState extends State<MyPOOrdersScreen> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _items = [];
  List<Map<String, dynamic>> _phases = [];
  List<Map<String, dynamic>> _users = [];
  final _searchController = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  Future<void> _loadData() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiService.getMyPOOrders();
      if (!mounted) return;
      setState(() {
        _items = List<Map<String, dynamic>>.from(data['items'] ?? []);
        _phases = List<Map<String, dynamic>>.from(data['phases'] ?? []);
        _users = List<Map<String, dynamic>>.from(data['users'] ?? []);
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  String _formatDate(String? raw) {
    if (raw == null || raw.isEmpty) return '—';
    final parts = raw.split('T').first.split('-');
    if (parts.length == 3) return '${parts[2]}/${parts[1]}/${parts[0]}';
    return raw;
  }

  void _openHandoverSheet(Map<String, dynamic> item) {
    final currentPhaseId = item['current_phase'] as int?;
    final currentRouteId = item['route_id'] as int?;
    final routes = ((item['phase_routes'] as List?) ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();

    int? selectedPhaseId;
    int? nextRouteId;
    String nextStepLabel = '';
    String autoResp = '';
    String autoVendor = '';

    if (routes.isNotEmpty) {
      final rIdx = currentRouteId != null
          ? routes.indexWhere((r) => r['id'] == currentRouteId)
          : routes.indexWhere((r) => r['phase'] == currentPhaseId);
      if (rIdx >= 0 && rIdx + 1 < routes.length) {
        final nextStep = routes[rIdx + 1];
        selectedPhaseId = nextStep['phase'] as int?;
        nextRouteId = nextStep['id'] as int?;
        nextStepLabel = (nextStep['step_label'] ?? '').toString().trim();
        autoResp = (nextStep['responsible_person'] ?? '').toString().trim();
        autoVendor = (nextStep['vendor_name'] ?? '').toString().trim();
      } else if (rIdx == routes.length - 1) {
        final readyPhase = _phases.firstWhere(
          (p) =>
              p['slug'] == 'ready-for-delivery' ||
              (p['name']?.toString().toLowerCase().contains('ready for delivery') ?? false) ||
              p['is_terminal'] == true,
          orElse: () => <String, dynamic>{},
        );
        selectedPhaseId = readyPhase['id'] as int?;
      }
    }

    if (selectedPhaseId == null && _phases.isNotEmpty) {
      final curIdx = _phases.indexWhere((p) => p['id'] == currentPhaseId);
      if (curIdx >= 0 && curIdx + 1 < _phases.length) {
        selectedPhaseId = _phases[curIdx + 1]['id'] as int?;
      } else {
        selectedPhaseId = _phases.first['id'] as int?;
      }
    }

    final initialPhaseObj = _phases.firstWhere(
      (p) => p['id'] == selectedPhaseId,
      orElse: () => <String, dynamic>{},
    );
    if (autoResp.isEmpty) {
      autoResp = (initialPhaseObj['default_responsible_person'] ?? '').toString().trim();
    }

    String selectedUser = '';
    final customRespCtrl = TextEditingController();
    if (autoResp.isNotEmpty) {
      final matchedUser = _users.firstWhere(
        (u) =>
            (u['username'] ?? '').toString().toLowerCase() == autoResp.toLowerCase() ||
            (u['full_name'] ?? '').toString().toLowerCase() == autoResp.toLowerCase(),
        orElse: () => <String, dynamic>{},
      );
      if (matchedUser.isNotEmpty) {
        selectedUser = (matchedUser['username'] ?? '').toString();
      } else {
        customRespCtrl.text = autoResp;
      }
    }

    final initialIsDispatchReady =
        initialPhaseObj['is_terminal'] == true ||
        initialPhaseObj['slug'] == 'ready-for-delivery' ||
        (initialPhaseObj['name']?.toString().toLowerCase().contains('ready for delivery') ?? false);
    bool showManualOverride = selectedPhaseId == null || (!initialIsDispatchReady && autoResp.isEmpty);

    final qtyCtrl = TextEditingController();
    final notesCtrl = TextEditingController();
    bool submitting = false;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          final selPhase = _phases.firstWhere(
            (p) => p['id'] == selectedPhaseId,
            orElse: () => <String, dynamic>{},
          );
          final isTerminal =
              selPhase['is_terminal'] == true ||
              selPhase['slug'] == 'ready-for-delivery' ||
              (selPhase['name']?.toString().toLowerCase().contains('ready for delivery') ?? false);
          final effectiveResp = customRespCtrl.text.trim().isNotEmpty
              ? customRespCtrl.text.trim()
              : selectedUser.trim();

          return SafeArea(
            top: false,
            child: Padding(
              padding: EdgeInsets.only(
                left: 20,
                right: 20,
                top: 20,
                bottom: MediaQuery.of(ctx).viewInsets.bottom + 20,
              ),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Text(
                            'Complete & Move PO ${item['po_number']}',
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w700,
                              color: Color(0xFF0F172A),
                            ),
                          ),
                        ),
                        IconButton(
                          icon: const Icon(Icons.close),
                          onPressed: () => Navigator.pop(ctx),
                        ),
                      ],
                    ),
                    Text(
                      '${item['drawing_number']} · ${item['item_name']}',
                      style: const TextStyle(fontSize: 13, color: Color(0xFF475569)),
                    ),
                    const SizedBox(height: 14),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF8FAFC),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: const Color(0xFFE2E8F0)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                LocalizedText(
                                  'Next Phase: ${nextStepLabel.isNotEmpty ? '$nextStepLabel ' : ''}${selPhase['name'] ?? 'Select phase'}',
                                  style: const TextStyle(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w700,
                                    color: Color(0xFF0F172A),
                                  ),
                                ),
                                if (!isTerminal) ...[
                                  const SizedBox(height: 3),
                                  LocalizedText(
                                    'Assign to: ${effectiveResp.isNotEmpty ? effectiveResp : 'Not set'}'
                                    '${autoVendor.isNotEmpty ? ' · $autoVendor' : ''}',
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w600,
                                      color: effectiveResp.isNotEmpty
                                          ? const Color(0xFF2563EB)
                                          : const Color(0xFFDC2626),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                          TextButton(
                            onPressed: () => setSheetState(() => showManualOverride = !showManualOverride),
                            child: Text(showManualOverride ? 'Hide' : 'Change'),
                          ),
                        ],
                      ),
                    ),
                    if (showManualOverride) ...[
                      const SizedBox(height: 12),
                      const LocalizedText(
                        'Next Phase *',
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Color(0xFF334155)),
                      ),
                      const SizedBox(height: 6),
                      DropdownButtonFormField<int>(
                        value: selectedPhaseId,
                        decoration: InputDecoration(
                          border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                          contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        ),
                        items: _phases
                            .map(
                              (p) => DropdownMenuItem<int>(
                                value: p['id'] as int,
                                child: Text(p['name']?.toString() ?? ''),
                              ),
                            )
                            .toList(),
                        onChanged: (v) {
                          setSheetState(() {
                            selectedPhaseId = v;
                            final newP = _phases.firstWhere(
                              (p) => p['id'] == v,
                              orElse: () => <String, dynamic>{},
                            );
                            final routeStep = routes.firstWhere(
                              (r) => r['phase'] == v,
                              orElse: () => <String, dynamic>{},
                            );
                            final defResp = (routeStep['responsible_person'] ??
                                    newP['default_responsible_person'] ??
                                    '')
                                .toString()
                                .trim();
                            if (defResp.isNotEmpty) {
                              final matched = _users.firstWhere(
                                (u) => (u['username'] ?? '').toString().toLowerCase() == defResp.toLowerCase(),
                                orElse: () => <String, dynamic>{},
                              );
                              if (matched.isNotEmpty) {
                                selectedUser = (matched['username'] ?? '').toString();
                                customRespCtrl.clear();
                              } else {
                                selectedUser = '';
                                customRespCtrl.text = defResp;
                              }
                            }
                          });
                        },
                      ),
                      if (!isTerminal) ...[
                        const SizedBox(height: 12),
                        const LocalizedText(
                          'Next Responsible Person *',
                          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Color(0xFF334155)),
                        ),
                        const SizedBox(height: 6),
                        DropdownButtonFormField<String>(
                          value: selectedUser.isEmpty ? null : selectedUser,
                          hint: const LocalizedText('Select user (or type name below)'),
                          decoration: InputDecoration(
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                          ),
                          items: _users
                              .map((u) {
                                final label = (u['full_name'] ?? u['username'] ?? '').toString();
                                final val = (u['username'] ?? label).toString();
                                return DropdownMenuItem<String>(
                                  value: val,
                                  child: Text('$label (${u['role']})'),
                                );
                              })
                              .toList(),
                          onChanged: (v) {
                            setSheetState(() {
                              selectedUser = v ?? '';
                              if (selectedUser.isNotEmpty) customRespCtrl.clear();
                            });
                          },
                        ),
                        const SizedBox(height: 8),
                        TextField(
                          controller: customRespCtrl,
                          decoration: InputDecoration(
                            hint: LocalizedText('Or type responsible name'),
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                          ),
                          onChanged: (_) => setSheetState(() {}),
                        ),
                      ],
                    ],
                    const SizedBox(height: 14),
                    Builder(
                      builder: (_) {
                        final existing = (item['phase_completed_qty'] ?? 0) as int;
                        final ordered = (item['ordered_qty'] ?? 0) as int;
                        final remaining = (ordered - existing) > 0 ? (ordered - existing) : 0;
                        final entered = int.tryParse(qtyCtrl.text.trim()) ?? 0;
                        final newTotal = existing + entered;
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(
                                  'Completed: $existing/$ordered · Remaining: $remaining',
                                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFF475569)),
                                ),
                                if (remaining > 0)
                                  TextButton(
                                    onPressed: () {
                                      setSheetState(() {
                                        qtyCtrl.text = '$remaining';
                                      });
                                    },
                                    style: TextButton.styleFrom(
                                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                                      minimumSize: Size.zero,
                                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                    ),
                                    child: LocalizedText('Complete All ($remaining)', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                                  ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            TextField(
                              controller: qtyCtrl,
                              keyboardType: TextInputType.number,
                              onChanged: (_) => setSheetState(() {}),
                              decoration: InputDecoration(
                                labelText: remaining > 0
                                    ? 'Parts Completed in ${item['phase_name']} (1 – $remaining)'
                                    : 'All parts completed in ${item['phase_name']}',
                                hintText: remaining > 0 ? 'Enter parts completed now (max $remaining)' : '0 remaining',
                                border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                                contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              newTotal > ordered
                                  ? 'Cannot exceed ordered qty ($ordered)'
                                  : newTotal < ordered && entered > 0
                                      ? 'Stays in ${item['phase_name']} ($newTotal/$ordered)'
                                      : 'New total: $newTotal/$ordered',
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                                color: newTotal > ordered ? const Color(0xFFDC2626) : const Color(0xFF475569),
                              ),
                            ),
                          ],
                        );
                      },
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: notesCtrl,
                      maxLines: 2,
                      decoration: InputDecoration(
                        label: LocalizedText('Notes (Optional)'),
                        border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                        contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      ),
                    ),
                    const SizedBox(height: 18),
                    SizedBox(
                      width: double.infinity,
                      height: 46,
                      child: ElevatedButton(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFF2563EB),
                          foregroundColor: Colors.white,
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                        onPressed: submitting || selectedPhaseId == null
                            ? null
                            : () async {
                                final existing = (item['phase_completed_qty'] ?? 0) as int;
                                final ordered = (item['ordered_qty'] ?? 0) as int;
                                final remaining = (ordered - existing) > 0 ? (ordered - existing) : 0;
                                final entered = int.tryParse(qtyCtrl.text.trim()) ?? 0;
                                if (entered > remaining) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(content: Text('Cannot add $entered pcs: only $remaining pcs remaining.')),
                                  );
                                  return;
                                }
                                final isPartial = entered > 0 && (existing + entered) < ordered;
                                final nextResp = customRespCtrl.text.trim().isNotEmpty
                                    ? customRespCtrl.text.trim()
                                    : selectedUser.trim();
                                if (!isPartial && !isTerminal && nextResp.isEmpty) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(content: LocalizedText('Please select or enter the next responsible person.')),
                                  );
                                  return;
                                }
                                setSheetState(() => submitting = true);
                                try {
                                  await ApiService.handoverPOPhase(
                                    item['id'] as int,
                                    nextPhaseId: selectedPhaseId!,
                                    nextResponsiblePerson: nextResp,
                                    sourceRouteId: currentRouteId,
                                    nextRouteId: nextRouteId,
                                    notes: notesCtrl.text,
                                    qtyDelta: entered > 0 ? entered : null,
                                  );
                                  if (!mounted) return;
                                  Navigator.pop(ctx);
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text(
                                        isPartial
                                            ? 'Saved ${existing + entered}/$ordered in ${item['phase_name']}.'
                                            : 'PO phase updated & synced to dashboard.',
                                      ),
                                      backgroundColor: const Color(0xFF059669),
                                    ),
                                  );
                                  _loadData();
                                } catch (e) {
                                  setSheetState(() => submitting = false);
                                  if (!mounted) return;
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text(e.toString().replaceFirst('Exception: ', '')),
                                      backgroundColor: const Color(0xFFDC2626),
                                    ),
                                  );
                                }
                              },
                        child: submitting
                            ? const SizedBox(
                                width: 20,
                                height: 20,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : const LocalizedText(
                                'Submit & Update PO',
                                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                              ),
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
  }

  @override
  Widget build(BuildContext context) {
    final query = _query.trim().toLowerCase();
    final visibleItems = _items.where((item) =>
      query.isEmpty || ['po_number', 'drawing_number', 'item_name'].any(
        (key) => (item[key] ?? '').toString().toLowerCase().contains(query),
      ),
    ).toList();
    final overdueCount = _items.where((i) => (i['days_remaining'] ?? 0) < 0).length;
    final urgentCount = _items.where((i) => i['is_urgent'] == true).length;

    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      appBar: AppBar(
        backgroundColor: Colors.white,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_rounded, color: Color(0xFF0F172A), size: 20),
          onPressed: () => Navigator.pop(context),
        ),
        title: const LocalizedText(
          'My PO Orders',
          style: TextStyle(color: Color(0xFF0F172A), fontWeight: FontWeight.w700, fontSize: 18),
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh_rounded, color: Color(0xFF2563EB)),
            onPressed: _loadData,
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Color(0xFFDC2626))),
                        const SizedBox(height: 12),
                        ElevatedButton(onPressed: _loadData, child: const LocalizedText('Retry')),
                      ],
                    ),
                  ),
                )
              : RefreshIndicator(
                  onRefresh: _loadData,
                  child: ListView.builder(
                    padding: const EdgeInsets.all(16),
                    physics: const AlwaysScrollableScrollPhysics(),
                    keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
                    itemCount: visibleItems.isEmpty ? 2 : visibleItems.length + 1,
                    itemBuilder: (context, index) {
                      if (index == 0) {
                        return Column(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(16),
                              decoration: BoxDecoration(
                                color: const Color(0xFFEFF6FF),
                                borderRadius: BorderRadius.circular(14),
                                border: Border.all(color: const Color(0xFFBFDBFE)),
                              ),
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        '${_items.length} PO(s) Allocated to You',
                                        style: const TextStyle(
                                          fontSize: 16,
                                          fontWeight: FontWeight.w800,
                                          color: Color(0xFF1E3A8A),
                                        ),
                                      ),
                                      const SizedBox(height: 4),
                                      Text(
                                        '$overdueCount overdue · $urgentCount urgent',
                                        style: const TextStyle(fontSize: 12.5, color: Color(0xFF1D4ED8), fontWeight: FontWeight.w600),
                                      ),
                                    ],
                                  ),
                                  const Icon(Icons.assignment_ind_rounded, size: 32, color: Color(0xFF2563EB)),
                                ],
                              ),
                            ),
                            const SizedBox(height: 14),
                            TextField(
                              controller: _searchController,
                              onChanged: (value) => setState(() => _query = value),
                              textInputAction: TextInputAction.search,
                              decoration: InputDecoration(
                                label: const LocalizedText('Search PO orders'),
                                hint: const LocalizedText('Part name, drawing number or PO number'),
                                prefixIcon: const Icon(Icons.search_rounded),
                                suffixIcon: _query.isEmpty ? null : IconButton(
                                  tooltip: 'Clear search',
                                  icon: const Icon(Icons.close_rounded),
                                  onPressed: () => setState(() { _searchController.clear(); _query = ''; }),
                                ),
                                filled: true,
                                fillColor: Colors.white,
                                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                              ),
                            ),
                            if (query.isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 8),
                                child: Text('${visibleItems.length} / ${_items.length}'),
                              ),
                            const SizedBox(height: 14),
                          ],
                        );
                      }
                      if (visibleItems.isEmpty) {
                        return Container(
                          padding: const EdgeInsets.all(32),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: const Color(0xFFE2E8F0)),
                          ),
                          child: Column(
                            children: [
                              Icon(Icons.check_circle_outline_rounded, size: 44, color: Color(0xFF059669)),
                              SizedBox(height: 10),
                              LocalizedText(
                                query.isNotEmpty ? 'No matching PO orders found.' : 'No pending PO items assigned to you right now.',
                                textAlign: TextAlign.center,
                                style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Color(0xFF475569)),
                              ),
                            ],
                          ),
                        );
                      }
                      final item = visibleItems[index - 1];
                      final daysRem = (item['days_remaining'] as num?)?.toInt() ?? 0;
                      final isOverdue = daysRem < 0;
                      final isUrgent = item['is_urgent'] == true;
                      final isRedTier = isOverdue || isUrgent || daysRem <= 0;
                      final isAmberTier = !isRedTier && daysRem <= 3;

                          final cardBg = isRedTier
                              ? const Color(0xFFFEF2F2)
                              : isAmberTier
                                  ? const Color(0xFFFFFBEB)
                                  : const Color(0xFFF0FDF4);
                          final cardBorder = isRedTier
                              ? const Color(0xFFFECACA)
                              : isAmberTier
                                  ? const Color(0xFFFDE68A)
                                  : const Color(0xFFBBF7D0);
                          final dueColor = isRedTier
                              ? const Color(0xFFB91C1C)
                              : isAmberTier
                                  ? const Color(0xFFB45309)
                                  : const Color(0xFF047857);

                          return Container(
                            margin: const EdgeInsets.only(bottom: 12),
                            padding: const EdgeInsets.all(15),
                            decoration: BoxDecoration(
                              color: cardBg,
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(color: cardBorder),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    if (isUrgent)
                                      Container(
                                        margin: const EdgeInsets.only(right: 6),
                                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                        decoration: BoxDecoration(
                                          color: const Color(0xFFFEE2E2),
                                          borderRadius: BorderRadius.circular(6),
                                        ),
                                        child: const LocalizedText(
                                          'URGENT',
                                          style: TextStyle(fontSize: 10, fontWeight: FontWeight.w800, color: Color(0xFFB91C1C)),
                                        ),
                                      ),
                                    Expanded(
                                      child: Text(
                                        'PO ${item['po_number']} · ${item['client_name'] ?? ''}',
                                        style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: Color(0xFF0F172A)),
                                      ),
                                    ),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                                      decoration: BoxDecoration(
                                        color: Colors.white,
                                        border: Border.all(color: const Color(0xFFCBD5E1)),
                                        borderRadius: BorderRadius.circular(8),
                                      ),
                                      child: Text(
                                        '${(item['step_label'] ?? '').toString().isNotEmpty ? '${item['step_label']} ' : ''}${item['phase_name'] ?? ''}',
                                        style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF0F172A)),
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  '${item['drawing_number']} — ${item['item_name']}',
                                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: Color(0xFF334155)),
                                ),
                                if ((item['vendor_name'] ?? '').toString().isNotEmpty && item['vendor_name'] != 'In-House') ...[
                                  const SizedBox(height: 4),
                                  LocalizedText(
                                    'Supplier: ${item['vendor_name']}',
                                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF1D4ED8)),
                                  ),
                                ],
                                const SizedBox(height: 8),
                                SizedBox(
                                  width: double.infinity,
                                  child: Wrap(
                                    alignment: WrapAlignment.spaceBetween,
                                    spacing: 10,
                                    runSpacing: 4,
                                    children: [
                                      LocalizedText(
                                        'Phase Qty: ${item['phase_completed_qty'] ?? 0}/${item['ordered_qty']} · Ready: ${item['received_qty']}/${item['ordered_qty']}',
                                        style: const TextStyle(fontSize: 12, color: Color(0xFF475569), fontWeight: FontWeight.w600),
                                      ),
                                      LocalizedText(
                                        'Due: ${_formatDate(item['delivery_date']?.toString())} (${isOverdue ? '${daysRem.abs()}d late' : '${daysRem}d left'})',
                                        style: TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.w700,
                                          color: dueColor,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(height: 12),
                                SizedBox(
                                  width: double.infinity,
                                  child: ElevatedButton.icon(
                                    icon: const Icon(Icons.arrow_forward_rounded, size: 17),
                                    label: Text(
                                      ((item['ordered_qty'] as num?)?.toInt() ?? 0) <= ((item['phase_completed_qty'] as num?)?.toInt() ?? 0)
                                          ? 'Waiting for Previous Supplier'
                                          : 'Complete Phase & Hand Over',
                                    ),
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: const Color(0xFF0F172A),
                                      foregroundColor: Colors.white,
                                      padding: const EdgeInsets.symmetric(vertical: 10),
                                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(9)),
                                    ),
                                    onPressed: ((item['ordered_qty'] as num?)?.toInt() ?? 0) <= ((item['phase_completed_qty'] as num?)?.toInt() ?? 0)
                                        ? null
                                        : () => _openHandoverSheet(item),
                                  ),
                                ),
                              ],
                            ),
                          );
                    },
                  ),
                ),
    );
  }
}
