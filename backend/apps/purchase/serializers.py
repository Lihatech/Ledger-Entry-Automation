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
    vendor_name = serializers.CharField(source='vendor.name', read_only=True, allow_null=True)

    class Meta:
        model = POPhaseRoute
        fields = [
            'id', 'phase', 'phase_name', 'phase_lead_days', 'sequence',
            'is_outsourced', 'vendor', 'vendor_name', 'responsible_person',
        ]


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
    vendor_name = serializers.CharField(source='vendor.name', read_only=True, allow_null=True)
    part_number_linked = serializers.CharField(source='part.part_number', read_only=True, allow_null=True)
    pending_qty = serializers.IntegerField(read_only=True)
    days_remaining = serializers.IntegerField(read_only=True)
    days_in_phase = serializers.IntegerField(read_only=True)
    phase_days_remaining = serializers.IntegerField(read_only=True)
    is_phase_overdue = serializers.BooleanField(read_only=True)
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
            'days_in_phase', 'phase_days_remaining', 'is_phase_overdue',
            'last_reminder_sent_at', 'is_outsourced', 'vendor', 'vendor_name',
            'responsible_person', 'tally_voucher_no', 'notes',
            'created_at', 'updated_at', 'logs', 'phase_routes',
        ]
        read_only_fields = ['created_at', 'updated_at']
