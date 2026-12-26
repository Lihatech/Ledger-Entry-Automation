import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:web_socket_channel/web_socket_channel.dart';
import 'api_service.dart';

class MessagingService {
  static String get baseUrl => ApiService.baseUrl;
  static String get wsUrl {
    if (ApiService.baseUrl.startsWith('https://')) {
      return ApiService.baseUrl.replaceFirst('https://', 'wss://').replaceFirst('/api', '');
    } else {
      return ApiService.baseUrl.replaceFirst('http://', 'ws://').replaceFirst('/api', '');
    }
  }

  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _chatSub;
  StreamSubscription<dynamic>? _presenceSub;
  StreamSubscription<dynamic>? _notificationSub;
  int _reconnectAttempts = 0;
  static const int _maxReconnectAttempts = 5;
  Function(Map<String, dynamic>)? onMessageReceived;
  Function(Map<String, dynamic>)? onMessageSent;
  Function(Map<String, dynamic>)? onTypingIndicator;
  Function(Map<String, dynamic>)? onMessageRead;
  Function(String)? onMessageDeleted;
  Function(Map<String, dynamic>)? onMessageReaction;
  Function(Map<String, dynamic>)? onMessageUpdated;
  Function(Map<String, dynamic>)? onPinnedMessagesUpdated;

  Future<String?> _getToken() async {
    return await ApiService.getToken();
  }

  Future<Map<String, String>> _getHeaders() async {
    final token = await _getToken();
    return {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer $token',
    };
  }

  // Fetch conversations
  Future<List<dynamic>> fetchConversations() async {
    try {
      final headers = await _getHeaders();
      final response = await http.get(
        Uri.parse('$baseUrl/messaging/conversations/'),
        headers: headers,
      );

      if (response.statusCode == 200) {
        final decoded = json.decode(response.body);
        if (decoded is List) return decoded;
        if (decoded is Map && decoded['results'] != null) return decoded['results'] as List;
        return [];
      } else {
        throw Exception('Failed to load conversations');
      }
    } catch (e) {
      print('Error fetching conversations: $e');
      return [];
    }
  }

  // Fetch messages for a conversation
  Future<Map<String, dynamic>> fetchMessages(
    String conversationId, {
    int offset = 0,
    int limit = 50,
    String? searchQuery,
  }) async {
    try {
      final headers = await _getHeaders();
      final qParam = (searchQuery != null && searchQuery.trim().isNotEmpty)
          ? '&q=${Uri.encodeQueryComponent(searchQuery.trim())}'
          : '';
      final response = await http.get(
        Uri.parse(
          '$baseUrl/messaging/conversations/$conversationId/messages/?offset=$offset&limit=$limit$qParam',
        ),
        headers: headers,
      );

      if (response.statusCode == 200) {
        return json.decode(response.body);
      } else {
        throw Exception('Failed to load messages');
      }
    } catch (e) {
      print('Error fetching messages: $e');
      return {'results': [], 'count': 0, 'next_offset': null};
    }
  }

  // Clear history for a conversation
  Future<bool> clearHistory(String conversationId) async {
    try {
      final headers = await _getHeaders();
      final response = await http.post(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/clear/'),
        headers: headers,
      );

      if (response.statusCode == 200) {
        return true;
      } else {
        print('Failed to clear history: ${response.statusCode}');
        return false;
      }
    } catch (e) {
      print('Error clearing history: $e');
      return false;
    }
  }

  // Leave group conversation
  Future<bool> leaveGroup(String conversationId) async {
    try {
      final headers = await _getHeaders();
      final response = await http.delete(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/'),
        headers: headers,
      );

      if (response.statusCode == 204) {
        return true;
      } else {
        print('Failed to leave group: ${response.statusCode}');
        return false;
      }
    } catch (e) {
      print('Error leaving group: $e');
      return false;
    }
  }

  // Create new conversation
  Future<Map<String, dynamic>?> createConversation({
    required String type,
    required List<int> participantIds,
    String? name,
    String? description,
  }) async {
    try {
      final headers = await _getHeaders();
      final response = await http.post(
        Uri.parse('$baseUrl/messaging/conversations/'),
        headers: headers,
        body: json.encode({
          'type': type,
          'participant_ids': participantIds,
          'name': name ?? '',
          'description': description ?? '',
        }),
      );

      if (response.statusCode == 201 || response.statusCode == 200) {
        return json.decode(response.body);
      } else {
        throw Exception('Failed to create conversation: ${response.statusCode}');
      }
    } catch (e) {
      print('Error creating conversation: $e');
      return null;
    }
  }

