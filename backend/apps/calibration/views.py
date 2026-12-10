from datetime import timedelta
from pathlib import Path
from urllib.parse import urlencode

from django.core import signing
from django.db import transaction
from django.http import HttpResponse
from django.db.models import Count, OuterRef, Q, Subquery
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils import timezone
from django.utils.http import content_disposition_header
from rest_framework import generics, status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.exceptions import ValidationError

from apps.users.permissions import IsCalibratorOrAdmin
from apps.users.models import User
from apps.machines.models import Factory

from .models import CalibrationEquipment, CalibrationPlanEntry, CalibrationRecord
from .pdf_generator import generate_calibration_plan_pdf, generate_history_card_pdf
from .serializers import (
    CalibrationEquipmentSerializer,
    CalibrationPlanEntrySerializer,
    CalibrationRecordSerializer,
    CalibrationDispositionSerializer,
    CalibrationResultSerializer,
)


def _equipment_queryset():
    today = timezone.localdate()
    latest = CalibrationRecord.objects.filter(
        equipment=OuterRef('pk'),
        planned_date__year=today.year,
        planned_date__lte=today,
    ).order_by(
        '-calibration_date', '-created_at'
    )
    return CalibrationEquipment.objects.annotate(
        latest_result=Subquery(latest.values('result')[:1]),
        latest_planned_date=Subquery(latest.values('planned_date')[:1]),
        latest_calibration_date=Subquery(latest.values('calibration_date')[:1]),
    )


def _company_details():
    company = Factory.objects.filter(is_active=True).order_by('id').first()
    if not company:
        return {}
    return {
        'name': company.name,
        'code': company.code,
        'address': company.address,
        'location': company.location,
        'contact_email': company.contact_email,
        'phone': company.phone,
        'gstin': company.gstin,
        'industry_type': company.industry_type,
    }


def _plan_year(request):
    try:
        year = int(request.query_params.get('year', timezone.localdate().year))
    except (TypeError, ValueError):
        return None, Response({'year': ['Enter a valid year.']}, status=status.HTTP_400_BAD_REQUEST)
    if not 2000 <= year <= 2100:
        return None, Response({'year': ['Year must be between 2000 and 2100.']}, status=status.HTTP_400_BAD_REQUEST)
    return year, None


def _calibration_plan_rows(year, search='', result='', month='', due=''):
    entries_query = CalibrationPlanEntry.objects.select_related('equipment').filter(
        planned_date__year=year
    )
    if search:
        entries_query = entries_query.filter(
            Q(equipment__equipment_id__icontains=search)
            | Q(equipment__equipment_name__icontains=search)
            | Q(equipment__equipment_type__icontains=search)
            | Q(equipment__history_card_number__icontains=search)
        )
    if str(month).isdigit() and 1 <= int(month) <= 12:
        entries_query = entries_query.filter(planned_date__month=int(month))
    entries = list(entries_query)
    equipment_ids = {entry.equipment_id for entry in entries}
    records_by_equipment = {}
    for record in CalibrationRecord.objects.defer('report_file').filter(
        Q(planned_date__year=year) | Q(calibration_date__year=year),
        equipment_id__in=equipment_ids,
    ):
        records_by_equipment.setdefault(record.equipment_id, []).append(record)

    rows = []
    used_record_ids = set()
    for entry in entries:
        candidates = [
            item for item in records_by_equipment.get(entry.equipment_id, [])
            if item.pk not in used_record_ids
        ]
        candidates = [item for item in candidates if item.planned_date == entry.planned_date]
        record = max(candidates, key=lambda item: item.created_at, default=None)
        # Keep completed work in annual reports, but stop scheduling removed equipment.
        if entry.equipment.archived_at and not record:
            continue
        if record:
            used_record_ids.add(record.pk)
        rows.append({
            'id': entry.pk,
            'key': f'plan-{entry.pk}',
            'equipment_pk': entry.equipment_id,
            'equipment_id': entry.equipment.equipment_id,
            'equipment_name': entry.equipment.equipment_name,
            'planned_date': entry.planned_date,
            'actual_date': record.calibration_date if record else None,
            'result': record.get_result_display() if record else 'Planned',
            'disposition': record.disposition if record else '',
            'equipment_state': entry.equipment.state,
            'equipment_archived': bool(entry.equipment.archived_at),
            'certificate_number': record.certificate_number if record else '',
            'plan_remarks': entry.remarks,
            'record_remarks': record.remarks if record else '',
        })
    if result:
        rows = [row for row in rows if row['result'].lower() == result.lower()]
    if due:
        today = timezone.localdate()
        def matches_due_window(row):
            if row['result'].lower() != 'planned' or not row['planned_date']:
                return False
            days = (row['planned_date'] - today).days
            return {
                'overdue': days < 0,
                'today': days == 0,
                'due3': 0 < days <= 3,
                'due15': 0 < days <= 15,
                'due30': 0 < days <= 30,
            }.get(due, True)
        rows = [row for row in rows if matches_due_window(row)]
    return rows


