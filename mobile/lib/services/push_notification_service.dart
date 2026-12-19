import 'dart:convert';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import '../main.dart';
import 'api_service.dart';

const String _fcmChannelId = 'ledger_alerts';
const String _fcmChannelName = 'Ledger Alerts & Messages';
const String _fcmChannelDesc =
    'Push notifications for PO alerts, tasks, DCR updates, and chat messages.';

@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  try {
    await Firebase.initializeApp();
  } catch (_) {}
}

class PushNotificationService {
  PushNotificationService._();
  static final PushNotificationService instance = PushNotificationService._();

  final FlutterLocalNotificationsPlugin _localNotifications =
      FlutterLocalNotificationsPlugin();
  bool _initialized = false;
  bool _firebaseReady = false;
  bool _shouldSync = false;
  Map<String, dynamic>? _pendingNavigationData;

  Future<void> initialize() async {
    if (_initialized || kIsWeb) return;
    _initialized = true;

    try {
      await Firebase.initializeApp();
      _firebaseReady = true;
    } catch (e) {
      debugPrint('Firebase init skipped: $e');
      return;
    }

    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);

    const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
    const initSettings = InitializationSettings(android: androidInit);
    await _localNotifications.initialize(
      initSettings,
      onDidReceiveNotificationResponse: (NotificationResponse response) {
        final payload = response.payload;
        if (payload == null || payload.isEmpty) return;
        try {
          final decoded = jsonDecode(payload);
          if (decoded is Map<String, dynamic>) {
            _handleNotificationTap(decoded);
          }
        } catch (_) {}
      },
    );

    final androidPlugin = _localNotifications
        .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>();
    if (androidPlugin != null) {
      await androidPlugin.createNotificationChannel(
        const AndroidNotificationChannel(
          _fcmChannelId,
          _fcmChannelName,
          description: _fcmChannelDesc,
          importance: Importance.high,
        ),
      );
    }

    try {
      await FirebaseMessaging.instance.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );
    } catch (e) {
      debugPrint('Notification permission request failed: $e');
    }

    FirebaseMessaging.onMessage.listen((RemoteMessage message) {
      final notification = message.notification;
      if (notification == null) return;
      _localNotifications.show(
        notification.hashCode,
        notification.title ?? 'Ledger Entry Automation',
        notification.body ?? '',
        const NotificationDetails(
          android: AndroidNotificationDetails(
            _fcmChannelId,
            _fcmChannelName,
            channelDescription: _fcmChannelDesc,
            importance: Importance.high,
            priority: Priority.high,
          ),
        ),
        payload: jsonEncode(message.data),
      );
    });

    FirebaseMessaging.onMessageOpenedApp.listen((RemoteMessage message) {
      _handleNotificationTap(message.data);
    });

    final initialMessage = await FirebaseMessaging.instance.getInitialMessage();
    if (initialMessage != null) {
      _pendingNavigationData = Map<String, dynamic>.from(initialMessage.data);
    }

    FirebaseMessaging.instance.onTokenRefresh.listen((newToken) {
      if (_shouldSync && newToken.isNotEmpty) {
        ApiService.registerDeviceToken(newToken);
      }
    });
  }

  void _handleNotificationTap(Map<String, dynamic> data) {
    if (data.isEmpty) return;
    if (!_shouldSync || appNavigatorKey.currentState == null) {
      _pendingNavigationData = Map<String, dynamic>.from(data);
      return;
    }
    _navigateFromData(data);
  }

  void consumePendingNavigation() {
    final data = _pendingNavigationData;
    if (data == null) return;
    _pendingNavigationData = null;
    Future.delayed(const Duration(milliseconds: 250), () {
      _navigateFromData(data);
    });
  }

  void _navigateFromData(Map<String, dynamic> data) {
    final nav = appNavigatorKey.currentState;
    if (nav == null) {
      _pendingNavigationData = Map<String, dynamic>.from(data);
      return;
    }

    final type = (data['type'] ?? '').toString();
    final conversationId = (data['conversation_id'] ?? '').toString();
    final actionUrl = (data['action_url'] ?? '').toString().toLowerCase();

    if (type == 'message' && conversationId.isNotEmpty) {
      nav.pushNamed('/messages', arguments: conversationId);
      return;
    }
    if (actionUrl.contains('po-manager') || actionUrl.contains('purchase')) {
      nav.pushNamed('/my-po-orders');
      return;
    }
    if (actionUrl.contains('task')) {
      nav.pushNamed('/tasks');
      return;
    }
  }

  Future<void> syncTokenWithBackend() async {
    _shouldSync = true;
    if (_firebaseReady) {
      try {
        final token = await FirebaseMessaging.instance.getToken();
        if (token != null && token.isNotEmpty) {
          await ApiService.registerDeviceToken(token);
        }
      } catch (e) {
        debugPrint('FCM token sync failed: $e');
      }
    }
    consumePendingNavigation();
  }

  Future<void> unregisterFromBackend() async {
    _shouldSync = false;
    _pendingNavigationData = null;
    if (!_firebaseReady) return;
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null && token.isNotEmpty) {
        await ApiService.unregisterDeviceToken(token);
      }
    } catch (e) {
      debugPrint('FCM token unregister failed: $e');
    }
  }
}
