import csv
import io
import json
import os
import re
from datetime import date, datetime, timedelta

import openpyxl
import requests
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import transaction
from django.db.models import Case, CharField, Exists, F, Func, IntegerField, Max, OuterRef, Prefetch, ProtectedError, Q, Value, When
from django.db.models.functions import Lower
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.parts.models import InspectionTemplate, Part
from apps.users.permissions import HasAccess

from .models import ClientParty, POItemPhaseLog, POPhaseRoute, ProductionPhase, PurchaseOrderItem, Vendor
from .punctuality import capture, snapshot, track_action_change, track_bulk_change, track_serializer_change
from .serializers import (
    ClientPartySerializer,
    ProductionPhaseSerializer,
    PurchaseOrderItemSerializer,
    VendorSerializer,
)

PO_VIEW = 'purchase.po.view'
PO_MANAGE = 'purchase.po.manage'

PHASE_ALIASES = {
    'm/c': 'Machining',
    'mc': 'Machining',
    'machining': 'Machining',
    'cnc': 'CNC',
    'vmc': 'VMC',
    'casting': 'Casting',
    'roughing': 'Roughing',
    'drilling': 'Drilling',
    'grinding': 'Grinding',
    'griding': 'Grinding',
    'painting': 'Painting',
    'ready': 'Ready for Delivery',
    'delivered': 'Delivered',
}


class POAccessMixin:
    def get_permissions(self):
        if getattr(self, 'action', None) in ('my_orders', 'handover_phase'):
            return [IsAuthenticated()]
        if self.request.method in ('GET', 'HEAD', 'OPTIONS'):
            return [HasAccess(PO_VIEW)]
        return [HasAccess(PO_MANAGE)]


class ClientPartyViewSet(POAccessMixin, viewsets.ModelViewSet):
    queryset = ClientParty.objects.all().order_by('name')
    serializer_class = ClientPartySerializer
    pagination_class = None


class VendorViewSet(POAccessMixin, viewsets.ModelViewSet):
    queryset = Vendor.objects.all().order_by('name')
    serializer_class = VendorSerializer
    pagination_class = None