  // Search users
  Future<List<dynamic>> searchUsers(String query) async {
    try {
      final headers = await _getHeaders();
      final response = await http.get(
        Uri.parse('$baseUrl/messaging/users/search/?q=${Uri.encodeComponent(query)}'),
        headers: headers,
      );

      if (response.statusCode == 200) {
        final decoded = json.decode(response.body);
        if (decoded is List) return decoded;
        if (decoded is Map && decoded['results'] != null) return decoded['results'] as List;
        return [];
      } else {
        throw Exception('Failed to search users');
      }
    } catch (e) {
      print('Error searching users: $e');
      return [];
    }
  }

  // Upload file
  Future<Map<String, dynamic>?> uploadFile(File file, String messageId) async {
    try {
      final token = await _getToken();
      final request = http.MultipartRequest(
        'POST',
        Uri.parse('$baseUrl/messaging/upload/'),
      );

      request.headers['Authorization'] = 'Bearer $token';
      request.fields['message_id'] = messageId;
      request.files.add(await http.MultipartFile.fromPath('file', file.path));

      final streamedResponse = await request.send();
      final response = await http.Response.fromStream(streamedResponse);

      if (response.statusCode == 201) {
        return json.decode(response.body);
      } else {
        throw Exception('Failed to upload file');
      }
    } catch (e) {
      print('Error uploading file: $e');
      return null;
    }
  }

  String? _currentConversationId;
  bool _shouldReconnect = true;

  // Connect to WebSocket
  void connectWebSocket(String conversationId) async {
    _currentConversationId = conversationId;
    _shouldReconnect = true;

    final token = await _getToken();
    if (token == null) {
      print('No token available for WebSocket connection');
      return;
    }

    try {
      await _channel?.sink.close();
      final uri = Uri.parse('$wsUrl/ws/messaging/$conversationId/');
      final channel = WebSocketChannel.connect(uri);
      _channel = channel;
      await channel.ready;
      channel.sink.add(json.encode({'type': 'auth', 'action': 'auth', 'token': token}));

      _chatSub?.cancel();
      _chatSub = channel.stream.listen(
        (message) {
          final data = json.decode(message);
          _handleWebSocketMessage(data);
        },
        onError: (error) {
          print('WebSocket error: $error');
        },
        onDone: () {
          final closeCode = channel.closeCode;
          print('WebSocket connection closed (code: $closeCode)');
          if (closeCode == 4001 || closeCode == 4003) {
            _shouldReconnect = false;
            return;
          }
          if (_shouldReconnect &&
              _currentConversationId == conversationId &&
              _reconnectAttempts < _maxReconnectAttempts &&
              (onMessageReceived != null || onTypingIndicator != null || onMessageRead != null)) {
            final delaySeconds = (1 << _reconnectAttempts).clamp(2, 30);
            _reconnectAttempts++;
            Future.delayed(Duration(seconds: delaySeconds), () {
              if (_shouldReconnect &&
                  _currentConversationId == conversationId &&
                  (onMessageReceived != null || onTypingIndicator != null || onMessageRead != null)) {
                connectWebSocket(conversationId);
              }
            });
          }
        },
      );
    } catch (e) {
      print('Error connecting to WebSocket: $e');
    }
  }

