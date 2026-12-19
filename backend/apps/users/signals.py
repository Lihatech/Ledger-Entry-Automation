"""Signal handlers that dispatch FCM push notifications for alerts and chat messages."""

from django.db.models.signals import post_save
from django.dispatch import receiver

from .push_notifications import send_push_async


@receiver(post_save, sender='document_control.DCRNotification')
def push_on_dcr_notification(sender, instance, created, **kwargs):
    if not created or not instance.recipient_id:
        return
    send_push_async(
        user_ids=[instance.recipient_id],
        title=instance.title,
        body=instance.message,
        data={
            'type': 'notification',
            'notification_id': instance.id,
            'action_type': instance.action_type,
            'action_url': instance.action_url or '',
        },
    )


@receiver(post_save, sender='messaging.Message')
def push_on_chat_message(sender, instance, created, **kwargs):
    if not created or instance.is_deleted:
        return
    conversation = instance.conversation
    recipient_ids = list(
        conversation.participants.exclude(id=instance.sender_id).values_list('id', flat=True)
    )
    if not recipient_ids:
        return

    sender_user = instance.sender
    sender_name = (
        sender_user.get_full_name().strip()
        or getattr(sender_user, 'username', '')
        or 'New Message'
    )
    body = (instance.content or '').strip()
    if not body:
        msg_type = getattr(instance, 'message_type', 'text')
        if msg_type == 'voice':
            body = 'Sent a voice message'
        elif msg_type == 'image':
            body = 'Sent an image'
        else:
            body = 'Sent an attachment'

    send_push_async(
        user_ids=recipient_ids,
        title=sender_name,
        body=body,
        data={
            'type': 'message',
            'conversation_id': str(instance.conversation_id),
            'message_id': str(instance.id),
        },
    )
