import 'package:flutter/material.dart';
import '../localized_text.dart';

const _kDark = Color(0xFF0F172A);
const _kMuted = Color(0xFF64748B);
const _kBorder = Color(0xFFE2E8F0);
const _kPrimary = Color(0xFF2563EB);

String _userLabel(Map<String, dynamic> u) {
  final first = (u['first_name'] ?? '').toString().trim();
  final last = (u['last_name'] ?? '').toString().trim();
  final name = ('$first $last').trim().isNotEmpty
      ? ('$first $last').trim()
      : (u['username'] ?? 'User').toString();
  final role = (u['role_display'] ?? u['role'] ?? '').toString();
  return role.isNotEmpty ? '$name ($role)' : name;
}

InputDecoration _dec(String label, {String? hint}) => InputDecoration(
      labelText: label,
      hintText: hint,
      isDense: true,
      filled: true,
      fillColor: const Color(0xFFF8FAFC),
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
    );

Widget _frame(BuildContext context, String title, String subtitle, Widget body) {
  return Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
    child: Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.9),
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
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
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        LocalizedText(
                          title,
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w800,
                            color: _kDark,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(subtitle, style: const TextStyle(fontSize: 12, color: _kMuted)),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close_rounded, color: _kMuted),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              body,
            ],
          ),
        ),
      ),
    ),
  );
}

