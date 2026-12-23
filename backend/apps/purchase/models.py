from datetime import timedelta
from django.conf import settings
from django.db import models
from django.utils import timezone
from django.utils.text import slugify


class ClientParty(models.Model):
    name = models.CharField(max_length=150, unique=True)
    code = models.CharField(max_length=50, blank=True, default='')
    contact_person = models.CharField(max_length=120, blank=True, default='')
    phone = models.CharField(max_length=50, blank=True, default='')
    email = models.EmailField(blank=True, default='')
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class Vendor(models.Model):
    name = models.CharField(max_length=150, unique=True)
    specialty = models.CharField(max_length=150, blank=True, default='')
    contact_info = models.CharField(max_length=200, blank=True, default='')
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class ProductionPhase(models.Model):
    name = models.CharField(max_length=80, unique=True)
    slug = models.SlugField(max_length=80, unique=True, blank=True)
    color = models.CharField(max_length=20, default='#2563EB')
    default_is_outsourced = models.BooleanField(default=False)
    default_lead_days = models.PositiveIntegerField(
        default=3,
        help_text='Typical days for this phase (e.g. 2-3 days standard, 7-8 days for painting).',
    )
    default_responsible_person = models.CharField(max_length=120, blank=True, default='')
    sort_order = models.PositiveIntegerField(default=10)
    is_terminal = models.BooleanField(
        default=False,
        help_text='Marks completion/delivery (excluded from open load).',
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['sort_order', 'name']

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.name) or self.name.lower().replace(' ', '-')
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class PurchaseOrderItem(models.Model):
    po_number = models.CharField(max_length=60, db_index=True)
    line_number = models.CharField(max_length=20, blank=True, default='')
    client = models.ForeignKey(ClientParty, on_delete=models.PROTECT, related_name='po_items')
    is_urgent = models.BooleanField(default=False, db_index=True)

    drawing_number = models.CharField(max_length=100, db_index=True)
    part = models.ForeignKey(
        'parts.Part',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='po_items',
    )
    item_name = models.CharField(max_length=255)

    ordered_qty = models.PositiveIntegerField(default=1)
    received_qty = models.PositiveIntegerField(default=0)
    phase_completed_qty = models.PositiveIntegerField(default=0)
    delivery_date = models.DateField(db_index=True)
    requires_painting = models.BooleanField(default=False)

    current_phase = models.ForeignKey(
        ProductionPhase,
        on_delete=models.PROTECT,
        related_name='po_items',
    )
    phase_entered_at = models.DateTimeField(default=timezone.now)
    phase_deadline = models.DateField(null=True, blank=True, db_index=True)
    last_reminder_sent_at = models.DateTimeField(null=True, blank=True)
    is_outsourced = models.BooleanField(default=False)
    vendor = models.ForeignKey(
        Vendor,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='po_items',
    )
    responsible_person = models.CharField(max_length=120, blank=True, default='')
    tally_voucher_no = models.CharField(max_length=100, blank=True, default='')
    notes = models.TextField(blank=True, default='')

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='created_po_items',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['delivery_date', '-is_urgent', 'po_number', 'id']

    def __str__(self):
        return f"PO {self.po_number} ({self.drawing_number})"

    @property
    def pending_qty(self):
        return max(0, (self.ordered_qty or 0) - (self.received_qty or 0))

    @property
    def days_remaining(self):
        if not self.delivery_date:
            return None
        return (self.delivery_date - timezone.localdate()).days

    @property
    def days_in_phase(self):
        if not self.phase_entered_at:
            return 0
        entered = timezone.localtime(self.phase_entered_at).date()
        return max(0, (timezone.localdate() - entered).days)

    @property
    def phase_days_remaining(self):
        if not self.phase_deadline:
            return None
        return (self.phase_deadline - timezone.localdate()).days

    @property
    def phase_timing(self):
        from .phase_timing import phase_timing
        return phase_timing(self)

    @property
    def is_phase_overdue(self):
        return self.phase_timing['status'] == 'overdue'

    @property
    def urgency_bucket(self):
        if self.current_phase and self.current_phase.is_terminal:
            return 'delivered'
        days = self.days_remaining
        if days is None:
            return 'on_track'
        if days < 0:
            return 'overdue'
        if days <= 7:
            return 'due_7'
        if days <= 15:
            return 'due_15'
        return 'on_track'