  void _handleWebSocketMessage(Map<String, dynamic> data) {
    switch (data['type']) {
      case 'connection_established':
        _reconnectAttempts = 0;
        print('WebSocket connected: ${data['message']}');
        break;

      case 'message_sent':
        // Server confirmation that OUR message was saved — add it to the local list
        if (onMessageSent != null) {
          onMessageSent!(data['data']);
        }
        break;

      case 'new_message':
        // Message from another user in the conversation
        if (onMessageReceived != null) {
          onMessageReceived!(data['data']);
        }
        break;

      case 'message_read':
        if (onMessageRead != null) {
          onMessageRead!(data['data']);
        }
        break;

      case 'user_typing':
        if (onTypingIndicator != null) {
          onTypingIndicator!(data['data']);
        }
        break;

      case 'message_deleted':
        if (onMessageDeleted != null) {
          onMessageDeleted!(data['data']['message_id'].toString());
        }
        break;

      case 'message_reaction':
        if (onMessageReaction != null) {
          onMessageReaction!(data['data'] as Map<String, dynamic>);
        }
        break;

      case 'message_updated':
        if (onMessageUpdated != null) {
          onMessageUpdated!(data['data'] as Map<String, dynamic>);
        }
        break;

      case 'pinned_messages_updated':
        if (onPinnedMessagesUpdated != null) {
          onPinnedMessagesUpdated!(data['data'] as Map<String, dynamic>);
        }
        break;

      case 'error':
        print('WebSocket error: ${data['message']}');
        break;

      default:
        print('Unknown message type: ${data['type']}');
    }
  }

  // Send message via WebSocket
  Future<void> sendMessage({required String content, String messageType = 'text', String? replyTo, String? conversationId}) async {
    if (_channel != null) {
      _channel!.sink.add(json.encode({
        'action': 'send_message',
        'data': {
          'content': content,
          'message_type': messageType,
          'reply_to': replyTo,
        }
      }));
    } else if (conversationId != null) {
      // Fallback to REST if WebSocket is not connected (e.g. from Meet invite)
      try {
        final headers = await _getHeaders();
        await http.post(
          Uri.parse('$baseUrl/messaging/conversations/$conversationId/messages/'),
          headers: headers,
          body: json.encode({
            'content': content,
            'message_type': messageType,
            if (replyTo != null) 'reply_to': replyTo,
          }),
        );
      } catch (e) {
        print('Error sending message via REST: $e');
      }
    } else {
      print('WebSocket not connected and no conversationId provided for REST fallback');
    }
  }

  // Send message with attachment (REST)
  static const int _maxImageBytes = 10 * 1024 * 1024; // 10 MB
  static const int _maxDocBytes = 5 * 1024 * 1024; // 5 MB

  Future<Map<String, dynamic>?> sendAttachment({
    required String conversationId,
    required List<int> bytes,
    required String filename,
    required String messageType,
  }) async {
    final maxBytes = messageType == 'image' ? _maxImageBytes : _maxDocBytes;
    if (bytes.length > maxBytes) {
      throw ArgumentError(
        'File "$filename" exceeds the ${maxBytes ~/ (1024 * 1024)} MB size limit.'
      );
    }

    try {
      final headers = await _getHeaders();

      // 1. Create empty message first
      final messageRes = await http.post(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/messages/'),
        headers: headers,
        body: json.encode({
          'content': filename,
          'message_type': messageType,
        }),
      );

      if (messageRes.statusCode == 201) {
        final message = json.decode(messageRes.body);
        final messageId = message['id'];

        // 2. Upload images directly to private storage. The original bytes
        // are preserved and the API only handles the small metadata request.
        Map<String, dynamic>? attachmentData;
        if (messageType == 'image') {
          final lowerName = filename.toLowerCase();
          final imageType = lowerName.endsWith('.png')
              ? 'image/png'
              : lowerName.endsWith('.webp')
                  ? 'image/webp'
                  : lowerName.endsWith('.heic')
                      ? 'image/heic'
                      : 'image/jpeg';
          final ticketRes = await http.post(
            Uri.parse('$baseUrl/messaging/upload-url/'),
            headers: headers,
            body: json.encode({
              'message_id': messageId,
              'file_name': filename,
              'file_type': imageType,
              'file_size': bytes.length,
            }),
          );
          if (ticketRes.statusCode == 200) {
            final ticket = json.decode(ticketRes.body);
            if (ticket['direct_upload'] == true) {
              final putRes = await http.put(
                Uri.parse(ticket['url']),
                headers: {'Content-Type': ticket['content_type'] ?? 'image/jpeg'},
                body: bytes,
              );
              if (putRes.statusCode < 200 || putRes.statusCode >= 300) {
                throw Exception('Direct image upload failed: ${putRes.statusCode}');
              }
              final finalizeRes = await http.post(
                Uri.parse('$baseUrl/messaging/upload-finalize/'),
                headers: headers,
                body: json.encode({
                  'message_id': messageId,
                  'object_key': ticket['key'],
                  'file_name': filename,
                  'file_type': ticket['content_type'] ?? 'image/jpeg',
                  'file_size': bytes.length,
                }),
              );
              if (finalizeRes.statusCode == 201) {
                attachmentData = json.decode(finalizeRes.body);
              }
            }
          }
        }

        // 3. Multipart fallback for local storage or unavailable direct URLs.
        if (attachmentData == null) {
          var request = http.MultipartRequest('POST', Uri.parse('$baseUrl/messaging/upload/'));
          request.headers.addAll({'Authorization': headers['Authorization']!});
          request.fields['message_id'] = messageId;
          request.files.add(http.MultipartFile.fromBytes('file', bytes, filename: filename));
          final uploadRes = await request.send();
          if (uploadRes.statusCode == 201) {
            attachmentData = json.decode(await uploadRes.stream.bytesToString());
          }
        }

        if (attachmentData != null) {
          message['attachments'] = [attachmentData];
          return message;
        }

        // Fix 4: Upload failed — delete the orphan message to keep DB consistent.
        try {
          await http.delete(
            Uri.parse('$baseUrl/messaging/conversations/$conversationId/messages/$messageId/'),
            headers: headers,
          );
        } catch (e) {
          print('Warning: failed to clean up orphan message $messageId after upload failure: $e');
        }
        return null;
      }
      return null;
    } catch (e) {
      print('Error sending attachment: $e');
      return null;
    }
  }