def _unresolved_plan_entries(equipment):
    accepted_dates = equipment.calibration_records.filter(
        result=CalibrationRecord.Result.ACCEPTED,
    ).values('planned_date')
    return equipment.calibration_plan_entries.exclude(
        planned_date__in=accepted_dates,
    ).order_by('planned_date', 'pk')


def _sync_equipment_next_calibration_date(equipment):
    """Keep the dashboard date aligned with the active plan."""
    if equipment.state == CalibrationEquipment.State.SCRAPPED:
        return

    next_planned_date = _unresolved_plan_entries(equipment).values_list(
        'planned_date', flat=True,
    ).first()
    calculated_date = equipment.last_calibration_date + timedelta(days=equipment.calibration_frequency_days)
    next_date = next_planned_date or calculated_date

    if equipment.next_calibration_date != next_date:
        equipment.next_calibration_date = next_date
        equipment.save(update_fields=['next_calibration_date', 'updated_at'])


def _set_unresolved_plan(equipment, planned_date, remarks=''):
    """Create or replace the single active plan entry for an instrument."""
    entries = _unresolved_plan_entries(equipment).select_for_update()
    entry = entries.filter(planned_date=planned_date).first() or entries.first()
    if entry:
        if entry.planned_date != planned_date or entry.remarks != remarks:
            entry.planned_date = planned_date
            entry.remarks = remarks
            entry.save(update_fields=['planned_date', 'remarks', 'updated_at'])
        entries.exclude(pk=entry.pk).delete()
    else:
        entry = CalibrationPlanEntry.objects.create(
            equipment=equipment, planned_date=planned_date, remarks=remarks,
        )
    _sync_equipment_next_calibration_date(equipment)
    return entry


class EquipmentListCreateView(generics.ListCreateAPIView):
    serializer_class = CalibrationEquipmentSerializer
    permission_classes = [IsCalibratorOrAdmin]
    pagination_class = None

    def get_queryset(self):
        removed = self.request.query_params.get('archived') == 'true'
        return _equipment_queryset().filter(archived_at__isnull=not removed)

    @transaction.atomic
    def perform_create(self, serializer):
        equipment = serializer.save()
        CalibrationPlanEntry.objects.get_or_create(
            equipment=equipment,
            planned_date=equipment.next_calibration_date,
        )


class EquipmentDetailView(generics.RetrieveUpdateDestroyAPIView):
    queryset = _equipment_queryset()
    serializer_class = CalibrationEquipmentSerializer
    permission_classes = [IsCalibratorOrAdmin]

    @transaction.atomic
    def perform_update(self, serializer):
        serializer.instance = CalibrationEquipment.objects.select_for_update().get(pk=serializer.instance.pk)
        if serializer.instance.archived_at:
            raise ValidationError({'detail': 'Restore removed equipment before editing it.'})
        equipment = serializer.save()
        _set_unresolved_plan(
            equipment,
            equipment.next_calibration_date,
            'Updated from equipment calibration schedule',
        )

    @transaction.atomic
    def perform_destroy(self, instance):
        equipment = CalibrationEquipment.objects.select_for_update().get(pk=instance.pk)
        if not equipment.archived_at:
            equipment.archived_at = timezone.now()
            equipment.save(update_fields=['archived_at', 'updated_at'])


class RestoreEquipmentView(APIView):
    permission_classes = [IsCalibratorOrAdmin]

    @transaction.atomic
    def post(self, request, pk):
        equipment = get_object_or_404(CalibrationEquipment.objects.select_for_update(), pk=pk)
        equipment.archived_at = None
        equipment.save(update_fields=['archived_at', 'updated_at'])
        return Response(CalibrationEquipmentSerializer(equipment).data)


