from rest_framework import serializers
from .models import ClientParty, Vendor, ProductionPhase, PurchaseOrderItem, POItemPhaseLog, POPhaseRoute


class ClientPartySerializer(serializers.ModelSerializer):
    class Meta:
        model = ClientParty
        fields = ['id', 'name', 'code', 'contact_person', 'phone', 'email', 'is_active', 'created_at']


class VendorSerializer(serializers.ModelSerializer):
    class Meta:
        model = Vendor
        fields = ['id', 'name', 'specialty', 'contact_info', 'is_active', 'created_at']


class ProductionPhaseSerializer(serializers.ModelSerializer):
    class Meta:
        model = ProductionPhase
        fields = [
            'id', 'name', 'slug', 'color', 'default_is_outsourced',
            'default_lead_days', 'default_responsible_person', 'sort_order',
            'is_terminal', 'is_active',
        ]


def _compute_route_meta(routes, ordered_qty):
    """Compute step_label, entered_qty, and active_qty for all routes of a PO item in a single O(K) pass."""
    phase_group_map = {}
    phase_counts = {}
    last_phase = None
    group_num = 0
    for r in routes:
        if r.phase_id != last_phase:
            last_phase = r.phase_id
            group_num += 1
            phase_group_map[r.id] = group_num
        else:
            phase_group_map[r.id] = group_num
        phase_counts[r.phase_id] = phase_counts.get(r.phase_id, 0) + 1

    phase_seen = {}
    meta = {}
    prev_completed = ordered_qty
    for idx, r in enumerate(routes):
        total_in_phase = phase_counts.get(r.phase_id, 0)
        if total_in_phase <= 1:
            step_label = ''
        else:
            sub_idx = phase_seen.get(r.phase_id, 0) + 1
            phase_seen[r.phase_id] = sub_idx
            step_label = f'{phase_group_map[r.id]}.{sub_idx}'

        entered = ordered_qty if idx == 0 else prev_completed
        completed = r.completed_qty or 0
        active = max(0, entered - completed)
        prev_completed = completed
        meta[r.id] = {
            'step_label': step_label,
            'entered_qty': entered,
            'active_qty': active,
        }
    return meta


class POPhaseRouteSerializer(serializers.ModelSerializer):
    phase_name = serializers.CharField(source='phase.name', read_only=True)
    phase_lead_days = serializers.IntegerField(source='phase.default_lead_days', read_only=True)
    vendor_name = serializers.SerializerMethodField()
    vendors = serializers.PrimaryKeyRelatedField(many=True, read_only=True)
    vendor_names = serializers.SerializerMethodField()
    entered_qty = serializers.SerializerMethodField()
    active_qty = serializers.SerializerMethodField()
    step_label = serializers.SerializerMethodField()

    class Meta:
        model = POPhaseRoute
        fields = [
            'id', 'phase', 'phase_name', 'phase_lead_days', 'lead_days',
            'sequence', 'sub_sequence', 'step_label',
            'is_outsourced', 'vendor', 'vendor_name', 'vendors', 'vendor_names',
            'responsible_person', 'completed_qty', 'entered_qty', 'active_qty',
        ]

    def _get_route_meta(self, obj):
        meta_map = self.context.get('_route_meta')
        if meta_map is not None and obj.id in meta_map:
            return meta_map[obj.id]
        routes = list(obj.po_item.phase_routes.all())
        ordered = obj.po_item.ordered_qty or 0
        return _compute_route_meta(routes, ordered).get(obj.id, {})

    def get_step_label(self, obj):
        return self._get_route_meta(obj).get('step_label', '')

    def get_entered_qty(self, obj):
        return self._get_route_meta(obj).get('entered_qty', obj.po_item.ordered_qty or 0)

    def get_active_qty(self, obj):
        return self._get_route_meta(obj).get('active_qty', 0)

    def get_vendor_names(self, obj):
        names = [v.name for v in obj.vendors.all()]
        if not names and obj.vendor:
            names = [obj.vendor.name]
        return names

    def get_vendor_name(self, obj):
        names = self.get_vendor_names(obj)
        return ', '.join(names) if names else None