Future<Map<String, dynamic>?> showTemplateSubmitReviewSheet(
  BuildContext context, {
  required String opName,
  required List<Map<String, dynamic>> users,
}) {
  int? reviewerId;
  int? approverId;
  final notesCtrl = TextEditingController();

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setLocal) => _frame(
        ctx,
        'Submit for Review',
        opName,
        Column(
          children: [
            DropdownButtonFormField<int>(
              value: reviewerId,
              isExpanded: true,
              decoration: _dec('Quality Reviewer'),
              items: users
                  .map((u) => DropdownMenuItem<int>(
                        value: u['id'] as int,
                        child: Text(_userLabel(u), overflow: TextOverflow.ellipsis),
                      ))
                  .toList(),
              onChanged: (v) => setLocal(() => reviewerId = v),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<int>(
              value: approverId,
              isExpanded: true,
              decoration: _dec('Quality Approver'),
              items: users
                  .map((u) => DropdownMenuItem<int>(
                        value: u['id'] as int,
                        child: Text(_userLabel(u), overflow: TextOverflow.ellipsis),
                      ))
                  .toList(),
              onChanged: (v) => setLocal(() => approverId = v),
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: notesCtrl,
              maxLines: 2,
              decoration: _dec('Notes (optional)'),
            ),
            const SizedBox(height: 18),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: _kDark,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                onPressed: () {
                  Navigator.pop(ctx, {
                    if (reviewerId != null) 'assigned_reviewer': reviewerId,
                    if (approverId != null) 'assigned_approver': approverId,
                    'comments': notesCtrl.text.trim(),
                  });
                },
                child: const LocalizedText('Submit for Quality Sign-Off'),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

Future<Map<String, dynamic>?> showSignoffActionSheet(
  BuildContext context, {
  required String title,
  required String subtitle,
  required String positiveAction,
  required String positiveLabel,
}) {
  String action = positiveAction;
  final commentsCtrl = TextEditingController();

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setLocal) => _frame(
        ctx,
        title,
        subtitle,
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: ChoiceChip(
                    label: Center(child: Text(positiveLabel)),
                    selected: action == positiveAction,
                    onSelected: (_) => setLocal(() => action = positiveAction),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: ChoiceChip(
                    label: const Center(child: Text('Reject')),
                    selected: action == 'reject',
                    onSelected: (_) => setLocal(() => action = 'reject'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: commentsCtrl,
              maxLines: 3,
              decoration: _dec(
                action == 'reject' ? 'Rejection Reason *' : 'Comments (optional)',
              ),
            ),
            const SizedBox(height: 18),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: action == 'reject'
                      ? const Color(0xFFDC2626)
                      : const Color(0xFF15803D),
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                onPressed: () {
                  if (action == 'reject' && commentsCtrl.text.trim().isEmpty) return;
                  Navigator.pop(ctx, {
                    'action': action,
                    'comments': commentsCtrl.text.trim(),
                  });
                },
                child: Text(action == 'reject' ? 'Reject & Return' : positiveLabel),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

Future<Map<String, dynamic>?> showDcrFormSheet(
  BuildContext context, {
  required String partNumber,
  required String opName,
  required List<Map<String, dynamic>> productParams,
  required List<Map<String, dynamic>> processParams,
  required List<Map<String, dynamic>> users,
  String initialChangeType = 'modification',
  String initialTargetType = 'product',
  Map<String, dynamic>? initialParam,
}) {
  String changeType = initialChangeType;
  String targetType = initialTargetType;
  int? targetParamId = initialParam?['id'] as int?;
  String paramCode = initialParam?['parameter_code']?.toString() ?? '';
  String paramName = initialParam?['parameter_name']?.toString() ?? '';
  String currentSpec = initialParam != null ? _formatParamSpec(initialParam, targetType) : '';

  final newNameCtrl = TextEditingController(text: paramName);
  final proposedCtrl = TextEditingController(
    text: changeType == 'deletion' ? 'Parameter Deletion Requested' : '',
  );
  final reasonCtrl = TextEditingController();
  int? reviewerId;
  int? approverId;
  final formKey = GlobalKey<FormState>();

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setLocal) {
        final combinedItems = <DropdownMenuItem<String>>[
          ...productParams.map((p) => DropdownMenuItem(
                value: 'product:${p['id']}',
                child: Text(
                  '[${p['parameter_code']}] ${p['parameter_name']} (Product)',
                  overflow: TextOverflow.ellipsis,
                ),
              )),
          ...processParams.map((pp) => DropdownMenuItem(
                value: 'process:${pp['id']}',
                child: Text(
                  '[${pp['parameter_code']}] ${pp['parameter_name']} (Process)',
                  overflow: TextOverflow.ellipsis,
                ),
              )),
        ];

        final selectedKey = targetParamId != null ? '$targetType:$targetParamId' : null;
        final safeSelectedKey =
            combinedItems.any((i) => i.value == selectedKey) ? selectedKey : null;

        return _frame(
          ctx,
          'Raise DCR (DKI/MR/F/05)',
          '$partNumber · $opName',
          Form(
            key: formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 8,
                  children: [
                    ChoiceChip(
                      label: const Text('Modification'),
                      selected: changeType == 'modification',
                      onSelected: (_) => setLocal(() => changeType = 'modification'),
                    ),
                    ChoiceChip(
                      label: const Text('Addition'),
                      selected: changeType == 'addition',
                      onSelected: (_) => setLocal(() => changeType = 'addition'),
                    ),
                    ChoiceChip(
                      label: const Text('Deletion'),
                      selected: changeType == 'deletion',
                      onSelected: (_) => setLocal(() {
                        changeType = 'deletion';
                        if (proposedCtrl.text.trim().isEmpty) {
                          proposedCtrl.text = 'Parameter Deletion Requested';
                        }
                      }),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                if (changeType != 'addition') ...[
                  DropdownButtonFormField<String>(
                    value: safeSelectedKey,
                    isExpanded: true,
                    decoration: _dec('Target Parameter *'),
                    items: combinedItems,
                    validator: (v) => v == null ? 'Select a parameter' : null,
                    onChanged: (v) {
                      if (v == null) return;
                      final parts = v.split(':');
                      final type = parts[0];
                      final id = int.tryParse(parts[1]);
                      final list = type == 'product' ? productParams : processParams;
                      final found = list.firstWhere(
                        (e) => e['id'] == id,
                        orElse: () => {},
                      );
                      setLocal(() {
                        targetType = type;
                        targetParamId = id;
                        paramCode = found['parameter_code']?.toString() ?? '';
                        paramName = found['parameter_name']?.toString() ?? '';
                        currentSpec = found.isNotEmpty ? _formatParamSpec(found, type) : '';
                      });
                    },
                  ),
                  if (currentSpec.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF1F5F9),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        'Current: $currentSpec',
                        style: const TextStyle(fontSize: 12, color: _kDark),
                      ),
                    ),
                  ],
                ] else ...[
                  DropdownButtonFormField<String>(
                    value: targetType,
                    decoration: _dec('Category'),
                    items: const [
                      DropdownMenuItem(value: 'product', child: Text('Product Parameter')),
                      DropdownMenuItem(value: 'process', child: Text('Process Parameter')),
                    ],
                    onChanged: (v) => setLocal(() => targetType = v ?? 'product'),
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: newNameCtrl,
                    decoration: _dec('New Parameter Name *'),
                    validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
                  ),
                ],
                if (changeType != 'deletion') ...[
                  const SizedBox(height: 12),
                  TextFormField(
                    controller: proposedCtrl,
                    maxLines: 2,
                    decoration: _dec(
                      'Proposed Specification *',
                      hint: 'e.g. Nominal: 12.5 mm, Tol: +0.05 / -0.05',
                    ),
                    validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
                  ),
                ],
                const SizedBox(height: 12),
                TextFormField(
                  controller: reasonCtrl,
                  maxLines: 2,
                  decoration: _dec(
                    'Reason / Basis for Change *',
                    hint: 'e.g. Drawing revision or customer notice',
                  ),
                  validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<int>(
                  value: reviewerId,
                  isExpanded: true,
                  decoration: _dec('Quality Reviewer *'),
                  items: users
                      .map((u) => DropdownMenuItem<int>(
                            value: u['id'] as int,
                            child: Text(_userLabel(u), overflow: TextOverflow.ellipsis),
                          ))
                      .toList(),
                  validator: (v) => v == null ? 'Select reviewer' : null,
                  onChanged: (v) => setLocal(() => reviewerId = v),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<int>(
                  value: approverId,
                  isExpanded: true,
                  decoration: _dec('Quality Approver *'),
                  items: users
                      .map((u) => DropdownMenuItem<int>(
                            value: u['id'] as int,
                            child: Text(_userLabel(u), overflow: TextOverflow.ellipsis),
                          ))
                      .toList(),
                  validator: (v) => v == null ? 'Select approver' : null,
                  onChanged: (v) => setLocal(() => approverId = v),
                ),
                const SizedBox(height: 18),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _kDark,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    onPressed: () {
                      if (!formKey.currentState!.validate()) return;
                      Navigator.pop(ctx, {
                        'change_type': changeType,
                        'target_type': targetType,
                        if (changeType != 'addition' && targetParamId != null)
                          'target_param_id': targetParamId,
                        'parameter_code': changeType == 'addition' ? '' : paramCode,
                        'parameter_name':
                            changeType == 'addition' ? newNameCtrl.text.trim() : paramName,
                        'current_specification': currentSpec,
                        'proposed_specification': proposedCtrl.text.trim(),
                        'basis_for_change': reasonCtrl.text.trim(),
                        'assigned_reviewer': reviewerId,
                        'assigned_approver': approverId,
                      });
                    },
                    child: const LocalizedText('Submit DCR'),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    ),
  );
}

String _formatParamSpec(Map<String, dynamic> p, String type) {
  final nom = p['nominal_value'];
  final unit = p['unit'] ?? '';
  final up = p['upper_tolerance'];
  final low = p['lower_tolerance'];
  final mType = p['measurement_type'] ?? '';
  if (type == 'process' && (p['specification']?.toString().trim().isNotEmpty ?? false)) {
    return p['specification'].toString();
  }
  return 'Nominal: $nom $unit, Tol: +$up / $low ($mType)';
}