class ProductionPhaseViewSet(POAccessMixin, viewsets.ModelViewSet):
    queryset = ProductionPhase.objects.filter(is_active=True).order_by('sort_order', 'name')
    serializer_class = ProductionPhaseSerializer
    pagination_class = None

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.is_terminal or instance.slug == 'ready-for-delivery':
            return Response(
                {'error': 'System delivery phases cannot be deleted.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            instance.is_active = False
            instance.save(update_fields=['is_active'])
            return Response({'status': 'archived', 'id': instance.id}, status=status.HTTP_200_OK)


def _parse_excel_date(val):
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    raw = str(val or '').strip()
    if not raw:
        return None
    for fmt in ('%m/%d/%Y', '%d/%m/%Y', '%Y-%m-%d', '%d-%m-%Y', '%m-%d-%Y'):
        try:
            return datetime.strptime(raw, fmt).date()
        except ValueError:
            continue
    return None


def _parse_stock_qty(val):
    if val is None or val == '':
        return 0
    if isinstance(val, (int, float)):
        return max(0, int(val))
    m = re.search(r'(\d+)', str(val))
    return int(m.group(1)) if m else 0


def _resolve_phase(raw_status):
    cleaned = str(raw_status or '').strip()
    if not cleaned:
        return ProductionPhase.objects.order_by('sort_order').first()
    alias = PHASE_ALIASES.get(cleaned.lower(), cleaned)
    phase = ProductionPhase.objects.filter(name__iexact=alias).first()
    if not phase:
        phase = ProductionPhase.objects.filter(slug__iexact=alias.lower().replace(' ', '-')).first()
    if not phase:
        phase = ProductionPhase.objects.create(
            name=alias[:80],
            color='#64748B',
            default_lead_days=3,
            sort_order=50,
        )
    return phase


class PurchaseOrderItemViewSet(POAccessMixin, viewsets.ModelViewSet):
    serializer_class = PurchaseOrderItemSerializer
    pagination_class = None

    def get_queryset(self):
        qs = (
            PurchaseOrderItem.objects.select_related('client', 'current_phase', 'vendor', 'part')
            .prefetch_related('logs__from_phase', 'logs__to_phase', 'logs__changed_by')
            .all()
        )
        if self.request.method in ('GET', 'HEAD', 'OPTIONS'):
            qs = qs.prefetch_related(Prefetch('phase_routes',
                queryset=POPhaseRoute.objects.select_related('phase', 'vendor').prefetch_related('vendors')))
        p = self.request.query_params
        lookup = (p.get('lookup') or '').strip()[:120]
        if lookup:
            normalized = re.sub(r'[\s-]+', '', lookup).lower()
            if not normalized:
                return qs.none()
            def compact(field):
                return Lower(Func(F(field), Value(r'[\s-]+'), Value(''), Value('g'), function='REGEXP_REPLACE', output_field=CharField()))
            owners = POPhaseRoute.objects.filter(po_item_id=OuterRef('pk')).annotate(_owner=compact('responsible_person'))
            qs = qs.annotate(_lookup_po=compact('po_number'), _lookup_drawing=compact('drawing_number'),
                _lookup_part=compact('item_name'), _lookup_owner=compact('responsible_person'),
                _route_owner_match=Exists(owners.filter(_owner__contains=normalized)),
                _route_owner_exact=Exists(owners.filter(_owner=normalized)))
            qs = qs.filter(Q(_lookup_po__contains=normalized) | Q(_lookup_drawing__contains=normalized)
                | Q(_lookup_part__contains=normalized) | Q(_lookup_owner__contains=normalized) | Q(_route_owner_match=True))
            qs = qs.annotate(_lookup_rank=Case(
                When(_lookup_po=normalized, then=Value(0)),
                When(_lookup_drawing=normalized, then=Value(1)),
                When(_lookup_part=normalized, then=Value(2)),
                When(Q(_lookup_owner=normalized) | Q(_route_owner_exact=True), then=Value(3)),
                When(_lookup_po__contains=normalized, then=Value(4)),
                When(_lookup_drawing__contains=normalized, then=Value(5)),
                When(_lookup_part__contains=normalized, then=Value(6)),
                default=Value(7), output_field=IntegerField(),
            )).order_by('_lookup_rank', 'po_number', 'client_id', 'line_number', 'id')
        po_number = (p.get('po_number') or '').strip()
        if po_number:
            qs = qs.filter(po_number__icontains=po_number)
        q = (p.get('search') or '').strip()
        if q:
            qs = qs.filter(
                Q(po_number__icontains=q)
                | Q(drawing_number__icontains=q)
                | Q(item_name__icontains=q)
                | Q(client__name__icontains=q)
                | Q(vendor__name__icontains=q)
                | Q(responsible_person__icontains=q)
            )
        if p.get('client'):
            qs = qs.filter(client_id=p['client'])
        if p.get('phase'):
            qs = qs.filter(current_phase_id=p['phase'])
        if p.get('vendor'):
            qs = qs.filter(vendor_id=p['vendor'])
        if p.get('responsible'):
            qs = qs.filter(responsible_person__iexact=p['responsible'].strip())
        if p.get('urgent') == 'true':
            qs = qs.filter(is_urgent=True)
        if p.get('outsourced') == 'true':
            qs = qs.filter(is_outsourced=True)
        elif p.get('outsourced') == 'false':
            qs = qs.filter(is_outsourced=False)

        urgency = (p.get('urgency') or '').strip().lower()
        today = timezone.localdate()
        if urgency == 'delivered':
            qs = qs.filter(current_phase__is_terminal=True)
        elif urgency == 'overdue':
            qs = qs.filter(current_phase__is_terminal=False, delivery_date__lt=today)
        elif urgency == 'due_7':
            qs = qs.filter(
                current_phase__is_terminal=False,
                delivery_date__gte=today,
                delivery_date__lte=today + timedelta(days=7),
            )
        elif urgency == 'due_15':
            qs = qs.filter(
                current_phase__is_terminal=False,
                delivery_date__gt=today + timedelta(days=7),
                delivery_date__lte=today + timedelta(days=15),
            )
        elif urgency == 'on_track':
            qs = qs.filter(
                current_phase__is_terminal=False,
                delivery_date__gt=today + timedelta(days=15),
            )
        return qs if lookup else qs.order_by('delivery_date', '-is_urgent', 'po_number', 'id')

    def _link_part(self, drawing_number):
        if not drawing_number:
            return None
        return Part.objects.filter(part_number__iexact=drawing_number.strip()).first()

    def _is_dispatch_ready_phase(self, phase):
        if not phase:
            return False
        return bool(
            phase.is_terminal
            or phase.slug == 'ready-for-delivery'
            or 'ready for delivery' in (phase.name or '').lower()
        )

    def _default_phase_deadline(self, phase, route=None):
        if route is not None and route.lead_days is not None and not self._is_dispatch_ready_phase(phase):
            return timezone.localdate() + timedelta(days=route.lead_days)
        if phase and not phase.is_terminal and (phase.default_lead_days or 0) > 0:
            return timezone.localdate() + timedelta(days=phase.default_lead_days)
        return None

    def _extract_step_vendors(self, step):
        raw_vendors = step.get('vendors')
        ids = []
        if isinstance(raw_vendors, list):
            for v_id in raw_vendors:
                if v_id not in (None, ''):
                    try:
                        ids.append(int(v_id))
                    except (TypeError, ValueError):
                        pass
        single_id = step.get('vendor')
        if single_id not in (None, ''):
            try:
                sid = int(single_id)
                if sid not in ids:
                    ids.insert(0, sid)
            except (TypeError, ValueError):
                pass
        if not ids:
            return []
        by_id = {v.id: v for v in Vendor.objects.filter(id__in=ids)}
        return [by_id[i] for i in ids if i in by_id]

    def _save_phase_routes(self, item, route_steps):
        if not isinstance(route_steps, list):
            return
        POPhaseRoute.objects.filter(po_item=item).delete()
        seq = 1
        for step in route_steps:
            if not isinstance(step, dict):
                continue
            phase_id = step.get('phase')
            phase_obj = ProductionPhase.objects.filter(id=phase_id, is_active=True).first()
            if not phase_obj:
                continue
            vendor_objs = self._extract_step_vendors(step)
            primary_vendor = vendor_objs[0] if vendor_objs else None
            resp = str(step.get('responsible_person') or phase_obj.default_responsible_person or '').strip()[:120]
            raw_days = step.get('lead_days')
            lead_days = None
            if raw_days not in (None, ''):
                try:
                    lead_days = max(0, int(raw_days))
                except (TypeError, ValueError):
                    lead_days = None
            if vendor_objs:
                for sub_idx, v_obj in enumerate(vendor_objs, start=1):
                    route = POPhaseRoute.objects.create(
                        po_item=item,
                        phase=phase_obj,
                        sequence=seq,
                        sub_sequence=sub_idx,
                        is_outsourced=True,
                        vendor=v_obj,
                        responsible_person=resp,
                        lead_days=lead_days,
                    )
                    route.vendors.set([v_obj])
                    seq += 1
            else:
                POPhaseRoute.objects.create(
                    po_item=item,
                    phase=phase_obj,
                    sequence=seq,
                    sub_sequence=1,
                    is_outsourced=False,
                    vendor=None,
                    responsible_person=resp,
                    lead_days=lead_days,
                )
                seq += 1

    def _broadcast_po_updated(self, item, action='updated'):
        """Push real-time PO update to all connected dashboard WebSocket clients."""
        try:
            from asgiref.sync import async_to_sync
            from channels.layers import get_channel_layer
            from apps.machines.models import Plant

            channel_layer = get_channel_layer()
            if not channel_layer:
                return
            plant_ids = set(Plant.objects.values_list('id', flat=True))
            plant_ids.add(1)
            payload = {
                'type': 'inspection.event',
                'event': 'po_updated',
                'action': action,
                'po_item_id': item.id,
                'item': self.get_serializer(item).data,
            }
            for pid in plant_ids:
                async_to_sync(channel_layer.group_send)(f'plant_{pid}', payload)
        except Exception:
            pass

    @track_serializer_change
    def perform_create(self, serializer):
        drg = serializer.validated_data.get('drawing_number', '')
        part = serializer.validated_data.get('part') or self._link_part(drg)
        route_steps = self.request.data.get('route_steps')
        phase = serializer.validated_data.get('current_phase')
        extra = {
            'created_by': self.request.user,
            'part': part,
            'phase_entered_at': timezone.now(),
        }

        if isinstance(route_steps, list) and len(route_steps) > 0:
            first_step = route_steps[0] if isinstance(route_steps[0], dict) else {}
            first_phase = ProductionPhase.objects.filter(id=first_step.get('phase'), is_active=True).first()
            if first_phase:
                phase = first_phase
                extra['current_phase'] = first_phase
                first_vendors = self._extract_step_vendors(first_step)
                first_vendor = first_vendors[0] if first_vendors else None
                extra['vendor'] = first_vendor
                extra['is_outsourced'] = bool(first_vendors)
                extra['responsible_person'] = str(
                    first_step.get('responsible_person') or first_phase.default_responsible_person or ''
                ).strip()[:120]
                if first_step.get('lead_days') not in (None, ''):
                    try:
                        ld = max(0, int(first_step.get('lead_days')))
                        extra['phase_deadline'] = timezone.localdate() + timedelta(days=ld)
                    except (TypeError, ValueError):
                        pass

            step_phase_ids = [s.get('phase') for s in route_steps if isinstance(s, dict) and s.get('phase')]
            step_phases = list(ProductionPhase.objects.filter(id__in=step_phase_ids))
            extra['requires_painting'] = any(
                p.slug == 'painting' or 'paint' in (p.name or '').lower()
                for p in step_phases
            )

        if not phase:
            phase = ProductionPhase.objects.filter(is_active=True, is_terminal=False).order_by('sort_order', 'id').first()
            if phase:
                extra['current_phase'] = phase

        deadline = serializer.validated_data.get('phase_deadline') or extra.get('phase_deadline') or self._default_phase_deadline(phase)
        extra['phase_deadline'] = deadline
        item = serializer.save(**extra)

        if isinstance(route_steps, list) and len(route_steps) > 0:
            self._save_phase_routes(item, route_steps)

        POItemPhaseLog.objects.create(
            po_item=item,
            from_phase=None,
            to_phase=item.current_phase,
            vendor_name=item.vendor.name if item.vendor else '',
            responsible_person=item.responsible_person,
            qty_received_delta=item.received_qty,
            challan_ref=item.tally_voucher_no,
            remarks='Order created',
            changed_by=self.request.user,
        )
        self._broadcast_po_updated(item, action='created')

    @track_serializer_change
    def perform_update(self, serializer):
        old_item = self.get_object()
        old_phase = old_item.current_phase
        old_vendor = old_item.vendor.name if old_item.vendor else ''
        old_resp = old_item.responsible_person
        old_recv = old_item.received_qty

        drg = serializer.validated_data.get('drawing_number', old_item.drawing_number)
        part = serializer.validated_data.get('part') or self._link_part(drg)
        new_phase = serializer.validated_data.get('current_phase', old_phase)
        phase_changed = (old_phase.id if old_phase else None) != (new_phase.id if new_phase else None)

        extra_kwargs = {'part': part}
        if phase_changed:
            extra_kwargs['phase_entered_at'] = timezone.now()
            if 'phase_deadline' not in serializer.validated_data:
                extra_kwargs['phase_deadline'] = self._default_phase_deadline(new_phase)
            if 'phase_completed_qty' not in serializer.validated_data:
                extra_kwargs['phase_completed_qty'] = 0
            if self._is_dispatch_ready_phase(new_phase) and 'received_qty' not in serializer.validated_data:
                extra_kwargs['received_qty'] = serializer.validated_data.get('ordered_qty', old_item.ordered_qty)

        item = serializer.save(**extra_kwargs)
        if 'route_steps' in self.request.data and isinstance(self.request.data.get('route_steps'), list):
            self._save_phase_routes(item, self.request.data.get('route_steps'))

        new_vendor = item.vendor.name if item.vendor else ''
        if phase_changed or old_vendor != new_vendor or old_resp != item.responsible_person or old_recv != item.received_qty:
            POItemPhaseLog.objects.create(
                po_item=item,
                from_phase=old_phase,
                to_phase=item.current_phase,
                vendor_name=new_vendor,
                responsible_person=item.responsible_person,
                qty_received_delta=item.received_qty - old_recv,
                remarks='Updated order status / assignment',
                changed_by=self.request.user,
            )
        self._broadcast_po_updated(item, action='updated')

    @action(detail=True, methods=['post'])
    def receive_stock(self, request, pk=None):
        item = self.get_object()
        try:
            delta = int(request.data.get('qty_delta', 0))
        except (TypeError, ValueError):
            return Response({'error': 'Invalid quantity.'}, status=status.HTTP_400_BAD_REQUEST)
        if delta <= 0:
            return Response({'error': 'Received quantity must be greater than 0.'}, status=status.HTTP_400_BAD_REQUEST)

        challan_ref = str(request.data.get('challan_ref') or '').strip()
        remarks = str(request.data.get('remarks') or '').strip()
        item.received_qty = min(item.ordered_qty, (item.received_qty or 0) + delta)
        item.save(update_fields=['received_qty', 'updated_at'])

        POItemPhaseLog.objects.create(
            po_item=item,
            from_phase=item.current_phase,
            to_phase=item.current_phase,
            vendor_name=item.vendor.name if item.vendor else '',
            responsible_person=item.responsible_person,
            qty_received_delta=delta,
            challan_ref=challan_ref,
            remarks=remarks or f'Received {delta} pcs in stock',
            changed_by=request.user,
        )
        return Response(self.get_serializer(item).data)

    def _route_step_bounds(self, item, route_id=None, phase_id=None, candidates=None):
        """Return (routes, idx, step, entered_qty, active_qty) for the target phase route."""
        routes = list(item.phase_routes.select_related('phase', 'vendor').order_by('sequence', 'sub_sequence', 'id'))
        ordered = item.ordered_qty or 0
        if not routes:
            return routes, -1, None, ordered, max(0, ordered - (item.phase_completed_qty or 0))

        target_idx = -1
        if route_id:
            for idx, r in enumerate(routes):
                if str(r.id) == str(route_id):
                    target_idx = idx
                    break
        if target_idx == -1 and phase_id:
            for idx, r in enumerate(routes):
                if str(r.phase_id) == str(phase_id):
                    target_idx = idx
                    break
        elif candidates:
            cand_lower = {c.lower() for c in candidates}
            for idx, r in enumerate(routes):
                entered = ordered if idx == 0 else (routes[idx - 1].completed_qty or 0)
                active = max(0, entered - (r.completed_qty or 0))
                if (r.responsible_person or '').strip().lower() in cand_lower and active > 0:
                    target_idx = idx
                    break
        if target_idx == -1 and item.current_phase_id:
            for idx, r in enumerate(routes):
                if r.phase_id == item.current_phase_id:
                    target_idx = idx
                    break
        if target_idx == -1:
            target_idx = 0

        step = routes[target_idx]
        entered = ordered if target_idx == 0 else (routes[target_idx - 1].completed_qty or 0)
        active = max(0, entered - (step.completed_qty or 0))
        return routes, target_idx, step, entered, active

    def _notify_phase_recipient(self, item, sender_user, next_resp, next_phase, qty_moved=None):
        if not next_resp:
            return
        User = get_user_model()
        recipient = (
            User.objects.filter(is_active=True)
            .filter(Q(username__iexact=next_resp) | Q(first_name__iexact=next_resp))
            .first()
        )
        if not recipient:
            for u in User.objects.filter(is_active=True):
                if u.get_full_name().strip().lower() == next_resp.lower():
                    recipient = u
                    break
        if recipient and recipient.id != sender_user.id:
            try:
                from apps.document_control.models import DCRNotification
                qty_prefix = f'{qty_moved} pcs of ' if qty_moved else ''
                DCRNotification.objects.create(
                    recipient=recipient,
                    title=f'PO Assigned: {item.po_number} ({item.drawing_number})',
                    message=(
                        f'{sender_user.get_full_name() or sender_user.username} forwarded {qty_prefix}'
                        f'PO {item.po_number} to "{next_phase.name}" and assigned it to you.'
                    ),
                    action_type=DCRNotification.ActionType.GENERAL,
                    action_url='/store/po-manager',
                )
            except Exception:
                pass

    @action(detail=True, methods=['post'])
    @track_action_change
    def update_phase_qty(self, request, pk=None):
        """Update how many parts completed a phase, forward partial batches, and optionally hand over."""
        item = self.get_object()
        ordered = item.ordered_qty or 0
        source_phase_id = request.data.get('phase_id')
        next_phase_id = request.data.get('next_phase_id')
        routes, step_idx, source_step, entered_qty, active_qty = self._route_step_bounds(item, route_id=request.data.get('source_route_id'), phase_id=source_phase_id)

        current = (source_step.completed_qty or 0) if source_step else (item.phase_completed_qty or 0)
        max_allowed = entered_qty if source_step else ordered
        remaining = max(0, max_allowed - current)

        if 'phase_completed_qty' in request.data and request.data.get('phase_completed_qty') not in (None, ''):
            try:
                new_qty = int(request.data.get('phase_completed_qty'))
            except (TypeError, ValueError):
                return Response({'error': 'Invalid quantity.'}, status=status.HTTP_400_BAD_REQUEST)
            if new_qty < 0:
                return Response({'error': 'Completed quantity cannot be negative.'}, status=status.HTTP_400_BAD_REQUEST)
            if new_qty > max_allowed:
                return Response(
                    {'error': f'Completed quantity cannot exceed available phase quantity ({max_allowed}).'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            delta = max(0, new_qty - current)
        else:
            try:
                delta = int(request.data.get('qty_delta', 0))
            except (TypeError, ValueError):
                return Response({'error': 'Invalid quantity.'}, status=status.HTTP_400_BAD_REQUEST)
            if delta == 0 and next_phase_id and remaining == 0:
                new_qty = current
            else:
                if delta <= 0:
                    return Response({'error': 'Quantity to add must be greater than 0.'}, status=status.HTTP_400_BAD_REQUEST)
                if current + delta > max_allowed:
                    return Response(
                        {'error': f'Cannot add {delta} pcs: only {remaining} pcs available ({current}/{max_allowed} already completed).'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                new_qty = current + delta

        remarks = str(request.data.get('remarks') or '').strip()
        old_phase = source_step.phase if source_step else item.current_phase
        phase_label = old_phase.name if old_phase else 'Current phase'

        if source_step:
            source_step.completed_qty = new_qty
            source_step.save(update_fields=['completed_qty'])

        next_route_step = routes[step_idx + 1] if (source_step and 0 <= step_idx < len(routes) - 1) else None

        if next_phase_id:
            next_phase = ProductionPhase.objects.filter(id=next_phase_id, is_active=True).first()
            if not next_phase:
                return Response({'error': 'Please select a valid next phase.'}, status=status.HTTP_400_BAD_REQUEST)
            next_resp = str(request.data.get('next_responsible_person') or '').strip()
            if not self._is_dispatch_ready_phase(next_phase) and not next_resp:
                return Response({'error': 'Please enter the next responsible person.'}, status=status.HTTP_400_BAD_REQUEST)

            phase_changed = (
                not item.current_phase
                or item.current_phase.id != next_phase.id
                or (source_step and next_route_step and source_step.id != next_route_step.id)
            )
            item.current_phase = next_phase
            route_step = next_route_step if next_route_step and next_route_step.phase_id == next_phase.pk else item.phase_routes.filter(phase=next_phase).first()
            if phase_changed:
                item.phase_entered_at = timezone.now()
                item.phase_deadline = self._default_phase_deadline(next_phase, route_step)
                item.phase_completed_qty = route_step.completed_qty if route_step else 0
            else:
                item.phase_completed_qty = new_qty

            if self._is_dispatch_ready_phase(next_phase):
                item.received_qty = ordered
            if next_resp:
                item.responsible_person = next_resp[:120]
                if route_step:
                    route_step.responsible_person = next_resp[:120]
                    route_step.save(update_fields=['responsible_person'])
            elif route_step and route_step.responsible_person:
                item.responsible_person = route_step.responsible_person[:120]
            elif next_phase.default_responsible_person:
                item.responsible_person = next_phase.default_responsible_person[:120]
            if 'vendor' in request.data:
                v_id = request.data.get('vendor')
                item.vendor = Vendor.objects.filter(id=v_id).first() if v_id else None
                item.is_outsourced = bool(item.vendor)
            elif route_step:
                item.vendor = route_step.vendor
                item.is_outsourced = bool(route_step.vendor)
            item.save()

            POItemPhaseLog.objects.create(
                po_item=item,
                from_phase=old_phase,
                to_phase=next_phase,
                vendor_name=item.vendor.name if item.vendor else '',
                responsible_person=item.responsible_person,
                qty_received_delta=ordered if next_phase.is_terminal else delta,
                remarks=remarks or f'{phase_label} completed ({new_qty}/{ordered} pcs) → handed over to {next_phase.name}',
                changed_by=request.user,
            )
            self._notify_phase_recipient(item, request.user, item.responsible_person, next_phase, delta or new_qty)
            self._broadcast_po_updated(item, action='phase_updated')
            return Response(self.get_serializer(item).data)

        update_fields = ['updated_at']
        if not source_step or source_step.phase_id == item.current_phase_id:
            item.phase_completed_qty = new_qty
            update_fields.append('phase_completed_qty')

        is_last_route_phase = bool(routes and source_step and source_step.id == routes[-1].id)
        if (old_phase and old_phase.is_terminal) or is_last_route_phase or (not routes and False):
            item.received_qty = new_qty
            update_fields.append('received_qty')
        item.save(update_fields=update_fields)

        if delta > 0 and next_route_step:
            next_resp = next_route_step.responsible_person or next_route_step.phase.default_responsible_person
            self._notify_phase_recipient(item, request.user, next_resp, next_route_step.phase, delta)
            POItemPhaseLog.objects.create(
                po_item=item,
                from_phase=old_phase,
                to_phase=next_route_step.phase,
                vendor_name=next_route_step.vendor.name if next_route_step.vendor else 'In-House',
                responsible_person=next_resp,
                qty_received_delta=delta,
                remarks=remarks or f'{delta} pcs moved from {phase_label} → {next_route_step.phase.name} ({new_qty}/{ordered} completed)',
                changed_by=request.user,
            )
        else:
            POItemPhaseLog.objects.create(
                po_item=item,
                from_phase=old_phase,
                to_phase=old_phase,
                vendor_name=(source_step.vendor.name if source_step and source_step.vendor else (item.vendor.name if item.vendor else '')),
                responsible_person=(source_step.responsible_person if source_step else item.responsible_person),
                qty_received_delta=delta,
                remarks=remarks or f'{phase_label} completed: {new_qty}/{ordered} pcs',
                changed_by=request.user,
            )
        self._broadcast_po_updated(item, action='phase_updated')
        return Response(self.get_serializer(item).data)

    @action(detail=True, methods=['post'])
    def send_reminder(self, request, pk=None):
        item = self.get_object()
        User = get_user_model()
        recipient_id = request.data.get('recipient_id')
        recipient = None
        if recipient_id:
            recipient = User.objects.filter(id=recipient_id, is_active=True).first()
        elif item.responsible_person:
            name = item.responsible_person.strip()
            recipient = (
                User.objects.filter(is_active=True)
                .filter(
                    Q(username__iexact=name)
                    | Q(first_name__iexact=name)
                    | Q(last_name__iexact=name)
                )
                .first()
            )
            if not recipient:
                for u in User.objects.filter(is_active=True):
                    if u.get_full_name().strip().lower() == name.lower():
                        recipient = u
                        break

        if not recipient:
            return Response(
                {
                    'error': (
                        f'No active user account found for "{item.responsible_person or "unassigned"}". '
                        'Please select a recipient user from the dropdown.'
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        phase_label = item.current_phase.name if item.current_phase else 'Current Phase'
        custom_msg = str(request.data.get('message') or '').strip()
        title = f'PO Phase Alert: {item.po_number} ({item.drawing_number})'
        message = custom_msg or (
            f'PO {item.po_number} ({item.drawing_number} · {item.item_name}) has been in '
            f'"{phase_label}" for {item.days_in_phase} day(s)'
            + (f' (Phase deadline: {item.phase_deadline.strftime("%d/%m/%Y")})' if item.phase_deadline else '')
            + (f' at vendor {item.vendor.name}' if item.vendor else '')
            + f'. Delivery date: {item.delivery_date.strftime("%d/%m/%Y")}.'
        )

        from apps.document_control.models import DCRNotification

        notification = DCRNotification.objects.create(
            recipient=recipient,
            title=title,
            message=message,
            action_type=DCRNotification.ActionType.GENERAL,
            action_url='/store/po-manager',
        )
        try:
            channel_layer = get_channel_layer()
            if channel_layer is not None:
                async_to_sync(channel_layer.group_send)(
                    f'user_notifications_{recipient.id}',
                    {
                        'type': 'task_assigned_notification',
                        'data': {
                            'id': notification.id,
                            'title': notification.title,
                            'message': notification.message,
                            'action_type': notification.action_type,
                            'action_url': notification.action_url,
                            'is_read': notification.is_read,
                            'created_at': notification.created_at.isoformat(),
                        },
                    },
                )
        except Exception:
            pass

        item.last_reminder_sent_at = timezone.now()
        item.save(update_fields=['last_reminder_sent_at', 'updated_at'])
        POItemPhaseLog.objects.create(
            po_item=item,
            from_phase=item.current_phase,
            to_phase=item.current_phase,
            vendor_name=item.vendor.name if item.vendor else '',
            responsible_person=item.responsible_person,
            remarks=f'In-app reminder sent to {recipient.get_full_name() or recipient.username}: {message}',
            changed_by=request.user,
        )
        return Response({
            'sent_to': recipient.get_full_name() or recipient.username,
            'item': self.get_serializer(item).data,
        })

    @action(detail=False, methods=['post'])
    @track_bulk_change
    def bulk_update(self, request):
        ids = request.data.get('ids') or []
        if not ids:
            return Response({'error': 'No items selected.'}, status=status.HTTP_400_BAD_REQUEST)

        phase_id = request.data.get('current_phase')
        vendor_id = request.data.get('vendor')
        responsible = request.data.get('responsible_person')
        is_outsourced = request.data.get('is_outsourced')

        items = list(PurchaseOrderItem.objects.select_related('current_phase', 'vendor').filter(id__in=ids))
        new_phase = ProductionPhase.objects.filter(id=phase_id).first() if phase_id else None
        new_vendor = Vendor.objects.filter(id=vendor_id).first() if vendor_id else None

        with transaction.atomic():
            logs = []
            now = timezone.now()
            for item in items:
                old_phase = item.current_phase
                phase_changed = bool(new_phase and (not old_phase or old_phase.id != new_phase.id))
                if new_phase:
                    item.current_phase = new_phase
                if phase_changed:
                    item.phase_entered_at = now
                    item.phase_deadline = self._default_phase_deadline(new_phase)
                    item.phase_completed_qty = 0
                    if self._is_dispatch_ready_phase(new_phase):
                        item.received_qty = item.ordered_qty
                if vendor_id is not None:
                    item.vendor = new_vendor
                if responsible is not None:
                    item.responsible_person = str(responsible).strip()
                if is_outsourced is not None:
                    item.is_outsourced = bool(is_outsourced)
                logs.append(
                    POItemPhaseLog(
                        po_item=item,
                        from_phase=old_phase,
                        to_phase=item.current_phase,
                        vendor_name=item.vendor.name if item.vendor else '',
                        responsible_person=item.responsible_person,
                        remarks='Bulk update',
                        changed_by=request.user,
                    )
                )
            if items:
                PurchaseOrderItem.objects.bulk_update(
                    items,
                    [
                        'current_phase', 'phase_entered_at', 'phase_deadline',
                        'phase_completed_qty', 'received_qty', 'vendor',
                        'responsible_person', 'is_outsourced',
                    ],
                )
                POItemPhaseLog.objects.bulk_create(logs)
        return Response({'updated_count': len(items)})

    @action(detail=False, methods=['get'])
    def punctuality(self, request):
        from datetime import date
        from .models import POPunctualityCommitment
        from .punctuality import summarize
        today = timezone.localdate()
        month = today.replace(day=1)
        for _ in range(5):
            month = (month - timedelta(days=1)).replace(day=1)
        try:
            start = date.fromisoformat(request.query_params.get('start', month.isoformat()))
            end = date.fromisoformat(request.query_params.get('end', today.isoformat()))
            minimum = int(request.query_params.get('minimum', '5'))
            source = request.query_params.get('source', 'recorded')
            scope = request.query_params.get('scope')
            if scope not in (None, 'customer', 'phase', 'person'):
                raise ValueError
            if start > end or (end - start).days > 1096 or not 1 <= minimum <= 100 or source not in ('recorded', 'demo', 'local'):
                raise ValueError
            context_client = request.query_params.get('context_client')
            if context_client:
                context_client = int(context_client)
            person = (request.query_params.get('person') or '').strip().casefold()
            if len(person) > 120:
                raise ValueError
            client = request.query_params.get('client')
            phase = request.query_params.get('phase')
            if client:
                client = int(client)
            if phase:
                phase = int(phase)
        except (ValueError, TypeError):
            return Response({'error': 'Use valid dates (up to 3 years), a source of recorded/demo, and a minimum sample count from 1 to 100.'}, status=400)
        if source == 'local':
            database = settings.DATABASES['default']
            local_enabled = settings.DEBUG and database.get('HOST') in ('localhost', '127.0.0.1', '::1') and database.get('NAME', '').startswith('ledger_store_po_local') and str(database.get('PORT') or '5432') == '5432'
            if local_enabled:
                records = POPunctualityCommitment.objects.filter(Q(source='recorded') | Q(source='demo', key__startswith='local-history-') | Q(source='demo', po_item__notes__startswith='[LOCAL-PPC-FIXTURE]'))
            else:
                records = POPunctualityCommitment.objects.filter(source='recorded')
        else:
            records = POPunctualityCommitment.objects.filter(source=source)
        if context_client:
            records = records.filter(client_key=context_client)
        options = {'customers': list(records.filter(scope='customer').values('client_key', 'client_name').distinct()), 'phases': list(records.filter(scope='phase').values('phase_key', 'phase_name').distinct())}
        people = {name.strip().casefold(): name.strip() for name in records.filter(scope='phase').values_list('responsible_person', flat=True) if name.strip()}
        options['people'] = [{'key': key, 'name': name} for key, name in sorted(people.items())]
        all_records = list(records.filter(due_date__gte=start, due_date__lte=min(end, today - timedelta(days=1))))
        global_result = summarize(all_records, start, end, today, minimum)
        selected = [record for record in all_records if (not scope or record.scope == ('phase' if scope == 'person' else scope)) and (scope != 'person' or record.responsible_person.strip()) and (not client or record.client_key == client) and (not phase or record.phase_key == phase) and (not person or record.responsible_person.strip().casefold() == person)]
        result = summarize(selected, start, end, today, minimum)
        result['customers'] = global_result['customers']
        result['phases'] = global_result['phases']
        result['people'] = global_result['people']
        result.update({'source': source, 'options': options, 'has_demo': POPunctualityCommitment.objects.filter(source='demo').exists(), 'has_recorded': POPunctualityCommitment.objects.filter(source='recorded').exists(), 'baseline_excluded': POPunctualityCommitment.objects.filter(source='baseline').count()})
        return Response(result)

    @action(detail=False, methods=['get'])
    def completion_cards(self, request):
        from .completion_cards import completion_cards
        from .models import POPunctualityCommitment
        try:
            start = date.fromisoformat(request.query_params['start']) if request.query_params.get('start') else None
            end = date.fromisoformat(request.query_params['end']) if request.query_params.get('end') else None
        except ValueError:
            return Response({'detail': 'Use YYYY-MM-DD dates.'}, status=status.HTTP_400_BAD_REQUEST)
        if start and end and start > end:
            return Response({'detail': 'From date must be on or before To date.'}, status=status.HTTP_400_BAD_REQUEST)
        excluded = Q(po_number__startswith='DEMO-') | Q(notes__contains='[PPC-DASHBOARD-DEMO]')
        matched_ids = set(self.get_queryset().exclude(excluded).values_list('pk', flat=True))
        orders = list(PurchaseOrderItem.objects.exclude(excluded).select_related('client', 'current_phase', 'vendor')
            .prefetch_related('phase_routes__phase', 'phase_routes__vendor', 'phase_routes__vendors'))
        due_dates = dict(POPunctualityCommitment.objects.filter(scope='customer', po_item_id__in=[item.pk for item in orders])
            .order_by('-created_at').values_list('po_item_id', 'due_date'))
        return Response(completion_cards(orders, matched_ids, timezone.localdate(), due_dates, start=start, end=end))

    @action(detail=False, methods=['get'])
    def performance(self, request):
        from .models import POPunctualityCommitment
        from .performance import completed_performance
        today = timezone.localdate()
        month = today.replace(day=1)
        for _ in range(5):
            month = (month - timedelta(days=1)).replace(day=1)
        try:
            start = date.fromisoformat(request.query_params.get('start', month.isoformat()))
            end = date.fromisoformat(request.query_params.get('end', today.isoformat()))
            minimum = int(request.query_params.get('minimum', '5'))
            client = request.query_params.get('client')
            client = int(client) if client else None
            if start > end or (end - start).days > 1096 or not 1 <= minimum <= 100:
                raise ValueError
        except (ValueError, TypeError):
            return Response({'error': 'Choose a valid date range up to 3 years and a minimum sample size from 1 to 100.'}, status=400)
        database = settings.DATABASES['default']
        local = settings.DEBUG and database.get('HOST') in ('localhost', '127.0.0.1', '::1') and database.get('NAME', '').startswith('ledger_store_po_local') and str(database.get('PORT') or '5432') == '5432'
        sources = Q(source='recorded')
        if local:
            sources |= Q(source='demo', key__startswith='local-history-') | Q(source='demo', po_item__notes__startswith='[LOCAL-PPC-FIXTURE]')
        records = POPunctualityCommitment.objects.filter(sources).select_related('po_item')
        orders = PurchaseOrderItem.objects.select_related('client', 'current_phase').prefetch_related('phase_routes').exclude(Q(po_number__startswith='DEMO-') | Q(notes__contains='[PPC-DASHBOARD-DEMO]'))
        if client is not None:
            records = records.filter(client_key=client)
            orders = orders.filter(client_id=client)
        return Response(completed_performance(list(records), list(orders), start, end, today, minimum,
            lookup=request.query_params.get('lookup', '')[:120], person=request.query_params.get('person', '')[:120]))

    @action(detail=False, methods=['get'])
    def summary(self, request):
        today = timezone.localdate()
        all_items = list(
            PurchaseOrderItem.objects.select_related('client', 'current_phase', 'vendor').all()
        )
        open_items = [i for i in all_items if not (i.current_phase and i.current_phase.is_terminal)]

        overdue = sum(1 for i in open_items if i.delivery_date < today)
        due_7 = sum(1 for i in open_items if today <= i.delivery_date <= today + timedelta(days=7))
        due_15 = sum(1 for i in open_items if today + timedelta(days=7) < i.delivery_date <= today + timedelta(days=15))
        urgent = sum(1 for i in open_items if i.is_urgent)
        outsourced = sum(1 for i in open_items if i.is_outsourced)
        ready = sum(1 for i in open_items if i.current_phase and i.current_phase.slug == 'ready-for-delivery')

        phase_map = {}
        for ph in ProductionPhase.objects.filter(is_active=True).order_by('sort_order'):
            phase_map[ph.id] = {
                'id': ph.id,
                'name': ph.name,
                'color': ph.color,
                'default_lead_days': ph.default_lead_days,
                'is_terminal': ph.is_terminal,
                'item_count': 0,
                'pending_qty': 0,
            }
        for i in open_items:
            if i.current_phase_id in phase_map:
                phase_map[i.current_phase_id]['item_count'] += 1
                phase_map[i.current_phase_id]['pending_qty'] += i.pending_qty

        client_map = {}
        vendor_map = {}
        responsibles = set()
        for i in open_items:
            if i.responsible_person:
                responsibles.add(i.responsible_person)
            cm = client_map.setdefault(i.client_id, {
                'id': i.client_id,
                'name': i.client.name,
                'open_items': 0,
                'pending_qty': 0,
                'overdue': 0,
                'due_7': 0,
            })
            cm['open_items'] += 1
            cm['pending_qty'] += i.pending_qty
            if i.delivery_date < today:
                cm['overdue'] += 1
            elif i.delivery_date <= today + timedelta(days=7):
                cm['due_7'] += 1

            if i.vendor_id:
                vm = vendor_map.setdefault(i.vendor_id, {
                    'id': i.vendor_id,
                    'name': i.vendor.name,
                    'open_items': 0,
                    'pending_qty': 0,
                    'overdue': 0,
                })
                vm['open_items'] += 1
                vm['pending_qty'] += i.pending_qty
                if i.delivery_date < today:
                    vm['overdue'] += 1

        return Response({
            'kpis': {
                'total_open': len(open_items),
                'total_pending_qty': sum(i.pending_qty for i in open_items),
                'overdue': overdue,
                'due_7': due_7,
                'due_15': due_15,
                'urgent': urgent,
                'outsourced': outsourced,
                'ready': ready,
            },
            'phase_load': list(phase_map.values()),
            'client_summary': sorted(client_map.values(), key=lambda x: (-x['overdue'], -x['open_items'])),
            'vendor_summary': sorted(vendor_map.values(), key=lambda x: (-x['open_items'], x['name'])),
            'responsible_list': sorted(responsibles),
        })

    @action(detail=False, methods=['post'])
    def check_feasibility(self, request):
        """
        Estimate whether a new client order can be delivered by requested_delivery_date.
        Baseline rules:
        - Painting required: 45 days baseline (Painting takes 7-8 days)
        - No Painting: 30 days baseline (standard phases take 2-3 days each)
        - Adjusted by existing open load in the selected phases.
        """
        today = timezone.localdate()
        drawing_number = str(request.data.get('drawing_number') or '').strip()
        try:
            ordered_qty = max(1, int(request.data.get('ordered_qty') or 1))
        except (TypeError, ValueError):
            ordered_qty = 1

        req_date = _parse_excel_date(request.data.get('requested_delivery_date'))
        if not req_date:
            return Response({'error': 'Please provide a valid requested delivery date.'}, status=status.HTTP_400_BAD_REQUEST)

        phase_ids = request.data.get('phase_ids') or []
        requires_painting = bool(request.data.get('requires_painting'))

        selected_phases = list(
            ProductionPhase.objects.filter(id__in=phase_ids, is_terminal=False).order_by('sort_order')
        ) if phase_ids else list(
            ProductionPhase.objects.filter(is_active=True, is_terminal=False).order_by('sort_order')
        )

        if not requires_painting:
            requires_painting = any('paint' in p.name.lower() for p in selected_phases)

        baseline_days = 45 if requires_painting else 30
        phase_days_sum = sum((p.default_lead_days or 3) for p in selected_phases)

        open_in_phases = PurchaseOrderItem.objects.filter(
            current_phase__in=selected_phases,
            current_phase__is_terminal=False,
            delivery_date__lte=req_date,
        )
        competing_count = open_in_phases.count()
        competing_qty = sum(i.pending_qty for i in open_in_phases)

        priority_count = open_in_phases.filter(Q(is_urgent=True) | Q(delivery_date__lt=today)).count()
        normal_count = max(0, competing_count - priority_count)
        load_buffer_days = (priority_count // 5) + (normal_count // 10)
        estimated_days = max(baseline_days, phase_days_sum) + load_buffer_days

        # Count forward estimated working days, skipping Mondays (weekday() == 0)
        suggested_date = today
        added_work_days = 0
        while added_work_days < estimated_days:
            suggested_date += timedelta(days=1)
            if suggested_date.weekday() != 0:
                added_work_days += 1

        days_available = (req_date - today).days

        linked_part = self._link_part(drawing_number)
        cycle_mins = 0.0
        if linked_part:
            cycle_mins = sum(
                float(t.cycle_time_mins or 0)
                for t in InspectionTemplate.objects.filter(part=linked_part, is_active=True)
            )
        estimated_machining_hours = round((cycle_mins * ordered_qty) / 60.0, 1) if cycle_mins > 0 else None

        if req_date >= suggested_date + timedelta(days=3):
            verdict = 'FEASIBLE'
        elif req_date >= suggested_date - timedelta(days=3):
            verdict = 'TIGHT'
        else:
            verdict = 'DELAYED'

        phase_breakdown = [
            {
                'id': p.id,
                'name': p.name,
                'lead_days': p.default_lead_days,
                'open_items': open_in_phases.filter(current_phase=p).count(),
            }
            for p in selected_phases
        ]

        return Response({
            'verdict': verdict,
            'requires_painting': requires_painting,
            'baseline_days': baseline_days,
            'phase_days_sum': phase_days_sum,
            'load_buffer_days': load_buffer_days,
            'priority_items_count': priority_count,
            'normal_items_count': normal_count,
            'estimated_days': estimated_days,
            'days_available': days_available,
            'suggested_delivery_date': suggested_date.isoformat(),
            'competing_items_count': competing_count,
            'competing_pending_qty': competing_qty,
            'linked_part_number': linked_part.part_number if linked_part else None,
            'estimated_machining_hours': estimated_machining_hours,
            'phase_breakdown': phase_breakdown,
        })

    @action(detail=False, methods=['post'])
    def import_excel(self, request):
        upload = request.FILES.get('file')
        if not upload:
            return Response({'error': 'Please upload an .xlsx or .csv file.'}, status=status.HTTP_400_BAD_REQUEST)

        filename = (upload.name or '').lower()
        rows_to_import = []

        if filename.endswith('.csv'):
            decoded = upload.read().decode('utf-8-sig', errors='ignore')
            reader = list(csv.reader(io.StringIO(decoded)))
            rows_to_import.append(('Sheet1', reader))
        else:
            wb = openpyxl.load_workbook(upload, data_only=True)
            for sname in wb.sheetnames:
                ws = wb[sname]
                sheet_rows = [[cell.value for cell in row] for row in ws.iter_rows()]
                rows_to_import.append((sname, sheet_rows))

        created_count = 0
        skipped_count = 0

        with transaction.atomic():
            for sheet_name, sheet_rows in rows_to_import:
                header_idx = None
                col_map = {}
                for idx, row in enumerate(sheet_rows):
                    norm = [str(c or '').strip().lower() for c in row]
                    if any('p.o' in c or c in ('po no', 'po_no', 'po number') for c in norm) and any('drg' in c or 'item' in c for c in norm):
                        header_idx = idx
                        for c_idx, cell_text in enumerate(norm):
                            if 'p.o' in cell_text or cell_text in ('po no', 'po_no', 'po number'):
                                col_map['po'] = c_idx
                            elif 'line' in cell_text:
                                col_map['line'] = c_idx
                            elif 'drg' in cell_text or 'drawing' in cell_text:
                                col_map['drg'] = c_idx
                            elif 'item' in cell_text:
                                col_map['item'] = c_idx
                            elif 'qty' in cell_text:
                                col_map['qty'] = c_idx
                            elif 'delivery' in cell_text or 'date' in cell_text:
                                col_map['date'] = c_idx
                            elif 'status' in cell_text or 'phase' in cell_text:
                                col_map['status'] = c_idx
                            elif 'supp' in cell_text or 'vend' in cell_text:
                                col_map['vendor'] = c_idx
                            elif 'resp' in cell_text:
                                col_map['resp'] = c_idx
                            elif 'stock' in cell_text:
                                col_map['stock'] = c_idx
                            elif 'party' in cell_text or 'client' in cell_text:
                                col_map['party'] = c_idx
                        # Check for urgent flag column (usually between line and drg)
                        if 'line' in col_map and 'drg' in col_map and col_map['drg'] - col_map['line'] == 2:
                            col_map['urgent'] = col_map['line'] + 1
                        break

                if header_idx is None:
                    continue

                for row in sheet_rows[header_idx + 1:]:
                    def _cell(key):
                        ci = col_map.get(key)
                        return row[ci] if ci is not None and ci < len(row) else None

                    po_no = str(_cell('po') or '').strip()
                    drg_no = str(_cell('drg') or '').strip()
                    item_name = str(_cell('item') or '').strip()
                    if not po_no or not (drg_no or item_name):
                        skipped_count += 1
                        continue

                    deliv_date = _parse_excel_date(_cell('date')) or (timezone.localdate() + timedelta(days=30))
                    try:
                        qty = max(1, int(float(_cell('qty') or 1)))
                    except (TypeError, ValueError):
                        qty = 1

                    stock_qty = min(qty, _parse_stock_qty(_cell('stock')))
                    line_no = str(_cell('line') or '').strip()
                    is_urgent = str(_cell('urgent') or '').strip().upper() == 'U'

                    party_name = str(_cell('party') or '').strip()
                    if not party_name:
                        party_name = sheet_name if sheet_name.lower() not in ('sheet1', 'sheet 1', 'po') else 'General Client'
                    client, _ = ClientParty.objects.get_or_create(name=party_name[:150])

                    phase = _resolve_phase(_cell('status'))
                    vendor_raw = str(_cell('vendor') or '').strip()
                    vendor = None
                    if vendor_raw:
                        vendor, _ = Vendor.objects.get_or_create(name=vendor_raw[:150])

                    resp = str(_cell('resp') or '').strip()
                    requires_painting = 'paint' in phase.name.lower()
                    linked_part = self._link_part(drg_no)

                    item = PurchaseOrderItem.objects.create(
                        po_number=po_no[:60],
                        line_number=line_no[:20],
                        client=client,
                        is_urgent=is_urgent,
                        drawing_number=drg_no[:100] or item_name[:100],
                        part=linked_part,
                        item_name=item_name[:255] or drg_no[:255],
                        ordered_qty=qty,
                        received_qty=stock_qty,
                        delivery_date=deliv_date,
                        requires_painting=requires_painting,
                        current_phase=phase,
                        phase_entered_at=timezone.now(),
                        phase_deadline=self._default_phase_deadline(phase),
                        is_outsourced=bool(vendor) or phase.default_is_outsourced,
                        vendor=vendor,
                        responsible_person=resp[:120],
                        created_by=request.user,
                    )
                    POItemPhaseLog.objects.create(
                        po_item=item,
                        to_phase=phase,
                        vendor_name=vendor.name if vendor else '',
                        responsible_person=item.responsible_person,
                        qty_received_delta=stock_qty,
                        remarks=f'Imported from {upload.name} ({sheet_name})',
                        changed_by=request.user,
                    )
                    capture(None, snapshot(item), timezone.now())
                    created_count += 1

        return Response({
            'created_count': created_count,
            'skipped_count': skipped_count,
        })

    @action(detail=False, methods=['get'])
    def ai_insights(self, request):
        """
        Fact-verified AI Insights using Groq API (with deterministic fallback).
        Cache key is tied to (item_count, max_updated_at) so any PO change invalidates stale insights.
        """
        today = timezone.localdate()
        force_refresh = request.query_params.get('refresh') == 'true'
        agg = PurchaseOrderItem.objects.aggregate(max_upd=Max('updated_at'))
        total_count = PurchaseOrderItem.objects.count()
        cache_key = f"po_ai_insights_{total_count}_{agg['max_upd'].isoformat() if agg['max_upd'] else 'empty'}_{today.isoformat()}"

        if not force_refresh:
            cached = cache.get(cache_key)
            if cached:
                return Response(cached)

        open_items = list(
            PurchaseOrderItem.objects.select_related('client', 'current_phase', 'vendor')
            .filter(current_phase__is_terminal=False)
            .order_by('delivery_date', '-is_urgent', 'id')
        )

        if not open_items:
            payload = {
                'source': 'Fact Engine',
                'generated_at': timezone.now().isoformat(),
                'executive_summary': 'No open purchase orders require attention right now.',
                'insights': [],
            }
            cache.set(cache_key, payload, timeout=1800)
            return Response(payload)

        # 1. Build 100% verified fact records from live DB
        overdue_items = [i for i in open_items if i.delivery_date < today]
        urgent_items = [i for i in open_items if i.is_urgent]
        due_soon_items = [i for i in open_items if today <= i.delivery_date <= today + timedelta(days=7)]
        phase_overdue_items = [i for i in open_items if i.is_phase_overdue]

        vendor_groups = {}
        resp_groups = {}
        item_lookup = {}
        for i in open_items:
            item_lookup[i.id] = {
                'id': i.id,
                'po_number': i.po_number,
                'drawing_number': i.drawing_number,
                'item_name': i.item_name,
                'client_name': i.client.name if i.client else '',
                'pending_qty': i.pending_qty,
                'delivery_date': i.delivery_date.strftime('%d/%m/%Y'),
                'days_remaining': i.days_remaining,
                'phase_name': i.current_phase.name if i.current_phase else '',
                'days_in_phase': i.days_in_phase,
                'is_phase_overdue': i.is_phase_overdue,
                'phase_timing_status': i.phase_timing['status'],
                'vendor_name': i.vendor.name if i.vendor else 'In-House',
                'responsible_person': i.responsible_person or '',
                'is_urgent': i.is_urgent,
                'last_reminder_sent_at': i.last_reminder_sent_at.isoformat() if i.last_reminder_sent_at else None,
            }
            if i.vendor_id:
                vg = vendor_groups.setdefault(i.vendor.name, {'vendor_id': i.vendor_id, 'vendor': i.vendor.name, 'open_count': 0, 'overdue_count': 0, 'pending_qty': 0, 'top_item_ids': []})
                vg['open_count'] += 1
                vg['pending_qty'] += i.pending_qty
                if i.delivery_date < today:
                    vg['overdue_count'] += 1
                if len(vg['top_item_ids']) < 10:
                    vg['top_item_ids'].append(i.id)
            if i.responsible_person:
                rg = resp_groups.setdefault(i.responsible_person, {'person': i.responsible_person, 'open_count': 0, 'overdue_count': 0, 'urgent_count': 0, 'top_item_id': i.id})
                rg['open_count'] += 1
                if i.delivery_date < today:
                    rg['overdue_count'] += 1
                if i.is_urgent:
                    rg['urgent_count'] += 1

        facts_snapshot = {
            'today': today.strftime('%d/%m/%Y'),
            'totals': {
                'open_items': len(open_items),
                'overdue_items': len(overdue_items),
                'due_within_7_days': len(due_soon_items),
                'urgent_items': len(urgent_items),
                'phase_overdue_items': len(phase_overdue_items),
            },
            'top_overdue_and_urgent': [item_lookup[i.id] for i in (overdue_items + [u for u in urgent_items if u not in overdue_items])[:10]],
            'top_vendor_bottlenecks': sorted(vendor_groups.values(), key=lambda x: (-x['overdue_count'], -x['open_count']))[:5],
            'by_responsible_person': sorted(resp_groups.values(), key=lambda x: (-x['overdue_count'], -x['open_count']))[:6],
        }

        # 2. Deterministic rule-based insights (always 100% factual, also serves as fallback)
        deterministic_insights = []
        for u in urgent_items[:3]:
            d = item_lookup[u.id]
            deterministic_insights.append({
                'priority': 'HIGH',
                'category': 'delivery_risk',
                'title': f"Urgent PO {d['po_number']} ({d['drawing_number']}) in {d['phase_name']}",
                'instruction': (
                    f"{d['item_name']} ({d['pending_qty']} pcs) is marked Urgent (U) and "
                    + (f"is {abs(d['days_remaining'])}d overdue " if d['days_remaining'] < 0 else f"due in {d['days_remaining']}d ")
                    + f"({d['delivery_date']}) at {d['vendor_name']}. Follow up immediately."
                ),
                'responsible_person': d['responsible_person'],
                'primary_item_id': u.id,
                'last_reminder_sent_at': d['last_reminder_sent_at'],
                'facts': [f"PO {d['po_number']}", f"{d['pending_qty']} pcs", d['phase_name'], d['vendor_name'], f"Due {d['delivery_date']}"],
            })

        for po_stuck in sorted(phase_overdue_items, key=lambda x: -x.days_in_phase)[:3]:
            d = item_lookup[po_stuck.id]
            if not any(ins.get('primary_item_id') == po_stuck.id and ins.get('category') == 'phase_stuck' for ins in deterministic_insights):
                deterministic_insights.append({
                    'priority': 'HIGH' if d['days_remaining'] <= 2 else 'MEDIUM',
                    'category': 'phase_stuck',
                    'title': f"Held {d['days_in_phase']}d in {d['phase_name']}: PO {d['po_number']}",
                    'instruction': (
                        f"{d['responsible_person'] or d['vendor_name']} has held {d['drawing_number']} ({d['pending_qty']} pcs) "
                        f"in {d['phase_name']} for {d['days_in_phase']} days (past phase lead time). Push to next phase."
                    ),
                    'responsible_person': d['responsible_person'],
                    'primary_item_id': po_stuck.id,
                    'last_reminder_sent_at': d['last_reminder_sent_at'],
                    'facts': [f"PO {d['po_number']}", f"Held {d['days_in_phase']}d", d['phase_name'], d['responsible_person'] or d['vendor_name']],
                })

        for vg in facts_snapshot['top_vendor_bottlenecks'][:2]:
            if vg['overdue_count'] > 0 or vg['open_count'] >= 3:
                first_id = vg['top_item_ids'][0] if vg['top_item_ids'] else None
                first_item = item_lookup.get(first_id, {})
                related_items = [
                    {
                        'id': item_lookup[iid]['id'],
                        'po_number': item_lookup[iid]['po_number'],
                        'drawing_number': item_lookup[iid]['drawing_number'],
                    }
                    for iid in vg['top_item_ids'] if iid in item_lookup
                ]
                deterministic_insights.append({
                    'priority': 'HIGH' if vg['overdue_count'] > 0 else 'MEDIUM',
                    'category': 'vendor_bottleneck',
                    'title': f"Vendor Bottleneck: {vg['vendor']} ({vg['open_count']} open / {vg['overdue_count']} overdue)",
                    'instruction': (
                        f"{vg['vendor']} currently holds {vg['open_count']} open PO items ({vg['pending_qty']} pcs), "
                        f"with {vg['overdue_count']} past delivery date. Confirm dispatch schedule or split batches."
                    ),
                    'responsible_person': first_item.get('responsible_person', ''),
                    'primary_item_id': first_id,
                    'vendor_id': vg['vendor_id'],
                    'related_items': related_items,
                    'last_reminder_sent_at': first_item.get('last_reminder_sent_at'),
                    'facts': [vg['vendor'], f"{vg['open_count']} items", f"{vg['pending_qty']} pcs", f"{vg['overdue_count']} overdue"],
                })

        for ds in (overdue_items + due_soon_items)[:3]:
            d = item_lookup[ds.id]
            if not any(ins.get('primary_item_id') == ds.id for ins in deterministic_insights):
                deterministic_insights.append({
                    'priority': 'HIGH' if d['days_remaining'] <= 2 else 'MEDIUM',
                    'category': 'delivery_risk',
                    'title': (
                        f"Overdue {abs(d['days_remaining'])}d: PO {d['po_number']} ({d['drawing_number']})"
                        if d['days_remaining'] < 0
                        else f"Due in {d['days_remaining']}d: PO {d['po_number']} ({d['drawing_number']})"
                    ),
                    'instruction': (
                        f"{d['item_name']} ({d['pending_qty']} pcs) for {d['client_name']} is due on {d['delivery_date']} and is in "
                        f"{d['phase_name']} ({d['vendor_name']}). Prioritize completion."
                    ),
                    'responsible_person': d['responsible_person'],
                    'primary_item_id': ds.id,
                    'last_reminder_sent_at': d['last_reminder_sent_at'],
                    'facts': [f"PO {d['po_number']}", f"Due {d['delivery_date']}", d['phase_name'], d['vendor_name']],
                })

        exec_summary = (
            f"{len(open_items)} open PO items ({sum(i.pending_qty for i in open_items)} pcs): "
            f"{len(overdue_items)} overdue, {len(due_soon_items)} due within 7 days, and {len(urgent_items)} marked Urgent."
        )
        source_label = 'Fact Engine (Deterministic)'
        final_insights = deterministic_insights[:8]

        # 3. Call Groq AI if GROQ_API_KEY is configured, strictly grounded in facts_snapshot
        groq_key = (os.environ.get('GROQ_API_KEY') or '').strip()
        groq_model = (os.environ.get('GROQ_MODEL') or 'llama-3.3-70b-versatile').strip()
        if groq_key:
            try:
                system_prompt = (
                    "You are a manufacturing production & PO analyst. "
                    "Given ONLY the verified JSON data below, write a concise executive_summary (1-2 sentences) "
                    "and 4 to 8 prioritized action cards in strict JSON format: "
                    '{"executive_summary": "...", "insights": [{"priority": "HIGH|MEDIUM", "category": "delivery_risk|phase_stuck|vendor_bottleneck", "title": "...", "instruction": "...", "responsible_person": "...", "primary_item_id": <int from input>}]}. '
                    "CRITICAL RULES: "
                    "1. Use ONLY exact PO numbers, quantities, dates, vendor names, phase names, responsible persons, and primary_item_id values present in the JSON. "
                    "2. NEVER invent, estimate, or alter any number, date, or ID. "
                    "3. Keep instructions clear, direct, and actionable for the admin and responsible person."
                )
                resp = requests.post(
                    'https://api.groq.com/openai/v1/chat/completions',
                    headers={
                        'Authorization': f'Bearer {groq_key}',
                        'Content-Type': 'application/json',
                    },
                    json={
                        'model': groq_model,
                        'temperature': 0.1,
                        'response_format': {'type': 'json_object'},
                        'messages': [
                            {'role': 'system', 'content': system_prompt},
                            {'role': 'user', 'content': json.dumps(facts_snapshot)},
                        ],
                    },
                    timeout=15,
                )
                if resp.status_code == 200:
                    raw_content = resp.json()['choices'][0]['message']['content']
                    parsed = json.loads(raw_content)
                    ai_cards = []
                    for card in (parsed.get('insights') or [])[:8]:
                        pid = card.get('primary_item_id')
                        if pid in item_lookup:
                            real = item_lookup[pid]
                            cat = str(card.get('category') or '').strip().lower()
                            if cat not in ('delivery_risk', 'phase_stuck', 'vendor_bottleneck'):
                                cat = 'phase_stuck' if real.get('is_phase_overdue') else 'delivery_risk'
                            vg_match = next((v for v in vendor_groups.values() if v['vendor'] == real.get('vendor_name')), None) if cat == 'vendor_bottleneck' else None
                            related_items = [
                                {
                                    'id': item_lookup[iid]['id'],
                                    'po_number': item_lookup[iid]['po_number'],
                                    'drawing_number': item_lookup[iid]['drawing_number'],
                                }
                                for iid in (vg_match['top_item_ids'] if vg_match else []) if iid in item_lookup
                            ]
                            ai_cards.append({
                                'priority': 'HIGH' if str(card.get('priority')).upper() == 'HIGH' else 'MEDIUM',
                                'category': cat,
                                'title': str(card.get('title') or '').strip() or f"PO {real['po_number']} ({real['drawing_number']})",
                                'instruction': str(card.get('instruction') or '').strip(),
                                'responsible_person': real['responsible_person'] or str(card.get('responsible_person') or ''),
                                'primary_item_id': pid,
                                'vendor_id': vg_match['vendor_id'] if vg_match else None,
                                'related_items': related_items,
                                'last_reminder_sent_at': real.get('last_reminder_sent_at'),
                                'facts': [
                                    f"PO {real['po_number']}",
                                    f"{real['pending_qty']} pcs",
                                    real['phase_name'],
                                    real['vendor_name'],
                                    f"Due {real['delivery_date']}",
                                ],
                            })
                    if ai_cards:
                        final_insights = ai_cards
                        if parsed.get('executive_summary'):
                            exec_summary = str(parsed['executive_summary']).strip()
                        source_label = f'Groq AI ({groq_model}) · Fact-Verified'
            except Exception:
                pass

        payload = {
            'source': source_label,
            'generated_at': timezone.now().isoformat(),
            'totals': facts_snapshot['totals'],
            'executive_summary': exec_summary,
            'insights': final_insights,
        }
        cache.set(cache_key, payload, timeout=1800)
        return Response(payload)

    @action(detail=False, methods=['post'])
    def ai_ask(self, request):
        """Interactive fact-verified Q&A over live open PO items."""
        question = str(request.data.get('question') or '').strip()
        if not question:
            return Response({'error': 'Please enter a question.'}, status=400)

        open_items = list(
            PurchaseOrderItem.objects.select_related('client', 'current_phase', 'vendor')
            .filter(current_phase__is_terminal=False)
            .order_by('delivery_date', '-is_urgent', 'id')
        )
        if not open_items:
            return Response({
                'source': 'Fact Engine',
                'answer': 'There are currently no open purchase orders in the system.',
                'matched_items': [],
            })

        item_lookup = {}
        rows = []
        for i in open_items:
            row = {
                'id': i.id,
                'po_number': i.po_number,
                'line_number': i.line_number,
                'client_name': i.client.name if i.client else '',
                'drawing_number': i.drawing_number,
                'item_name': i.item_name,
                'pending_qty': i.pending_qty,
                'ordered_qty': i.ordered_qty,
                'delivery_date': i.delivery_date.strftime('%d/%m/%Y'),
                'days_remaining': i.days_remaining,
                'phase_name': i.current_phase.name if i.current_phase else '',
                'days_in_phase': i.days_in_phase,
                'is_phase_overdue': i.is_phase_overdue,
                'phase_timing_status': i.phase_timing['status'],
                'vendor_name': i.vendor.name if i.vendor else 'In-House',
                'responsible_person': i.responsible_person or '',
                'is_urgent': i.is_urgent,
            }
            item_lookup[i.id] = row
            rows.append(row)

        # Deterministic fallback matcher
        q_low = question.lower()
        matched_rows = []
        for r in rows:
            hay = ' '.join([
                r['po_number'], r['client_name'], r['drawing_number'], r['item_name'],
                r['phase_name'], r['vendor_name'], r['responsible_person'],
            ]).lower()
            tokens = [t for t in q_low.replace('?', '').split() if len(t) >= 3]
            if any(t in hay for t in tokens):
                matched_rows.append(r)

        if not matched_rows:
            if 'overdue' in q_low or 'late' in q_low or 'fire' in q_low or 'critical' in q_low:
                matched_rows = [r for r in rows if r['days_remaining'] < 0 or r['is_urgent'] or r['days_remaining'] <= 2]
            elif 'stuck' in q_low or 'hold' in q_low or 'long' in q_low:
                matched_rows = sorted([r for r in rows if r['phase_timing_status'] in ('warning', 'today', 'overdue')], key=lambda x: -x['days_in_phase'])
            elif 'vendor' in q_low or 'outsource' in q_low or 'bottleneck' in q_low:
                matched_rows = [r for r in rows if r['vendor_name'] != 'In-House']
            else:
                matched_rows = rows[:5]

        matched_rows = matched_rows[:6]
        source_label = 'Fact Engine (Deterministic)'
        if matched_rows:
            summary_lines = [
                f"PO {r['po_number']} ({r['client_name']} · {r['drawing_number']}): {r['pending_qty']} pcs in {r['phase_name']} ({r['vendor_name']}, Resp: {r['responsible_person'] or 'Unassigned'}), "
                + (f"{abs(r['days_remaining'])}d overdue" if r['days_remaining'] < 0 else f"{r['days_remaining']}d left")
                for r in matched_rows[:4]
            ]
            answer = f"Found {len(matched_rows)} matching open PO item(s):\n• " + "\n• ".join(summary_lines)
        else:
            answer = f"No open PO items directly matched \"{question}\"."

        groq_key = (os.environ.get('GROQ_API_KEY') or '').strip()
        groq_model = (os.environ.get('GROQ_MODEL') or 'llama-3.3-70b-versatile').strip()
        if groq_key:
            try:
                system_prompt = (
                    "You are a manufacturing PO & production assistant. Answer the user's question concisely using ONLY the verified open PO JSON data provided. "
                    'Return strict JSON: {"answer": "...", "matched_item_ids": [<int ids from input>]}. '
                    "CRITICAL: Never invent PO numbers, quantities, dates, vendor names, or IDs. Include up to 6 relevant item IDs in matched_item_ids."
                )
                resp = requests.post(
                    'https://api.groq.com/openai/v1/chat/completions',
                    headers={'Authorization': f'Bearer {groq_key}', 'Content-Type': 'application/json'},
                    json={
                        'model': groq_model,
                        'temperature': 0.1,
                        'response_format': {'type': 'json_object'},
                        'messages': [
                            {'role': 'system', 'content': system_prompt},
                            {'role': 'user', 'content': json.dumps({'question': question, 'today': timezone.localdate().strftime('%d/%m/%Y'), 'open_items': rows[:40]})},
                        ],
                    },
                    timeout=15,
                )
                if resp.status_code == 200:
                    parsed = json.loads(resp.json()['choices'][0]['message']['content'])
                    if parsed.get('answer'):
                        answer = str(parsed['answer']).strip()
                        source_label = f'Groq AI ({groq_model}) · Fact-Verified'
                    ids = [mid for mid in (parsed.get('matched_item_ids') or []) if mid in item_lookup]
                    if ids:
                        matched_rows = [item_lookup[mid] for mid in ids[:6]]
            except Exception:
                pass

        return Response({
            'source': source_label,
            'answer': answer,
            'matched_items': matched_rows,
        })

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def my_orders(self, request):
        """Return open PO items allocated to the logged-in user + phases & users for handover."""
        user = request.user
        candidates = {
            (user.username or '').strip(),
            (user.first_name or '').strip(),
            (user.last_name or '').strip(),
            (user.get_full_name() or '').strip(),
        }
        candidates = {c for c in candidates if c}

        qs = (
            PurchaseOrderItem.objects.select_related('client', 'current_phase', 'vendor', 'part')
            .prefetch_related('logs__from_phase', 'logs__to_phase', 'logs__changed_by', 'phase_routes__phase', 'phase_routes__vendor', 'phase_routes__vendors')
            .filter(current_phase__is_terminal=False)
            .order_by('delivery_date', '-is_urgent', 'id')
        )
        if candidates:
            q_filter = Q()
            for name in candidates:
                q_filter |= Q(responsible_person__iexact=name) | Q(phase_routes__responsible_person__iexact=name)
            candidate_items = list(qs.filter(q_filter).distinct())
            cand_lower = {c.lower() for c in candidates}
            entry_specs = []
            for it in candidate_items:
                routes = list(it.phase_routes.all())
                if not routes:
                    entry_specs.append((it, None, it.ordered_qty or 0, ''))
                    continue

                # Compute phase group number & active status per phase_id
                phase_group_map = {}
                seen_phases = []
                phase_counts = {}
                active_by_phase = {}
                route_bounds = []
                for idx, r in enumerate(routes):
                    if not seen_phases or seen_phases[-1] != r.phase_id:
                        seen_phases.append(r.phase_id)
                        phase_group_map[r.phase_id] = len(seen_phases)
                    phase_counts[r.phase_id] = phase_counts.get(r.phase_id, 0) + 1
                    entered = (it.ordered_qty or 0) if idx == 0 else (routes[idx - 1].completed_qty or 0)
                    active = max(0, entered - (r.completed_qty or 0))
                    if active > 0:
                        active_by_phase[r.phase_id] = True
                    route_bounds.append((r, entered, active))

                matched_any = False
                sub_counters = {}
                for r, entered, active in route_bounds:
                    sub_counters[r.phase_id] = sub_counters.get(r.phase_id, 0) + 1
                    is_mine = (r.responsible_person or '').strip().lower() in cand_lower
                    if not is_mine:
                        continue
                    is_multi_sub = phase_counts.get(r.phase_id, 1) > 1
                    if active > 0 or (is_multi_sub and active_by_phase.get(r.phase_id)):
                        label = f"{phase_group_map[r.phase_id]}.{sub_counters[r.phase_id]}" if is_multi_sub else ''
                        entry_specs.append((it, r, entered, label))
                        matched_any = True

                if not matched_any and (it.responsible_person or '').strip().lower() in cand_lower and not self._is_dispatch_ready_phase(it.current_phase):
                    curr_r = next((r for r in routes if r.phase_id == it.current_phase_id), None)
                    if curr_r:
                        c_idx = routes.index(curr_r)
                        c_ent = (it.ordered_qty or 0) if c_idx == 0 else (routes[c_idx - 1].completed_qty or 0)
                        if max(0, c_ent - (curr_r.completed_qty or 0)) > 0:
                            entry_specs.append((it, curr_r, c_ent, ''))
                    else:
                        entry_specs.append((it, None, it.ordered_qty or 0, ''))
        else:
            entry_specs = []

        serialized_by_id = {
            d['id']: d
            for d in self.get_serializer([spec[0] for spec in entry_specs], many=True).data
        }
        items_data = []
        for it, ur, entered_for_user, step_label in entry_specs:
            d = dict(serialized_by_id[it.id])
            if ur:
                v_names = [v.name for v in ur.vendors.all()]
                if not v_names and ur.vendor:
                    v_names = [ur.vendor.name]
                d['route_id'] = ur.id
                d['step_label'] = step_label
                d['current_phase'] = ur.phase_id
                d['phase_name'] = ur.phase.name
                d['phase_completed_qty'] = ur.completed_qty or 0
                d['ordered_qty'] = entered_for_user
                d['vendor'] = ur.vendor_id
                d['vendor_name'] = ', '.join(v_names) if v_names else 'In-House'
                d['responsible_person'] = ur.responsible_person
            items_data.append(d)

        User = get_user_model()
        users_data = [
            {
                'id': u.id,
                'username': u.username,
                'full_name': (u.get_full_name() or u.username).strip(),
                'role': u.role,
            }
            for u in User.objects.filter(is_active=True).order_by('first_name', 'username')
        ]
        phases_data = ProductionPhaseSerializer(
            ProductionPhase.objects.filter(is_active=True).order_by('sort_order', 'name'),
            many=True,
        ).data

        return Response({
            'count': len(items_data),
            'items': items_data,
            'phases': phases_data,
            'users': users_data,
        })

    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    @track_action_change
    def handover_phase(self, request, pk=None):
        """Allow the responsible user to move partial or full batches to the next phase & notify next person."""
        item = self.get_object()
        next_phase_id = request.data.get('next_phase_id')
        source_route_id = request.data.get('source_route_id')
        next_route_id = request.data.get('next_route_id')
        source_phase_id = request.data.get('source_phase_id') or request.data.get('phase_id')
        next_resp = str(request.data.get('next_responsible_person') or '').strip()
        notes = str(request.data.get('notes') or '').strip()

        next_phase = ProductionPhase.objects.filter(id=next_phase_id, is_active=True).first()
        if not next_phase:
            return Response({'error': 'Please select a valid next phase.'}, status=status.HTTP_400_BAD_REQUEST)
        if not self._is_dispatch_ready_phase(next_phase) and not next_resp:
            return Response({'error': 'Please select or enter the next responsible person.'}, status=status.HTTP_400_BAD_REQUEST)

        qty_delta = 0
        if request.data.get('qty_delta') not in (None, ''):
            try:
                qty_delta = int(request.data.get('qty_delta'))
            except (TypeError, ValueError):
                return Response({'error': 'Invalid quantity.'}, status=status.HTTP_400_BAD_REQUEST)
            if qty_delta < 0:
                return Response({'error': 'Completed quantity cannot be negative.'}, status=status.HTTP_400_BAD_REQUEST)

        user_cands = {
            (request.user.username or '').strip(),
            (request.user.first_name or '').strip(),
            (request.user.last_name or '').strip(),
            (request.user.get_full_name() or '').strip(),
        }
        user_cands = {c for c in user_cands if c}
        routes, step_idx, source_step, entered_qty, active_qty = self._route_step_bounds(
            item, route_id=source_route_id, phase_id=source_phase_id, candidates=None if (source_route_id or source_phase_id) else user_cands
        )

        ordered = item.ordered_qty or 0
        current = (source_step.completed_qty or 0) if source_step else (item.phase_completed_qty or 0)
        max_allowed = entered_qty if source_step else ordered
        remaining = max(0, max_allowed - current)
        if qty_delta > remaining:
            return Response(
                {'error': f'Cannot add {qty_delta} pcs: only {remaining} pcs available ({current}/{max_allowed} already completed).'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        old_phase = source_step.phase if source_step else item.current_phase
        next_route_step = None
        if next_route_id:
            next_route_step = item.phase_routes.filter(id=next_route_id).first()
        if not next_route_step and source_step and step_idx + 1 < len(routes) and routes[step_idx + 1].phase_id == next_phase.id:
            next_route_step = routes[step_idx + 1]
        if not next_route_step:
            next_route_step = item.phase_routes.filter(phase=next_phase).first()

        if source_step and qty_delta > 0:
            source_step.completed_qty = current + qty_delta
            source_step.save(update_fields=['completed_qty'])

        if next_route_step and next_resp:
            next_route_step.responsible_person = next_resp[:120]
            next_route_step.save(update_fields=['responsible_person'])

        if qty_delta > 0 and (current + qty_delta) < ordered:
            update_fields = ['updated_at']
            if not source_step or source_step.phase_id == item.current_phase_id:
                item.phase_completed_qty = current + qty_delta
                update_fields.append('phase_completed_qty')
            is_last_before_ready = self._is_dispatch_ready_phase(next_phase) or bool(
                routes and source_step and source_step.id == routes[-1].id
            )
            if is_last_before_ready:
                item.received_qty = current + qty_delta
                update_fields.append('received_qty')
            item.save(update_fields=update_fields)

            phase_label = old_phase.name if old_phase else 'Current phase'
            POItemPhaseLog.objects.create(
                po_item=item,
                from_phase=old_phase,
                to_phase=next_phase,
                vendor_name=(next_route_step.vendor.name if next_route_step and next_route_step.vendor else (item.vendor.name if item.vendor else '')),
                responsible_person=next_resp or item.responsible_person,
                qty_received_delta=qty_delta,
                remarks=notes or f'{qty_delta} pcs moved from {phase_label} → {next_phase.name} ({current + qty_delta}/{ordered} completed)',
                changed_by=request.user,
            )
            self._notify_phase_recipient(item, request.user, next_resp, next_phase, qty_delta)
            self._broadcast_po_updated(item, action='handover')
            return Response(self.get_serializer(item).data)

        phase_changed = (
            not item.current_phase
            or item.current_phase.id != next_phase.id
            or (source_step and next_route_step and source_step.id != next_route_step.id)
        )
        item.current_phase = next_phase
        if phase_changed:
            item.phase_entered_at = timezone.now()
            item.phase_deadline = self._default_phase_deadline(next_phase, next_route_step)
            item.phase_completed_qty = next_route_step.completed_qty if next_route_step else 0
        if next_resp:
            item.responsible_person = next_resp[:120]
        if next_route_step:
            item.vendor = next_route_step.vendor
            item.is_outsourced = bool(next_route_step.vendor)
        if self._is_dispatch_ready_phase(next_phase):
            item.received_qty = item.ordered_qty
            item.responsible_person = ''
        item.save()

        POItemPhaseLog.objects.create(
            po_item=item,
            from_phase=old_phase,
            to_phase=next_phase,
            vendor_name=item.vendor.name if item.vendor else '',
            responsible_person=item.responsible_person,
            qty_received_delta=qty_delta,
            remarks=notes or f'Handed over via mobile app to {item.responsible_person}',
            changed_by=request.user,
        )
        self._notify_phase_recipient(item, request.user, next_resp, next_phase, qty_delta or None)
        self._broadcast_po_updated(item, action='handover')
        return Response(self.get_serializer(item).data)

    @action(detail=False, methods=['get'])
    def export_excel(self, request):
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = 'PO Manager'
        headers = [
            'PO No.', 'Line No.', 'Urgent', 'Client / Party', 'Drawing No.',
            'Item Name', 'Ordered Qty', 'Received Stock', 'Pending Qty',
            'Delivery Date', 'Phase / Status', 'Outsourced', 'Vendor',
            'Responsible', 'Painting (45d)',
        ]
        ws.append(headers)
        for item in self.get_queryset():
            ws.append([
                item.po_number,
                item.line_number,
                'U' if item.is_urgent else '',
                item.client.name if item.client else '',
                item.drawing_number,
                item.item_name,
                item.ordered_qty,
                item.received_qty,
                item.pending_qty,
                item.delivery_date.strftime('%d/%m/%Y') if item.delivery_date else '',
                item.current_phase.name if item.current_phase else '',
                'Yes' if item.is_outsourced else 'No',
                item.vendor.name if item.vendor else '',
                item.responsible_person,
                'Yes' if item.requires_painting else 'No',
            ])
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        resp = HttpResponse(
            buf.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        resp['Content-Disposition'] = 'attachment; filename="po_manager_export.xlsx"'
        return resp
