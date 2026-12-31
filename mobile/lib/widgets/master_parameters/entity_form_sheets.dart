import 'package:flutter/material.dart';
import '../localized_text.dart';

const _kDark = Color(0xFF0F172A);
const _kMuted = Color(0xFF64748B);
const _kBorder = Color(0xFFE2E8F0);
const _kPrimary = Color(0xFF2563EB);

InputDecoration _fieldDecoration(String label, {String? hint}) {
  return InputDecoration(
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
}

Widget _sheetFrame(
  BuildContext context, {
  required String title,
  required String subtitle,
  required Widget child,
}) {
  return Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
    child: Container(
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
              const SizedBox(height: 14),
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
                        Text(
                          subtitle,
                          style: const TextStyle(fontSize: 12.5, color: _kMuted),
                        ),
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
              child,
            ],
          ),
        ),
      ),
    ),
  );
}

Future<Map<String, dynamic>?> showMachineFormSheet(
  BuildContext context, {
  Map<String, dynamic>? existing,
}) {
  final codeCtrl = TextEditingController(text: existing?['machine_code']?.toString() ?? '');
  final nameCtrl = TextEditingController(text: existing?['name']?.toString() ?? '');
  final descCtrl = TextEditingController(text: existing?['description']?.toString() ?? '');
  final formKey = GlobalKey<FormState>();

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _sheetFrame(
      ctx,
      title: existing == null ? 'Add Machine' : 'Edit Machine',
      subtitle: 'Configure station details',
      child: Form(
        key: formKey,
        child: Column(
          children: [
            TextFormField(
              controller: codeCtrl,
              decoration: _fieldDecoration('Machine Code *', hint: 'e.g. CNC-04'),
              validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: nameCtrl,
              decoration: _fieldDecoration('Machine Name *', hint: 'e.g. CNC Turning 04'),
              validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: descCtrl,
              decoration: _fieldDecoration('Description (optional)'),
              maxLines: 2,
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
                    'machine_code': codeCtrl.text.trim(),
                    'name': nameCtrl.text.trim(),
                    'description': descCtrl.text.trim(),
                  });
                },
                child: LocalizedText(existing == null ? 'Create Machine' : 'Save Machine'),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

Future<Map<String, dynamic>?> showPartFormSheet(
  BuildContext context, {
  Map<String, dynamic>? existing,
  int? defaultMachineId,
}) {
  final numCtrl = TextEditingController(text: existing?['part_number']?.toString() ?? '');
  final nameCtrl = TextEditingController(text: existing?['part_name']?.toString() ?? '');
  final descCtrl = TextEditingController(text: existing?['description']?.toString() ?? '');
  final formKey = GlobalKey<FormState>();

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _sheetFrame(
      ctx,
      title: existing == null ? 'Add Part' : 'Edit Part',
      subtitle: 'Link part to current machine',
      child: Form(
        key: formKey,
        child: Column(
          children: [
            TextFormField(
              controller: numCtrl,
              enabled: existing == null,
              decoration: _fieldDecoration('Part Number *', hint: 'e.g. PT-1024'),
              validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: nameCtrl,
              decoration: _fieldDecoration('Part Name *', hint: 'e.g. Bracket'),
              validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: descCtrl,
              decoration: _fieldDecoration('Description (optional)'),
              maxLines: 2,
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
                  final payload = <String, dynamic>{
                    'part_number': numCtrl.text.trim(),
                    'part_name': nameCtrl.text.trim(),
                    'description': descCtrl.text.trim(),
                  };
                  if (existing == null && defaultMachineId != null) {
                    payload['machine'] = defaultMachineId;
                  }
                  Navigator.pop(ctx, payload);
                },
                child: LocalizedText(existing == null ? 'Create Part' : 'Save Part'),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

Future<Map<String, dynamic>?> showOperationFormSheet(
  BuildContext context, {
  required String partNumber,
  int? machineId,
}) {
  final nameCtrl = TextEditingController();
  final opNumCtrl = TextEditingController(text: '10');
  final targetCtrl = TextEditingController(text: '5');
  final cycleCtrl = TextEditingController(text: '0');
  final formKey = GlobalKey<FormState>();

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _sheetFrame(
      ctx,
      title: 'Add Operation',
      subtitle: 'Part $partNumber',
      child: Form(
        key: formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextFormField(
              controller: nameCtrl,
              decoration: _fieldDecoration('Operation Name *', hint: 'e.g. 1st Rough or Final Inspection'),
              validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    controller: opNumCtrl,
                    keyboardType: TextInputType.number,
                    decoration: _fieldDecoration('Op No.'),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: TextFormField(
                    controller: targetCtrl,
                    keyboardType: TextInputType.number,
                    decoration: _fieldDecoration('Target Params'),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: TextFormField(
                    controller: cycleCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: _fieldDecoration('Cycle (min)'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: const Color(0xFFEFF6FF),
                borderRadius: BorderRadius.circular(10),
              ),
              child: const LocalizedText(
                '1st Piece & Setup use all parameters. Mark Hourly ones with "Send to Operator". Name it "Final Inspection" for Final / PDI.',
                style: TextStyle(fontSize: 11.5, color: Color(0xFF1D4ED8), fontWeight: FontWeight.w500),
              ),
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
                  final trimmedName = nameCtrl.text.trim();
                  final isFinal = trimmedName.toLowerCase() == 'final inspection';
                  Navigator.pop(ctx, {
                    'name': trimmedName,
                    'operation_number': int.tryParse(opNumCtrl.text.trim()) ?? 10,
                    'inspection_type': isFinal ? 'final' : 'first_piece',
                    'target_parameter_count': int.tryParse(targetCtrl.text.trim()) ?? 5,
                    'cycle_time_mins': double.tryParse(cycleCtrl.text.trim()) ?? 0,
                    if (machineId != null) 'machine': machineId,
                  });
                },
                child: const LocalizedText('Create Operation'),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

Future<Map<String, dynamic>?> showOperationSettingsSheet(
  BuildContext context, {
  required Map<String, dynamic> template,
}) {
  final nameCtrl = TextEditingController(
    text: (template['name'] ?? '').toString(),
  );
  final opNumCtrl = TextEditingController(
    text: (template['operation_number'] ?? 10).toString(),
  );
  final targetCtrl = TextEditingController(
    text: (template['target_parameter_count'] ?? 5).toString(),
  );
  final cycleCtrl = TextEditingController(
    text: (template['cycle_time_mins'] ?? 0).toString(),
  );

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _sheetFrame(
      ctx,
      title: 'Operation Settings',
      subtitle: template['name']?.toString() ?? 'Operation',
      child: Column(
        children: [
          TextFormField(
            controller: nameCtrl,
            decoration: _fieldDecoration('Operation Name'),
          ),
          const SizedBox(height: 12),
          TextFormField(
            controller: opNumCtrl,
            keyboardType: TextInputType.number,
            decoration: _fieldDecoration('Operation Number'),
          ),
          const SizedBox(height: 12),
          TextFormField(
            controller: targetCtrl,
            keyboardType: TextInputType.number,
            decoration: _fieldDecoration('Target Parameter Count'),
          ),
          const SizedBox(height: 12),
          TextFormField(
            controller: cycleCtrl,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: _fieldDecoration('Cycle Time (minutes)'),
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
                final trimmedName = nameCtrl.text.trim();
                Navigator.pop(ctx, {
                  if (trimmedName.isNotEmpty) 'name': trimmedName,
                  'operation_number': int.tryParse(opNumCtrl.text.trim()) ??
                      (template['operation_number'] ?? 10),
                  'target_parameter_count': int.tryParse(targetCtrl.text.trim()) ?? 5,
                  'cycle_time_mins': double.tryParse(cycleCtrl.text.trim()) ?? 0,
                });
              },
              child: const LocalizedText('Save Settings'),
            ),
          ),
        ],
      ),
    ),
  );
}
