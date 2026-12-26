import { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from './AuthContext';
import api, { BASE_URL, WS_BASE_URL } from '../api/axios';
import { useMessageNotifications } from './MessageNotificationContext';

const MessagingContext = createContext();

export const useMessaging = () => {
  const context = useContext(MessagingContext);
  if (!context) {
    throw new Error('useMessaging must be used within MessagingProvider');
  }
  return context;
};

export const MessagingProvider = ({ children }) => {
  const { user } = useAuth();
  const [conversations, setConversations] = useState([]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [typingUsers, setTypingUsers] = useState({});
  const [onlineUsers, setOnlineUsers] = useState({}); // Track online status: { userId: true/false }
  
  // Reconnect keys to force useEffect to re-run on WebSocket close
  const [notificationReconnectKey, setNotificationReconnectKey] = useState(0);
  const [presenceReconnectKey, setPresenceReconnectKey] = useState(0);
  
  const wsRef = useRef(null);
  const userNotificationWsRef = useRef(null);
  const presenceWsRef = useRef(null); // Presence tracking WebSocket
  const reconnectTimeoutRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  // Holds the pending conversation ID to open (from URL param) — readable inside callbacks
  const pendingConversationIdRef = useRef(null);
  // Stable ref to selectConversation so fetchConversations can call it without circular deps
  const selectConversationRef = useRef(null);

  // Stable ref for activeConversation — lets the notification WS onmessage
  // read the current value without being a dep (avoids reconnect on every conversation switch)
  const activeConversationRef = useRef(null);

  // Global message notification bridge → feeds the top-right bell
  const { pushMessageNotification } = useMessageNotifications();

  const API_BASE = `/api`;
  const WS_BASE = WS_BASE_URL;

  // Fetch conversations
  const fetchConversations = useCallback(async () => {
    if (!user) return;

    try {
      const response = await api.get(`${API_BASE}/messaging/conversations/`);
      // Backend returns paginated response: { count, results: [...] }
      const data = response.data;
      const convList = Array.isArray(data) ? data : (data.results || []);
      setConversations(convList);

      // ── Auto-select conversation from notification bell deep-link ──
      // Done here (not in an effect) so it fires the instant data is available.
      const pendingId = pendingConversationIdRef.current;
      if (pendingId && selectConversationRef.current) {
        const target = convList.find((c) => c.id === pendingId || c.id === Number(pendingId));
        if (target) {
          pendingConversationIdRef.current = null; // Clear it so we don't re-trigger
          selectConversationRef.current(target);
        }
      }
    } catch (error) {
      console.error('Failed to fetch conversations:', error);
    }
  }, [user, API_BASE]);

  // Fetch messages for a conversation
  const fetchMessages = useCallback(async (conversationId, offset = 0, limit = 50, searchQuery = '') => {
    if (!user) return;

    try {
      const qParam = searchQuery && searchQuery.trim() ? `&q=${encodeURIComponent(searchQuery.trim())}` : '';
      const response = await api.get(
        `${API_BASE}/messaging/conversations/${conversationId}/messages/?offset=${offset}&limit=${limit}${qParam}`
      );

      const incoming = [...(response.data.results || [])].reverse();
      if (offset === 0) {
        setMessages(incoming);
      } else {
        setMessages(prev => {
          const existingIds = new Set(prev.map(m => m.id));
          const uniqueOlder = incoming.filter(m => !existingIds.has(m.id));
          return [...uniqueOlder, ...prev];
        });
      }

      return response.data;
    } catch (error) {
      console.error('Failed to fetch messages:', error);
      return null;
    }
  }, [user, API_BASE]);

  // Edit a message
  const editMessage = useCallback(async (conversationId, messageId, content) => {
    if (!user || !conversationId || !messageId) return null;
    try {
      const response = await api.patch(
        `${API_BASE}/messaging/conversations/${conversationId}/messages/${messageId}/`,
        { content }
      );
      setMessages(prev => prev.map(m => (m.id === messageId ? response.data : m)));
      return response.data;
    } catch (error) {
      console.error('Failed to edit message:', error);
      return null;
    }
  }, [user, API_BASE]);

  // Update group name / description
  const updateGroupInfo = useCallback(async (conversationId, payload) => {
    if (!user || !conversationId) return null;
    try {
      const response = await api.patch(`${API_BASE}/messaging/conversations/${conversationId}/`, payload);
      setConversations(prev => prev.map(c => (c.id === conversationId ? { ...c, ...response.data } : c)));
      setActiveConversation(prev => (prev?.id === conversationId ? { ...prev, ...response.data } : prev));
      return response.data;
    } catch (error) {
      console.error('Failed to update group info:', error);
      throw error;
    }
  }, [user, API_BASE]);

  // Add participant to group
  const addGroupParticipant = useCallback(async (conversationId, userId) => {
    const response = await api.post(`${API_BASE}/messaging/conversations/${conversationId}/add-participant/`, { user_id: userId });
    setConversations(prev => prev.map(c => (c.id === conversationId ? { ...c, ...response.data } : c)));
    setActiveConversation(prev => (prev?.id === conversationId ? { ...prev, ...response.data } : prev));
    return response.data;
  }, [API_BASE]);

  // Remove participant from group
  const removeGroupParticipant = useCallback(async (conversationId, userId) => {
    const response = await api.post(`${API_BASE}/messaging/conversations/${conversationId}/remove-participant/`, { user_id: userId });
    setConversations(prev => prev.map(c => (c.id === conversationId ? { ...c, ...response.data } : c)));
    setActiveConversation(prev => (prev?.id === conversationId ? { ...prev, ...response.data } : prev));
    return response.data;
  }, [API_BASE]);

  // Transfer group admin
  const transferGroupAdmin = useCallback(async (conversationId, userId) => {
    const response = await api.post(`${API_BASE}/messaging/conversations/${conversationId}/transfer-admin/`, { user_id: userId });
    setConversations(prev => prev.map(c => (c.id === conversationId ? { ...c, ...response.data } : c)));
    setActiveConversation(prev => (prev?.id === conversationId ? { ...prev, ...response.data } : prev));
    return response.data;
  }, [API_BASE]);

  // Clear history for a conversation
  const clearHistory = useCallback(async (conversationId) => {
    if (!user || !conversationId) return false;
    try {
      await api.post(`${API_BASE}/messaging/conversations/${conversationId}/clear/`);
      // Clear messages in UI immediately
      setMessages([]);
      return true;
    } catch (error) {
      console.error('Failed to clear history:', error);
      return false;
    }
  }, [user, API_BASE]);

  // Leave a group conversation
  const leaveGroup = useCallback(async (conversationId) => {
    if (!user || !conversationId) return false;
    try {
      await api.delete(`${API_BASE}/messaging/conversations/${conversationId}/`);
      
      // Close websocket if it's for the conversation being left
      if (wsRef.current && wsRef.current.url && wsRef.current.url.includes(`/ws/messaging/${conversationId}/`)) {
        wsRef.current.close();
        wsRef.current = null;
      }

      // Update local state to reflect that the user is no longer a participant
      setConversations(prev => prev.map(conv => {
        if (conv.id === conversationId) {
          return {
            ...conv,
            participants: conv.participants.filter(p => p.id !== user.id),
            past_participants: [...(conv.past_participants || []), user]
          };
        }
        return conv;
      }));
      // If it's the active conversation, update it too
      setActiveConversation(prev => {
        if (prev?.id === conversationId) {
          return {
            ...prev,
            participants: prev.participants.filter(p => p.id !== user.id),
            past_participants: [...(prev.past_participants || []), user]
          };
        }
        return prev;
      });
      return true;
    } catch (error) {
      console.error('Failed to leave group:', error);
      return false;
    }
  }, [user, API_BASE]);

  // Connect to WebSocket
  const connectWebSocket = useCallback((conversationId) => {
    const token = localStorage.getItem('access_token');
    if (!token || !conversationId) return;

    // Close existing connection
    if (wsRef.current) {
      wsRef.current.close();
    }

    const wsUrl = `${WS_BASE}/ws/messaging/${conversationId}/`;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', action: 'auth', token }));
      console.log('WebSocket connected');
    };

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);

      switch (data.type) {
        case 'connection_established':
          console.log('Connection established:', data.message);
          break;

        case 'message_sent':
          // Confirmation that message was sent successfully with message ID
          console.log('Message sent confirmation:', data.data);

          // Add the message to state (only the sender gets this event)
          setMessages(prev => [...prev, data.data]);

          // Update conversation list
          setConversations(prev => {
            const updated = prev.map(conv =>
              conv.id === conversationId
                ? { ...conv, last_message: data.data, updated_at: new Date().toISOString() }
                : conv
            );
            return updated.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
          });

          // Handle file upload if pending
          if (window.pendingFileUpload) {
            const { file } = window.pendingFileUpload;
            if (data.data.id) {
              // Upload the file now that we have the message ID
              uploadFile(file, data.data.id).then((attachmentData) => {
                console.log('File uploaded successfully:', attachmentData);

                // Update the message with the attachment data
                if (attachmentData) {
                  setMessages(prev => prev.map(msg =>
                    msg.id === data.data.id
                      ? { ...msg, attachments: [...(msg.attachments || []), attachmentData] }
                      : msg
                  ));
                }

                window.pendingFileUpload = null;
              }).catch(error => {
                console.error('Failed to upload file:', error);
                window.pendingFileUpload = null;
              });
            }
          }
          break;

        case 'new_message':
          // Broadcast message from another user or REST-created message (e.g. Meet invite)
          if (data.data.sender?.id !== user?.id || data.data.message_type === 'meeting') {
            setMessages(prev => (prev.some(m => m.id === data.data.id) ? prev : [...prev, data.data]));

            // Update conversation list (move to top and update last message)
            setConversations(prev => {
              const updated = prev.map(conv =>
                conv.id === conversationId
                  ? { ...conv, last_message: data.data, updated_at: new Date().toISOString() }
                  : conv
              );
              return updated.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
            });
          }
          break;

        case 'message_updated':
          setMessages(prev => prev.map(msg => (msg.id === data.data.id ? data.data : msg)));
          setConversations(prev =>
            prev.map(conv =>
              conv.id === conversationId && conv.last_message?.id === data.data.id
                ? { ...conv, last_message: data.data }
                : conv
            )
          );
          break;

        case 'pinned_messages_updated':
          if (data.data.conversation_id === conversationId) {
            setActiveConversation(prev =>
              prev?.id === conversationId ? { ...prev, pinned_messages: data.data.pinned_messages } : prev
            );
            setConversations(prev =>
              prev.map(conv =>
                conv.id === conversationId ? { ...conv, pinned_messages: data.data.pinned_messages } : conv
              )
            );
          }
          break;

        case 'message_deleted':
          // Remove message from local state for all clients
          setMessages(prev => prev.filter(msg => msg.id !== data.data.message_id));
          
          // Refresh conversations to properly update the last_message and unread counts
          setTimeout(() => fetchConversations(), 0);
          break;

        case 'message_read': {
          const rawRead = data.data.read_by;
          const normalizedRead = rawRead?.user
            ? rawRead
            : { user: rawRead, read_at: data.data.read_at || new Date().toISOString() };
          const readerId = normalizedRead?.user?.id;
          setMessages(prev =>
            prev.map(msg => {
              if (msg.id !== data.data.message_id) return msg;
              const existing = msg.read_by || [];
              if (readerId && existing.some(r => (r?.user?.id ?? r?.id) === readerId)) {
                return msg;
              }
              return { ...msg, read_by: [...existing, normalizedRead] };
            })
          );
          break;
        }

        case 'user_typing':
          // Show typing indicator
          const { user: typingUser, is_typing } = data.data;
          setTypingUsers(prev => ({
            ...prev,
            [typingUser.id]: is_typing ? typingUser : null
          }));

          // Clear typing indicator after 3 seconds
          if (is_typing) {
            setTimeout(() => {
              setTypingUsers(prev => ({ ...prev, [typingUser.id]: null }));
            }, 3000);
          }
          break;

        case 'message_reaction':
          // Update message reactions in real-time
          setMessages(prev =>
            prev.map(msg =>
              msg.id === data.data.message_id
                ? { ...msg, reactions: data.data.reactions }
                : msg
            )
          );
          break;

        case 'error':
          console.error('WebSocket error:', data.message);
          break;

        default:
          console.log('Unknown message type:', data.type);
      }
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      console.log('WebSocket closed, attempting to reconnect...');

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      reconnectTimeoutRef.current = setTimeout(() => {
        if (activeConversationRef.current?.id === conversationId) {
          connectWebSocket(conversationId);
        }
      }, 3000);
    };

    wsRef.current = ws;
  }, [WS_BASE]);

  // Send message via WebSocket
  const sendMessage = useCallback((content, messageType = 'text', replyTo = null) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      console.error('WebSocket is not connected');
      return false;
    }

    wsRef.current.send(JSON.stringify({
      action: 'send_message',
      data: {
        content,
        message_type: messageType,
        reply_to: replyTo
      }
    }));
    return true;
  }, []);

  // Mark message as read
  const markAsRead = useCallback((messageId) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }

    wsRef.current.send(JSON.stringify({
      action: 'mark_read',
      data: {
        message_id: messageId
      }
    }));
  }, []);

  // Delete message
  const deleteMessage = useCallback(async (conversationId, messageId) => {
    try {
      await api.delete(`${API_BASE}/messaging/conversations/${conversationId}/messages/${messageId}/`);
      
      // Update local state instantly
      setMessages(prev => prev.filter(msg => msg.id !== messageId));
      
      // Send a WebSocket message so other clients know to remove it?
      // (Backend should ideally broadcast this, but for now we rely on local update)
      
      return true;
    } catch (error) {
      console.error('Failed to delete message:', error);
      return false;
    }
  }, [API_BASE]);

  // Send typing indicator
  const sendTypingIndicator = useCallback((isTyping) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }

    // Debounce typing indicator
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    wsRef.current.send(JSON.stringify({
      action: 'typing',
      data: {
        is_typing: isTyping
      }
    }));

    if (isTyping) {
      typingTimeoutRef.current = setTimeout(() => {
        wsRef.current.send(JSON.stringify({
          action: 'typing',
          data: { is_typing: false }
        }));
      }, 3000);
    }
  }, []);

  // Create new conversation
  const createConversation = useCallback(async (type, participantIds, name = '', description = '') => {
    if (!user) return;

    try {
      const response = await api.post(
        `${API_BASE}/messaging/conversations/`,
        {
          type,
          participant_ids: participantIds,
          name,
          description
        }
      );

      setConversations(prev => [response.data, ...prev]);
      return response.data;
    } catch (error) {
      console.error('Failed to create conversation:', error);
      return null;
    }
  }, [user, API_BASE]);

  // Search users
  const searchUsers = useCallback(async (query) => {
    if (!user) return [];

    try {
      const response = await api.get(
        `${API_BASE}/messaging/users/search/?q=${encodeURIComponent(query)}`
      );
      // Backend returns paginated response: { count, results: [...] }
      const data = response.data;
      return Array.isArray(data) ? data : (data.results || []);
    } catch (error) {
      console.error('Failed to search users:', error);
      return [];
    }
  }, [user, API_BASE]);

  // Upload file
  const uploadFile = useCallback(async (file, messageId) => {
    if (!user) return null;

    // Images use a short-lived direct-to-storage upload so the file bytes do
    // not make a second trip through the Railway API. The original file is
    // preserved; the existing multipart path remains the fallback.
    if (file.type?.startsWith('image/')) {
      try {
        const ticket = await api.post(`${API_BASE}/messaging/upload-url/`, {
          message_id: messageId,
          file_name: file.name,
          file_type: file.type,
          file_size: file.size,
        });
        if (ticket.data?.direct_upload) {
          const put = await fetch(ticket.data.url, {
            method: 'PUT',
            headers: { 'Content-Type': file.type },
            body: file,
          });
          if (!put.ok) throw new Error(`Storage upload failed (${put.status})`);
          const finalized = await api.post(`${API_BASE}/messaging/upload-finalize/`, {
            message_id: messageId,
            object_key: ticket.data.key,
            file_name: file.name,
            file_type: file.type,
            file_size: file.size,
          });
          return finalized.data;
        }
      } catch (error) {
        console.warn('Direct image upload unavailable; using API fallback:', error);
      }
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('message_id', messageId);

    try {
      const response = await api.post(
        `${API_BASE}/messaging/upload/`,
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );
      return response.data;
    } catch (error) {
      console.error('Failed to upload file:', error);
      return null;
    }
  }, [user, API_BASE]);

  // Select conversation and connect WebSocket
  const selectConversation = useCallback((conversation) => {
    setActiveConversation(conversation);
    setMessages([]);

    if (conversation) {
      fetchMessages(conversation.id);
      connectWebSocket(conversation.id);
      
      // Clear unread count locally when selecting
      setConversations(prev => prev.map(conv => 
        conv.id === conversation.id ? { ...conv, unread_count: 0 } : conv
      ));
    }
  }, [fetchMessages, connectWebSocket]);

  // Keep activeConversationRef and selectConversationRef current every render
  activeConversationRef.current = activeConversation;
  selectConversationRef.current = selectConversation;

  // Update message reactions (for optimistic updates)
  const updateMessageReactions = useCallback((messageId, reactions) => {
    setMessages(prev =>
      prev.map(msg =>
        msg.id === messageId
          ? { ...msg, reactions }
          : msg
      )
    );
  }, []);

  // Pin / unpin a message in the active conversation (max 3)
  const pinMessage = useCallback(async (conversationId, messageId) => {
    try {
      const response = await api.post(
        `${API_BASE}/messaging/conversations/${conversationId}/pin-message/`,
        { message_id: messageId }
      );
      const { pinned_messages } = response.data;
      // Update the conversation in state with the new pinned list
      setActiveConversation(prev =>
        prev && prev.id === conversationId
          ? { ...prev, pinned_messages }
          : prev
      );
      setConversations(prev =>
        prev.map(conv =>
          conv.id === conversationId
            ? { ...conv, pinned_messages }
            : conv
        )
      );
      return response.data;
    } catch (error) {
      console.error('Failed to pin message:', error);
      // Surface error message to caller
      const msg = error?.response?.data?.error || 'Failed to pin message';
      throw new Error(msg);
    }
  }, [API_BASE]);

  // Connect to user notification WebSocket for real-time updates across all conversations
  useEffect(() => {
    if (!user) return;

    const token = localStorage.getItem('access_token');
    if (!token) return;

    const wsUrl = `${WS_BASE}/ws/messaging/notifications/`;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', action: 'auth', token }));
      console.log('User notification WebSocket connected');
    };

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);

      switch (data.type) {
        case 'connection_established':
          console.log('User notifications:', data.message);
          break;

        case 'new_message_notification':
          // Update conversation list sidebar only (message list is handled by the main WS).
          // Do NOT add the message to messages[] here : the conversation WebSocket handles that
          // via 'message_sent' (sender) and 'new_message' (others). Adding here causes duplicates.
          const { conversation_id, message } = data.data;

          // ── Push to global bell if message is from someone else ──
          if (message.sender?.id !== user?.id) {
            pushMessageNotification({
              id: `msg-${message.id}`,
              conversation_id,
              sender_name: `${message.sender?.first_name || ''} ${message.sender?.last_name || ''}`.trim() || message.sender?.email || 'Someone',
              preview: message.content
                ? message.content.length > 60
                  ? message.content.slice(0, 60) + '…'
                  : message.content
                : '📎 Attachment',
              created_at: message.created_at,
              is_read: false,
            });
          }

          setConversations(prev => {
            const conversationExists = prev.some(c => c.id === conversation_id);

            // If conversation is brand-new (first message from a stranger), fetch full list
            if (!conversationExists) {
              setTimeout(() => fetchConversations(), 0);
              return prev; // leave state unchanged : fetchConversations will update it
            }

            const updated = prev.map(conv =>
              conv.id === conversation_id
                ? {
                    ...conv,
                    last_message: {
                      id: message.id,
                      sender: message.sender,
                      content: message.content,
                      message_type: message.message_type,
                      created_at: message.created_at
                    },
                    updated_at: message.created_at,
                    unread_count: (conv.id !== activeConversationRef.current?.id && message.sender?.id !== user?.id)
                      ? (conv.unread_count || 0) + 1
                      : conv.unread_count
                  }
                : conv
            );
            return updated.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
          });
          break;

        case 'pong':
          // Keep-alive response
          break;

        default:
          console.log('Unknown notification type:', data.type);
      }
    };

    ws.onerror = (error) => {
      console.error('User notification WebSocket error:', error);
    };

    ws.onclose = () => {
      console.log('User notification WebSocket closed, attempting to reconnect...');
      // Increment key to trigger effect re-run after 5 seconds
      setTimeout(() => {
        if (user) setNotificationReconnectKey(prev => prev + 1);
      }, 5000);
    };

    // Keep connection alive with ping every 30 seconds
    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ action: 'ping' }));
      }
    }, 30000);

    userNotificationWsRef.current = ws;

    return () => {
      clearInterval(pingInterval);
      // Handle both OPEN and CONNECTING states (the latter occurs in React StrictMode
      // which double-invokes effects; closing a CONNECTING socket causes a browser warning).
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      } else if (ws.readyState === WebSocket.CONNECTING) {
        ws.onopen = () => ws.close(); // defer close until it actually opens
      }
    };
  }, [user, WS_BASE, notificationReconnectKey]); 

  // Connect to presence WebSocket for real-time online/offline status
  useEffect(() => {
    if (!user) return;

    const token = localStorage.getItem('access_token');
    if (!token) return;

    const wsUrl = `${WS_BASE}/ws/presence/`;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', action: 'auth', token }));
      console.log('Presence WebSocket connected');
    };

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);

      switch (data.type) {
        case 'connection_established':
          console.log('Presence tracking:', data.message);
          break;

        case 'initial_presence':
          // Set initial online users when connecting
          const { online_users } = data.data;
          console.log('Initial online users:', online_users);
          const initialOnlineUsers = {};
          online_users.forEach(userId => {
            initialOnlineUsers[userId] = true;
          });
          setOnlineUsers(initialOnlineUsers);
          console.log('Set initial onlineUsers:', initialOnlineUsers);
          break;

        case 'user_status_changed':
          // Update online status for the user
          const { user_id, status } = data.data;
          console.log('User status changed:', { user_id, status });
          setOnlineUsers(prev => {
            const updated = {
              ...prev,
              [user_id]: status === 'online'
            };
            console.log('Updated onlineUsers:', updated);
            return updated;
          });
          break;

        case 'pong':
          // Keep-alive response
          break;

        default:
          console.log('Unknown presence message type:', data.type);
      }
    };

    ws.onerror = (error) => {
      console.error('Presence WebSocket error:', error);
    };

    ws.onclose = () => {
      console.log('Presence WebSocket closed, attempting to reconnect...');
      // Increment key to trigger effect re-run after 5 seconds
      setTimeout(() => {
        if (user) setPresenceReconnectKey(prev => prev + 1);
      }, 5000);
    };

    // Keep connection alive with ping every 30 seconds
    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ action: 'ping' }));
      }
    }, 30000);

    presenceWsRef.current = ws;

    return () => {
      clearInterval(pingInterval);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      } else if (ws.readyState === WebSocket.CONNECTING) {
        ws.onopen = () => ws.close();
      }
    };
  }, [user, WS_BASE, presenceReconnectKey]);

  // Load initial conversations
  useEffect(() => {
    if (user) {
      fetchConversations();
    }
  }, [user, fetchConversations]);


  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
      if (userNotificationWsRef.current) {
        userNotificationWsRef.current.close();
      }
      if (presenceWsRef.current) {
        presenceWsRef.current.close();
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
    };
  }, []);

  const setPendingConversationId = useCallback((id) => {
    if (id) {
      if (activeConversationRef.current?.id !== id && activeConversationRef.current?.id !== Number(id)) {
        pendingConversationIdRef.current = id;
        if (conversations.length > 0) {
          const target = conversations.find((c) => c.id === id || c.id === Number(id));
          if (target && selectConversationRef.current) {
            pendingConversationIdRef.current = null;
            selectConversationRef.current(target);
          }
        }
      }
    }
  }, [conversations]);

  const value = useMemo(() => ({
    conversations,
    activeConversation,
    messages,
    loading,
    typingUsers,
    onlineUsers,
    fetchConversations,
    fetchMessages,
    sendMessage,
    markAsRead,
    sendTypingIndicator,
    createConversation,
    searchUsers,
    uploadFile,
    selectConversation,
    setActiveConversation,
    updateMessageReactions,
    pinMessage,
    deleteMessage,
    editMessage,
    updateGroupInfo,
    addGroupParticipant,
    removeGroupParticipant,
    transferGroupAdmin,
    clearHistory,
    leaveGroup,
    setPendingConversationId,
  }), [
    conversations,
    activeConversation,
    messages,
    loading,
    typingUsers,
    onlineUsers,
    fetchConversations,
    fetchMessages,
    sendMessage,
    markAsRead,
    sendTypingIndicator,
    createConversation,
    searchUsers,
    uploadFile,
    selectConversation,
    setActiveConversation,
    updateMessageReactions,
    pinMessage,
    deleteMessage,
    editMessage,
    updateGroupInfo,
    addGroupParticipant,
    removeGroupParticipant,
    transferGroupAdmin,
    clearHistory,
    leaveGroup,
    setPendingConversationId,
  ]);

  return (
    <MessagingContext.Provider value={value}>
      {children}
    </MessagingContext.Provider>
  );
  // Updated: 2026-09-08
};
