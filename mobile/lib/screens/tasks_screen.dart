import '../widgets/localized_text.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:file_picker/file_picker.dart';
import '../providers/task_provider.dart';

class TasksScreen extends StatefulWidget {
  const TasksScreen({Key? key}) : super(key: key);

  @override
  _TasksScreenState createState() => _TasksScreenState();
}

class _TasksScreenState extends State<TasksScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      Provider.of<TaskProvider>(context, listen: false).fetchTasks();
    });
  }

  String _formatDate(DateTime dt) {
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    final m = months[dt.month - 1];
    final d = dt.day.toString().padLeft(2, '0');
    final y = dt.year;
    final h = dt.hour.toString().padLeft(2, '0');
    final min = dt.minute.toString().padLeft(2, '0');
    return '$m $d, $y $h:$min';
  }

  void _showFlagIssueDialog(BuildContext context, int taskId) {
    final _controller = TextEditingController();
    showDialog(
      context: context,
      builder: (context) {
        return AlertDialog(
          backgroundColor: Colors.white,
          title: const LocalizedText(
            'Flag Issue',
            style: TextStyle(color: Color(0xFF0F172A)),
          ),
          content: TextField(
            controller: _controller,
            style: const TextStyle(color: Color(0xFF0F172A)),
            decoration: const InputDecoration(
              hint: LocalizedText('Describe the issue...'),
              hintStyle: TextStyle(color: Color(0xFF94A3B8)),
              enabledBorder: UnderlineInputBorder(
                borderSide: BorderSide(color: Color(0xFFCBD5E1)),
              ),
              focusedBorder: UnderlineInputBorder(
                borderSide: BorderSide(color: Color(0xFF2563EB)),
              ),
            ),
            maxLines: 3,
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const LocalizedText(
                'Cancel',
                style: TextStyle(color: Color(0xFF64748B)),
              ),
            ),
            ElevatedButton(
              onPressed: () {
                if (_controller.text.trim().isNotEmpty) {
                  Provider.of<TaskProvider>(
                    context,
                    listen: false,
                  ).flagIssue(taskId, _controller.text.trim());
                  Navigator.pop(context);
                }
              },
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.redAccent,
              ),
              child: const LocalizedText(
                'Submit',
                style: TextStyle(color: Colors.white),
              ),
            ),
          ],
        );
      },
    );
  }

  void _showCompleteTaskDialog(
    BuildContext context,
    int taskId,
    String taskTitle,
  ) {
    final notesController = TextEditingController();
    final List<PlatformFile> selectedFiles = [];
    bool submitting = false;

    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, setDialogState) {
            return AlertDialog(
              backgroundColor: Colors.white,
              title: LocalizedText(
                'Complete Task',
                style: const TextStyle(color: Color(0xFF0F172A)),
              ),
              content: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (taskTitle.isNotEmpty) ...[
                      Text(
                        taskTitle,
                        style: const TextStyle(
                          color: Color(0xFF475569),
                          fontWeight: FontWeight.w600,
                          fontSize: 13,
                        ),
                      ),
                      const SizedBox(height: 12),
                    ],
                    TextField(
                      controller: notesController,
                      style: const TextStyle(color: Color(0xFF0F172A)),
                      decoration: const InputDecoration(
                        label: LocalizedText('Completion Notes (Optional)'),
                        hint: LocalizedText('Add remarks or summary of work done...'),
                        hintStyle: TextStyle(color: Color(0xFF94A3B8)),
                        border: OutlineInputBorder(),
                      ),
                      maxLines: 3,
                    ),
                    const SizedBox(height: 12),
                    OutlinedButton.icon(
                      onPressed: submitting
                          ? null
                          : () async {
                              final result =
                                  await FilePicker.platform.pickFiles(
                                allowMultiple: true,
                              );
                              if (result != null) {
                                setDialogState(() {
                                  for (final file in result.files) {
                                    if (file.path != null &&
                                        !selectedFiles.any(
                                          (f) => f.path == file.path,
                                        )) {
                                      selectedFiles.add(file);
                                    }
                                  }
                                });
                              }
                            },
                      icon: const Icon(Icons.attach_file, size: 18),
                      label: const LocalizedText('Attach Proof Files'),
                    ),
                    if (selectedFiles.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      ...selectedFiles.asMap().entries.map((entry) {
                        final idx = entry.key;
                        final file = entry.value;
                        return Row(
                          children: [
                            const Icon(
                              Icons.insert_drive_file,
                              size: 15,
                              color: Color(0xFF64748B),
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Text(
                                file.name,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 12,
                                  color: Color(0xFF334155),
                                ),
                              ),
                            ),
                            IconButton(
                              icon: const Icon(
                                Icons.close,
                                size: 16,
                                color: Colors.redAccent,
                              ),
                              padding: EdgeInsets.zero,
                              constraints: const BoxConstraints(),
                              onPressed: submitting
                                  ? null
                                  : () {
                                      setDialogState(() {
                                        selectedFiles.removeAt(idx);
                                      });
                                    },
                            ),
                          ],
                        );
                      }),
                    ],
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed: submitting
                      ? null
                      : () => Navigator.pop(dialogContext),
                  child: const LocalizedText(
                    'Cancel',
                    style: TextStyle(color: Color(0xFF64748B)),
                  ),
                ),
                ElevatedButton(
                  onPressed: submitting
                      ? null
                      : () async {
                          setDialogState(() => submitting = true);
                          final paths = selectedFiles
                              .map((f) => f.path)
                              .whereType<String>()
                              .toList();
                          final ok = await Provider.of<TaskProvider>(
                            context,
                            listen: false,
                          ).completeTask(
                            taskId,
                            completionNotes: notesController.text.trim(),
                            filePaths: paths,
                          );
                          if (dialogContext.mounted) {
                            Navigator.pop(dialogContext);
                          }
                          if (!ok && context.mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(
                                content: LocalizedText('Failed to complete task'),
                                backgroundColor: Colors.redAccent,
                              ),
                            );
                          }
                        },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.green,
                  ),
                  child: Text(
                    submitting ? 'Submitting...' : 'Complete Task',
                    style: const TextStyle(color: Colors.white),
                  ),
                ),
              ],
            );
          },
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final taskProvider = Provider.of<TaskProvider>(context);

    return Scaffold(
      backgroundColor: const Color(0xFFEAF0F6),
      appBar: AppBar(
        title: const LocalizedText(
          'My Tasks',
          style: TextStyle(color: Color(0xFF0F172A)),
        ),
        backgroundColor: Colors.white,
        foregroundColor: const Color(0xFF0F172A),
        elevation: 0,
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh),
            onPressed: () => taskProvider.fetchTasks(),
          ),
        ],
      ),
      body: taskProvider.isLoading
          ? const Center(child: CircularProgressIndicator())
          : taskProvider.tasks.isEmpty
          ? const Center(
              child: LocalizedText(
                'No tasks found.',
                style: TextStyle(color: Color(0xFF64748B), fontSize: 16),
              ),
            )
          : ListView.builder(
              padding: const EdgeInsets.all(12),
              itemCount: taskProvider.tasks.length,
              itemBuilder: (context, index) {
                final task = taskProvider.tasks[index];
                final String status = task['status'] ?? 'pending';
                Color statusColor = Colors.orange;
                if (status == 'completed') statusColor = Colors.green;
                if (status == 'flagged_issue') statusColor = Colors.red;
                if (status == 'accepted') statusColor = Colors.blue;

                DateTime? deadline;
                if (task['deadline'] != null) {
                  deadline = DateTime.tryParse(task['deadline']);
                }

                return Card(
                  color: Colors.white,
                  elevation: 2,
                  shadowColor: Colors.black.withValues(alpha: 0.12),
                  surfaceTintColor: Colors.white,
                  margin: const EdgeInsets.only(bottom: 12),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                    side: const BorderSide(color: Color(0xFFD6E0EA)),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(16.0),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Expanded(
                              child: Text(
                                task['title'] ?? '',
                                style: const TextStyle(
                                  color: Color(0xFF0F172A),
                                  fontSize: 18,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            ),
                            if (task['priority'] != null) ...[
                              Container(
                                margin: const EdgeInsets.only(right: 6),
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 7,
                                  vertical: 3,
                                ),
                                decoration: BoxDecoration(
                                  color: (task['priority'] == 'urgent'
                                          ? Colors.red
                                          : task['priority'] == 'high'
                                              ? Colors.orange
                                              : task['priority'] == 'low'
                                                  ? Colors.blueGrey
                                                  : Colors.blue)
                                      .withOpacity(0.15),
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Text(
                                  task['priority'].toString().toUpperCase(),
                                  style: TextStyle(
                                    color: task['priority'] == 'urgent'
                                        ? Colors.red
                                        : task['priority'] == 'high'
                                            ? Colors.orange
                                            : task['priority'] == 'low'
                                                ? Colors.blueGrey
                                                : Colors.blue,
                                    fontSize: 10,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                              ),
                            ],
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 4,
                              ),
                              decoration: BoxDecoration(
                                color: statusColor.withOpacity(0.2),
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(color: statusColor),
                              ),
                              child: Text(
                                status.toUpperCase(),
                                style: TextStyle(
                                  color: statusColor,
                                  fontSize: 12,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Text(
                          task['description'] ?? '',
                          style: const TextStyle(color: Color(0xFF64748B)),
                        ),
                        if (status == 'completed' &&
                            (task['completion_notes'] ?? '').toString().trim().isNotEmpty) ...[
                          const SizedBox(height: 8),
                          Container(
                            width: double.infinity,
                            padding: const EdgeInsets.all(8),
                            decoration: BoxDecoration(
                              color: Colors.green.withOpacity(0.08),
                              borderRadius: BorderRadius.circular(6),
                              border: Border.all(
                                color: Colors.green.withOpacity(0.25),
                              ),
                            ),
                            child: Text(
                              'Notes: ${task['completion_notes']}',
                              style: const TextStyle(
                                color: Color(0xFF1E293B),
                                fontSize: 12,
                              ),
                            ),
                          ),
                        ],
                        const SizedBox(height: 12),
                        if (deadline != null)
                          Row(
                            children: [
                              const Icon(
                                Icons.access_time,
                                color: Colors.blueAccent,
                                size: 16,
                              ),
                              const SizedBox(width: 4),
                              LocalizedText(
                                'Due: ${_formatDate(deadline.toLocal())}',
                                style: const TextStyle(
                                  color: Colors.blueAccent,
                                  fontSize: 13,
                                ),
                              ),
                            ],
                          ),
                        const SizedBox(height: 16),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.end,
                          children: [
                            if (status == 'pending') ...[
                              TextButton(
                                onPressed: () =>
                                    _showFlagIssueDialog(context, task['id']),
                                child: const LocalizedText(
                                  'FLAG ISSUE',
                                  style: TextStyle(color: Colors.redAccent),
                                ),
                              ),
                              const SizedBox(width: 8),
                              ElevatedButton(
                                onPressed: () =>
                                    taskProvider.acceptTask(task['id']),
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: Colors.blue,
                                ),
                                child: const LocalizedText(
                                  'ACCEPT',
                                  style: TextStyle(color: Colors.white),
                                ),
                              ),
                            ],
                            if (status == 'accepted') ...[
                              TextButton(
                                onPressed: () =>
                                    _showFlagIssueDialog(context, task['id']),
                                child: const LocalizedText(
                                  'FLAG ISSUE',
                                  style: TextStyle(color: Colors.redAccent),
                                ),
                              ),
                              const SizedBox(width: 8),
                              ElevatedButton(
                                onPressed: () => _showCompleteTaskDialog(
                                  context,
                                  task['id'],
                                  task['title'] ?? '',
                                ),
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: Colors.green,
                                ),
                                child: const LocalizedText(
                                  'MARK COMPLETE',
                                  style: TextStyle(color: Colors.white),
                                ),
                              ),
                            ],
                          ],
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
    );
  }
}
