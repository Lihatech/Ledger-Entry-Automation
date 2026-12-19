"""Firebase Cloud Messaging (FCM) push notification helper."""

import json
import logging
import os
import threading

logger = logging.getLogger(__name__)

_firebase_app = None
_firebase_init_lock = threading.Lock()


def _get_firebase_app():
    global _firebase_app
    if _firebase_app is not None:
        return _firebase_app

    raw = (os.environ.get('FIREBASE_SERVICE_ACCOUNT_JSON') or '').strip()
    if not raw:
        return None

    with _firebase_init_lock:
        if _firebase_app is not None:
            return _firebase_app
        try:
            import firebase_admin
            from firebase_admin import credentials

            if firebase_admin._apps:
                _firebase_app = firebase_admin.get_app()
                return _firebase_app

            if raw.startswith('{'):
                cred = credentials.Certificate(json.loads(raw))
            elif os.path.exists(raw):
                cred = credentials.Certificate(raw)
            else:
                logger.warning('FIREBASE_SERVICE_ACCOUNT_JSON is neither valid JSON nor an existing file path.')
                return None

            _firebase_app = firebase_admin.initialize_app(cred)
            return _firebase_app
        except Exception as exc:
            logger.exception('Failed to initialize Firebase Admin SDK: %s', exc)
            return None


def send_push_to_users(user_ids, title, body, data=None):
    """Send an FCM push notification to all registered devices for the given user IDs."""
    if not user_ids:
        return

    app = _get_firebase_app()
    if app is None:
        return

    from firebase_admin import messaging
    from .models import DeviceToken

    tokens = list(
        DeviceToken.objects.filter(user_id__in=list(user_ids)).values_list('token', flat=True)
    )
    if not tokens:
        return

    payload_data = {str(k): str(v) for k, v in (data or {}).items() if v is not None}
    title_str = str(title or 'Ledger Entry Automation')[:120]
    body_str = str(body or '')[:400]

    message = messaging.MulticastMessage(
        tokens=tokens,
        notification=messaging.Notification(
            title=title_str,
            body=body_str,
        ),
        data=payload_data,
        android=messaging.AndroidConfig(
            priority='high',
            notification=messaging.AndroidNotification(
                channel_id='ledger_alerts',
                sound='default',
            ),
        ),
    )

    try:
        response = messaging.send_each_for_multicast(message, app=app)
    except Exception as exc:
        logger.warning('FCM multicast send failed: %s', exc)
        return

    if response.failure_count:
        stale_tokens = []
        for idx, send_resp in enumerate(response.responses):
            if not send_resp.success:
                err_name = type(send_resp.exception).__name__
                err_msg = str(send_resp.exception)
                if 'Unregistered' in err_name or 'NotRegistered' in err_msg or 'InvalidArgument' in err_name:
                    stale_tokens.append(tokens[idx])
        if stale_tokens:
            DeviceToken.objects.filter(token__in=stale_tokens).delete()


def send_push_async(user_ids, title, body, data=None):
    """Dispatch FCM push notifications in a background daemon thread."""
    ids = [uid for uid in (user_ids or []) if uid]
    if not ids:
        return
    if not (os.environ.get('FIREBASE_SERVICE_ACCOUNT_JSON') or '').strip():
        return

    thread = threading.Thread(
        target=send_push_to_users,
        args=(ids, title, body, data),
        daemon=True,
    )
    thread.start()