  // Mark message as read
  void markAsRead(String messageId) {
    if (_channel == null) return;

    _channel!.sink.add(json.encode({
      'action': 'mark_read',
      'data': {
        'message_id': messageId,
      }
    }));
  }

  // Send typing indicator
  void sendTypingIndicator(bool isTyping) {
    if (_channel == null) return;

    _channel!.sink.add(json.encode({
      'action': 'typing',
      'data': {
        'is_typing': isTyping,
      }
    }));
  }

  // Disconnect WebSocket
  void disconnectWebSocket() {
    _shouldReconnect = false; // Prevent reconnection after intentional disconnect
    _currentConversationId = null;
    _chatSub?.cancel();
    _chatSub = null;
    _channel?.sink.close();
    _channel = null;
  }

  WebSocketChannel? _presenceChannel;
  Timer? _presencePingTimer;
  bool _shouldReconnectPresence = false;
  Map<int, bool> onlineUsers = {};
  void Function(Map<int, bool>)? onPresenceUpdated;

  void connectPresenceWebSocket() async {
    _shouldReconnectPresence = true;
    final token = await _getToken();
    if (token == null) return;
    try {
      _presencePingTimer?.cancel();
      await _presenceChannel?.sink.close();
      final uri = Uri.parse('$wsUrl/ws/presence/');
      final channel = WebSocketChannel.connect(uri);
      _presenceChannel = channel;
      await channel.ready;
      channel.sink.add(json.encode({'type': 'auth', 'action': 'auth', 'token': token}));
      _presencePingTimer = Timer.periodic(const Duration(seconds: 60), (_) {
        try {
          channel.sink.add(json.encode({'action': 'ping'}));
        } catch (_) {}
      });
      _presenceSub?.cancel();
      _presenceSub = channel.stream.listen(
        (message) {
          final data = json.decode(message);
          if (data['type'] == 'initial_presence') {
            onlineUsers.clear();
            final users = data['data']['online_users'] as List;
            for (var u in users) {
              onlineUsers[u as int] = true;
            }
            if (onPresenceUpdated != null) onPresenceUpdated!(onlineUsers);
          } else if (data['type'] == 'user_status_changed') {
            final userId = data['data']['user_id'] as int;
            final status = data['data']['status'] as String;
            onlineUsers[userId] = status == 'online';
            if (onPresenceUpdated != null) onPresenceUpdated!(onlineUsers);
          }
        },
        onError: (e) => print('Presence WS error: $e'),
        onDone: () {
          _presencePingTimer?.cancel();
          if (_shouldReconnectPresence) {
            Future.delayed(const Duration(seconds: 5), () {
              if (_shouldReconnectPresence) connectPresenceWebSocket();
            });
          }
        },
      );
    } catch (e) {
      print('Presence WS connection error: $e');
    }
  }

