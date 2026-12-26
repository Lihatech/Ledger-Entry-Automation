from datetime import date, datetime, timedelta
from django.utils import timezone


def _coerce_date(val):
    if isinstance(val, datetime):
        return timezone.localdate(val) if timezone.is_aware(val) else val.date()
    if isinstance(val, date):
        return val
    if isinstance(val, str):
        val = val.strip()[:10]
        try:
            return date.fromisoformat(val)
        except ValueError:
            return None
    return None


def day_bounds(d):
    """Return timezone-aware (start_inclusive, end_exclusive) datetimes for a date or YYYY-MM-DD string."""
    parsed = _coerce_date(d)
    if parsed is None:
        return None, None
    tz = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.combine(parsed, datetime.min.time()), tz)
    return start, start + timedelta(days=1)


def date_start(d):
    start, _ = day_bounds(d)
    return start


def date_end_exclusive(d):
    _, end = day_bounds(d)
    return end
