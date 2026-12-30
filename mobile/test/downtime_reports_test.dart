import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:mobile/providers/auth_provider.dart';
import 'package:mobile/services/app_language.dart';
import 'package:mobile/services/downtime_service.dart';
import 'package:mobile/screens/downtime_reports_screen.dart';

class TestAuth extends AuthProvider {
  TestAuth(this.view, this.manage);
  bool view;
  bool manage;
  @override
  Future<void> checkLoginStatus() async {}
  @override
  bool get canViewDowntime => view;
  @override
  bool get canManageDowntime => view && manage;
  void revoke() {
    view = false;
    notifyListeners();
  }
}

class TestService extends DowntimeService {
  int fetches = 0, saves = 0;
  Map<String, dynamic>? saved;
  bool? submitted;
  @override
  Future<List<Map<String, dynamic>>> fetch(DateTime from, DateTime to) async {
    fetches++;
    return [
      {
        'id': 17,
        'machine_code': 'CNC-01',
        'machine_name': 'Lathe',
        'date': '2026-12-30',
        'shift': 'I',
        'operator_name': 'Satish',
        'status': 'PENDING',
        'expected_downtime': 30,
        'total_downtime': 0,
        'target': 100,
        'produced': 90,
        for (final key in downtimeFields.keys) key: 0,
      },
    ];
  }

  @override
  Future<void> save(
    int id,
    Map<String, dynamic> values, {
    required bool submit,
  }) async {
    expect(id, 17);
    saves++;
    saved = values;
    submitted = submit;
  }
}

Future<void> mount(
  WidgetTester tester,
  TestAuth auth,
  TestService service,
) async {
  SharedPreferences.setMockInitialValues({'app_language': 'en'});
  final language = AppLanguage();
  await tester.pumpWidget(
    MultiProvider(
      providers: [
        ChangeNotifierProvider<AuthProvider>.value(value: auth),
        ChangeNotifierProvider<AppLanguage>.value(value: language),
      ],
      child: MaterialApp(home: DowntimeReportsScreen(service: service)),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('denied access does not fetch reports', (tester) async {
    final service = TestService();
    await mount(tester, TestAuth(false, false), service);
    expect(service.fetches, 0);
    expect(find.text('Downtime access is not granted.'), findsOneWidget);
    expect(find.textContaining('CNC-01'), findsNothing);
  });

  testWidgets('view-only user can read but cannot edit or save', (
    tester,
  ) async {
    final service = TestService();
    final auth = TestAuth(true, false);
    await mount(tester, auth, service);
    expect(service.fetches, 1);
    await tester.tap(find.textContaining('CNC-01').first);
    await tester.pumpAndSettle();
    expect(
      tester
          .widget<TextFormField>(find.byKey(const ValueKey('no_load')))
          .enabled,
      false,
    );
    expect(find.text('Save draft'), findsNothing);
    expect(find.text('Submit Report'), findsNothing);
    auth.revoke();
    await tester.pumpAndSettle();
    expect(find.text('Downtime access is not granted.'), findsOneWidget);
    expect(find.byKey(const ValueKey('no_load')), findsNothing);
    expect(service.saves, 0);
  });

  testWidgets('manager saves entered minutes against the correct report', (
    tester,
  ) async {
    final service = TestService();
    await mount(tester, TestAuth(true, true), service);
    await tester.tap(find.textContaining('CNC-01').first);
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('no_load')), '30');
    await tester.pump();
    await tester.scrollUntilVisible(find.text('Save draft'), 350,
      scrollable: find.descendant(of: find.byType(ListView).last,
        matching: find.byType(Scrollable)).first);
    await tester.tap(find.text('Save draft'));
    await tester.pumpAndSettle();
    expect(service.saves, 1);
    expect(service.saved!['no_load'], 30);
    expect(service.saved!['tool_problem'], 0);
    expect(service.submitted, false);
  });
}
