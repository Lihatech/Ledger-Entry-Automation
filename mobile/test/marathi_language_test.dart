import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:mobile/services/app_language.dart';
import 'package:mobile/widgets/localized_text.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('English is the default when no language was selected', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final language = AppLanguage();
    await tester.pump();
    expect(language.language, 'en');
    expect(language.translate('Submit Report'), 'Submit Report');
    language.dispose();
  });

  testWidgets('Marathi labels switch live while customer records stay intact', (tester) async {
    SharedPreferences.setMockInitialValues({'app_language': 'mr'});
    final language = AppLanguage();
    await tester.pumpWidget(ChangeNotifierProvider.value(
      value: language,
      child: const MaterialApp(home: Scaffold(body: Column(children: [
        LocalizedText('Submit Report'),
        Text('HSS / PO 3345752 / 2523204-02'),
      ]))),
    ));
    await tester.pumpAndSettle();
    expect(find.text('अहवाल सबमिट करा'), findsOneWidget);
    expect(find.text('HSS / PO 3345752 / 2523204-02'), findsOneWidget);
    await language.setLanguage('en');
    await tester.pumpAndSettle();
    expect(find.byWidgetPredicate((widget) => widget.runtimeType == Text && (widget as Text).data == 'Submit Report'), findsOneWidget);
    expect(find.text('HSS / PO 3345752 / 2523204-02'), findsOneWidget);
    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_language'), 'en');
  });

  testWidgets('saved English selection survives startup and Marathi covers forms', (tester) async {
    SharedPreferences.setMockInitialValues({'app_language': 'en'});
    final language = AppLanguage();
    await tester.pump();
    expect(language.language, 'en');
    await language.setLanguage('mr');
    expect(language.translate('Current Password'), 'सध्याचा पासवर्ड');
    expect(language.translate('Search conversations...'), 'संभाषणे शोधा...');
    expect(language.translate('HSS'), 'HSS');
    expect(language.translate('Supplier: HSS Industries'), 'पुरवठादार: HSS Industries');
  });

  testWidgets('labelled language control opens and switches to English', (tester) async {
    SharedPreferences.setMockInitialValues({'app_language': 'mr'});
    final language = AppLanguage();
    await tester.pumpWidget(ChangeNotifierProvider.value(
      value: language,
      child: const MaterialApp(home: Scaffold(body: LanguageMenuButton())),
    ));
    await tester.pumpAndSettle();
    expect(find.text('मराठी'), findsOneWidget);
    await tester.tap(find.byType(LanguageMenuButton));
    await tester.pumpAndSettle();
    await tester.tap(find.text('इंग्लिश'));
    await tester.pumpAndSettle();
    expect(language.language, 'en');
    expect(find.text('English'), findsOneWidget);
  });
}
