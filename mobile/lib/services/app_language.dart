import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'marathi_ui.dart';

/// Operator-friendly language support. Marathi deliberately keeps familiar
/// English factory/UI words, written in Devanagari: सेव करा, पार्ट सिलेक्ट करा.
class AppLanguage extends ChangeNotifier {
  static const _preferenceKey = 'app_language';
  String _language = 'en';

  String get language => _language;
  bool get isMarathi => _language == 'mr';

  AppLanguage() {
    _load();
  }

  Future<void> _load() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(_preferenceKey);
    if ((saved == 'mr' || saved == 'en') && _language != saved) {
      _language = saved!;
      notifyListeners();
    }
  }

  Future<void> setLanguage(String language) async {
    _language = language == 'mr' ? 'mr' : 'en';
    notifyListeners();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_preferenceKey, _language);
  }

  String t(String key) {
    final selected = _translations[_language]?[key];
    return selected ?? _translations['en']![key] ?? key;
  }

  String translate(String value) {
    if (!isMarathi) return value;
    final exact = marathiUi[value] ?? _commonUiTranslations[value];
    if (exact != null) return exact;
    for (final entry in marathiUiPrefixes.entries) {
      if (value.startsWith(entry.key)) {
        return entry.value + value.substring(entry.key.length);
      }
    }
    return value;
  }

  static const _commonUiTranslations = <String, String>{
    'Dashboard': 'डॅशबोर्ड',
    'Orders': 'ऑर्डर्स',
    'Insights': 'इनसाइट्स',
    'Search': 'सर्च',
    'Save': 'सेव्ह करा',
    'Cancel': 'कॅन्सल करा',
    'Close': 'बंद करा',
    'Edit': 'एडिट',
    'Delete': 'डिलीट',
    'Import': 'इम्पोर्ट',
    'Export': 'एक्सपोर्ट',
    'Status': 'स्टेटस',
    'Phase': 'फेज',
    'Vendor': 'व्हेंडर',
    'Customer': 'कस्टमर',
    'Overdue': 'मुदत संपली',
    'Delivered': 'डिलिव्हर झाले',
    'Loading...': 'लोड होत आहे...',
    'No data available': 'डेटा उपलब्ध नाही',
    'Home': 'होम', 'Messages': 'मेसेजेस', 'Account': 'अकाउंट',
    'Notifications': 'नोटिफिकेशन्स', 'Current Shift': 'करंट शिफ्ट',
    'Machine': 'मशीन', 'Part': 'पार्ट', 'Select Part': 'पार्ट सिलेक्ट करा',
    'Select Machine': 'मशीन सिलेक्ट करा', 'Report Issue': 'इश्यू रिपोर्ट करा',
    'Daily Production Report': 'डेली प्रॉडक्शन रिपोर्ट',
    'Document Control': 'डॉक्युमेंट कंट्रोल', 'Task Manager': 'टास्क मॅनेजर',
    'Run Chart': 'रन चार्ट', 'PDI Report': 'PDI रिपोर्ट',
    'Resume Entry': 'रिझ्युम एंट्री', 'Live Daily Report': 'लाईव्ह डेली रिपोर्ट',
    'JH Inspection': 'JH इन्स्पेक्शन', 'Authentication': 'ऑथेंटिकेशन',
    'Forgot Password?': 'पासवर्ड विसरलात?', 'Login': 'लॉग इन करा',
  };

  static const _translations = <String, Map<String, String>>{
    'en': {
      'language': 'Language',
      'english': 'English',
      'marathi': 'मराठी',
      'home': 'Home',
      'messages': 'Messages',
      'account': 'Account',
      'reportIssue': 'Report Issue',
      'notifications': 'Notifications',
      'currentShift': 'Current Shift',
      'thingsYouCanDo': 'Here are some things you can do',
      'machine': 'Machine',
      'part': 'Part',
      'selectPart': 'Select Part',
      'selectMachine': 'Select Machine',
      'save': 'Save',
      'cancel': 'Cancel',
      'search': 'Search',
      'delete': 'Delete',
      'upload': 'Upload',
      'goHome': 'Go to Home',
      'noParts': 'No parts are configured for this machine in the master database.',
      'selectMachineFirst': 'Select a machine before loading its master-data parts.',
      'failedParts': 'Failed to load parts for selected machine.',
      'partsOn': 'Parts Manufactured on',
      'authentication': 'Authentication',
      'employeeId': 'Employee ID / Username',
      'password': 'Password',
      'forgotPassword': 'Forgot Password?',
      'login': 'LOGIN TO CONSOLE',
      'enterCredentials': 'Please enter username and password',
      'loginFailed': 'Login failed. Please check credentials.',
    },
    'mr': {
      'language': 'भाषा',
      'english': 'इंग्लिश',
      'marathi': 'मराठी',
      'home': 'होम',
      'messages': 'मेसेजेस',
      'account': 'अकाउंट',
      'reportIssue': 'इश्यू रिपोर्ट करा',
      'notifications': 'नोटिफिकेशन्स',
      'currentShift': 'करंट शिफ्ट',
      'thingsYouCanDo': 'तुम्ही हे काम करू शकता',
      'machine': 'मशीन',
      'part': 'पार्ट',
      'selectPart': 'पार्ट सिलेक्ट करा',
      'selectMachine': 'मशीन सिलेक्ट करा',
      'save': 'सेव करा',
      'cancel': 'कॅन्सल करा',
      'search': 'सर्च करा',
      'delete': 'डिलीट करा',
      'upload': 'अपलोड करा',
      'goHome': 'होमवर जा',
      'noParts': 'या मशीनसाठी मास्टर डेटाबेसमध्ये पार्ट उपलब्ध नाहीत.',
      'selectMachineFirst': 'पार्ट लोड करण्याआधी मशीन सिलेक्ट करा.',
      'failedParts': 'सिलेक्ट केलेल्या मशीनचे पार्ट लोड झाले नाहीत.',
      'partsOn': 'या मशीनवर बनणारे पार्ट',
      'authentication': 'ऑथेंटिकेशन',
      'employeeId': 'एम्प्लॉयी ID / यूजरनेम',
      'password': 'पासवर्ड',
      'forgotPassword': 'पासवर्ड विसरलात?',
      'login': 'कन्सोलवर लॉग इन करा',
      'enterCredentials': 'यूजरनेम आणि पासवर्ड टाका',
      'loginFailed': 'लॉग इन झाले नाही. क्रेडेन्शियल्स तपासा.',
    },
  };
}

class LanguageMenuButton extends StatelessWidget {
  const LanguageMenuButton({super.key});

  @override
  Widget build(BuildContext context) {
    final language = context.watch<AppLanguage>();
    return PopupMenuButton<String>(
      tooltip: language.t('language'),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(language.isMarathi ? 'मराठी' : 'English',
              style: const TextStyle(color: Color(0xFF2563EB), fontWeight: FontWeight.w600)),
            const Icon(Icons.arrow_drop_down, color: Color(0xFF2563EB)),
          ],
        ),
      ),
      onSelected: language.setLanguage,
      itemBuilder: (_) => [
        PopupMenuItem(value: 'en', child: Text(language.t('english'))),
        PopupMenuItem(value: 'mr', child: Text(language.t('marathi'))),
      ],
    );
  }
}