class RecordCalibrationResultView(APIView):
    permission_classes = [IsCalibratorOrAdmin]

    def post(self, request, pk):
        equipment = get_object_or_404(CalibrationEquipment, pk=pk, archived_at__isnull=True)
        serializer = CalibrationResultSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        data = serializer.validated_data
        calibration_date = data['calibration_date']
        if calibration_date < equipment.last_calibration_date:
            return Response(
                {'calibration_date': ['Calibration date cannot be before the equipment last calibration date.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        report_file = data.pop('report_file', None)
        accepted = data['result'] == CalibrationRecord.Result.ACCEPTED
        missing = {}
        if not data['calibration_agency'].strip():
            missing['calibration_agency'] = ['Calibration agency is required.']
        if not data['certificate_number'].strip():
            missing['certificate_number'] = ['Certificate number is required.']
        if not report_file:
            missing['report_file'] = ['Certificate/evidence is required.']
        if not accepted and not data['remarks'].strip():
            missing['remarks'] = ['Rejection reason is required.']
        if missing:
            return Response(missing, status=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            equipment = get_object_or_404(CalibrationEquipment.objects.select_for_update(), pk=pk, archived_at__isnull=True)
            if equipment.state == CalibrationEquipment.State.SCRAPPED:
                return Response({'detail': 'Scrapped equipment cannot be recalibrated.'}, status=status.HTTP_400_BAD_REQUEST)
            if equipment.state == CalibrationEquipment.State.REJECTED:
                return Response({'detail': 'Choose repair or scrap before recalibrating.'}, status=status.HTTP_400_BAD_REQUEST)
            if calibration_date < equipment.last_calibration_date:
                return Response(
                    {'calibration_date': ['Calibration date cannot be before the equipment last calibration date.']},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            next_due_date = (
                calibration_date + timedelta(days=equipment.calibration_frequency_days)
                if accepted else None
            )
            if next_due_date and next_due_date.year > 2100:
                return Response(
                    {'calibration_date': ['Calibration result produces a due date after 2100.']},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            planned_entry = _unresolved_plan_entries(equipment).first()
            planned_date = planned_entry.planned_date if planned_entry else equipment.next_calibration_date
            if equipment.state == CalibrationEquipment.State.REPAIR:
                rejected_record = equipment.calibration_records.filter(
                    result=CalibrationRecord.Result.REJECTED,
                ).order_by('-created_at').first()
                if rejected_record:
                    planned_date = rejected_record.planned_date
            duplicate = CalibrationRecord.objects.filter(
                equipment=equipment,
                calibration_date=calibration_date,
                result=data['result'],
            ).first()
            if duplicate:
                return Response(
                    CalibrationEquipmentSerializer(_equipment_queryset().get(pk=equipment.pk)).data,
                    status=status.HTTP_200_OK,
                )
            CalibrationRecord.objects.create(
                equipment=equipment,
                planned_date=planned_date,
                calibration_date=calibration_date,
                result=data['result'],
                calibration_agency=data['calibration_agency'],
                certificate_number=data['certificate_number'],
                traceability_certificate_number=data['traceability_certificate_number'],
                calibration_details=data['calibration_details'],
                next_due_date=next_due_date,
                remarks=data['remarks'],
                report_file=report_file.read() if report_file else None,
                report_file_name=Path(report_file.name).name if report_file else '',
                report_content_type=report_file.content_type if report_file else '',
                report_file_size=report_file.size if report_file else None,
                recorded_by=request.user,
            )
            equipment.state = (
                CalibrationEquipment.State.ACTIVE if accepted
                else CalibrationEquipment.State.REJECTED
            )
            equipment.is_failed = not accepted
            equipment.failed_date = None if accepted else calibration_date
            equipment.failure_remark = '' if accepted else data['remarks']
            if accepted:
                equipment.last_calibration_date = calibration_date
                equipment.next_calibration_date = next_due_date
            equipment.save(update_fields=[
                'state', 'is_failed', 'failed_date', 'failure_remark',
                *(['last_calibration_date', 'next_calibration_date'] if accepted else []),
                'updated_at',
            ])
            if accepted:
                CalibrationPlanEntry.objects.filter(
                    equipment=equipment,
                    planned_date=planned_date,
                ).delete()
                _set_unresolved_plan(
                    equipment, next_due_date,
                    'Next calibration due after accepted result',
                )

        equipment = _equipment_queryset().get(pk=equipment.pk)
        return Response(CalibrationEquipmentSerializer(equipment).data, status=status.HTTP_200_OK)


class SetCalibrationDispositionView(APIView):
    permission_classes = [IsCalibratorOrAdmin]

    def post(self, request, pk):
        serializer = CalibrationDispositionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        disposition = serializer.validated_data['disposition']

        with transaction.atomic():
            equipment = get_object_or_404(
                CalibrationEquipment.objects.select_for_update(), pk=pk, archived_at__isnull=True,
            )
            if equipment.state != CalibrationEquipment.State.REJECTED:
                return Response({'detail': 'Only rejected equipment needs a disposition.'}, status=status.HTTP_400_BAD_REQUEST)
            record = equipment.calibration_records.filter(
                result=CalibrationRecord.Result.REJECTED,
                disposition='',
            ).first()
            if not record:
                return Response({'detail': 'No rejected calibration is awaiting disposition.'}, status=status.HTTP_400_BAD_REQUEST)
            record.disposition = disposition
            record.save(update_fields=['disposition'])
            equipment.state = disposition
            equipment.is_failed = True
            equipment.save(update_fields=['state', 'is_failed', 'updated_at'])

        equipment = _equipment_queryset().get(pk=equipment.pk)
        return Response(CalibrationEquipmentSerializer(equipment).data, status=status.HTTP_200_OK)


class EquipmentHistoryView(APIView):
    permission_classes = [IsCalibratorOrAdmin]

    def get(self, request, pk):
        equipment = get_object_or_404(CalibrationEquipment, pk=pk)
        return Response({
            'equipment': CalibrationEquipmentSerializer(equipment).data,
            'records': CalibrationRecordSerializer(
                equipment.calibration_records.select_related('recorded_by').defer('report_file'), many=True
            ).data,
            'company': _company_details(),
        })


class CalibrationHistoryPdfView(APIView):
    permission_classes = [IsCalibratorOrAdmin]

    def get(self, request, pk):
        equipment = get_object_or_404(CalibrationEquipment, pk=pk)
        records = list(
            equipment.calibration_records.select_related('recorded_by').defer('report_file')
        )
        report_links = {}
        for record in records:
            if not record.report_file_name:
                continue
            token = signing.dumps(record.pk, salt='calibration-report')
            report_links[record.pk] = request.build_absolute_uri(
                reverse('calibration-report-download', args=[record.pk])
            ) + '?' + urlencode({'token': token})
        response = HttpResponse(
            generate_history_card_pdf(
                equipment, records, _company_details(), report_links,
            ),
            content_type='application/pdf',
        )
        filename = equipment.equipment_id.replace('/', '-')
        response['Content-Disposition'] = content_disposition_header(
            True, f'Instrument_History_Card_{filename}.pdf'
        )
        return response


class CalibrationReportDownloadView(APIView):
    permission_classes = [IsCalibratorOrAdmin]

    def get_permissions(self):
        # PDF history cards contain short-lived, record-scoped evidence links.
        # They are not JWTs and expire after five minutes (see get()).
        if self.request.query_params.get('token'):
            return [AllowAny()]
        return super().get_permissions()

    def get(self, request, pk):
        token = request.query_params.get('token')
        if token:
            try:
                signed_pk = signing.loads(token, salt='calibration-report', max_age=300)
            except signing.BadSignature:
                return Response({'detail': 'Invalid evidence link.'}, status=status.HTTP_403_FORBIDDEN)
            if signed_pk != pk:
                return Response({'detail': 'Invalid evidence link.'}, status=status.HTTP_403_FORBIDDEN)
        record = get_object_or_404(CalibrationRecord, pk=pk)
        if not record.report_file:
            return Response({'detail': 'No certificate or evidence is attached.'}, status=status.HTTP_404_NOT_FOUND)
        response = HttpResponse(bytes(record.report_file), content_type=record.report_content_type)
        response['Content-Disposition'] = content_disposition_header(
            request.query_params.get('download') == '1', record.report_file_name
        )
        response['X-Content-Type-Options'] = 'nosniff'
        response['Referrer-Policy'] = 'no-referrer'
        return response


class CalibrationPlanView(APIView):
    permission_classes = [IsCalibratorOrAdmin]

    def get(self, request):
        year, error = _plan_year(request)
        if error:
            return error
        search = request.query_params.get('search', '').strip()
        result = request.query_params.get('result', '').strip()
        return Response({
            'year': year,
            'rows': _calibration_plan_rows(
                year, search, result, request.query_params.get('month', ''),
                request.query_params.get('due', ''),
            ),
            'company': _company_details(),
        })

    def post(self, request):
        try:
            equipment_pk = int(request.data.get('equipment'))
        except (TypeError, ValueError):
            return Response(
                {'equipment': ['Select valid equipment.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        with transaction.atomic():
            equipment = get_object_or_404(
                CalibrationEquipment.objects.select_for_update(),
                pk=equipment_pk,
                archived_at__isnull=True,
            )
            unresolved = _unresolved_plan_entries(equipment).select_for_update()
            current = unresolved.filter(
                planned_date=request.data.get('planned_date'),
            ).first() or unresolved.first()
            serializer = CalibrationPlanEntrySerializer(current, data=request.data)
            serializer.is_valid(raise_exception=True)
            entry = serializer.save()
            unresolved.exclude(pk=entry.pk).delete()
            _sync_equipment_next_calibration_date(equipment)
        return Response(
            CalibrationPlanEntrySerializer(entry).data,
            status=status.HTTP_200_OK if current else status.HTTP_201_CREATED,
        )


class CalibrationPlanPdfView(APIView):
    permission_classes = [IsCalibratorOrAdmin]

    def get(self, request):
        year, error = _plan_year(request)
        if error:
            return error
        response = HttpResponse(
            generate_calibration_plan_pdf(
                year,
                _calibration_plan_rows(
                    year,
                    request.query_params.get('search', '').strip(),
                    request.query_params.get('result', '').strip(),
                    request.query_params.get('month', ''),
                    request.query_params.get('due', ''),
                ),
                _company_details(),
            ),
            content_type='application/pdf',
        )
        response['Content-Disposition'] = content_disposition_header(
            True, f'Calibration_Plan_{year}.pdf'
        )
        return response


class CalibrationPlanEntryDetailView(generics.RetrieveUpdateDestroyAPIView):
    queryset = CalibrationPlanEntry.objects.select_related('equipment').filter(equipment__archived_at__isnull=True)
    serializer_class = CalibrationPlanEntrySerializer
    permission_classes = [IsCalibratorOrAdmin]

    @transaction.atomic
    def perform_update(self, serializer):
        previous_equipment_id = serializer.instance.equipment_id
        entry = serializer.save()
        equipment_ids = sorted({previous_equipment_id, entry.equipment_id})
        equipment_by_id = {
            equipment.pk: equipment
            for equipment in CalibrationEquipment.objects.select_for_update().filter(pk__in=equipment_ids)
        }
        for equipment_id in equipment_ids:
            if equipment_by_id[equipment_id].archived_at:
                raise ValidationError({'equipment': 'Restore removed equipment before changing its plan.'})
            _sync_equipment_next_calibration_date(equipment_by_id[equipment_id])

    @transaction.atomic
    def perform_destroy(self, instance):
        equipment = CalibrationEquipment.objects.select_for_update().get(pk=instance.equipment_id)
        if equipment.archived_at:
            raise ValidationError({'equipment': 'Restore removed equipment before changing its plan.'})
        instance.delete()
        _sync_equipment_next_calibration_date(equipment)


class CalibrationSummaryView(APIView):
    permission_classes = [IsCalibratorOrAdmin]

    def get(self, request):
        today = timezone.localdate()
        in_seven_days = today + timedelta(days=7)
        in_thirty_days = today + timedelta(days=30)
        active = Q(state=CalibrationEquipment.State.ACTIVE)

        summary = CalibrationEquipment.objects.filter(archived_at__isnull=True).aggregate(
            total_equipment=Count('id'),
            valid_equipment=Count('id', filter=active & Q(next_calibration_date__gt=in_thirty_days)),
            due_within_30_days=Count(
                'id', filter=active & Q(next_calibration_date__range=(today, in_thirty_days))
            ),
            due_within_7_days=Count(
                'id', filter=active & Q(next_calibration_date__range=(today, in_seven_days))
            ),
            overdue_equipment=Count('id', filter=active & Q(next_calibration_date__lt=today)),
            failed_equipment=Count('id', filter=Q(state=CalibrationEquipment.State.REJECTED)),
            repair_equipment=Count('id', filter=Q(state=CalibrationEquipment.State.REPAIR)),
            scrapped_equipment=Count('id', filter=Q(state=CalibrationEquipment.State.SCRAPPED)),
        )
        total_equipment = summary['total_equipment']
        summary['compliance_percentage'] = round(
            (total_equipment - summary['overdue_equipment']) * 100 / total_equipment,
            1,
        ) if total_equipment else 100.0
        return Response(summary)


# ─── Instruments & Gauges Bulk Excel Onboarding ───────────────────────────
_INSTRUMENT_HEADER_ALIASES = {
    'equipmentid': 'equipment_id',
    'equipment_id': 'equipment_id',
    'equipment_id_auto_if_blank': 'equipment_id',
    'instrumentid': 'equipment_id',
    'instrument_id': 'equipment_id',
    'gaugeid': 'equipment_id',
    'gauge_id': 'equipment_id',
    'id': 'equipment_id',
    'equipmentname': 'equipment_name',
    'equipment_name': 'equipment_name',
    'instrumentname': 'equipment_name',
    'instrument_name': 'equipment_name',
    'gaugename': 'equipment_name',
    'gauge_name': 'equipment_name',
    'name': 'equipment_name',
    'equipmenttype': 'equipment_type',
    'equipment_type': 'equipment_type',
    'instrumenttype': 'equipment_type',
    'type': 'equipment_type',
    'manufacturer': 'manufacturer',
    'make': 'manufacturer',
    'modelnumber': 'model_number',
    'model_number': 'model_number',
    'model': 'model_number',
    'rangesize': 'range_size',
    'range_size': 'range_size',
    'range': 'range_size',
    'size': 'range_size',
    'leastcount': 'least_count',
    'least_count': 'least_count',
    'acceptancecriteria': 'acceptance_criteria',
    'acceptance_criteria': 'acceptance_criteria',
    'acceptableerror': 'acceptable_error',
    'acceptable_error': 'acceptable_error',
    'department': 'department',
    'dept': 'department',
    'location': 'location',
    'frequencydays': 'calibration_frequency_days',
    'frequency_days': 'calibration_frequency_days',
    'calibrationfrequencydays': 'calibration_frequency_days',
    'calibration_frequency_days': 'calibration_frequency_days',
    'frequency': 'calibration_frequency_days',
    'lastcalibrationdate': 'last_calibration_date',
    'last_calibration_date': 'last_calibration_date',
    'lastcalibrationdateyyyy_mm_dd': 'last_calibration_date',
    'lastcaldate': 'last_calibration_date',
    'remarks': 'remarks',
}

_INSTRUMENT_TYPES = [
    'Vernier Caliper',
    'Micrometer',
    'Bore Dial Gauge',
    'Plug Gauge',
    'Thread Plug Gauge',
    'Ring Gauge',
    'Snap Gauge',
    'Height Gauge',
    'Depth Gauge',
    'Dial Indicator',
    'Surface Roughness Tester',
    'Hardness Tester',
    'CMM',
    'Feeler Gauge',
    'Slip Gauge',
    'Pressure Gauge',
    'Other',
]


def _clean_inst_cell(val):
    if val is None:
        return ''
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    return str(val).strip()


def _normalize_inst_header(raw_header):
    import re
    cleaned = re.sub(r'[^a-z0-9]+', '_', str(raw_header or '').strip().lower()).strip('_')
    compact = cleaned.replace('_', '')
    return _INSTRUMENT_HEADER_ALIASES.get(cleaned) or _INSTRUMENT_HEADER_ALIASES.get(compact)


def _parse_cal_date(val, default_date=None):
    from datetime import date, datetime
    if val is None or str(val).strip() == '':
        return default_date
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    if isinstance(val, (int, float)):
        try:
            # Excel 1900 epoch
            return (datetime(1899, 12, 30) + timedelta(days=int(val))).date()
        except Exception:
            return None
    text = str(val).strip()
    for fmt in ('%Y-%m-%d', '%d-%m-%Y', '%d/%m/%Y', '%Y/%m/%d', '%d.%m.%Y'):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def _next_equipment_id_number(existing_ids):
    import re
    max_num = 0
    for eid in existing_ids:
        m = re.search(r'(\d+)$', str(eid or '').strip())
        if m:
            max_num = max(max_num, int(m.group(1)))
    return max_num + 1


def _validate_instrument_rows(raw_rows):
    """Validate extracted/edited instrument rows against CalibrationEquipment."""
    today = timezone.localdate()
    existing_ids_raw = list(CalibrationEquipment.objects.values_list('equipment_id', flat=True))
    existing_ids = {eid.lower() for eid in existing_ids_raw}

    all_taken = set(existing_ids)
    for raw in raw_rows:
        explicit_id = _clean_inst_cell(raw.get('equipment_id'))
        if explicit_id:
            all_taken.add(explicit_id.lower())
    next_num = _next_equipment_id_number(
        existing_ids_raw + [_clean_inst_cell(r.get('equipment_id')) for r in raw_rows]
    )

    seen_ids = set()
    validated = []
    for idx, raw in enumerate(raw_rows, start=1):
        errors = []
        equipment_id = _clean_inst_cell(raw.get('equipment_id'))
        equipment_name = _clean_inst_cell(raw.get('equipment_name'))
        equipment_type = _clean_inst_cell(raw.get('equipment_type')) or 'Other'
        manufacturer = _clean_inst_cell(raw.get('manufacturer'))
        model_number = _clean_inst_cell(raw.get('model_number'))
        range_size = _clean_inst_cell(raw.get('range_size'))
        least_count = _clean_inst_cell(raw.get('least_count'))
        acceptance_criteria = _clean_inst_cell(raw.get('acceptance_criteria'))
        department = _clean_inst_cell(raw.get('department'))
        location = _clean_inst_cell(raw.get('location'))
        remarks = _clean_inst_cell(raw.get('remarks'))

        if not equipment_name:
            errors.append('Equipment Name is required.')

        if not equipment_id:
            while f"inst-{next_num:03d}" in all_taken:
                next_num += 1
            equipment_id = f"INST-{next_num:03d}"
            all_taken.add(equipment_id.lower())
            next_num += 1

        eid_low = equipment_id.lower()
        if eid_low in existing_ids:
            errors.append(f'Equipment ID "{equipment_id}" already exists in Calibration.')
        elif eid_low in seen_ids:
            errors.append(f'Duplicate Equipment ID "{equipment_id}" in file.')
        seen_ids.add(eid_low)

        freq_raw = _clean_inst_cell(raw.get('calibration_frequency_days')) or '365'
        try:
            freq_days = int(float(freq_raw))
            if freq_days < 1:
                raise ValueError()
        except ValueError:
            freq_days = 365
            errors.append(f'Invalid frequency "{freq_raw}" (must be >= 1 day).')

        last_cal_raw = raw.get('last_calibration_date')
        last_cal_date = _parse_cal_date(last_cal_raw, default_date=today)
        if last_cal_date is None:
            errors.append(f'Invalid date "{last_cal_raw}" (use YYYY-MM-DD).')
            last_cal_date = today

        next_cal_date = last_cal_date + timedelta(days=freq_days)

        validated.append({
            'row_number': raw.get('row_number', idx),
            'equipment_id': equipment_id[:50],
            'equipment_name': equipment_name[:150],
            'equipment_type': equipment_type[:100],
            'manufacturer': manufacturer[:150],
            'model_number': model_number[:100],
            'range_size': range_size[:100],
            'least_count': least_count[:100],
            'acceptance_criteria': acceptance_criteria,
            'department': department[:100],
            'location': location[:150],
            'calibration_frequency_days': freq_days,
            'last_calibration_date': last_cal_date.isoformat(),
            'next_calibration_date': next_cal_date.isoformat(),
            'remarks': remarks,
            'is_valid': len(errors) == 0,
            'errors': errors,
        })

    return validated


class InstrumentImportTemplateView(APIView):
    """GET /api/calibration/import/template/ → Downloadable Excel template for Instruments & Gauges."""
    permission_classes = [IsCalibratorOrAdmin]

    def get(self, request):
        import io
        import openpyxl
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.utils import get_column_letter
        from openpyxl.worksheet.datavalidation import DataValidation

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = 'Instruments & Gauges'

        headers = [
            'Equipment ID (Auto if blank)',
            'Equipment Name *',
            'Equipment Type *',
            'Manufacturer',
            'Model Number',
            'Range / Size',
            'Least Count',
            'Acceptance Criteria',
            'Department',
            'Location',
            'Frequency (Days) *',
            'Last Calibration Date (YYYY-MM-DD)',
            'Remarks',
        ]
        ws.append(headers)

        header_fill = PatternFill(start_color='1E3A8A', end_color='1E3A8A', fill_type='solid')
        header_font = Font(color='FFFFFF', bold=True, size=11)
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal='center', vertical='center')

        ws.append([
            '',
            'Digital Vernier Caliper',
            'Vernier Caliper',
            'Mitutoyo',
            'CD-6"ASX',
            '0-150 mm',
            '0.01 mm',
            '±0.02 mm',
            'Quality',
            'Inspection Table 1',
            365,
            timezone.localdate().isoformat(),
            'Standard shop floor caliper',
        ])
        ws.freeze_panes = 'A2'

        widths = [24, 24, 22, 16, 16, 16, 14, 20, 16, 20, 18, 28, 26]
        for idx, width in enumerate(widths, start=1):
            ws.column_dimensions[get_column_letter(idx)].width = width

        lists_ws = wb.create_sheet(title='Lists')
        lists_ws.sheet_state = 'hidden'
        lists_ws.append(['Equipment Types'])
        for t in _INSTRUMENT_TYPES:
            lists_ws.append([t])

        type_dv = DataValidation(
            type='list',
            formula1=f'=Lists!$A$2:$A${len(_INSTRUMENT_TYPES) + 1}',
            allow_blank=True,
        )
        type_dv.promptTitle = 'Select Equipment Type'
        type_dv.prompt = 'Choose an instrument or gauge type from the dropdown.'
        ws.add_data_validation(type_dv)
        type_dv.add('C2:C500')

        info_ws = wb.create_sheet(title='Instructions')
        info_ws.append(['Field', 'Required', 'Valid Values / Notes'])
        for col_idx in range(1, 4):
            c = info_ws.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font

        instructions = [
            ('Equipment ID', 'No', 'Leave blank to auto-generate (INST-001, INST-002...)'),
            ('Equipment Name *', 'Yes', 'Descriptive name (e.g. Digital Vernier Caliper, Bore Dial Gauge)'),
            ('Equipment Type *', 'Yes', 'Use dropdown in Equipment Type column'),
            ('Manufacturer', 'No', 'Brand / Make (e.g. Mitutoyo, Insize, Baker)'),
            ('Model Number', 'No', 'Manufacturer model code'),
            ('Range / Size', 'No', 'Measuring range or size (e.g. 0-150 mm, M18x1.5)'),
            ('Least Count', 'No', 'Resolution (e.g. 0.01 mm, 0.001 mm)'),
            ('Acceptance Criteria', 'No', 'Permissible error / tolerance'),
            ('Department', 'No', 'Assigned department (e.g. Quality, Machining)'),
            ('Location', 'No', 'Shop floor / table / machine location'),
            ('Frequency (Days) *', 'No', 'Calibration interval in days (defaults to 365 if blank)'),
            ('Last Calibration Date', 'No', 'YYYY-MM-DD (defaults to today if blank; Next Due Date is auto-calculated)'),
            ('Remarks', 'No', 'Additional notes'),
        ]
        for row in instructions:
            info_ws.append(list(row))
        info_ws.column_dimensions['A'].width = 24
        info_ws.column_dimensions['B'].width = 12
        info_ws.column_dimensions['C'].width = 72

        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        response = HttpResponse(
            buf.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        response['Content-Disposition'] = 'attachment; filename="instruments_gauges_template.xlsx"'
        return response


class InstrumentImportParseView(APIView):
    """POST /api/calibration/import/parse/ → Extract Instruments & Gauges from Excel for preview."""
    permission_classes = [IsCalibratorOrAdmin]

    def post(self, request):
        import os
        uploaded = request.FILES.get('file')
        if not uploaded:
            return Response({'error': 'Please upload an Excel (.xlsx or .xls) file.'}, status=status.HTTP_400_BAD_REQUEST)

        ext = os.path.splitext(uploaded.name or '')[1].lower()
        rows_iter = []
        try:
            if ext == '.xls':
                import xlrd
                wb = xlrd.open_workbook(file_contents=uploaded.read())
                ws = wb.sheet_by_name('Instruments & Gauges') if 'Instruments & Gauges' in wb.sheet_names() else wb.sheet_by_index(0)
                rows_iter = [[ws.cell_value(r, c) for c in range(ws.ncols)] for r in range(ws.nrows)]
            else:
                import openpyxl
                wb = openpyxl.load_workbook(uploaded, data_only=True)
                ws = wb['Instruments & Gauges'] if 'Instruments & Gauges' in wb.sheetnames else wb.active
                rows_iter = list(ws.iter_rows(values_only=True))
        except Exception:
            return Response({'error': 'Could not read Excel file. Please upload a valid .xlsx or .xls workbook.'}, status=status.HTTP_400_BAD_REQUEST)

        if not rows_iter:
            return Response({'error': 'The uploaded Excel sheet is empty.'}, status=status.HTTP_400_BAD_REQUEST)

        header_row = rows_iter[0]
        col_map = {}
        for col_idx, cell_val in enumerate(header_row):
            field = _normalize_inst_header(cell_val)
            if field and field not in col_map.values():
                col_map[col_idx] = field

        if 'equipment_name' not in col_map.values():
            return Response(
                {'error': 'Could not find Equipment Name column. Please use the downloadable template.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_rows = []
        for excel_row_num, row_vals in enumerate(rows_iter[1:], start=2):
            if not row_vals or all(_clean_inst_cell(v) == '' for v in row_vals):
                continue
            item = {'row_number': excel_row_num}
            for col_idx, field in col_map.items():
                if col_idx < len(row_vals):
                    item[field] = row_vals[col_idx]
            raw_rows.append(item)

        if not raw_rows:
            return Response({'error': 'No instrument or gauge rows found in the uploaded file.'}, status=status.HTTP_400_BAD_REQUEST)

        validated = _validate_instrument_rows(raw_rows)
        valid_count = sum(1 for r in validated if r['is_valid'])
        return Response({
            'rows': validated,
            'total_count': len(validated),
            'valid_count': valid_count,
            'error_count': len(validated) - valid_count,
        })


class InstrumentImportApproveView(APIView):
    """POST /api/calibration/import/approve/ → Commit approved Instruments & Gauges into Calibration module."""
    permission_classes = [IsCalibratorOrAdmin]

    def post(self, request):
        instruments = request.data.get('instruments')
        if not isinstance(instruments, list) or not instruments:
            return Response({'error': 'Provide a non-empty list of instruments to approve.'}, status=status.HTTP_400_BAD_REQUEST)

        validated = _validate_instrument_rows(instruments)
        valid_rows = [r for r in validated if r['is_valid']]
        failed_rows = [r for r in validated if not r['is_valid']]

        if not valid_rows:
            return Response({
                'error': 'No valid instrument rows to import.',
                'failed': failed_rows,
            }, status=status.HTTP_400_BAD_REQUEST)

        created = []
        with transaction.atomic():
            for row in valid_rows:
                last_date = _parse_cal_date(row['last_calibration_date'], default_date=timezone.localdate())
                freq = int(row['calibration_frequency_days'])
                next_date = last_date + timedelta(days=freq)
                eq = CalibrationEquipment.objects.create(
                    equipment_id=row['equipment_id'],
                    equipment_name=row['equipment_name'],
                    equipment_type=row['equipment_type'],
                    manufacturer=row['manufacturer'],
                    model_number=row['model_number'],
                    range_size=row['range_size'],
                    least_count=row['least_count'],
                    acceptance_criteria=row['acceptance_criteria'],
                    department=row['department'],
                    location=row['location'],
                    calibration_frequency_days=freq,
                    last_calibration_date=last_date,
                    next_calibration_date=next_date,
                    remarks=row['remarks'],
                )
                created.append(CalibrationEquipmentSerializer(eq).data)

        return Response({
            'created_count': len(created),
            'created_instruments': created,
            'failed_count': len(failed_rows),
            'failed': failed_rows,
        }, status=status.HTTP_201_CREATED)