  void disconnectPresenceWebSocket() {
    _shouldReconnectPresence = false;
    _presencePingTimer?.cancel();
    _presenceSub?.cancel();
    _presenceSub = null;
    _presenceChannel?.sink.close();
    _presenceChannel = null;
  }

  WebSocketChannel? _notificationChannel;
  Timer? _notificationPingTimer;
  bool _shouldReconnectNotifications = false;
  Function(Map<String, dynamic>)? onNotificationReceived;

  void connectNotificationWebSocket() async {
    _shouldReconnectNotifications = true;
    final token = await _getToken();
    if (token == null) return;
    try {
      _notificationPingTimer?.cancel();
      await _notificationChannel?.sink.close();
      final uri = Uri.parse('$wsUrl/ws/messaging/notifications/');
      final channel = WebSocketChannel.connect(uri);
      _notificationChannel = channel;
      await channel.ready;
      channel.sink.add(json.encode({'type': 'auth', 'action': 'auth', 'token': token}));
      _notificationPingTimer = Timer.periodic(const Duration(seconds: 60), (_) {
        try {
          channel.sink.add(json.encode({'action': 'ping'}));
        } catch (_) {}
      });
      _notificationSub?.cancel();
      _notificationSub = channel.stream.listen(
        (message) {
          final data = json.decode(message);
          if (data['type'] == 'new_message_notification' || data['type'] == 'conversation_updated') {
            onNotificationReceived?.call(data);
          }
        },
        onError: (e) => print('Notification WS error: $e'),
        onDone: () {
          _notificationPingTimer?.cancel();
          if (_shouldReconnectNotifications) {
            Future.delayed(const Duration(seconds: 5), () {
              if (_shouldReconnectNotifications) connectNotificationWebSocket();
            });
          }
        },
      );
    } catch (e) {
      print('Notification WS error: $e');
    }
  }

  void disconnectNotificationWebSocket() {
    _shouldReconnectNotifications = false;
    _notificationPingTimer?.cancel();
    _notificationSub?.cancel();
    _notificationSub = null;
    _notificationChannel?.sink.close();
    _notificationChannel = null;
  }

  Future<Map<String, dynamic>?> editMessage(
    String conversationId,
    String messageId,
    String content,
  ) async {
    try {
      final headers = await _getHeaders();
      final response = await http.patch(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/messages/$messageId/'),
        headers: headers,
        body: json.encode({'content': content}),
      );
      if (response.statusCode == 200) {
        return json.decode(response.body) as Map<String, dynamic>;
      }
      return null;
    } catch (e) {
      print('Error editing message: $e');
      return null;
    }
  }

  Future<Map<String, dynamic>?> updateGroupInfo(
    String conversationId, {
    required String name,
    String? description,
  }) async {
    try {
      final headers = await _getHeaders();
      final response = await http.patch(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/'),
        headers: headers,
        body: json.encode({
          'name': name,
          if (description != null) 'description': description,
        }),
      );
      if (response.statusCode == 200) {
        return json.decode(response.body) as Map<String, dynamic>;
      }
      return null;
    } catch (e) {
      print('Error updating group: $e');
      return null;
    }
  }

  Future<Map<String, dynamic>?> addGroupParticipant(String conversationId, int userId) async {
    try {
      final headers = await _getHeaders();
      final response = await http.post(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/add-participant/'),
        headers: headers,
        body: json.encode({'user_id': userId}),
      );
      if (response.statusCode == 200) {
        return json.decode(response.body) as Map<String, dynamic>;
      }
      return null;
    } catch (e) {
      print('Error adding participant: $e');
      return null;
    }
  }

  Future<Map<String, dynamic>?> removeGroupParticipant(String conversationId, int userId) async {
    try {
      final headers = await _getHeaders();
      final response = await http.post(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/remove-participant/'),
        headers: headers,
        body: json.encode({'user_id': userId}),
      );
      if (response.statusCode == 200) {
        return json.decode(response.body) as Map<String, dynamic>;
      }
      return null;
    } catch (e) {
      print('Error removing participant: $e');
      return null;
    }
  }