class POItemPhaseLog(models.Model):
    po_item = models.ForeignKey(PurchaseOrderItem, on_delete=models.CASCADE, related_name='logs')
    from_phase = models.ForeignKey(
        ProductionPhase,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='+',
    )
    to_phase = models.ForeignKey(
        ProductionPhase,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='+',
    )
    vendor_name = models.CharField(max_length=150, blank=True, default='')
    responsible_person = models.CharField(max_length=120, blank=True, default='')
    qty_received_delta = models.IntegerField(default=0)
    challan_ref = models.CharField(max_length=100, blank=True, default='')
    remarks = models.TextField(blank=True, default='')
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='po_phase_logs',
    )
    changed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-changed_at', '-id']


class POPhaseRoute(models.Model):
    """Planned sequence of phases, vendors, and responsible persons for a PO item."""

    po_item = models.ForeignKey(PurchaseOrderItem, on_delete=models.CASCADE, related_name='phase_routes')
    phase = models.ForeignKey(ProductionPhase, on_delete=models.PROTECT, related_name='po_routes')
    sequence = models.PositiveIntegerField(default=1)
    sub_sequence = models.PositiveIntegerField(default=1)
    is_outsourced = models.BooleanField(default=False)
    vendor = models.ForeignKey(Vendor, on_delete=models.SET_NULL, null=True, blank=True)
    vendors = models.ManyToManyField(Vendor, blank=True, related_name='multi_phase_routes')
    responsible_person = models.CharField(max_length=120, blank=True, default='')
    lead_days = models.PositiveIntegerField(null=True, blank=True)
    completed_qty = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ['sequence', 'sub_sequence', 'id']

    def __str__(self):
        return f"PO {self.po_item.po_number} · {self.sequence}. {self.phase.name}"


class POPunctualityCommitment(models.Model):
    """An immutable deadline and append-only quantity-completion audit."""
    key = models.CharField(max_length=180, unique=True)
    scope = models.CharField(max_length=10, choices=[('customer', 'Customer'), ('phase', 'Phase batch')], db_index=True)
    source = models.CharField(max_length=10, choices=[('recorded', 'Recorded'), ('baseline', 'Legacy baseline'), ('demo', 'Demo')], default='recorded', db_index=True)
    po_item = models.ForeignKey(PurchaseOrderItem, null=True, blank=True, on_delete=models.SET_NULL, related_name='punctuality_commitments')
    client_key = models.PositiveIntegerField(null=True, blank=True, db_index=True)
    client_name = models.CharField(max_length=150)
    phase_key = models.PositiveIntegerField(null=True, blank=True, db_index=True)
    phase_name = models.CharField(max_length=80, blank=True)
    po_number = models.CharField(max_length=60)
    line_number = models.CharField(max_length=20, blank=True)
    drawing_number = models.CharField(max_length=100, blank=True)
    responsible_person = models.CharField(max_length=120, blank=True)
    entered_at = models.DateTimeField()
    due_date = models.DateField(db_index=True)
    required_qty = models.PositiveIntegerField()
    completed_qty = models.PositiveIntegerField(default=0)
    completed_at = models.DateTimeField(null=True, blank=True)
    events = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['due_date', 'id']
        constraints = [
            models.CheckConstraint(condition=models.Q(required_qty__gt=0), name='po_punctuality_positive_qty'),
            models.CheckConstraint(condition=models.Q(completed_qty__lte=models.F('required_qty')), name='po_punctuality_qty_bounds'),
        ]
        indexes = [models.Index(fields=['source', 'scope', 'due_date'], name='po_punctuality_report_idx')]

    def save(self, *args, **kwargs):
        if self.pk:
            original = type(self).objects.filter(pk=self.pk).values('due_date', 'required_qty').first()
            if original and (original['due_date'] != self.due_date or original['required_qty'] != self.required_qty):
                from django.core.exceptions import ValidationError
                raise ValidationError('The original deadline and committed quantity are immutable.')
        super().save(*args, **kwargs)


class POPhaseTimingNotice(models.Model):
    """Persistent deduplication across worker restarts and multiple processes."""
    key = models.CharField(max_length=200, unique=True)
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    created_at = models.DateTimeField(auto_now_add=True)
