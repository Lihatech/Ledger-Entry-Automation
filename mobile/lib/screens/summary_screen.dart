import '../widgets/localized_text.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../providers/inspection_provider.dart';
import 'app_home_screen.dart';
import 'operation_hourly_slot_screen.dart';
import 'operation_select_screen.dart';

class SummaryScreen extends StatefulWidget {
  const SummaryScreen({
    super.key,
    this.measurementsSubmitted = false,
  });

  final bool measurementsSubmitted;

  @override
  State<SummaryScreen> createState() => _SummaryScreenState();
}

class _SummaryScreenState extends State<SummaryScreen> {
  bool _isSubmitting = false;
  late bool _measurementsSubmitted;
  bool _awaitingCorrectiveTrial = false;
  bool _isMaxTrialFailure = false;
  int _failedCount = 0;
  List<String> _failedCodes = [];
  Map<String, Map<String, dynamic>>? _displayResults;

  @override
  void initState() {
    super.initState();
    _measurementsSubmitted = widget.measurementsSubmitted;
  }

  String _formatSpecSubtitle(Map<String, dynamic> param) {
    if (param['is_process_parameter'] == true) {
      return 'Spec: ${param['specification'] ?? '—'} ${param['unit'] ?? ''}';
    }

    final type = (param['measurement_type'] ?? '').toString().toLowerCase();
    final name = (param['parameter_name'] ?? '').toString().toUpperCase();

    if (type == 'visual') {
      return 'Spec: Visual Pass / Fail Check';
    }
    if (name.contains('MIN')) {
      return 'Spec: ≥ ${param['lower_limit']} ${param['unit']} (MINIMUM)';
    }
    if (type == 'surface' || name.contains('MAX')) {
      return 'Spec: ≤ ${param['upper_limit']} ${param['unit']} (MAXIMUM)';
    }
    return 'Spec: ${param['nominal_value']} ${param['unit']} [${param['lower_limit']} - ${param['upper_limit']}]';
  }

  String _formatRecordedValue(
    Map<String, dynamic> param,
    Map<String, dynamic> res,
  ) {
    if (param['is_process_parameter'] == true) {
      if (param['data_type'] == 'yes_no') {
        return (res['measured_value'] == 1.0 || res['status'] == 'ok')
            ? 'YES (PASS)'
            : 'NO (REJECT)';
      }
      return '${res['measured_value']} ${param['unit'] ?? ''}';
    }

    final type = (param['measurement_type'] ?? '').toString().toLowerCase();

    if (type == 'visual') {
      return (res['measured_value'] == 1.0 || res['status'] == 'ok')
          ? 'YES (PASS)'
          : 'NO (REJECT)';
    }
    return '${res['measured_value']} ${param['unit']}';
  }

  bool _isPass(Map<String, dynamic> param, Map<String, dynamic>? res) {
    if (res == null) return false;
    final st = (res['status'] ?? '').toString().toLowerCase();
    if (st == 'ok' || st == 'pass' || res['is_pass'] == true) return true;
    if (st == 'out_of_spec' || st == 'reject' || res['is_pass'] == false)
      return false;

    final val = double.tryParse('${res['measured_value'] ?? res['value']}');
    if (val == null) return false;

    final type = (param['measurement_type'] ?? '').toString().toLowerCase();
    final name = (param['parameter_name'] ?? '').toString().toUpperCase();

    if (type == 'visual') return val >= 0.5;
    if (name.contains('MIN')) {
      final minVal = double.tryParse(
        '${param['lower_limit'] ?? param['nominal_value']}',
      );
      if (minVal != null) return val >= minVal;
    }
    if (type == 'surface' || name.contains('MAX')) {
      final maxVal = double.tryParse(
        '${param['nominal_value'] ?? param['upper_limit']}',
      );
      if (maxVal != null) return val <= maxVal;
    }
    final ll = double.tryParse('${param['lower_limit']}');
    final ul = double.tryParse('${param['upper_limit']}');
    if (ll != null && ul != null) return val >= ll && val <= ul;

    return true;
  }