class POItemPhaseLogSerializer(serializers.ModelSerializer):
    from_phase_name = serializers.CharField(source='from_phase.name', read_only=True, allow_null=True)
    to_phase_name = serializers.CharField(source='to_phase.name', read_only=True, allow_null=True)
    changed_by_name = serializers.SerializerMethodField()

    class Meta:
        model = POItemPhaseLog
        fields = [
            'id', 'from_phase', 'from_phase_name', 'to_phase', 'to_phase_name',
            'vendor_name', 'responsible_person', 'qty_received_delta',
            'challan_ref', 'remarks', 'changed_by_name', 'changed_at',
        ]

    def get_changed_by_name(self, obj):
        if not obj.changed_by:
            return ''
        return obj.changed_by.get_full_name() or obj.changed_by.username


class PurchaseOrderItemSerializer(serializers.ModelSerializer):
    client_name = serializers.CharField(source='client.name', read_only=True)
    phase_name = serializers.CharField(source='current_phase.name', read_only=True)
    phase_color = serializers.CharField(source='current_phase.color', read_only=True)
    phase_is_terminal = serializers.BooleanField(source='current_phase.is_terminal', read_only=True)
    vendor_name = serializers.SerializerMethodField()
    part_number_linked = serializers.CharField(source='part.part_number', read_only=True, allow_null=True)
    pending_qty = serializers.IntegerField(read_only=True)
    days_remaining = serializers.IntegerField(read_only=True)
    days_in_phase = serializers.IntegerField(read_only=True)
    phase_days_remaining = serializers.IntegerField(read_only=True)
    is_phase_overdue = serializers.BooleanField(read_only=True)
    phase_timing = serializers.JSONField(read_only=True)
    urgency_bucket = serializers.CharField(read_only=True)
    logs = POItemPhaseLogSerializer(many=True, read_only=True)
    phase_routes = serializers.SerializerMethodField()
    current_phase = serializers.PrimaryKeyRelatedField(
        queryset=ProductionPhase.objects.all(),
        required=False,
    )

    def get_phase_routes(self, obj):
        routes = list(obj.phase_routes.all())
        if not routes:
            return []
        meta = _compute_route_meta(routes, obj.ordered_qty or 0)
        ctx = {**self.context, '_route_meta': meta}
        return POPhaseRouteSerializer(routes, many=True, context=ctx).data

    class Meta:
        model = PurchaseOrderItem
        fields = [
            'id', 'po_number', 'line_number', 'client', 'client_name',
            'is_urgent', 'drawing_number', 'part', 'part_number_linked',
            'item_name', 'ordered_qty', 'received_qty', 'phase_completed_qty', 'pending_qty',
            'delivery_date', 'days_remaining', 'urgency_bucket',
            'requires_painting', 'current_phase', 'phase_name', 'phase_color',
            'phase_is_terminal', 'phase_entered_at', 'phase_deadline',
            'days_in_phase', 'phase_days_remaining', 'is_phase_overdue', 'phase_timing',
            'last_reminder_sent_at', 'is_outsourced', 'vendor', 'vendor_name',
            'responsible_person', 'tally_voucher_no', 'notes',
            'created_at', 'updated_at', 'logs', 'phase_routes',
        ]
        read_only_fields = ['created_at', 'updated_at']

    def get_vendor_name(self, obj):
        if obj.current_phase_id:
            routes = [route for route in obj.phase_routes.all() if route.phase_id == obj.current_phase_id]
            if routes:
                names = []
                for route in routes:
                    r_names = [v.name for v in route.vendors.all()]
                    if not r_names and route.vendor:
                        r_names = [route.vendor.name]
                    for n in r_names:
                        if n not in names:
                            names.append(n)
                if names:
                    return ', '.join(names)
        return obj.vendor.name if obj.vendor else None
