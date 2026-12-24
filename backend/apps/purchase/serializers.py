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

    def _ordered_routes(self, obj):
        return list(obj.po_item.phase_routes.all())

    def get_step_label(self, obj):
        routes = self._ordered_routes(obj)
        phase_group = 0
        seen_phases = []
        for r in routes:
            if not seen_phases or seen_phases[-1] != r.phase_id:
                seen_phases.append(r.phase_id)
                if r.phase_id == obj.phase_id:
                    phase_group = len(seen_phases)
        same_phase = [r for r in routes if r.phase_id == obj.phase_id]
        if len(same_phase) <= 1:
            return ''
        sub_idx = next((i + 1 for i, r in enumerate(same_phase) if r.id == obj.id), obj.sub_sequence or 1)
        return f'{phase_group}.{sub_idx}'

    def get_entered_qty(self, obj):
        routes = self._ordered_routes(obj)
        ordered = obj.po_item.ordered_qty or 0
        for idx, r in enumerate(routes):
            if r.id == obj.id:
                if idx == 0:
                    return ordered
                prev = routes[idx - 1]
                return prev.completed_qty or 0
        return ordered

    def get_active_qty(self, obj):
        entered = self.get_entered_qty(obj)
        return max(0, entered - (obj.completed_qty or 0))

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
    phase_routes = POPhaseRouteSerializer(many=True, read_only=True)
    current_phase = serializers.PrimaryKeyRelatedField(
        queryset=ProductionPhase.objects.all(),
        required=False,
    )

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