  Future<Map<String, dynamic>?> transferGroupAdmin(String conversationId, int userId) async {
    try {
      final headers = await _getHeaders();
      final response = await http.post(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/transfer-admin/'),
        headers: headers,
        body: json.encode({'user_id': userId}),
      );
      if (response.statusCode == 200) {
        return json.decode(response.body) as Map<String, dynamic>;
      }
      return null;
    } catch (e) {
      print('Error transferring admin: $e');
      return null;
    }
  }

  Future<String?> downloadAttachmentToTemp(String attachmentId, String fileName) async {
    try {
      final headers = await _getHeaders();
      final response = await http.get(
        Uri.parse('$baseUrl/messaging/attachments/$attachmentId/download/'),
        headers: headers,
      );
      if (response.statusCode != 200) return null;
      final contentType = response.headers['content-type'] ?? '';
      if (contentType.contains('application/json')) {
        final data = json.decode(response.body);
        return data['url']?.toString();
      }
      final safeName = fileName.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
      final file = File('${Directory.systemTemp.path}/$attachmentId\_$safeName');
      await file.writeAsBytes(response.bodyBytes);
      return file.path;
    } catch (e) {
      print('Error downloading attachment: $e');
      return null;
    }
  }

  // Mark message as read via HTTP (fallback)
  Future<void> markMessageAsReadHttp(String conversationId, String messageId) async {
    try {
      final headers = await _getHeaders();
      await http.post(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/messages/$messageId/read/'),
        headers: headers,
      );
    } catch (e) {
      print('Error marking message as read: $e');
    }
  }

  // Get conversation details
  Future<Map<String, dynamic>?> getConversation(String conversationId) async {
    try {
      final headers = await _getHeaders();
      final response = await http.get(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/'),
        headers: headers,
      );
      if (response.statusCode == 200) {
        return json.decode(response.body);
      }
      return null;
    } catch (e) {
      print('Error fetching conversation: $e');
      return null;
    }
  }

  // Delete message
  Future<bool> deleteMessage(String messageId) async {
    try {
      final headers = await _getHeaders();
      // Look up conversation ID from cached messages if possible
      String? convId = _currentConversationId;
      if (convId == null) return false;
      
      final response = await http.delete(
        Uri.parse('$baseUrl/messaging/conversations/$convId/messages/$messageId/'),
        headers: headers,
      );
      return response.statusCode == 204;
    } catch (e) {
      print('Error deleting message: $e');
      return false;
    }
  }

  // Pin message
  Future<bool> pinMessage(String conversationId, String messageId) async {
    try {
      final headers = await _getHeaders();
      final response = await http.post(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/pin-message/'),
        headers: headers,
        body: json.encode({'message_id': messageId}),
      );
      return response.statusCode == 200;
    } catch (e) {
      print('Error pinning message: $e');
      return false;
    }
  }

  // React to message
  Future<bool> reactToMessage(String conversationId, String messageId, String emoji) async {
    try {
      final headers = await _getHeaders();
      final response = await http.post(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/messages/$messageId/react/'),
        headers: headers,
        body: json.encode({'emoji': emoji}),
      );
      return response.statusCode == 200 || response.statusCode == 201;
    } catch (e) {
      print('Error reacting to message: $e');
      return false;
    }
  }

  // Remove reaction from message
  Future<bool> removeReaction(String conversationId, String messageId, String emoji) async {
    try {
      final headers = await _getHeaders();
      final response = await http.delete(
        Uri.parse('$baseUrl/messaging/conversations/$conversationId/messages/$messageId/react/'),
        headers: headers,
        body: json.encode({'emoji': emoji}),
      );
      return response.statusCode == 200;
    } catch (e) {
      print('Error removing reaction: $e');
      return false;
    }
  }

  // Forward message
  Future<bool> forwardMessage(String originalConversationId, String messageId, String targetConversationId) async {
    try {
      final headers = await _getHeaders();
      final response = await http.post(
        Uri.parse('$baseUrl/messaging/conversations/$originalConversationId/messages/$messageId/forward/'),
        headers: headers,
        body: json.encode({'target_conversation_id': targetConversationId}),
      );
      return response.statusCode == 201;
    } catch (e) {
      print('Error forwarding message: $e');
      return false;
    }
  }
}
