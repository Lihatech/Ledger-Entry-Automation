import 'package:flutter/material.dart';
import '../localized_text.dart';

const _kDark = Color(0xFF0F172A);
const _kMuted = Color(0xFF64748B);
const _kBorder = Color(0xFFE2E8F0);
const _kPrimary = Color(0xFF2563EB);
const _kDanger = Color(0xFFDC2626);

Future<List<Map<String, dynamic>>?> showBulkParameterSheet(
  BuildContext context, {
  required String inspectionType,
  required int startSeq,
}) {
  final pasteCtrl = TextEditingController();
  final rows = <Map<String, dynamic>>[
    _emptyRow(startSeq, inspectionType),
    _emptyRow(startSeq + 1, inspectionType),
  ];

  return showModalBottomSheet<List<Map<String, dynamic>>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setLocal) {
        void parsePaste() {
          final text = pasteCtrl.text.trim();
          if (text.isEmpty) return;
          final parsed = _parseLines(text, startSeq, inspectionType);
          if (parsed.isEmpty) return;
          setLocal(() {
            rows
              ..clear()
              ..addAll(parsed);
            pasteCtrl.clear();
          });
        }

        final validRows = rows
            .where((r) => (r['parameter_name'] as String).trim().isNotEmpty)
            .toList();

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
                        const Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              LocalizedText(
                                'Bulk Add Parameters',
                                style: TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w800,
                                  color: _kDark,
                                ),
                              ),
                              Text(
                                'Supports Range (±), Yes/No visual & Single Limit',
                                style: TextStyle(fontSize: 12, color: _kMuted),
                              ),
                            ],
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
                  Expanded(
                    child: ListView(
                      padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                      children: [
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: const Color(0xFFF8FAFC),
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: _kBorder),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'Quick paste (comma or tab from Excel):',
                                style: TextStyle(fontSize: 11.5, color: _kMuted, fontWeight: FontWeight.w600),
                              ),
                              const SizedBox(height: 2),
                              const Text(
                                '• Range: O.D.1, 70, 0.5, -0.5\n• Visual: Surface Finish, visual\n• Single: Roughness, 1.6, ra',
                                style: TextStyle(fontSize: 10.5, color: _kMuted),
                              ),
                              const SizedBox(height: 8),
                              TextField(
                                controller: pasteCtrl,
                                maxLines: 3,
                                decoration: InputDecoration(
                                  hintText: 'O.D.1, 70, 0.5, -0.5\nBurr Free, visual',
                                  filled: true,
                                  fillColor: Colors.white,
                                  isDense: true,
                                  border: OutlineInputBorder(
                                    borderRadius: BorderRadius.circular(10),
                                    borderSide: const BorderSide(color: _kBorder),
                                  ),
                                ),
                              ),
                              const SizedBox(height: 8),
                              Align(
                                alignment: Alignment.centerRight,
                                child: OutlinedButton.icon(
                                  onPressed: parsePaste,
                                  icon: const Icon(Icons.content_paste_go_rounded, size: 16),
                                  label: const LocalizedText('Parse Rows'),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 12),
                        ...rows.asMap().entries.map((entry) {
                          final idx = entry.key;
                          final row = entry.value;
                          final rule = (row['_rule'] ?? 'rule1').toString();
                          final limitMode = (row['_limitMode'] ?? 'max').toString();
                          final nom = (row['nominal_value'] as num).toDouble();
                          final up = (row['upper_tolerance'] as num).toDouble();
                          final low = (row['lower_tolerance'] as num).toDouble();
                          final isCrit = row['is_critical'] == true;

                          return Container(
                            margin: const EdgeInsets.only(bottom: 10),
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(
                                color: isCrit ? _kDanger.withValues(alpha: 0.45) : _kBorder,
                              ),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                // Row 1: Code + Name + Delete
                                Row(
                                  children: [
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 8,
                                        vertical: 4,
                                      ),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFEFF6FF),
                                        borderRadius: BorderRadius.circular(8),
                                      ),
                                      child: Text(
                                        row['parameter_code'].toString(),
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w800,
                                          fontSize: 12,
                                          color: _kPrimary,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: TextFormField(
                                        key: ValueKey('name_${row['_key']}'),
                                        initialValue: row['parameter_name'].toString(),
                                        decoration: const InputDecoration(
                                          hintText: 'Parameter name *',
                                          isDense: true,
                                          border: OutlineInputBorder(),
                                        ),
                                        onChanged: (v) => setLocal(() => row['parameter_name'] = v),
                                      ),
                                    ),
                                    IconButton(
                                      onPressed: rows.length > 1
                                          ? () => setLocal(() => rows.removeAt(idx))
                                          : null,
                                      icon: const Icon(
                                        Icons.delete_outline_rounded,
                                        color: _kDanger,
                                        size: 20,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 8),
                                // Row 2: Spec Rule Selector Chips
                                Wrap(
                                  spacing: 6,
                                  children: [
                                    _ruleChip(
                                      label: 'Range (±)',
                                      selected: rule == 'rule1',
                                      onTap: () => setLocal(() {
                                        row['_rule'] = 'rule1';
                                        row['measurement_type'] = 'dimensional';
                                        row['unit'] = 'mm';
                                        row['upper_tolerance'] = 0.5;
                                        row['lower_tolerance'] = -0.5;
                                      }),
                                    ),
                                    _ruleChip(
                                      label: 'Visual Check',
                                      selected: rule == 'rule2',
                                      onTap: () => setLocal(() {
                                        row['_rule'] = 'rule2';
                                        row['measurement_type'] = 'visual';
                                        row['unit'] = 'Pass';
                                        row['nominal_value'] = 1.0;
                                        row['upper_tolerance'] = 0.0;
                                        row['lower_tolerance'] = 0.0;
                                      }),
                                    ),
                                    _ruleChip(
                                      label: 'Single Limit',
                                      selected: rule == 'rule3',
                                      onTap: () => setLocal(() {
                                        row['_rule'] = 'rule3';
                                        row['upper_tolerance'] = 0.0;
                                        row['lower_tolerance'] = 0.0;
                                        if (limitMode == 'surface') {
                                          row['measurement_type'] = 'surface';
                                          row['unit'] = 'Ra';
                                        } else {
                                          row['measurement_type'] = 'dimensional';
                                          row['unit'] = 'mm';
                                        }
                                      }),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 8),
                                // Row 3: Dynamic Inputs per Rule
                                if (rule == 'rule1') ...[
                                  Row(
                                    children: [
                                      Expanded(
                                        child: TextFormField(
                                          key: ValueKey('nom_${row['_key']}'),
                                          initialValue: nom == 0 ? '' : nom.toString(),
                                          keyboardType: const TextInputType.numberWithOptions(
                                            decimal: true,
                                            signed: true,
                                          ),
                                          decoration: const InputDecoration(
                                            labelText: 'Nom',
                                            isDense: true,
                                            border: OutlineInputBorder(),
                                          ),
                                          onChanged: (v) => setLocal(
                                            () => row['nominal_value'] = double.tryParse(v) ?? 0.0,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 6),
                                      Expanded(
                                        child: TextFormField(
                                          key: ValueKey('up_${row['_key']}'),
                                          initialValue: up.toString(),
                                          keyboardType: const TextInputType.numberWithOptions(
                                            decimal: true,
                                            signed: true,
                                          ),
                                          decoration: const InputDecoration(
                                            labelText: '+Tol',
                                            isDense: true,
                                            border: OutlineInputBorder(),
                                          ),
                                          onChanged: (v) => setLocal(
                                            () => row['upper_tolerance'] = double.tryParse(v) ?? 0.0,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 6),
                                      Expanded(
                                        child: TextFormField(
                                          key: ValueKey('low_${row['_key']}'),
                                          initialValue: low.toString(),
                                          keyboardType: const TextInputType.numberWithOptions(
                                            decimal: true,
                                            signed: true,
                                          ),
                                          decoration: const InputDecoration(
                                            labelText: '-Tol',
                                            isDense: true,
                                            border: OutlineInputBorder(),
                                          ),
                                          onChanged: (v) => setLocal(() {
                                            final parsed = double.tryParse(v) ?? 0.0;
                                            row['lower_tolerance'] = parsed > 0 ? -parsed : parsed;
                                          }),
                                        ),
                                      ),
                                    ],
                                  ),
                                ] else if (rule == 'rule2') ...[
                                  TextFormField(
                                    key: ValueKey('vspec_${row['_key']}'),
                                    initialValue: row['unit'] == 'Pass' ? '' : row['unit'].toString(),
                                    maxLength: 20,
                                    decoration: const InputDecoration(
                                      labelText: 'Visual Spec / Dimension (optional)',
                                      hintText: 'e.g. 1*45° or Burr free',
                                      isDense: true,
                                      counterText: '',
                                      border: OutlineInputBorder(),
                                    ),
                                    onChanged: (v) => setLocal(
                                      () => row['unit'] = v.trim().isEmpty ? 'Pass' : v.trim(),
                                    ),
                                  ),
                                ] else ...[
                                  Row(
                                    children: [
                                      Expanded(
                                        child: TextFormField(
                                          key: ValueKey('single_${row['_key']}'),
                                          initialValue: nom == 0 ? '' : nom.toString(),
                                          keyboardType: const TextInputType.numberWithOptions(
                                            decimal: true,
                                          ),
                                          decoration: const InputDecoration(
                                            labelText: 'Limit Value',
                                            isDense: true,
                                            border: OutlineInputBorder(),
                                          ),
                                          onChanged: (v) => setLocal(
                                            () => row['nominal_value'] = double.tryParse(v) ?? 0.0,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      SizedBox(
                                        width: 112,
                                        child: DropdownButtonFormField<String>(
                                          initialValue: limitMode,
                                          decoration: const InputDecoration(
                                            labelText: 'Mode',
                                            isDense: true,
                                            border: OutlineInputBorder(),
                                          ),
                                          items: const [
                                            DropdownMenuItem(value: 'max', child: Text('Max')),
                                            DropdownMenuItem(value: 'min', child: Text('Min')),
                                            DropdownMenuItem(value: 'surface', child: Text('Ra')),
                                          ],
                                          onChanged: (v) => setLocal(() {
                                            final m = v ?? 'max';
                                            row['_limitMode'] = m;
                                            if (m == 'surface') {
                                              row['measurement_type'] = 'surface';
                                              row['unit'] = 'Ra';
                                            } else {
                                              row['measurement_type'] = 'dimensional';
                                              row['unit'] = 'mm';
                                            }
                                          }),
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                                const SizedBox(height: 6),
                                // Row 4: Limits summary + Critical + Operator checkboxes
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        rule == 'rule1'
                                            ? 'Limits: ${(nom + low).toStringAsFixed(2)} .. ${(nom + up).toStringAsFixed(2)} ${row['unit']}'
                                            : rule == 'rule2'
                                                ? 'Type: Visual (Pass/Fail)'
                                                : '${limitMode.toUpperCase()}: $nom ${row['unit']}',
                                        style: const TextStyle(fontSize: 11.5, color: _kMuted),
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                    InkWell(
                                      onTap: () => setLocal(
                                        () => row['is_critical'] = !isCrit,
                                      ),
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Checkbox(
                                            value: isCrit,
                                            activeColor: _kDanger,
                                            onChanged: (v) => setLocal(
                                              () => row['is_critical'] = v == true,
                                            ),
                                            visualDensity: VisualDensity.compact,
                                          ),
                                          Text(
                                            'Crit',
                                            style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: isCrit ? FontWeight.w700 : FontWeight.w500,
                                              color: isCrit ? _kDanger : _kDark,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    if (inspectionType != 'final') ...[
                                      const SizedBox(width: 4),
                                      Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Checkbox(
                                            value: inspectionType == 'hourly'
                                                ? true
                                                : row['send_to_operator'] == true,
                                            onChanged: inspectionType == 'hourly'
                                                ? null
                                                : (v) => setLocal(
                                                      () => row['send_to_operator'] = v == true,
                                                    ),
                                            visualDensity: VisualDensity.compact,
                                          ),
                                          const Text('Op', style: TextStyle(fontSize: 12)),
                                        ],
                                      ),
                                    ],
                                  ],
                                ),
                              ],
                            ),
                          );
                        }),
                        OutlinedButton.icon(
                          onPressed: () => setLocal(
                            () => rows.add(_emptyRow(startSeq + rows.length, inspectionType)),
                          ),
                          icon: const Icon(Icons.add_rounded),
                          label: const LocalizedText('Add Another Row'),
                        ),
                      ],
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                    child: SizedBox(
                      width: double.infinity,
                      child: ElevatedButton(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: _kDark,
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        onPressed: validRows.isEmpty
                            ? null
                            : () {
                                final cleaned = validRows.map((r) {
                                  final copy = Map<String, dynamic>.from(r);
                                  copy.remove('_key');
                                  copy.remove('_rule');
                                  copy.remove('_limitMode');
                                  return copy;
                                }).toList();
                                Navigator.pop(ctx, cleaned);
                              },
                        child: Text('Save All (${validRows.length}) Parameters'),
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

Widget _ruleChip({
  required String label,
  required bool selected,
  required VoidCallback onTap,
}) {
  return ChoiceChip(
    label: Text(label, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600)),
    selected: selected,
    onSelected: (_) => onTap(),
    visualDensity: VisualDensity.compact,
    materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
  );
}

Map<String, dynamic> _emptyRow(int seq, String inspectionType) => {
      '_key': '${DateTime.now().microsecondsSinceEpoch}_$seq',
      '_rule': 'rule1',
      '_limitMode': 'max',
      'parameter_code': 'P$seq',
      'parameter_name': '',
      'unit': 'mm',
      'nominal_value': 0.0,
      'upper_tolerance': 0.5,
      'lower_tolerance': -0.5,
      'measurement_type': 'dimensional',
      'measurement_technique': 'Vernier',
      'sample_size': '5 Nos / Shift',
      'is_critical': false,
      'send_to_operator': inspectionType == 'hourly',
    };

List<Map<String, dynamic>> _parseLines(String text, int startSeq, String inspectionType) {
  final lines = text
      .split(RegExp(r'\r?\n'))
      .map((l) => l.trim())
      .where((l) => l.isNotEmpty)
      .toList();
  final out = <Map<String, dynamic>>[];
  for (final line in lines) {
    final cols = line.contains('\t')
        ? line.split('\t').map((c) => c.trim()).toList()
        : line.split(',').map((c) => c.trim()).toList();
    if (cols.isEmpty) continue;
    final lower = cols.first.toLowerCase();
    if (lower == 'code' || lower == 'name' || lower == 'parameter') continue;

    final row = _emptyRow(startSeq + out.length, inspectionType);
    final joinedLower = line.toLowerCase();

    if (cols.length >= 2 &&
        (cols[1].toLowerCase() == 'visual' ||
            cols[1].toLowerCase() == 'yes/no' ||
            cols[1].toLowerCase() == 'pass')) {
      row['_rule'] = 'rule2';
      row['parameter_name'] = cols[0];
      row['measurement_type'] = 'visual';
      row['unit'] = 'Pass';
      row['nominal_value'] = 1.0;
      row['upper_tolerance'] = 0.0;
      row['lower_tolerance'] = 0.0;
    } else if (cols.length >= 3 &&
        (cols[2].toLowerCase() == 'ra' ||
            cols[2].toLowerCase() == 'max' ||
            cols[2].toLowerCase() == 'min' ||
            cols[2].toLowerCase() == 'surface')) {
      row['_rule'] = 'rule3';
      row['parameter_name'] = cols[0];
      row['nominal_value'] = double.tryParse(cols[1]) ?? 0.0;
      row['upper_tolerance'] = 0.0;
      row['lower_tolerance'] = 0.0;
      final mode = cols[2].toLowerCase();
      if (mode == 'ra' || mode == 'surface') {
        row['_limitMode'] = 'surface';
        row['measurement_type'] = 'surface';
        row['unit'] = 'Ra';
      } else {
        row['_limitMode'] = mode;
        row['measurement_type'] = 'dimensional';
        row['unit'] = 'mm';
      }
    } else if (cols.length >= 8) {
      row['parameter_code'] = cols[0].isNotEmpty ? cols[0] : row['parameter_code'];
      row['parameter_name'] = cols[1];
      row['unit'] = cols[2].isNotEmpty ? cols[2] : 'mm';
      row['nominal_value'] = double.tryParse(cols[3]) ?? 0.0;
      row['upper_tolerance'] = double.tryParse(cols[4]) ?? 0.0;
      final lt = double.tryParse(cols[5]) ?? 0.0;
      row['lower_tolerance'] = lt > 0 ? -lt : lt;
      row['measurement_technique'] = cols[6];
      row['sample_size'] = cols[7];
    } else if (cols.length >= 4) {
      row['parameter_name'] = cols[0];
      row['nominal_value'] = double.tryParse(cols[1]) ?? 0.0;
      row['upper_tolerance'] = double.tryParse(cols[2]) ?? 0.0;
      final lt = double.tryParse(cols[3]) ?? 0.0;
      row['lower_tolerance'] = lt > 0 ? -lt : lt;
    } else if (cols.length >= 2) {
      row['parameter_name'] = cols[0];
      row['nominal_value'] = double.tryParse(cols[1]) ?? 0.0;
    } else {
      row['parameter_name'] = cols[0];
    }

    if (joinedLower.contains('critical') || joinedLower.contains(',crit')) {
      row['is_critical'] = true;
    }
    if ((row['parameter_name'] as String).trim().isNotEmpty) {
      out.add(row);
    }
  }
  return out;
}