  Future<void> _submitSession(
    InspectionProvider provider,
    bool isFirstPiece,
  ) async {
    if (provider.parameters.isEmpty) {
      _showError(
        'Cannot submit: no inspection parameters were loaded for this session.',
      );
      return;
    }

    if (!isFirstPiece) {
      final missingParams = <Map<String, dynamic>>[];
      int firstMissingIndex = -1;
      for (var i = 0; i < provider.parameters.length; i++) {
        final param = Map<String, dynamic>.from(provider.parameters[i] as Map);
        final code = param['parameter_code']?.toString() ?? '';
        final rec = provider.recordedResults[code];
        final hasVal = rec != null &&
            (rec['measured_value'] != null ||
                (rec['value'] != null && rec['value'].toString().trim().isNotEmpty));
        if (!hasVal) {
          if (firstMissingIndex == -1) firstMissingIndex = i;
          missingParams.add(param);
        }
      }
      if (missingParams.isNotEmpty) {
        provider.currentParamIndex = firstMissingIndex;
        final missingList = missingParams
            .map((p) => '${p['parameter_code']} (${p['parameter_name']})')
            .join(', ');
        _showError('Please fill all parameters before submitting: $missingList');
        if (mounted) Navigator.pop(context);
        return;
      }
    }

    var displayResults = provider.recordedResults.map(
      (key, value) => MapEntry(key, Map<String, dynamic>.from(value)),
    );

    setState(() => _isSubmitting = true);

    try {
      Map<String, dynamic>? batchResult;
      // Voice entry keeps readings locally until the operator confirms them on
      // this screen. Other entry flows may already have uploaded the batch.
      if (!_measurementsSubmitted) {
        batchResult = await provider.submitBatchMeasurements();
        if (batchResult == null) {
          _showError(
            provider.errorMessage?.isNotEmpty == true
                ? provider.errorMessage!
                : 'Could not save the readings. Check the connection and try again.',
          );
          return;
        }
        _measurementsSubmitted = true;
        displayResults = provider.recordedResults.map(
          (key, value) => MapEntry(key, Map<String, dynamic>.from(value)),
        );
      }

      final bool submitted;
      if (isFirstPiece) {
        final failedCodes =
            (batchResult?['failed_codes'] as List?)
                ?.map((code) => code.toString())
                .toList() ??
            provider.parameters
                .where((param) {
                  final code = param['parameter_code'];
                  return !_isPass(param, displayResults[code]);
                })
                .map((param) => param['parameter_code'].toString())
                .toList();
        final pieceComplete =
            batchResult?['piece_complete'] == true || failedCodes.isEmpty;

        provider.recordTrialResult(
          provider.trialNumber,
          pieceComplete,
          failedCodes,
        );

        if (!pieceComplete) {
          if (!mounted) return;
          setState(() {
            _displayResults = displayResults;
            _failedCodes = failedCodes;
            _failedCount =
                batchResult?['failed_count'] ?? failedCodes.length;
            _isMaxTrialFailure = provider.trialNumber >= 3;
            _awaitingCorrectiveTrial = true;
          });
          return;
        }

        submitted = await provider.finalizeFirstPieceSession() != null;
      } else {
        submitted = await provider.completeSession();
      }

      if (!mounted) return;
      if (!submitted) {
        _showError(
          provider.errorMessage?.isNotEmpty == true
              ? provider.errorMessage!
              : 'The inspection could not be submitted. Please try again.',
        );
        return;
      }

      // A successful submit returns both roles directly to their next work
      // screen. Only an out-of-spec first piece remains here for a meaningful
      // corrective-trial decision.
      _continueAfterSubmission(provider, isFirstPiece);
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Future<void> _startCorrectiveTrial(InspectionProvider provider) async {
    if (_isSubmitting || _isMaxTrialFailure) return;
    final template = provider.selectedTemplate;
    if (template == null) {
      _showError('Cannot start the corrective trial: operation is missing.');
      return;
    }

    final currentSessionId = provider.sessionId;
    final nextTrial = provider.trialNumber + 1;
    setState(() => _isSubmitting = true);

    try {
      await provider.loadParametersForRetrial(
        template,
        trial: nextTrial,
        targetFailedCodes: _failedCodes,
      );
      final started = await provider.startSession(
        shift: provider.shift,
        trial: nextTrial,
        inspectionType: 'first_piece',
        parentId: currentSessionId,
      );

      if (!mounted) return;
      if (started) {
        Navigator.pop(context);
      } else {
        _showError(
          provider.errorMessage ?? 'Could not start the corrective trial.',
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Future<void> _finalizeRejectedSession(
    InspectionProvider provider,
  ) async {
    if (_isSubmitting) return;
    setState(() => _isSubmitting = true);
    try {
      final finalized = await provider.finalizeFirstPieceSession();
      if (!mounted) return;
      if (finalized == null) {
        _showError('Could not finalize the rejected first-piece report.');
        return;
      }
      _continueAfterSubmission(provider, true);
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  void _showError(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: const Color(0xFFDC2626),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  void _continueAfterSubmission(
    InspectionProvider provider,
    bool isFirstPiece,
  ) {
    provider.recordedResults.clear();
    provider.pendingBatchValues.clear();
    provider.parameters = [];
    provider.currentParamIndex = 0;

    if (!isFirstPiece && provider.selectedTemplate != null) {
      Navigator.pushAndRemoveUntil(
        context,
        MaterialPageRoute(
          builder: (_) => OperationHourlySlotScreen(
            template: provider.selectedTemplate!,
            totalSlots: provider.shiftHours > 0 ? provider.shiftHours : 8,
            completedSlots: provider.completedHourlySlots.toList(),
            activeSlot: provider.hourlySlot,
          ),
        ),
        (route) => route.isFirst,
      );
    } else {
      Navigator.pushAndRemoveUntil(
        context,
        MaterialPageRoute(builder: (_) => const OperationSelectScreen()),
        (route) => false,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final provider = Provider.of<InspectionProvider>(context);
    final results = _displayResults ?? provider.recordedResults;
    final isFirstPiece = provider.inspectionType == 'first_piece';
    final displaySlot = provider.hourlySlot;
    final okCount = provider.parameters.where((param) {
      final code = param['parameter_code'];
      return _isPass(param, results[code]);
    }).length;
    final nokCount = results.length - okCount;

    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      appBar: AppBar(
        backgroundColor: Colors.white,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1.0),
          child: Container(color: const Color(0xFFE2E8F0), height: 1.0),
        ),
        title: const LocalizedText(
          'Session Summary',
          style: TextStyle(
            color: Color(0xFF0F172A),
            fontWeight: FontWeight.bold,
            fontSize: 17,
          ),
        ),
        iconTheme: const IconThemeData(color: Color(0xFF0F172A)),
        actions: [
          IconButton(
            icon: const Icon(Icons.home_rounded, color: Color(0xFF2563EB)),
            tooltip: 'Go to Home',
            onPressed: () {
              Navigator.pushAndRemoveUntil(
                context,
                MaterialPageRoute(builder: (_) => const AppHomeScreen()),
                (route) => false,
              );
            },
          ),
        ],
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Session Overview Card
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0xFFE2E8F0)),
                  boxShadow: const [
                    BoxShadow(
                      color: Color(0x0A0F172A),
                      blurRadius: 10,
                      offset: Offset(0, 3),
                    ),
                  ],
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(
                          _awaitingCorrectiveTrial
                              ? (_isMaxTrialFailure
                                    ? Icons.cancel_rounded
                                    : Icons.warning_amber_rounded)
                              : Icons.fact_check_rounded,
                          color: _awaitingCorrectiveTrial
                              ? (_isMaxTrialFailure
                                    ? const Color(0xFFDC2626)
                                    : const Color(0xFFD97706))
                              : const Color(0xFF059669),
                          size: 24,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            _awaitingCorrectiveTrial
                                ? (_isMaxTrialFailure
                                      ? 'Maximum trials failed'
                                      : 'Corrective trial required')
                                : 'All parameters recorded',
                            style: const TextStyle(
                              color: Color(0xFF0F172A),
                              fontWeight: FontWeight.bold,
                              fontSize: 16,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: LocalizedText(
                            'Part: ${provider.selectedPart?['part_number'] ?? '-'} (${provider.selectedPart?['part_name'] ?? provider.selectedPart?['part_number'] ?? '-'})',
                            style: const TextStyle(
                              color: Color(0xFF0F172A),
                              fontWeight: FontWeight.bold,
                              fontSize: 15,
                            ),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 3,
                          ),
                          decoration: BoxDecoration(
                            color: provider.inspectionType == 'first_piece'
                                ? const Color(0xFFEFF6FF)
                                : const Color(0xFFECFDF5),
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(
                              color: provider.inspectionType == 'first_piece'
                                  ? const Color(0xFFBFDBFE)
                                  : const Color(0xFFA7F3D0),
                            ),
                          ),
                          child: Text(
                            provider.inspectionType == 'first_piece'
                                ? '1ST PC #${provider.trialNumber}'
                                : 'SLOT $displaySlot/HR',
                            style: TextStyle(
                              color: provider.inspectionType == 'first_piece'
                                  ? const Color(0xFF2563EB)
                                  : const Color(0xFF059669),
                              fontSize: 10,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    LocalizedText(
                      'Machine: ${provider.selectedMachine?['name'] ?? provider.selectedMachine?['machine_code'] ?? '—'}  •  Recorded: ${results.length} of ${provider.parameters.length} params',
                      style: const TextStyle(
                        color: Color(0xFF64748B),
                        fontSize: 13,
                      ),
                    ),
                    const SizedBox(height: 14),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF8FAFC),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: const Color(0xFFE2E8F0)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Semantics(
                              label: '$okCount parameters within specification',
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  const Icon(
                                    Icons.check_circle_rounded,
                                    color: Color(0xFF059669),
                                    size: 20,
                                  ),
                                  const SizedBox(width: 6),
                                  Text(
                                    '$okCount OK',
                                    style: const TextStyle(
                                      color: Color(0xFF059669),
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                          Container(
                            width: 1,
                            height: 24,
                            color: const Color(0xFFCBD5E1),
                          ),
                          Expanded(
                            child: Semantics(
                              label: '$nokCount parameters out of specification',
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  const Icon(
                                    Icons.cancel_rounded,
                                    color: Color(0xFFDC2626),
                                    size: 20,
                                  ),
                                  const SizedBox(width: 6),
                                  Text(
                                    '$nokCount NOK',
                                    style: const TextStyle(
                                      color: Color(0xFFDC2626),
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (_awaitingCorrectiveTrial) ...[
                      const SizedBox(height: 10),
                      Text(
                        _isMaxTrialFailure
                            ? 'All 3 first-piece trials failed. Review the $_failedCount failed parameter(s), then finalize the rejected report for supervisor action.'
                            : '$_failedCount parameter(s) are out of specification. The next trial will include only: ${_failedCodes.join(', ')}.',
                        style: TextStyle(
                          color: _isMaxTrialFailure
                              ? const Color(0xFFB91C1C)
                              : const Color(0xFF92400E),
                          fontSize: 12,
                          height: 1.4,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ],
                ),
              ),

              const SizedBox(height: 20),
              const LocalizedText(
                'RECORDED PARAMETERS CHECKLIST',
                style: TextStyle(
                  color: Color(0xFF64748B),
                  fontSize: 11,
                  fontWeight: FontWeight.bold,
                  letterSpacing: 1.0,
                ),
              ),
              const SizedBox(height: 10),

              Expanded(
                child: ListView.builder(
                  itemCount: provider.parameters.length,
                  itemBuilder: (context, index) {
                    final param = provider.parameters[index];
                    final code = param['parameter_code'];
                    final res = results[code];
                    final isRecorded = res != null;
                    final isOk = isRecorded && _isPass(param, res);

                    return Card(
                      color: Colors.white,
                      elevation: 0,
                      margin: const EdgeInsets.only(bottom: 10),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                        side: BorderSide(
                          color: isRecorded
                              ? (isOk
                                    ? const Color(0xFFA7F3D0)
                                    : const Color(0xFFFCA5A5))
                              : const Color(0xFFE2E8F0),
                        ),
                      ),
                      child: ListTile(
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 4,
                        ),
                        title: Text(
                          '${param['parameter_name']}',
                          style: const TextStyle(
                            color: Color(0xFF0F172A),
                            fontWeight: FontWeight.bold,
                            fontSize: 14,
                          ),
                        ),
                        subtitle: Text(
                          _formatSpecSubtitle(param),
                          style: const TextStyle(
                            color: Color(0xFF64748B),
                            fontSize: 12,
                          ),
                        ),
                        trailing: isRecorded
                            ? Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 5,
                                ),
                                decoration: BoxDecoration(
                                  color: isOk
                                      ? const Color(0xFFECFDF5)
                                      : const Color(0xFFFEF2F2),
                                  borderRadius: BorderRadius.circular(8),
                                  border: Border.all(
                                    color: isOk
                                        ? const Color(0xFFA7F3D0)
                                        : const Color(0xFFFCA5A5),
                                  ),
                                ),
                                child: Text(
                                  '${_formatRecordedValue(param, res)} (${isOk ? 'OK' : 'FAIL'})',
                                  style: TextStyle(
                                    color: isOk
                                        ? const Color(0xFF059669)
                                        : const Color(0xFFDC2626),
                                    fontWeight: FontWeight.bold,
                                    fontSize: 11,
                                  ),
                                ),
                              )
                            : Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 8,
                                  vertical: 4,
                                ),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFFFFBEB),
                                  borderRadius: BorderRadius.circular(6),
                                  border: Border.all(
                                    color: const Color(0xFFFDE68A),
                                  ),
                                ),
                                child: const LocalizedText(
                                  'PENDING',
                                  style: TextStyle(
                                    color: Color(0xFFD97706),
                                    fontWeight: FontWeight.bold,
                                    fontSize: 10,
                                  ),
                                ),
                              ),
                      ),
                    );
                  },
                ),
              ),

              const SizedBox(height: 16),

              if (_awaitingCorrectiveTrial)
                ElevatedButton.icon(
                  onPressed: _isSubmitting
                      ? null
                      : () => _isMaxTrialFailure
                            ? _finalizeRejectedSession(provider)
                            : _startCorrectiveTrial(provider),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _isMaxTrialFailure
                        ? const Color(0xFFDC2626)
                        : const Color(0xFFD97706),
                    foregroundColor: _isMaxTrialFailure
                        ? Colors.white
                        : const Color(0xFF0F172A),
                    minimumSize: const Size(double.infinity, 52),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                    elevation: 0,
                  ),
                  icon: _isSubmitting
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                            color: Colors.white,
                            strokeWidth: 2.2,
                          ),
                        )
                      : Icon(
                          _isMaxTrialFailure
                              ? Icons.assignment_turned_in_rounded
                              : Icons.refresh_rounded,
                        ),
                  label: Text(
                    _isSubmitting
                        ? 'PLEASE WAIT...'
                        : (_isMaxTrialFailure
                              ? 'FINALIZE REJECTED REPORT'
                              : 'START 1PC#${provider.trialNumber + 1}'),
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                )
              else
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: _isSubmitting
                            ? null
                            : () => Navigator.maybePop(context),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: const Color(0xFF2563EB),
                          minimumSize: const Size(0, 52),
                          side: const BorderSide(color: Color(0xFF2563EB)),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        icon: const Icon(Icons.edit_rounded, size: 19),
                        label: const LocalizedText(
                          'REVIEW / EDIT',
                          style: TextStyle(fontWeight: FontWeight.bold),
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: ElevatedButton.icon(
                        onPressed: _isSubmitting
                            ? null
                            : () => _submitSession(provider, isFirstPiece),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFF059669),
                          foregroundColor: Colors.white,
                          disabledBackgroundColor: const Color(0xFFA7F3D0),
                          minimumSize: const Size(0, 52),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                          elevation: 0,
                        ),
                        icon: _isSubmitting
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(
                                  color: Colors.white,
                                  strokeWidth: 2.2,
                                ),
                              )
                            : const Icon(Icons.send_rounded, size: 19),
                        label: Text(
                          _isSubmitting
                              ? 'SUBMITTING...'
                              : (isFirstPiece
                                    ? 'SUBMIT 1ST PC'
                                    : 'SUBMIT REPORT'),
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                      ),
                    ),
                  ],
                ),
            ],
          ),
        ),
      ),
    );
  }

}
