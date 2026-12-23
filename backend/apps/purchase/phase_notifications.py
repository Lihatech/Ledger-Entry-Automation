"""In-app phase alerts; never send email or external messages."""
import logging
from collections import defaultdict

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.contrib.auth import get_user_model
from django.db import close_old_connections, transaction
from django.utils import timezone

from .models import POPhaseTimingNotice, PurchaseOrderItem
from .phase_timing import phase_timing

logger = logging.getLogger(__name__)


def _broadcast(notification):
    try:
        layer = get_channel_layer()
        if layer:
            async_to_sync(layer.group_send)(f'user_notifications_{notification.recipient_id}', {
                'type': 'task_assigned_notification', 'data': {
                    'id': notification.pk, 'title': notification.title, 'message': notification.message,
                    'action_type': notification.action_type, 'action_url': notification.action_url,
                    'is_read': False, 'created_at': notification.created_at.isoformat()}})
    except Exception:
        logger.exception('Could not broadcast phase timing notice')


def _notify(key, user, title, message):
    from apps.document_control.models import DCRNotification
    with transaction.atomic():
        _, created = POPhaseTimingNotice.objects.get_or_create(key=key, defaults={'recipient': user})
        if not created:
            return False
        notice = DCRNotification.objects.create(recipient=user, title=title, message=message,
            action_type=DCRNotification.ActionType.GENERAL, action_url='/ppc')
        transaction.on_commit(lambda: _broadcast(notice))
    return True


def check_phase_notifications(now=None):
    now = timezone.localtime(now or timezone.now())
    today = now.date()
    users = list(get_user_model().objects.filter(is_active=True))
    # Match exact usernames or full names. Ambiguous names are never guessed.
    matches = defaultdict(dict)
    for user in users:
        for name in (user.username, user.get_full_name()):
            if name.strip():
                matches[name.strip().casefold()][user.pk] = user
    overdue = defaultdict(list)
    recipients = {}
    sent = 0
    items = PurchaseOrderItem.objects.filter(current_phase__is_terminal=False).select_related('current_phase').prefetch_related('phase_routes')
    for item in items:
        candidates = matches.get(item.responsible_person.strip().casefold(), {})
        if len(candidates) != 1:
            continue
        user = next(iter(candidates.values()))
        timing = phase_timing(item, today)
        status = timing['status']
        if status == 'overdue':
            overdue[user.pk].append(item)
            recipients[user.pk] = user
        elif status in ('warning', 'today'):
            episode = f'{item.pk}:{item.current_phase_id}:{item.phase_entered_at.isoformat()}'
            key = f'phase:{episode}:{user.pk}:{status}'
            description = f"{round(timing['time_used_percent'])}% of allocated time used" if status == 'warning' else 'due today'
            message = f"PO {item.po_number}: {item.current_phase.name} is {description}. Quantity complete: {timing['completion_percent']}%. Deadline: {item.phase_deadline}."
            sent += int(_notify(key, user, f'Phase {"time warning" if status == "warning" else "due today"}: {item.po_number}', message))
    # One daily summary per owner after 09:00 local time, not one notice per late PO.
    if now.hour >= 9:
        for user_id, orders in overdue.items():
            lines = [f'{item.po_number} / {item.current_phase.name}: {(today - item.phase_deadline).days}d overdue' for item in orders]
            sent += int(_notify(f'phase-overdue:{user_id}:{today}', recipients[user_id],
                f'{len(orders)} overdue phase commitments', '; '.join(lines)))
    return sent


def run_phase_notification_check():
    close_old_connections()
    try:
        check_phase_notifications()
    except Exception:
        logger.exception('Phase notification check failed')
    finally:
        close_old_connections()
