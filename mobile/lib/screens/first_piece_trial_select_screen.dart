import '../widgets/localized_text.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../providers/auth_provider.dart';
import '../providers/inspection_provider.dart';
import '../services/api_service.dart';
import 'app_home_screen.dart';
import 'inspection_voice_screen.dart';
import 'parameter_list_screen.dart';
import 'piece_entry_form_screen.dart';

class FirstPieceTrialSelectScreen extends StatefulWidget {
  final Map<String, dynamic> template;
  final bool isFirstPieceFilled;
  final String? firstPieceSessionId;

  const FirstPieceTrialSelectScreen({
    super.key,
    required this.template,
    this.isFirstPieceFilled = false,
    this.firstPieceSessionId,
  });

  @override
  State<FirstPieceTrialSelectScreen> createState() =>
      _FirstPieceTrialSelectScreenState();
}

class _FirstPieceTrialSelectScreenState
    extends State<FirstPieceTrialSelectScreen> {
  Future<void> _openReadOnlyFirstPiece(String fpSessionId) async {
    final provider = Provider.of<InspectionProvider>(context, listen: false);
    final key = InspectionProvider.operationKey(widget.template, 'first_piece');
    provider.switchActiveOperation(key);
    provider.sessionId = fpSessionId;
    provider.selectedTemplate = widget.template;

    await provider.loadParameters(widget.template, isFirstPiece: true);

    final doc = await ApiService.getSessionDetail(fpSessionId);
    if (doc != null) {
      provider.recordedResults.clear();
      if (doc['measurements'] is List) {
        for (final m in doc['measurements'] as List) {
          if (m is Map) {
            final code = m['parameter_code']?.toString();
            if (code != null && code.isNotEmpty) {
              provider.recordedResults[code] = Map<String, dynamic>.from(m);
            }
          }
        }
      }
      if (doc['process_param_entries'] is List) {
        for (final entry in doc['process_param_entries'] as List) {
          if (entry is Map) {
            final code = entry['parameter_code']?.toString();
            if (code != null && code.isNotEmpty) {
              provider.recordedResults[code] = Map<String, dynamic>.from(entry);
            }
          }
        }
      }
    }

    if (!mounted) return;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => const PieceEntryFormScreen(
          pieceNumber: 1,
          attemptNumber: 1,
          isReadOnly: true,
        ),
      ),
    );
  }

  Future<void> _handleTrialTap(int trialNumber) async {
    if (trialNumber == 1 &&
        widget.isFirstPieceFilled &&
        (widget.firstPieceSessionId ?? '').isNotEmpty) {
      await _openReadOnlyFirstPiece(widget.firstPieceSessionId!);
      return;
    }

    final provider = Provider.of<InspectionProvider>(context, listen: false);
    final auth = Provider.of<AuthProvider>(context, listen: false);
    final key = InspectionProvider.operationKey(widget.template, 'first_piece');
    provider.switchActiveOperation(key);
    provider.selectedTemplate = widget.template;

    if (trialNumber == 1) {
      // Go directly to ParameterListScreen (Start Data Entry), skipping the
      // Product/Process popup modal.
      if (!mounted) return;
      Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => ParameterListScreen(
            template: widget.template,
            initialCategory: 'product',
          ),
        ),
      );
      return;
    }

    // Corrective trials (#2 / #3): load failed parameters & start retrial
    final parentId =
        provider.trialSessionIds[trialNumber - 1] ?? provider.sessionId;
    final failedCodes = provider.trialFailedCodes[trialNumber - 1];
    await provider.loadParametersForRetrial(
      widget.template,
      trial: trialNumber,
      targetFailedCodes: failedCodes,
    );

    if (provider.parameters.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: LocalizedText('⚠️ No parameters found to inspect for this trial.'),
            backgroundColor: Colors.orangeAccent,
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
      return;
    }

    final selectedShift = auth.assignedShift == 'ALL'
        ? provider.shift
        : auth.assignedShift;
    final started = await provider.startSession(
      shift: selectedShift,
      trial: trialNumber,
      hourlySlot: 0,
      inspectionType: 'first_piece',
      parentId: parentId,
    );

    if (started && mounted) {
      final count = provider.parameters.length;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            '🎯 Corrective Trial 1ST PC #$trialNumber: Re-measuring $count failed parameter(s).',
          ),
          backgroundColor: const Color(0xFFD97706),
          behavior: SnackBarBehavior.floating,
        ),
      );
      Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const InspectionVoiceScreen()),
      );
    } else if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: LocalizedText(
            'Failed to start session: ${provider.errorMessage ?? "Server error"}',
          ),
          backgroundColor: Colors.redAccent,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final provider = Provider.of<InspectionProvider>(context);
    final opTitle =
        widget.template['name']?.toString().trim().isNotEmpty == true
        ? widget.template['name'].toString().trim()
        : 'Operation ${widget.template['version'] ?? ''}';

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
        iconTheme: const IconThemeData(color: Color(0xFF0F172A)),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              opTitle,
              style: const TextStyle(
                color: Color(0xFF0F172A),
                fontWeight: FontWeight.bold,
                fontSize: 16,
              ),
            ),
            Text(
              '${provider.selectedMachine?['machine_code'] ?? ''} · Part: ${provider.selectedPart?['part_number'] ?? ''}',
              style: const TextStyle(color: Color(0xFF64748B), fontSize: 11),
            ),
          ],
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.home_rounded, color: Color(0xFF64748B)),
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
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const LocalizedText(
                    'FIRST PIECE INSPECTION TRIALS',
                    style: TextStyle(
                      color: Color(0xFF475569),
                      fontSize: 11,
                      fontWeight: FontWeight.bold,
                      letterSpacing: 1.0,
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 3,
                    ),
                    decoration: BoxDecoration(
                      color: const Color(0xFFEFF6FF),
                      borderRadius: BorderRadius.circular(6),
                      border: Border.all(color: const Color(0xFFDBEAFE)),
                    ),
                    child: const Text(
                      '1PC ONLY',
                      style: TextStyle(
                        color: Color(0xFF2563EB),
                        fontSize: 10,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              _buildTrialCard(
                1,
                '1ST PC #1',
                'Initial Setup Inspection',
                const Color(0xFF2563EB),
                provider,
              ),
              const SizedBox(height: 12),
              _buildTrialCard(
                2,
                '1ST PC #2',
                'Corrective Trial (If #1 Fails)',
                const Color(0xFFD97706),
                provider,
              ),
              const SizedBox(height: 12),
              _buildTrialCard(
                3,
                '1ST PC #3',
                'Final Check (If #2 Fails)',
                const Color(0xFF059669),
                provider,
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildTrialCard(
    int trialNum,
    String title,
    String subtitle,
    Color color,
    InspectionProvider provider,
  ) {
    String status =
        provider.trialStatuses[trialNum] ??
        (trialNum == 1 ? 'pending' : 'locked');
    if (trialNum == 1 && widget.isFirstPieceFilled) {
      status = 'passed';
    } else if (trialNum > 1 && widget.isFirstPieceFilled) {
      status = 'not_needed';
    }

    final isPassed = status == 'passed';
    final isFailed = status == 'failed';
    final isNotNeeded = status == 'not_needed';
    final isLocked = status == 'locked';

    Color cardBorderColor = color.withValues(alpha: 0.4);
    Color iconColor = color;
    IconData icon = Icons.verified_rounded;
    String btnText = 'START #$trialNum';
    Color btnColor = color;
    bool isActionable = true;

    if (isPassed) {
      cardBorderColor = const Color(0xFFA7F3D0);
      iconColor = const Color(0xFF059669);
      icon = Icons.check_circle_rounded;
      btnText = trialNum == 1 && widget.isFirstPieceFilled ? 'VIEW #1' : 'PASSED';
      btnColor = const Color(0xFF059669);
      isActionable = trialNum == 1 && widget.isFirstPieceFilled;
    } else if (isNotNeeded) {
      cardBorderColor = const Color(0xFFE2E8F0);
      iconColor = const Color(0xFF94A3B8);
      icon = Icons.remove_circle_outline_rounded;
      btnText = 'NOT NEEDED';
      btnColor = const Color(0xFF94A3B8);
      isActionable = false;
    } else if (isLocked) {
      cardBorderColor = const Color(0xFFE2E8F0);
      iconColor = const Color(0xFF94A3B8);
      icon = Icons.lock_rounded;
      btnText = 'LOCKED';
      btnColor = const Color(0xFF94A3B8);
      isActionable = false;
    } else if (isFailed) {
      cardBorderColor = const Color(0xFFFECACA);
      iconColor = const Color(0xFFDC2626);
      icon = Icons.error_outline_rounded;
      btnText = 'FAILED';
      btnColor = const Color(0xFFDC2626);
      isActionable = false;
    } else {
      final failedCount = provider.trialFailedCodes[trialNum - 1]?.length;
      if (trialNum > 1 && failedCount != null && failedCount > 0) {
        btnText = 'RE-CHECK ($failedCount)';
      }
    }

    return Container(
      padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: cardBorderColor,
          width: isActionable ? 1.5 : 1,
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.03),
            blurRadius: 6,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Row(
        children: [
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: iconColor.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(icon, color: iconColor, size: 22),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    color: isActionable ? color : const Color(0xFF475569),
                    fontWeight: FontWeight.bold,
                    fontSize: 15,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  subtitle,
                  style: const TextStyle(color: Color(0xFF64748B), fontSize: 12),
                ),
              ],
            ),
          ),
          const SizedBox(width: 12),
          ElevatedButton(
            onPressed: () {
              if (isLocked) {
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(
                    content: Text(
                      '🔒 1ST PC #$trialNum is only unlocked if 1ST PC #${trialNum - 1} has out-of-spec readings.',
                    ),
                    backgroundColor: const Color(0xFFD97706),
                    behavior: SnackBarBehavior.floating,
                  ),
                );
                return;
              }
              if (isPassed && !(trialNum == 1 && widget.isFirstPieceFilled)) {
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(
                    content: Text(
                      '✅ 1ST PC #$trialNum is already completed and passed.',
                    ),
                    backgroundColor: const Color(0xFF059669),
                    behavior: SnackBarBehavior.floating,
                  ),
                );
                return;
              }
              if (isNotNeeded) {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: LocalizedText(
                      'ℹ️ Setup is already passed. Corrective trial is not needed.',
                    ),
                    backgroundColor: Color(0xFF2563EB),
                    behavior: SnackBarBehavior.floating,
                  ),
                );
                return;
              }
              _handleTrialTap(trialNum);
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: btnColor,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(10),
              ),
              elevation: 0,
            ),
            child: Text(
              btnText,
              style: const TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
