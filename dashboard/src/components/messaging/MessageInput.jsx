import { useState, useRef, useEffect, lazy, Suspense } from 'react';
import { useMessaging } from '../../context/MessagingContext';
import { Paperclip, Send, Smile, X } from 'lucide-react';
const EmojiPicker = lazy(() => import('emoji-picker-react'));
import './MessageInput.css';

export default function MessageInput({ replyingTo, onCancelReply }) {
  const { sendMessage, sendTypingIndicator, activeConversation, uploadFile } = useMessaging();
  const [message, setMessage] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState(null);
  const [fileError, setFileError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const fileInputRef = useRef(null);
  const emojiPickerRef = useRef(null);
  const textareaRef = useRef(null);
  const lastTypingSentRef = useRef(0);

  // Close emoji picker when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(event.target)) {
        setShowEmojiPicker(false);
      }
    };

    if (showEmojiPicker) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showEmojiPicker]);

  useEffect(() => {
    if (!selectedFile || !selectedFile.type.startsWith('image/')) {
      setImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  const handleInputChange = (e) => {
    const value = e.target.value;
    setMessage(value);

    const now = Date.now();
    if (value.length > 0) {
      if (!isTyping || now - lastTypingSentRef.current > 2000) {
        setIsTyping(true);
        lastTypingSentRef.current = now;
        sendTypingIndicator(true);
      }
    } else if (isTyping) {
      setIsTyping(false);
      lastTypingSentRef.current = 0;
      sendTypingIndicator(false);
    }
  };

  const handleEmojiClick = (emojiData) => {
    const cursorPosition = textareaRef.current?.selectionStart || message.length;
    const textBeforeCursor = message.slice(0, cursorPosition);
    const textAfterCursor = message.slice(cursorPosition);

    const newMessage = textBeforeCursor + emojiData.emoji + textAfterCursor;
    setMessage(newMessage);

    // Focus back on textarea and set cursor position after emoji
    setTimeout(() => {
      textareaRef.current?.focus();
      const newCursorPosition = cursorPosition + emojiData.emoji.length;
      textareaRef.current?.setSelectionRange(newCursorPosition, newCursorPosition);
    }, 0);

    setShowEmojiPicker(false);
  };

  const toggleEmojiPicker = () => {
    setShowEmojiPicker(prev => !prev);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if ((!message.trim() && !selectedFile) || !activeConversation) return;

    setUploading(true);

    try {
      // If there's a file, prepare it for upload after message is sent
      if (selectedFile) {
        window.pendingFileUpload = {
          file: selectedFile
        };

        const textContent = message.trim() || selectedFile.name;
        const messageType = selectedFile.type.startsWith('image/') ? 'image' : 'file';
        const ok = sendMessage(textContent, messageType, replyingTo?.id);
        if (ok === false) {
          window.pendingFileUpload = null;
          setFileError('Connection lost. Please wait a moment and try again.');
          setUploading(false);
          return;
        }

        setSelectedFile(null);
        setMessage('');
      } else {
        const ok = sendMessage(message.trim(), 'text', replyingTo?.id);
        if (ok === false) {
          setFileError('Connection lost. Please wait a moment and try again.');
          setUploading(false);
          return;
        }
        setMessage('');
      }

      // Clear reply state after sending
      if (replyingTo && onCancelReply) {
        onCancelReply();
      }

      setIsTyping(false);
      sendTypingIndicator(false);
    } catch (error) {
      console.error('Failed to send message:', error);
      window.pendingFileUpload = null;
    } finally {
      setUploading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const handleFileClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e) => {
    setFileError('');
    const file = e.target.files?.[0];
    if (file) {
      // Validate file size (10MB for images, 5MB for documents)
      const maxSize = file.type.startsWith('image/') ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
      if (file.size > maxSize) {
        setFileError(`File too large. Maximum size is ${maxSize / (1024 * 1024)}MB.`);
        e.target.value = '';
        return;
      }
      setSelectedFile(file);
    }
    e.target.value = '';
  };

  const handleRemoveFile = () => {
    setSelectedFile(null);
    setFileError('');
  };

  return (
    <form className="message-input" onSubmit={handleSubmit}>
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        style={{ display: 'none' }}
        accept="image/*,.pdf,.doc,.docx,.txt,.csv,.xls,.xlsx,.ppt,.pptx"
      />

      {replyingTo && (
        <div className="replying-to-preview">
          <div className="reply-info">
            <div className="reply-header">Replying to {replyingTo.sender.first_name}</div>
            <div className="reply-content">{replyingTo.content}</div>
          </div>
          <button
            type="button"
            className="remove-reply-button"
            onClick={onCancelReply}
            title="Cancel reply"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {fileError && (
        <div style={{ color: '#ef4444', fontSize: '0.78rem', padding: '4px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{fileError}</span>
          <button type="button" onClick={() => setFileError('')} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {selectedFile && (
        <div className="selected-file-preview">
          <div className="file-info">
            {imagePreviewUrl ? (
              <img src={imagePreviewUrl} alt={selectedFile.name} style={{ width: 36, height: 36, objectFit: 'cover', borderRadius: 6 }} />
            ) : (
              <Paperclip size={16} />
            )}
            <span className="file-name">{selectedFile.name}</span>
            <span className="file-size">
              ({(selectedFile.size / 1024).toFixed(1)} KB)
            </span>
          </div>
          <button
            type="button"
            className="remove-file-button"
            onClick={handleRemoveFile}
            title="Remove file"
          >
            <X size={16} />
          </button>
        </div>
      )}

      <div className="input-row">
        <button
          type="button"
          className="input-action-button"
          onClick={handleFileClick}
          title="Attach file"
          disabled={uploading}
        >
          <Paperclip size={20} />
        </button>

        <textarea
          ref={textareaRef}
          value={message}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          placeholder="Type a message..."
          rows={1}
          className="message-textarea"
          disabled={uploading}
        />

        <div style={{ position: 'relative' }}>
          <button
            type="button"
            className="input-action-button"
            onClick={toggleEmojiPicker}
            title="Add emoji"
            disabled={uploading}
          >
            <Smile size={20} />
          </button>

          {showEmojiPicker && (
            <div ref={emojiPickerRef} style={{ position: 'absolute', bottom: '50px', right: '0', zIndex: 1000 }}>
              <Suspense fallback={null}>
                <EmojiPicker
                  onEmojiClick={handleEmojiClick}
                  width={350}
                  height={450}
                  searchDisabled={false}
                  skinTonesDisabled={false}
                  previewConfig={{ showPreview: false }}
                />
              </Suspense>
            </div>
          )}
        </div>

        <button
          type="submit"
          className="send-button"
          disabled={(!message.trim() && !selectedFile) || uploading}
          title="Send message"
        >
          {uploading ? '...' : <Send size={20} />}
        </button>
      </div>
    </form>
  );
}
