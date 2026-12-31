import 'package:flutter/material.dart';
import '../localized_text.dart';

const _kDark = Color(0xFF0F172A);
const _kMuted = Color(0xFF64748B);
const _kBorder = Color(0xFFE2E8F0);
const _kPrimary = Color(0xFF2563EB);

InputDecoration _dec(String label, {String? hint}) {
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

Future<Map<String, dynamic>?> showParameterFormSheet(
  BuildContext context, {
  required bool isProcess,
  required String inspectionType,
  required int nextSeq,
  Map<String, dynamic>? existing,
}) {
  final isEdit = existing != null;
  final existingType = (existing?['measurement_type'] ?? 'dimensional').toString().toLowerCase();
  final existingNom = double.tryParse(existing?['nominal_value']?.toString() ?? '') ?? 0;
  final existingUp = double.tryParse(existing?['upper_tolerance']?.toString() ?? '') ?? 0.5;
  final existingLow = double.tryParse(existing?['lower_tolerance']?.toString() ?? '') ?? -0.5;

  String rule = 'rule1'; // rule1=Range, rule2=Yes/No, rule3=Single Limit
  String limitMode = 'max'; // max | min | surface
  if (existingType == 'visual' || existingType == 'boolean') {
    rule = 'rule2';
  } else if (existingType == 'surface') {
    rule = 'rule3';
    limitMode = 'surface';
  }

  final codeCtrl = TextEditingController(
    text: existing?['parameter_code']?.toString() ?? (isProcess ? 'PR$nextSeq' : 'P$nextSeq'),
  );
  final nameCtrl = TextEditingController(text: existing?['parameter_name']?.toString() ?? '');
  final unitCtrl = TextEditingController(text: existing?['unit']?.toString() ?? 'mm');
  final nomCtrl = TextEditingController(text: isEdit ? existingNom.toString() : '');
  final upTolCtrl = TextEditingController(text: isEdit ? existingUp.toString() : '0.5');
  final lowTolCtrl = TextEditingController(text: isEdit ? existingLow.toString() : '-0.5');
  final singleValCtrl = TextEditingController(text: isEdit ? existingNom.toString() : '');
  final visualSpecCtrl = TextEditingController(
    text: (isEdit && existingType == 'visual' && (existing['unit']?.toString() ?? '') != 'Pass')
        ? existing['unit'].toString()
        : '',
  );
  final techCtrl = TextEditingController(text: existing?['measurement_technique']?.toString() ?? 'Vernier');
  final sampleCtrl = TextEditingController(text: existing?['sample_size']?.toString() ?? '5 Nos / Shift');

  bool isCritical = existing?['is_critical'] == true;
  bool sendToOperator = isEdit
      ? (existing['send_to_operator'] == true)
      : (inspectionType == 'hourly');
  bool showMore = false;
  final formKey = GlobalKey<FormState>();

  final showOperatorToggle = !isProcess && inspectionType != 'final';

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setLocal) {
        final nom = double.tryParse(nomCtrl.text.trim()) ?? 0;
        final up = double.tryParse(upTolCtrl.text.trim()) ?? 0;
        final low = double.tryParse(lowTolCtrl.text.trim()) ?? 0;

        return Padding(
          padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom),
          child: Container(
            constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.92),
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
                          child: LocalizedText(
                            isEdit
                                ? (isProcess ? 'Edit Process Parameter' : 'Edit Parameter')
                                : (isProcess ? 'Add Process Parameter' : 'Add Parameter'),
                            style: const TextStyle(
                              fontSize: 18,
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
                  const Divider(height: 1, color: _kBorder),
                  Flexible(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
                      child: Form(
                        key: formKey,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                SizedBox(
                                  width: 84,
                                  child: TextFormField(
                                    controller: codeCtrl,
                                    decoration: _dec('Code'),
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: TextFormField(
                                    controller: nameCtrl,
                                    decoration: _dec('Parameter Name *', hint: 'e.g. Outer Dia'),
                                    validator: (v) =>
                                        (v == null || v.trim().isEmpty) ? 'Required' : null,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 14),
                            const LocalizedText(
                              'Specification Rule',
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
                                ChoiceChip(
                                  label: const Text('Range (±)'),
                                  selected: rule == 'rule1',
                                  onSelected: (_) => setLocal(() => rule = 'rule1'),
                                ),
                                ChoiceChip(
                                  label: const Text('Visual Check'),
                                  selected: rule == 'rule2',
                                  onSelected: (_) => setLocal(() => rule = 'rule2'),
                                ),
                                ChoiceChip(
                                  label: const Text('Single Limit'),
                                  selected: rule == 'rule3',
                                  onSelected: (_) => setLocal(() => rule = 'rule3'),
                                ),
                              ],
                            ),
                            const SizedBox(height: 12),
                            if (rule == 'rule1') ...[
                              Row(
                                children: [
                                  Expanded(
                                    child: TextFormField(
                                      controller: nomCtrl,
                                      keyboardType: const TextInputType.numberWithOptions(
                                        decimal: true,
                                        signed: true,
                                      ),
                                      decoration: _dec('Nominal *'),
                                      onChanged: (_) => setLocal(() {}),
                                      validator: (v) =>
                                          double.tryParse((v ?? '').trim()) == null
                                              ? 'Number'
                                              : null,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  SizedBox(
                                    width: 80,
                                    child: TextFormField(
                                      controller: unitCtrl,
                                      decoration: _dec('Unit'),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 10),
                              Row(
                                children: [
                                  Expanded(
                                    child: TextFormField(
                                      controller: upTolCtrl,
                                      keyboardType: const TextInputType.numberWithOptions(
                                        decimal: true,
                                        signed: true,
                                      ),
                                      decoration: _dec('+ Tol'),
                                      onChanged: (_) => setLocal(() {}),
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: TextFormField(
                                      controller: lowTolCtrl,
                                      keyboardType: const TextInputType.numberWithOptions(
                                        decimal: true,
                                        signed: true,
                                      ),
                                      decoration: _dec('- Tol'),
                                      onChanged: (_) => setLocal(() {}),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 8),
                              Container(
                                width: double.infinity,
                                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFEFF6FF),
                                  borderRadius: BorderRadius.circular(10),
                                ),
                                child: Text(
                                  'Limits: ${(nom + low).toStringAsFixed(3)} .. ${(nom + up).toStringAsFixed(3)} ${unitCtrl.text.trim()}',
                                  style: const TextStyle(
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w700,
                                    color: _kPrimary,
                                  ),
                                ),
                              ),
                            ] else if (rule == 'rule2') ...[
                              TextFormField(
                                controller: visualSpecCtrl,
                                maxLength: 20,
                                decoration: _dec(
                                  'Visual Spec / Dimension (optional)',
                                  hint: 'e.g. 1*45° or Burr free',
                                ).copyWith(counterText: ''),
                              ),
                            ] else ...[
                              Row(
                                children: [
                                  Expanded(
                                    child: TextFormField(
                                      controller: singleValCtrl,
                                      keyboardType: const TextInputType.numberWithOptions(
                                        decimal: true,
                                      ),
                                      decoration: _dec('Limit Value *'),
                                      validator: (v) =>
                                          double.tryParse((v ?? '').trim()) == null
                                              ? 'Number'
                                              : null,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  SizedBox(
                                    width: 118,
                                    child: DropdownButtonFormField<String>(
                                      value: limitMode,
                                      decoration: _dec('Mode'),
                                      items: const [
                                        DropdownMenuItem(value: 'max', child: Text('Max')),
                                        DropdownMenuItem(value: 'min', child: Text('Min')),
                                        DropdownMenuItem(value: 'surface', child: Text('Ra')),
                                      ],
                                      onChanged: (v) => setLocal(() => limitMode = v ?? 'max'),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                            const SizedBox(height: 12),
                            SwitchListTile.adaptive(
                              contentPadding: EdgeInsets.zero,
                              title: const LocalizedText(
                                'Critical Parameter',
                                style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
                              ),
                              value: isCritical,
                              onChanged: (v) => setLocal(() => isCritical = v),
                            ),
                            if (showOperatorToggle)
                              SwitchListTile.adaptive(
                                contentPadding: EdgeInsets.zero,
                                title: const LocalizedText(
                                  'Send to Operator (Hourly)',
                                  style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
                                ),
                                value: inspectionType == 'hourly' ? true : sendToOperator,
                                onChanged: inspectionType == 'hourly'
                                    ? null
                                    : (v) => setLocal(() => sendToOperator = v),
                              ),
                            TextButton.icon(
                              style: TextButton.styleFrom(padding: EdgeInsets.zero),
                              onPressed: () => setLocal(() => showMore = !showMore),
                              icon: Icon(
                                showMore
                                    ? Icons.keyboard_arrow_up_rounded
                                    : Icons.keyboard_arrow_down_rounded,
                              ),
                              label: LocalizedText(
                                showMore ? 'Hide extra details' : 'Instrument & sample size',
                              ),
                            ),
                            if (showMore) ...[
                              TextFormField(
                                controller: techCtrl,
                                decoration: _dec('Instrument / Technique', hint: 'e.g. Vernier'),
                              ),
                              const SizedBox(height: 10),
                              TextFormField(
                                controller: sampleCtrl,
                                decoration: _dec('Sample Size', hint: 'e.g. 5 Nos / Shift'),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
                    child: SizedBox(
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
                          double finalNom = 0;
                          double finalUp = 0;
                          double finalLow = 0;
                          String finalUnit = unitCtrl.text.trim().isEmpty ? 'mm' : unitCtrl.text.trim();
                          String mType = 'dimensional';

                          if (rule == 'rule1') {
                            finalNom = double.tryParse(nomCtrl.text.trim()) ?? 0;
                            finalUp = double.tryParse(upTolCtrl.text.trim()) ?? 0;
                            finalLow = double.tryParse(lowTolCtrl.text.trim()) ?? 0;
                            if (finalLow > 0) finalLow = -finalLow;
                            mType = 'dimensional';
                          } else if (rule == 'rule2') {
                            finalNom = 1;
                            finalUp = 0;
                            finalLow = 0;
                            finalUnit = visualSpecCtrl.text.trim().isEmpty
                                ? 'Pass'
                                : visualSpecCtrl.text.trim();
                            mType = 'visual';
                          } else {
                            finalNom = double.tryParse(singleValCtrl.text.trim()) ?? 0;
                            finalUp = 0;
                            finalLow = 0;
                            if (limitMode == 'surface') {
                              mType = 'surface';
                              finalUnit = 'Ra';
                            } else {
                              mType = 'dimensional';
                            }
                          }

                          Navigator.pop(ctx, {
                            'parameter_code': codeCtrl.text.trim().isEmpty
                                ? (isProcess ? 'PR$nextSeq' : 'P$nextSeq')
                                : codeCtrl.text.trim(),
                            'parameter_name': nameCtrl.text.trim(),
                            'unit': finalUnit,
                            'nominal_value': finalNom,
                            'upper_tolerance': finalUp,
                            'lower_tolerance': finalLow,
                            'measurement_type': mType,
                            'is_critical': isCritical,
                            'measurement_technique': techCtrl.text.trim(),
                            'sample_size': sampleCtrl.text.trim(),
                            if (showOperatorToggle)
                              'send_to_operator': inspectionType == 'hourly' ? true : sendToOperator,
                          });
                        },
                        child: LocalizedText(isEdit ? 'Save Changes' : 'Add Parameter'),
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
