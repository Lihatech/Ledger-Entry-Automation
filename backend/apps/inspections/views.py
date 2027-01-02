import time
import logging
from decimal import Decimal, InvalidOperation
from django.db import IntegrityError
from django.core.cache import cache
from django.db import transaction
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import Q
from django.db.models import Max
from django.utils import timezone
from common.date_utils import day_bounds, date_start, date_end_exclusive
from rest_framework import generics, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import ValidationError as DRFValidationError

logger = logging.getLogger(__name__)

from apps.parts.models import Part, InspectionTemplate, InspectionParameter
from apps.machines.models import Machine
from apps.machines.utils import (
    get_shift_configuration,
    get_valid_shifts,
    resolve_shift_context,
)
from rest_framework import viewsets
from rest_framework.decorators import action
from django.conf import settings
from django.http import HttpResponse, FileResponse
import io
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
import csv
import os
from concurrent.futures import ThreadPoolExecutor

# L1 FIX: Removed duplicate imports : Part and Machine already imported on lines 11-12.
from apps.users.permissions import (
    HasAccess, IsSupervisorOrAbove, IsOperatorOrSupervisor, MobileInspectionAccess, SetupApprovalAccess,
)
from apps.users.models import User
from .models import (
    InspectionSession,
    RunChartReport,
    RunChartReading,
    DailyProductionReport,
    DowntimeReport,
    JHChecklistItem,
    JHInspectionRecord,
    JHInspectionItemResult,
)
from .serializers import (
    StartInspectionSerializer,
    RecordMeasurementSerializer,
    BatchMeasureSerializer,
    ReviewSerializer,
    InspectionSessionSerializer,
    DailyProductionReportSerializer,
    DowntimeReportSerializer,
    JHChecklistItemSerializer,
    JHInspectionItemResultSerializer,
    JHInspectionRecordSerializer,
    JHInspectionSubmitSerializer,
)
from .pdf_generator import generate_daily_production_pdf, generate_downtime_pdf
from .run_chart_pdf import generate_run_chart_pdf
from .run_chart_excel import generate_run_chart_xlsx
from .run_chart_logic import classify_value, warning_boundaries
# M4 FIX: Import shared singleton : do NOT instantiate InspectionService() here.
# One instance is shared across views.py, tasks.py, and any future modules.
from .services import inspection_service as _service


def _run_chart_reading_data(reading):
    return {
        'reading_id': str(reading.reading_id),
        'piece_number': reading.piece_number,
        'measured_value': float(reading.measured_value),
        'deviation': float(reading.deviation),
        'zone': reading.zone,
        'warning_reason': reading.warning_reason,
        'recorded_at': reading.recorded_at.isoformat(),
    }


def _run_chart_report_data(report, include_readings=True):
    readings_qs = report.readings.order_by('piece_number')
    readings = list(readings_qs) if include_readings else []
    payload = {
        'report_id': str(report.report_id),
        'machine_id': report.machine_id,
        'machine_code': report.machine.machine_code,
        'machine_name': report.machine.name,
        'part_id': report.part_id,
        'part_number': report.part.part_number,
        'part_name': report.part.part_name,
        'template_id': report.template_id,
        'operation_name': report.template.name,
        'parameter_id': report.parameter_id,
        'parameter_code': report.parameter_code,
        'parameter_name': report.parameter_name,
        'unit': report.unit,
        'nominal_value': float(report.nominal_value),
        'lower_limit': float(report.lower_limit),
        'upper_limit': float(report.upper_limit),
        'measurement_type': getattr(report.parameter, 'measurement_type', 'dimensional'),
        'lower_warning_boundary': float(warning_boundaries(
            report.lower_limit, report.nominal_value, report.upper_limit,
            getattr(report.parameter, 'measurement_type', 'dimensional'),
        )[0]),
        'upper_warning_boundary': float(warning_boundaries(
            report.lower_limit, report.nominal_value, report.upper_limit,
            getattr(report.parameter, 'measurement_type', 'dimensional'),
        )[1]),
        'report_date': report.report_date.isoformat(),
        'shift': report.shift,
        'operator_name': (
            getattr(report.operator, 'display_name', '')
            or report.operator.get_full_name()
            or report.operator.username
        ),
        'company_name': (
            getattr(getattr(getattr(report.machine, 'plant', None), 'factory', None), 'name', '')
            or 'SAPOTECH COMPONENTS PVT. LTD.'
        ).upper(),
        'division_value': float((report.upper_limit - report.lower_limit) / Decimal('30')),
        'status': report.status,
        'next_piece_number': (readings[-1].piece_number if readings else 0) + 1,
    }
    if include_readings:
        payload['readings'] = [
            _run_chart_reading_data(reading) for reading in readings
        ]
    return payload


def _run_chart_machine_queryset(request):
    qs = Machine.objects.filter(is_active=True, status=Machine.Status.ACTIVE)
    plant_id = getattr(request.user, 'plant_id', None)
    if not plant_id:
        return qs.none()
    qs = qs.filter(plant_id=plant_id)
    return qs


def _run_chart_history_queryset(request):
    """Return reports belonging to the signed-in user's plant.

    History deliberately does not require the machine to remain active. A
    completed report is an immutable quality record and must remain visible
    after a machine is retired or deactivated.
    """
    plant_id = getattr(request.user, 'plant_id', None)
    if not plant_id:
        return RunChartReport.objects.none()
    return RunChartReport.objects.filter(machine__plant_id=plant_id)


def _run_chart_template_queryset(request):
    qs = InspectionTemplate.objects.filter(
        part__is_active=True,
        is_active=True,
        is_published=True,
        status=InspectionTemplate.Status.APPROVED,
    ).filter(
        Q(machine__is_active=True, machine__status=Machine.Status.ACTIVE) |
        Q(machine__isnull=True, part__machine__is_active=True, part__machine__status=Machine.Status.ACTIVE)
    )
    plant_id = getattr(request.user, 'plant_id', None)
    if plant_id:
        qs = qs.filter(
            Q(machine__plant_id=plant_id) |
            Q(machine__isnull=True, part__machine__plant_id=plant_id)
        )
    return qs


def _run_chart_shift(request, machine, requested=None):
    context = resolve_shift_context(
        requested_shift=requested,
        assigned_shift=getattr(request.user, 'assigned_shift', ''),
        machine=machine,
    )
    return context['shift'], context['production_date'], context['error']


class RunChartOperationsView(APIView):
    """Published operations with at least one critical parameter.

    Run Chart is a 100%-inspection workflow, so it must be available for
    any published Master Database operation that has critical parameters.
    It is not limited to the hourly inspection template type.
    """

    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def get(self, request, machine_id):
        machine = _run_chart_machine_queryset(request).filter(pk=machine_id).first()
        if not machine:
            return Response({'error': 'Machine not found.'}, status=status.HTTP_404_NOT_FOUND)

        templates = (
            _run_chart_template_queryset(request).filter(
                parameters__is_critical=True,
            )
            .select_related('part', 'machine')
            .prefetch_related('parameters')
            .distinct()
            .order_by('part__part_number', 'operation_number', 'operation_key', '-version', 'name')
        )

        # Only expose the latest published version of an operation.
        seen = set()
        operations = []
        for template in templates:
            key = (template.part_id, template.operation_key)
            if key in seen:
                continue
            seen.add(key)
            matching = templates.filter(
                part_id=template.part_id, operation_key=template.operation_key
            )
            critical_count = sum(
                1 for p in InspectionParameter.objects.filter(
                    template__in=matching, is_critical=True
                )
            )
            operations.append({
                'id': template.id,
                'operation_key': str(template.operation_key),
                'operation_number': template.operation_number,
                'name': template.name or 'Hourly Inspection',
                'part_id': template.part_id,
                'part_number': template.part.part_number,
                'part_name': template.part.part_name,
                'critical_parameter_count': critical_count,
            })
        return Response(operations)


class RunChartParametersView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def get(self, request, template_id):
        template = _run_chart_template_queryset(request).filter(pk=template_id).first()
        if not template:
            return Response({'error': 'Operation not found.'}, status=status.HTTP_404_NOT_FOUND)
        parameters = InspectionParameter.objects.filter(
            template__part_id=template.part_id,
            template__operation_key=template.operation_key,
            template__is_active=True,
            template__is_published=True,
            template__status=InspectionTemplate.Status.APPROVED,
            is_critical=True,
        ).distinct().order_by('sequence_order', 'id')
        return Response([
            {
                'id': parameter.id,
                'parameter_code': parameter.parameter_code,
                'parameter_name': parameter.parameter_name,
                'unit': parameter.unit,
                'nominal_value': float(parameter.nominal_value),
                'lower_limit': float(parameter.lower_limit),
                'upper_limit': float(parameter.upper_limit),
                'measurement_technique': parameter.measurement_technique,
                'measurement_type': parameter.measurement_type,
                'sample_size': parameter.sample_size,
                'control_method': parameter.control_method,
            }
            for parameter in parameters
        ])


class RunChartOpenReportView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request):
        try:
            machine_id = int(request.data.get('machine_id'))
            template_id = int(request.data.get('template_id'))
            parameter_id = int(request.data.get('parameter_id'))
        except (TypeError, ValueError):
            return Response(
                {'error': 'machine_id, template_id and parameter_id are required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        machine = _run_chart_machine_queryset(request).filter(pk=machine_id).first()
        if not machine:
            return Response({'error': 'Machine not found or inactive.'}, status=status.HTTP_404_NOT_FOUND)
        shift, production_date, shift_error = _run_chart_shift(request, machine, request.data.get('shift'))
        if shift_error:
            return Response({'error': shift_error}, status=status.HTTP_400_BAD_REQUEST)

        parameter_qs = InspectionParameter.objects.select_related(
            'template__part__machine', 'template__machine'
        ).filter(
            pk=parameter_id,
            template_id=template_id,
            is_critical=True,
            template__status=InspectionTemplate.Status.APPROVED,
        )
        plant_id = getattr(request.user, 'plant_id', None)
        if plant_id:
            parameter_qs = parameter_qs.filter(
                Q(template__machine__plant_id=plant_id) |
                Q(template__machine__isnull=True, template__part__machine__plant_id=plant_id)
            )
        parameter = parameter_qs.first()
        if not parameter:
            return Response(
                {'error': 'Critical parameter is not available for the selected machine and operation.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        defaults = {
            'part': parameter.template.part,
            'operator': request.user,
            'status': RunChartReport.Status.ACTIVE,
            'parameter_code': parameter.parameter_code,
            'parameter_name': parameter.parameter_name,
            'unit': parameter.unit,
            'nominal_value': parameter.nominal_value,
            'lower_limit': parameter.lower_limit,
            'upper_limit': parameter.upper_limit,
        }
        try:
            report, _ = RunChartReport.objects.get_or_create(
                machine_id=machine_id,
                template_id=template_id,
                parameter=parameter,
                report_date=production_date,
                shift=shift,
                defaults=defaults,
            )
        except IntegrityError:
            report = RunChartReport.objects.get(
                machine_id=machine_id,
                template_id=template_id,
                parameter=parameter,
                report_date=production_date,
                shift=shift,
            )
        report = RunChartReport.objects.select_related(
            'machine', 'part', 'template', 'parameter', 'operator'
        ).get(pk=report.pk)
        return Response(_run_chart_report_data(report))


class RunChartReportDetailView(APIView):
    permission_classes = [HasAccess]
    access_key = {
        'GET': ('quality.inspections.record', 'quality.reports.view'),
    }

    def get(self, request, report_id):
        report = RunChartReport.objects.select_related(
            'machine', 'part', 'template', 'parameter', 'operator'
        ).filter(
            pk=report_id,
            machine__plant_id=getattr(request.user, 'plant_id', None),
        ).first()
        if not report:
            return Response({'error': 'Run chart not found.'}, status=status.HTTP_404_NOT_FOUND)
        return Response(_run_chart_report_data(report))


class RunChartReportHistoryView(APIView):
    """Completed run-chart archive for the dashboard Reports module."""

    permission_classes = [HasAccess]
    access_key = 'quality.reports.view'

    def get(self, request):
        reports = _run_chart_history_queryset(request).select_related(
            'machine', 'part', 'template', 'parameter', 'operator'
        ).filter(status=RunChartReport.Status.CLOSED)

        for field, lookup in (
            ('from_date', 'report_date__gte'),
            ('to_date', 'report_date__lte'),
        ):
            value = request.query_params.get(field)
            if value:
                reports = reports.filter(**{lookup: value})
        for field in ('shift', 'machine_id', 'part_id', 'template_id', 'operator_id'):
            value = request.query_params.get(field)
            if value:
                reports = reports.filter(**{field: value})
        search = request.query_params.get('search')
        if search:
            reports = reports.filter(
                Q(machine__machine_code__icontains=search)
                | Q(machine__name__icontains=search)
                | Q(part__part_number__icontains=search)
                | Q(part__part_name__icontains=search)
                | Q(template__name__icontains=search)
                | Q(parameter_name__icontains=search)
                | Q(operator__username__icontains=search)
            )

        payload = []
        for report in reports.order_by('-report_date', '-closed_at', '-started_at')[:500]:
            item = _run_chart_report_data(report, include_readings=False)
            item['reading_count'] = report.readings.count()
            item['closed_at'] = report.closed_at.isoformat() if report.closed_at else None
            payload.append(item)
        return Response(payload)


class RunChartCompleteView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request, report_id):
        with transaction.atomic():
            report = RunChartReport.objects.select_for_update().select_related(
                'machine', 'part', 'template', 'parameter', 'operator'
            ).filter(
                pk=report_id,
                machine__in=_run_chart_machine_queryset(request),
            ).first()
            if not report:
                return Response({'error': 'Run chart not found.'}, status=status.HTTP_404_NOT_FOUND)
            if report.status == RunChartReport.Status.CLOSED:
                return Response(_run_chart_report_data(report))
            if not report.readings.exists():
                return Response(
                    {'error': 'Record at least one reading before completing the run chart.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            report.status = RunChartReport.Status.CLOSED
            report.closed_at = timezone.now()
            report.save(update_fields=['status', 'closed_at'])
        return Response(_run_chart_report_data(report))


class RunChartReadingCreateView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request, report_id):
        raw_value = request.data.get('measured_value')
        warning_reason = str(request.data.get('warning_reason') or '').strip()
        idempotency_key = str(
            request.headers.get('Idempotency-Key')
            or request.data.get('idempotency_key')
            or ''
        ).strip()[:64] or None
        try:
            measured_value = Decimal(str(raw_value))
            if not measured_value.is_finite():
                raise InvalidOperation
        except (InvalidOperation, TypeError, ValueError):
            return Response({'error': 'Enter a valid measured value.'}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            report = RunChartReport.objects.select_for_update().select_related(
                'machine', 'part', 'template', 'parameter', 'operator'
            ).filter(
                pk=report_id,
                status=RunChartReport.Status.ACTIVE,
                machine__in=_run_chart_machine_queryset(request),
            ).first()
            if not report:
                return Response({'error': 'Active run chart not found.'}, status=status.HTTP_404_NOT_FOUND)
            assigned_shift = str(getattr(request.user, 'assigned_shift', '') or '').upper()
            if assigned_shift != 'ALL' and assigned_shift and report.shift != assigned_shift:
                return Response(
                    {'error': 'This run chart belongs to a different shift.'},
                    status=status.HTTP_409_CONFLICT,
                )

            if idempotency_key:
                existing = report.readings.filter(idempotency_key=idempotency_key).first()
                if existing:
                    recent = list(report.readings.order_by('-piece_number').values_list('zone', flat=True)[:3])
                    alert = 'stop_process' if existing.zone == RunChartReading.Zone.RED else (
                        'three_consecutive_yellow'
                        if len(recent) >= 3 and all(
                            item == RunChartReading.Zone.YELLOW for item in recent[:3]
                        )
                        else None
                    )
                    return Response({
                        'reading': _run_chart_reading_data(existing),
                        'next_piece_number': existing.piece_number + 1,
                        'alert': alert,
                        'replayed': True,
                    }, status=status.HTTP_201_CREATED)

            next_piece = (report.readings.aggregate(value=Max('piece_number'))['value'] or 0) + 1
            requested_piece = request.data.get('piece_number')
            if requested_piece not in (None, ''):
                try:
                    piece_decimal = Decimal(str(requested_piece))
                    if not piece_decimal.is_finite() or piece_decimal != piece_decimal.to_integral_value():
                        raise ValueError
                    piece_number = int(piece_decimal)
                except (TypeError, ValueError, InvalidOperation):
                    return Response({'error': 'piece_number must be a positive integer.'}, status=status.HTTP_400_BAD_REQUEST)
                if piece_number != next_piece:
                    return Response(
                        {'error': f'The next required piece number is {next_piece}.'},
                        status=status.HTTP_409_CONFLICT,
                    )
            else:
                piece_number = next_piece

            if measured_value.copy_abs() > Decimal('99999999.999999'):
                return Response({'error': 'Measured value is outside the supported numeric range.'}, status=status.HTTP_400_BAD_REQUEST)
            lower = report.lower_limit
            upper = report.upper_limit
            nominal = report.nominal_value
            # The specification limits themselves are the start of the red
            # zones.  Values outside the limits (or exactly on a limit) are
            # therefore out of specification.
            zone = classify_value(
                measured_value, lower, nominal, upper,
                getattr(report.parameter, 'measurement_type', 'dimensional'),
            )

            recent_zones = list(
                report.readings.order_by('-piece_number').values_list('zone', flat=True)[:2]
            )
            triggers_warning = (
                zone == RunChartReading.Zone.RED
                or (
                    zone == RunChartReading.Zone.YELLOW
                    and len(recent_zones) == 2
                    and all(item == RunChartReading.Zone.YELLOW for item in recent_zones)
                )
            )
            if triggers_warning and not warning_reason:
                return Response(
                    {'error': 'A reason is required when the process warning is triggered.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            reading = RunChartReading.objects.create(
                report=report,
                piece_number=piece_number,
                measured_value=measured_value,
                deviation=measured_value - nominal,
                zone=zone,
                warning_reason=warning_reason if triggers_warning else '',
                recorded_by=request.user,
                idempotency_key=idempotency_key,
            )

            recent_zones = list(
                report.readings.order_by('-piece_number').values_list('zone', flat=True)[:2]
            )
            alert = None
            if zone == RunChartReading.Zone.RED:
                alert = 'stop_process'
            elif (
                zone == RunChartReading.Zone.YELLOW
                and len(recent_zones) == 2
                and all(item == RunChartReading.Zone.YELLOW for item in recent_zones)
            ):
                alert = 'three_consecutive_yellow'

        return Response({
            'reading': _run_chart_reading_data(reading),
            'next_piece_number': piece_number + 1,
            'alert': alert,
        }, status=status.HTTP_201_CREATED)


class RunChartPDFView(APIView):
    permission_classes = [HasAccess]
    access_key = {
        'GET': ('quality.inspections.record', 'quality.reports.view'),
    }

    def get(self, request, report_id):
        report = RunChartReport.objects.select_related(
            'machine', 'part', 'template', 'parameter', 'operator'
        ).filter(pk=report_id, machine__plant_id=getattr(request.user, 'plant_id', None)).first()
        if not report:
            return Response({'error': 'Run chart not found.'}, status=status.HTTP_404_NOT_FOUND)
        if report.readings.count() > 1000:
            return Response({'error': 'This report is too large to export. Export it in smaller date or piece ranges.'}, status=413)
        pdf = generate_run_chart_pdf(report)
        safe_parameter = ''.join(c if c.isalnum() else '-' for c in report.parameter_name).strip('-')
        filename = f'RunChart_{report.machine.machine_code}_{safe_parameter}_{report.report_date}.pdf'
        return FileResponse(pdf, content_type='application/pdf', filename=filename)


class RunChartExcelView(APIView):
    permission_classes = [HasAccess]
    access_key = {
        'GET': ('quality.inspections.record', 'quality.reports.view'),
    }

    def get(self, request, report_id):
        report = RunChartReport.objects.select_related(
            'machine__plant__factory', 'part', 'template', 'parameter', 'operator'
        ).filter(pk=report_id, machine__plant_id=getattr(request.user, 'plant_id', None)).first()
        if not report:
            return Response({'error': 'Run chart not found.'}, status=status.HTTP_404_NOT_FOUND)
        if report.readings.count() > 1000:
            return Response({'error': 'This report is too large to export. Export it in smaller date or piece ranges.'}, status=413)
        workbook = generate_run_chart_xlsx(report)
        safe_parameter = ''.join(c if c.isalnum() else '-' for c in report.parameter_name).strip('-')
        filename = f'RunChart_{report.machine.machine_code}_{safe_parameter}_{report.report_date}.xlsx'
        return FileResponse(
            workbook,
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            filename=filename,
        )


def _valid_shifts_for_machine(machine):
    """Return the shifts supported by the machine's plant schedule."""
    config = get_shift_configuration(machine=machine)
    return config['shift_hours'], get_valid_shifts(machine=machine)


# ─── Start Inspection ─────────────────────────────────────────────────────
class StartInspectionView(APIView):
    """
    POST /api/inspections/start/
    Operator starts a new inspection session.
    """
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request):
        serializer = StartInspectionSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        d = serializer.validated_data
        try:
            # Part and Machine are independent lookups : neither depends on the
            # other's result, so they can safely run in parallel. ThreadPoolExecutor
            # releases the GIL during DB I/O, allowing both queries to be in-flight
            # at the same time. Total wait ≈ max(t_part, t_machine) instead of
            # t_part + t_machine, cutting this block's latency roughly in half.
            with ThreadPoolExecutor(max_workers=2) as executor:
                part_future    = executor.submit(
                    Part.objects.get, part_number=d['part_number'], is_active=True
                )
                machine_future = executor.submit(
                    Machine.objects.get, pk=d['machine_id'], is_active=True
                )
                part    = part_future.result()    # re-raises Part.DoesNotExist if not found
                machine = machine_future.result()  # re-raises Machine.DoesNotExist if not found
        except Part.DoesNotExist:
            # H3 FIX: Never substitute a random part : return 404 immediately.
            # Old code silently picked any available part, causing measurements
            # to be validated against completely wrong tolerances.
            return Response(
                {'error': f"Part '{d['part_number']}' not found or is inactive. Please check the part number."},
                status=status.HTTP_404_NOT_FOUND,
            )
        except Machine.DoesNotExist:
            # H3 FIX: Same : never substitute a random machine.
            return Response(
                {'error': f"Machine ID {d['machine_id']} not found or is inactive."},
                status=status.HTTP_404_NOT_FOUND,
            )

        try:
            # Determine effective shift based on user's assigned_shift
            context = resolve_shift_context(
                requested_shift=d.get('shift'),
                assigned_shift=getattr(request.user, 'assigned_shift', 'ALL'),
                machine=machine,
            )
            effective_shift = context['shift']
            shift_hours, valid_shifts = _valid_shifts_for_machine(machine)
            if context['error']:
                return Response(
                    {'error': context['error'], 'available_shifts': sorted(valid_shifts)},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            session = _service.create_session(
                part              = part,
                machine           = machine,
                operator          = request.user,
                inspection_type   = d.get('inspection_type', 'first_piece'),
                shift             = effective_shift,
                template_id       = d.get('template_id'),
                trial_number      = d.get('trial_number', 1),
                parent_session_id = d.get('parent_session_id'),
                hourly_slot       = d.get('hourly_slot', 1),
            )
        except PermissionError as e:
            return Response(
                {'error': str(e), 'is_first_piece_finalized': True},
                status=status.HTTP_409_CONFLICT,
            )
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            InspectionSessionSerializer(session).data,
            status=status.HTTP_201_CREATED,
        )


# ─── Record Measurement ───────────────────────────────────────────────────
class RecordMeasurementView(APIView):
    """
    POST /api/inspections/<session_id>/measure/
    Records a single voice/manual measurement for a parameter asynchronously.
    Returns HTTP 202 Accepted immediately (<100ms response time).
    """
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request, session_id):
        t_start = time.perf_counter()
        serializer = RecordMeasurementSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        param_code = serializer.validated_data['parameter_code']
        val = serializer.validated_data.get('measured_value')
        if val is None:
            val = 0.0
        float_val = float(val)
        method = serializer.validated_data.get('method', 'voice')

        # 1. Idempotency Key Extraction
        idem_key = (
            request.headers.get('X-Idempotency-Key')
            or serializer.validated_data.get('idempotency_key')
            or f"meas_{session_id}_{param_code}_{float_val}"
        ).strip()

        # 2. Check Redis Idempotency Cache
        cache_key = f"idempotency_{idem_key}"
        cached_result = cache.get(cache_key)
        if cached_result is not None:
            status_code = cached_result.get('status_code', 200)
            duration_ms = (time.perf_counter() - t_start) * 1000
            logger.info(
                "[PERF MEASURE IDEMPOTENT] Code: %s | Val: %s | Idempotent Cache Hit: %.2f ms",
                param_code, float_val, duration_ms
            )
            return Response(cached_result, status=status_code)

        # 3. Process Synchronously (No WebSockets in mobile app)
        from .tasks import process_measurement_in_background
        result = process_measurement_in_background(
            session_id=session_id,
            parameter_code=param_code,
            measured_value=float_val,
            voice_raw_text=serializer.validated_data.get('voice_raw_text', ''),
            method=method,
            hourly_slot=serializer.validated_data.get('hourly_slot'),
            inspection_type=serializer.validated_data.get('inspection_type'),
            idempotency_key=idem_key,
        )

        duration_ms = (time.perf_counter() - t_start) * 1000
        logger.info(
            "[PERF MEASURE SYNC] Code: %s | Val: %s | Method: %s | HTTP 200 Time: %.2f ms",
            param_code, float_val, method, duration_ms
        )

        return Response(result, status=result.get('status_code', status.HTTP_200_OK))


# ─── Batch Measure (Per-Piece Form Submission) ────────────────────────────
class BatchMeasureView(APIView):
    """
    POST /api/inspections/<session_id>/batch-measure/

    Accepts ALL field measurements for one physical piece in a single request.
    The inspector fills the whole form and taps 'Submit Piece'.

    Workflow:
    1. Validate every measurement via InspectionService.record_measurement()
    2. Collect per-field results (ok / out_of_spec)
    3. All pass  -> auto-complete session, return piece_complete=True
    4. Any fail  -> return piece_complete=False + failed_codes list
                    (Flutter starts a new session with parent_session_id so
                     the retry only reopens failed fields)

    Response shape:
    {
      "piece_complete": bool,
      "total": int,
      "passed_count": int,
      "failed_count": int,
      "failed_codes": ["D-02", "PP-01"],
      "results": [
        {"parameter_code": "D-01", "status": "ok",          "message": "...", "measured_value": 25.02},
        {"parameter_code": "D-02", "status": "out_of_spec", "message": "...", "measured_value": 12.3}
      ]
    }
    """
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request, session_id):
        t_batch_start = time.perf_counter()
        serializer = BatchMeasureSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        measurements_data = serializer.validated_data['measurements']
        if not measurements_data:
            return Response(
                {'error': 'measurements list cannot be empty.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        session_obj = InspectionSession.objects.select_related('template').filter(session_id=session_id).first()
        if not session_obj:
            return Response({'error': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)

        op_name = session_obj.template.name if session_obj.template and session_obj.template.name else (session_obj.inspection_type or 'Inspection')
        if (session_obj.status or '').lower() == 'completed':
            # The mobile form can be submitted twice when the first request
            # completes the session before the response reaches the client.
            # Treat that retry as an idempotent success instead of showing a
            # false submission failure to the inspector.
            return Response({
                'piece_complete': True,
                'total': len(measurements_data),
                'passed_count': len(measurements_data),
                'failed_count': 0,
                'failed_codes': [],
                'results': [
                    {
                        'parameter_code': item.get('parameter_code'),
                        'status': 'ok',
                        'measured_value': item.get('measured_value'),
                        'message': 'Measurement was already submitted for this session.',
                    }
                    for item in measurements_data
                ],
                'idempotent': True,
            })
        if (session_obj.status or '').lower() == 'approved':
            return Response(
                {'error': f"Operation '{op_name}' is fully completed and locked against edits."},
                status=status.HTTP_403_FORBIDDEN
            )
        if session_obj.inspection_type == 'first_piece' and (
            session_obj.is_first_piece_finalized or session_obj.status in [InspectionSession.Status.FINALIZED_PASSED, InspectionSession.Status.FINALIZED_FAILED]
        ):
            return Response(
                {'error': f"1st Piece Inspection for Operation '{op_name}' is finalized and locked."},
                status=status.HTTP_403_FORBIDDEN
            )

        session_insp_type = session_obj.inspection_type
        session_hourly_slot = (session_obj.hourly_unlocked_slot or 1)

        results = []
        failed_codes = []

        for m in measurements_data:
            code     = m['parameter_code']
            val      = m.get('measured_value') or 0.0
            raw_text = m.get('voice_raw_text', '')
            method   = m.get('method', 'form')
            m_type   = m.get('inspection_type') or session_insp_type
            m_slot   = m.get('hourly_slot') or (session_hourly_slot if m_type == 'hourly' else None)

            try:
                field_result = _service.record_measurement(
                    session_id      = session_id,
                    parameter_code  = code,
                    measured_value  = float(val),
                    voice_raw_text  = raw_text,
                    method          = method,
                    inspection_type = m_type,
                    hourly_slot     = m_slot,
                )
                field_status = field_result.get('status', 'ok')
                results.append({
                    'parameter_code': code,
                    'status':         field_status,
                    'measured_value': field_result.get('measured_value', val),
                    'message':        field_result.get('message', ''),
                })
                if field_status == 'out_of_spec':
                    failed_codes.append(code)
            except Exception as exc:
                # Unrecognised parameter : count as failure so the field re-opens
                results.append({
                    'parameter_code': code,
                    'status':         'error',
                    'measured_value': val,
                    'message':        str(exc),
                })
                failed_codes.append(code)

        passed_count   = len(results) - len(failed_codes)
        piece_complete = len(failed_codes) == 0

        # Auto-complete when every field passes : no separate /complete/ call needed.
        if piece_complete:
            try:
                _service.complete_session(session_id)
            except Exception:
                pass  # may already be completed; ignore
        else:
            try:
                from apps.inspections import document_utils as doc_utils
                if session_obj:
                    session_obj.has_ooc = True
                    session_obj.save(update_fields=['has_ooc'])
                    doc_utils.update_document(session_obj, {'rejected_parameters': failed_codes}, save=True)
            except Exception as e:
                logger.warning("Could not update rejected_parameters on session %s: %s", session_id, e)

        duration_ms = (time.perf_counter() - t_batch_start) * 1000
        logger.info(
            "[PERF BATCH MEASURE RECORDED] Count: %d fields | Passed: %d | Failed: %d | Total Duration: %.2f ms",
            len(results), passed_count, len(failed_codes), duration_ms
        )

        return Response({
            'piece_complete': piece_complete,
            'total':          len(results),
            'passed_count':   passed_count,
            'failed_count':   len(failed_codes),
            'failed_codes':   failed_codes,
            'results':        results,
        }, status=status.HTTP_200_OK)


# ─── Complete Session ─────────────────────────────────────────────────────
class CompleteInspectionView(APIView):
    """POST /api/inspections/<session_id>/complete/"""
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request, session_id):
        try:
            session = _service.complete_session(session_id)
            return Response(InspectionSessionSerializer(session).data)
        except PermissionError as e:
            return Response({'error': str(e)}, status=status.HTTP_409_CONFLICT)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


# ─── Session Detail ───────────────────────────────────────────────────────
class SessionDetailView(APIView):
    """
    GET /api/inspections/<session_id>/
    Returns full inspection document from MongoDB.
    """
    permission_classes = [HasAccess]
    access_key = 'quality.reports.view'

    def get(self, request, session_id):
        doc = _service.get_session_document(session_id)
        if not doc:
            return Response({'error': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)
        return Response(doc)


# ─── Pending Review (Supervisor) ──────────────────────────────────────────
class PendingReviewView(generics.ListAPIView):
    """
    GET /api/inspections/pending/
    Supervisor sees all sessions awaiting review.
    """
    serializer_class   = InspectionSessionSerializer
    permission_classes = [HasAccess]
    access_key = 'quality.inspections.review'

    def get_queryset(self):
        qs = InspectionSession.objects.select_related(
            'part',
            'machine',
            'machine__plant',
            'machine__plant__factory',
            'operator',
            'supervisor',
            'finalized_by',
            'template',
        ).filter(status=InspectionSession.Status.PENDING_REVIEW)

        plant_id = self.request.query_params.get('plant')
        if plant_id:
            qs = qs.filter(machine__plant_id=plant_id)
        return qs


# ─── Approve / Reject ─────────────────────────────────────────────────────
class ApproveRejectView(APIView):
    """
    POST /api/inspections/<session_id>/review/
    Supervisor approves or rejects a completed inspection.
    """
    permission_classes = [HasAccess]
    access_key = 'quality.inspections.review'

    def post(self, request, session_id):
        serializer = ReviewSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        try:
            session = _service.review_session(
                session_id          = session_id,
                action              = serializer.validated_data['action'],
                supervisor          = request.user,
                remark              = serializer.validated_data.get('remark', ''),
                rejected_parameters = serializer.validated_data.get('rejected_parameters', []),
            )
            return Response(InspectionSessionSerializer(session).data)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


# ─── Session List ─────────────────────────────────────────────────────────
class SessionListView(generics.ListAPIView):
    """
    GET /api/inspections/                                    → all sessions
    GET /api/inspections/?start_date=2026-08-01&end_date=... → date-wise range
    GET /api/inspections/?status=approved                    → filter by status
    GET /api/inspections/?machine=MCH-001                    → filter by machine code
    """
    serializer_class   = InspectionSessionSerializer
    permission_classes = [HasAccess]
    access_key = 'quality.reports.view'

    def get_queryset(self):
        qs = InspectionSession.objects.select_related(
            'part',
            'machine',
            'machine__plant',
            'machine__plant__factory',
            'operator',
            'supervisor',
            'finalized_by',
            'template',
        )

        status_filter   = self.request.query_params.get('status')
        machine_code    = self.request.query_params.get('machine')
        part_number     = self.request.query_params.get('part')
        shift           = self.request.query_params.get('shift')
        inspection_type = self.request.query_params.get('inspection_type')
        operator_id     = self.request.query_params.get('operator')
        operator_name   = self.request.query_params.get('operator_name')
        inspector_name  = self.request.query_params.get('inspector_name')
        only_completed  = self.request.query_params.get('only_completed')
        start_date      = self.request.query_params.get('start_date')
        end_date        = self.request.query_params.get('end_date')
        template_id     = self.request.query_params.get('template') or self.request.query_params.get('template_id')

        if template_id:
            qs = qs.filter(template_id=template_id)
        if status_filter:
            qs = qs.filter(status=status_filter)
        if machine_code:
            qs = qs.filter(machine__machine_code__icontains=machine_code)
        if part_number:
            qs = qs.filter(part__part_number__icontains=part_number)
        if shift:
            qs = qs.filter(shift=shift)
        if inspection_type:
            qs = qs.filter(inspection_type=inspection_type)
        if operator_id:
            qs = qs.filter(operator_id=operator_id)
        if operator_name:
            qs = qs.filter(
                Q(operator__username__icontains=operator_name) |
                Q(operator__first_name__icontains=operator_name) |
                Q(operator__last_name__icontains=operator_name)
            )
        if inspector_name:
            qs = qs.filter(
                Q(finalized_by__username__icontains=inspector_name) |
                Q(finalized_by__first_name__icontains=inspector_name) |
                Q(finalized_by__last_name__icontains=inspector_name) |
                Q(supervisor__username__icontains=inspector_name) |
                Q(supervisor__first_name__icontains=inspector_name) |
                Q(supervisor__last_name__icontains=inspector_name)
            )
        if only_completed and only_completed.lower() in ['true', '1', 'yes']:
            qs = qs.filter(
                Q(status__in=['approved', 'finalized_passed', 'completed']) |
                Q(is_setup_approved=True) |
                Q(is_first_piece_finalized=True)
            )
        if start_date:
            s_dt = date_start(start_date)
            qs = qs.filter(started_at__gte=s_dt) if s_dt else qs.filter(started_at__date__gte=start_date)
        if end_date:
            e_dt = date_end_exclusive(end_date)
            qs = qs.filter(started_at__lt=e_dt) if e_dt else qs.filter(started_at__date__lte=end_date)

        # Filter by plant if user belongs to a specific plant
        if request := self.request:
            if hasattr(request.user, 'plant') and request.user.plant:
                qs = qs.filter(machine__plant=request.user.plant)

        return qs.order_by('-started_at')


class StationTeamView(APIView):
    """Return operators who have a live hourly session in this shift."""

    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.reports.view'

    def get(self, request):
        shift = (request.query_params.get('shift') or '').strip()
        today = timezone.localdate()

        operators = User.objects.filter(
            role=User.Role.OPERATOR,
            is_active=True,
        ).select_related('plant')
        if request.user.plant_id:
            operators = operators.filter(plant_id=request.user.plant_id)
        operators = list(operators.order_by('first_name', 'username'))

        day_start, day_end = day_bounds(today)
        sessions = InspectionSession.objects.filter(
            operator_id__in=[operator.id for operator in operators],
            inspection_type='hourly',
            status=InspectionSession.Status.IN_PROGRESS,
            started_at__gte=day_start,
            started_at__lt=day_end,
        ).select_related('machine', 'part', 'template').order_by('-started_at')
        if shift and shift != 'ALL':
            sessions = sessions.filter(shift=shift)

        latest_by_operator = {}
        for session in sessions:
            latest_by_operator.setdefault(session.operator_id, session)

        members = []
        for operator in operators:
            session = latest_by_operator.get(operator.id)
            if session is None:
                continue

            operation_name = (
                (session.template.name if session.template else '')
                or (session.document_payload or {}).get('operation_name')
                or None
            )
            operation_number = session.template.operation_number if session.template else None

            members.append({
                'id': operator.id,
                'username': operator.username,
                'full_name': operator.get_full_name().strip() or operator.username,
                'employee_id': operator.employee_id or None,
                'role': operator.role,
                'assigned_shift': operator.assigned_shift,
                'assignment_status': 'active',
                'session_status': session.status,
                'machine_code': session.machine.machine_code,
                'machine_name': session.machine.name,
                'part_number': session.part.part_number,
                'part_name': session.part.part_name,
                'operation_name': operation_name,
                'operation_number': operation_number,
                'shift': session.shift,
            })

        return Response(members)


# ─── Operator Rejections List ─────────────────────────────────────────────
class RejectionsListView(generics.ListAPIView):
    """
    GET /api/inspections/rejections/
    Returns active rejected sessions that require corrective trial #2 or #3.
    """
    serializer_class   = InspectionSessionSerializer
    permission_classes = [HasAccess]
    access_key = 'quality.reports.view'

    def get_queryset(self):
        qs = InspectionSession.objects.select_related(
            'part',
            'machine',
            'machine__plant',
            'machine__plant__factory',
            'operator',
            'supervisor',
            'finalized_by',
            'template',
        ).filter(
            status=InspectionSession.Status.REJECTED,
            trial_number__lt=3,
        ).order_by('-reviewed_at')

        user = self.request.user
        if hasattr(user, 'plant') and user.plant:
            plant_qs = qs.filter(machine__plant=user.plant)
            if plant_qs.exists():
                return plant_qs
        return qs


# ─── Supervisor 3rd Trial Direct Override ─────────────────────────────────
class SupervisorOverrideView(APIView):
    """
    POST /api/inspections/<session_id>/supervisor-override/
    Allows Supervisor to directly enter/correct a parameter reading on 1ST PC #3.
    """
    permission_classes = [HasAccess]
    access_key = 'quality.inspections.review'

    def post(self, request, session_id):
        parameter_code = request.data.get('parameter_code')
        override_value = request.data.get('measured_value')
        remark         = request.data.get('remark', '')

        if not parameter_code or override_value is None:
            return Response({'error': 'parameter_code and measured_value are required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            val = float(override_value)
            res = _service.supervisor_override_measurement(
                session_id=session_id,
                parameter_code=parameter_code,
                override_value=val,
                supervisor=request.user,
                remark=remark,
            )
            return Response(res, status=status.HTTP_200_OK)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


# ─── Hourly Time-Lock Status ──────────────────────────────────────────────
class HourlyStatusView(APIView):
    """
    GET /api/inspections/<session_id>/hourly-status/
    Returns open/locked/overdue status for hourly slots 1/HR through 8/HR.
    """
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def get(self, request, session_id):
        try:
            res = _service.get_hourly_status(session_id)
            return Response(res, status=status.HTTP_200_OK)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


# ─── Check Setup Approval Status ──────────────────────────────────────────
class SetupStatusView(APIView):
    """
    GET /api/inspections/setup-status/?machine=2&part=7
    Returns whether 1st Piece Inspection is approved for a machine and part.

    New (per-operation session isolation):
      Response includes an `operations[]` array where each entry has its own
      completed_slots, active_slot, and per-slot session_id list. This powers
      the 2-level drill-down UX: Operations List -> Per-Op Slot Screen -> Voice Entry.
    """
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def get(self, request):
        machine_id = request.query_params.get('machine')
        if not machine_id:
            return Response({'error': 'machine parameter is required.'}, status=status.HTTP_400_BAD_REQUEST)

        from django.db.models import Q
        from django.utils import timezone
        import datetime
        date_param = request.query_params.get('date')
        if date_param:
            try:
                today = datetime.datetime.strptime(date_param, '%Y-%m-%d').date()
            except ValueError:
                today = timezone.localdate()
        else:
            today = timezone.localdate()

        # ── Build shared machine/part filter ───────────────────────────────────────────────────
        if str(machine_id).isdigit():
            mach_q = Q(machine_id=int(machine_id)) | Q(machine__machine_code=machine_id)
        else:
            mach_q = Q(machine__machine_code=machine_id)

        # A machine can run multiple parts on the same day. Keep the part
        # filter optional for older clients, but use it for newer clients so
        # progress from one part cannot be restored for another part.
        part_id_param = request.query_params.get('part') or request.query_params.get('part_id')
        part_q = Q()
        if part_id_param:
            if str(part_id_param).isdigit():
                part_q = Q(part_id=int(part_id_param))
            else:
                part_q = Q(part__part_number=part_id_param)

        # Keep progress isolated by shift as well as machine and part.  The
        # shift is optional for older clients, but newer clients send it so a
        # finalized report from another shift cannot be restored accidentally.
        shift_param = request.query_params.get('shift')
        shift_aliases = {'A': 'I', 'B': 'II', 'C': 'III'}
        requested_shift = str(shift_param or '').strip().upper()
        requested_shift = shift_aliases.get(requested_shift, requested_shift)
        shift_q = Q()
        if requested_shift and requested_shift != 'ALL':
            shift_q = Q(shift=requested_shift)

        # ── Optional template filter ──────────────────────────────────────────
        template_id_param = request.query_params.get('template') or request.query_params.get('template_id')
        fp_q = mach_q & part_q & shift_q & Q(started_at__date=today, inspection_type='first_piece')
        hourly_q = mach_q & part_q & shift_q & Q(started_at__date=today, inspection_type='hourly')
        if template_id_param and str(template_id_param).isdigit():
            fp_q = fp_q & Q(template_id=int(template_id_param))
            hourly_q = hourly_q & Q(template_id=int(template_id_param))

        # ── 1. Find today's first_piece session (priority for Setup Approval) ──
        fp_session = InspectionSession.objects.select_related(
            'part', 'machine', 'machine__plant__factory', 'template'
        ).filter(fp_q).order_by('-trial_number', '-started_at').first()

        # ── 2. Find ALL of today's hourly sessions (all operations, all slots) ────
        hourly_sessions_qs = InspectionSession.objects.select_related(
            'part', 'machine', 'machine__plant__factory', 'template', 'operator'
        ).filter(hourly_q).order_by('template_id', 'hourly_unlocked_slot', '-started_at')

        # Latest single hourly session kept for backward compat
        hourly_session = hourly_sessions_qs.first()

        # ── 3. Determine "active" session for generic session_id field ───────────
        # Prioritize the hourly session if it exists so operators don't get reset to hour 1
        session = hourly_session or fp_session
        has_today = bool(session)

        # ── 4. Fallback: search across all dates if nothing found today ────────
        if not session:
            session = InspectionSession.objects.select_related(
                'part', 'machine', 'machine__plant__factory'
            ).filter(mach_q & part_q & shift_q).order_by('-started_at').first()

        if not session:
            return Response({
                'has_today_report': False,
                'is_setup_approved': False,
                'status': 'no_session_today',
                'message': 'No inspection started for today.',
                'operations': [],
            })

        ref = fp_session or session
        shift_hrs = 8
        if ref.machine and ref.machine.plant and ref.machine.plant.factory:
            shift_hrs = ref.machine.plant.factory.shift_hours or 8

        # ── 5. Build per-operation operations[] array ────────────────────────────
        # Group today's hourly and first_piece sessions by template (operation).
        # For each template, collect per-slot session info + first-piece status.
        from collections import defaultdict
        operations = []
        template_sessions = defaultdict(list)
        for hs in hourly_sessions_qs:
            tid = hs.template_id
            if tid is not None:
                template_sessions[tid].append(hs)

        fp_by_template = {}
        for fps in InspectionSession.objects.select_related('template').filter(fp_q).order_by(
            'template_id', '-trial_number', '-started_at'
        ):
            if fps.template_id is not None and fps.template_id not in fp_by_template:
                fp_by_template[fps.template_id] = fps

        all_tids = sorted(set(template_sessions.keys()) | set(fp_by_template.keys()))

        submitted_statuses = {'pending_review', 'completed', 'approved', 'finalized_passed'}

        for tid in all_tids:
            sessions_for_op = template_sessions.get(tid, [])
            # De-duplicate: keep only the latest session per slot
            slot_map = {}
            for s in sessions_for_op:
                slot = s.hourly_unlocked_slot
                if slot is None or slot < 1:
                    continue
                if slot not in slot_map:
                    slot_map[slot] = s

            completed_slots_op = []
            active_slot_op = None
            active_session_id_op = None
            slot_details = []

            for slot_num in sorted(slot_map.keys()):
                s = slot_map[slot_num]
                doc = s.document_payload if isinstance(s.document_payload, dict) else {}
                distinct_codes = {
                    m.get('parameter_code')
                    for m in doc.get('measurements', [])
                    if isinstance(m, dict)
                    and m.get('parameter_code')
                    and (m.get('inspection_type') or 'hourly') == 'hourly'
                    and int(m.get('hourly_slot') or slot_num) == slot_num
                    and m.get('measured_value') is not None
                }
                actual_recorded = len(distinct_codes)

                # A slot is completed ONLY when actually submitted/reviewed/approved.
                # Never mark an unsubmitted in_progress session complete from raw recorded_count.
                is_done = (s.status or '').lower() in submitted_statuses
                if is_done:
                    completed_slots_op.append(slot_num)
                elif active_slot_op is None:
                    active_slot_op = slot_num
                    active_session_id_op = str(s.session_id)

                filled_by = ''
                if s.operator:
                    filled_by = (s.operator.get_full_name() or s.operator.username).strip()

                slot_details.append({
                    'slot':             slot_num,
                    'session_id':       str(s.session_id),
                    'status':           s.status,
                    'recorded_count':   actual_recorded,
                    'total_parameters': s.total_parameters,
                    'is_complete':      is_done,
                    'filled_by':        filled_by,
                    'filled_by_id':     s.operator_id,
                    'completed_at':     timezone.localtime(s.completed_at).isoformat() if s.completed_at else None,
                    'started_at':       timezone.localtime(s.started_at).isoformat() if s.started_at else None,
                })

            # Pick the FIRST uncompleted slot (never skip earlier unfilled slots)
            next_slot_op = next(
                (i for i in range(1, shift_hrs + 1) if i not in completed_slots_op),
                shift_hrs,
            )

            op_fp = fp_by_template.get(tid)
            t = (sessions_for_op[0].template if sessions_for_op else (op_fp.template if op_fp else None))

            operations.append({
                'template_id':              tid,
                'template_name':            (t.name or '') if t else '',
                'inspection_type':          (t.inspection_type if t else 'hourly'),
                'total_parameters':         (t.target_parameter_count if t else 0),
                'completed_slots':          completed_slots_op,
                'active_slot':              active_slot_op or next_slot_op,
                'active_session_id':        active_session_id_op,
                'next_unlocked_slot':       next_slot_op,
                'first_piece_session_id':   str(op_fp.session_id) if op_fp else None,
                'is_first_piece_finalized': op_fp.is_first_piece_finalized if op_fp else False,
                'first_piece_status':       op_fp.status if op_fp else 'not_started',
                'first_piece_trial_number': op_fp.trial_number if op_fp else 1,
                'hourly_sessions':          slot_details,
            })

        # ── 6. Legacy completed_slots (union across all operations) ───────────────
        # Kept for backward compatibility with old mobile clients.
        all_completed = sorted({s for op in operations for s in op['completed_slots']})
        next_slot_global = next(
            (i for i in range(1, shift_hrs + 1) if i not in all_completed),
            shift_hrs,
        )

        # ── 7. Extract part / machine metadata from the primary session ────────
        part_id    = ref.part.id if ref.part else None
        part_no    = ref.part.part_number if ref.part else None
        part_name  = ref.part.part_name if ref.part else None
        mach_db_id = ref.machine.id if ref.machine else None

        return Response({
            # ── Backward-compatible fields ──────────────────────────────────────────────────────────
            'has_today_report':          has_today,
            'is_setup_approved':         True,
            'session_id':                str(session.session_id) if session else None,
            'first_piece_session_id':    str(fp_session.session_id) if fp_session else None,
            'latest_hourly_session_id':  str(hourly_session.session_id) if hourly_session else None,
            'status':                    session.status,
            'inspection_type':           session.inspection_type,
            'shift_hours':               shift_hrs,
            'total_hourly_slots':        shift_hrs,
            'machine_id':                mach_db_id,
            'part_id':                   part_id,
            'part_number':               part_no,
            'part_name':                 part_name,
            'completed_hourly_slots':    all_completed,
            'next_unlocked_slot':        next_slot_global,
            'message':                   "Today's inspection report active." if has_today else 'No inspection started for today.',
            # ── New per-operation array ───────────────────────────────────────────────────────────────
            'operations':                operations,
        })

# ─── Finalize First Piece Inspection ──────────────────────────────────────
def _sync_setup_approval_from_first_piece(session, inspector):
    """Create the combined Setup Approval record for a finalized first-piece run.

    The first-piece workflow records product readings in InspectionSession and
    process readings in its JSON document.  The Setup Approval report uses a
    SetupApproval row as its index, so keep that row in sync without requiring
    a second mobile submission.
    """
    from .models import SetupApproval
    from . import document_utils as doc_utils

    doc = doc_utils.get_document(session) or {}
    entries = doc.get('process_param_entries') or []
    today = timezone.now().date()
    setup = SetupApproval.objects.filter(
        template_id=session.template_id,
        machine_id=session.machine_id,
        submitted_at__date=today,
    ).order_by('-submitted_at').first()

    values = {
        'part_number': session.part.part_number if session.part else '',
        'inspector': inspector,
        'inspector_name': inspector.get_full_name(),
        # Do not erase process readings submitted through the dedicated
        # Setup Approval screen when the first-piece workflow has none.
        'process_param_entries': entries or (setup.process_param_entries if setup else []),
        'status': 'submitted',
    }
    if setup:
        for field, value in values.items():
            setattr(setup, field, value)
        setup.save(update_fields=[*values.keys()])
    else:
        SetupApproval.objects.create(
            template_id=session.template_id,
            machine_id=session.machine_id,
            submitted_at=timezone.now(),
            **values,
        )


class FinalizeFirstPieceView(APIView):
    """
    POST /api/inspections/<session_id>/finalize/
    Inspector finalizes First Piece inspection and generates PDF.
    """
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request, session_id):
        try:
            session = _service.finalize_first_piece_session(session_id, request.user)
            try:
                _sync_setup_approval_from_first_piece(session, request.user)
            except Exception:
                # Finalization has already succeeded; keep that result intact
                # while recording enough detail to diagnose report sync issues.
                logger.exception(
                    'Failed to sync Setup Approval record for first-piece session %s',
                    session_id,
                )
            return Response(InspectionSessionSerializer(session).data)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


# ─── First Piece PDF Report View ──────────────────────────────────────────
class FirstPiecePDFView(APIView):
    """
    GET /api/inspections/<session_id>/pdf/
    Returns the official First Piece Inspection Report PDF file.
    """
    permission_classes = [HasAccess]
    access_key = 'quality.reports.view'

    def get(self, request, session_id):
        import os
        from django.conf import settings
        from django.http import FileResponse

        try:
            session_qs = InspectionSession.objects.select_related(
                'part', 'machine__plant', 'template', 'operator', 'supervisor', 'finalized_by'
            ).filter(session_id=session_id)
            # Match the plant scoping used by report-list endpoints. Users with
            # no plant assignment (for example, global admins) retain global access.
            if getattr(request.user, 'plant_id', None):
                session_qs = session_qs.filter(machine__plant_id=request.user.plant_id)

            # Lock the relational session while taking the document snapshot so
            # a measurement update cannot interleave with PDF generation.
            with transaction.atomic():
                # Lock only the inspection session row.  The queryset includes
                # optional relations (for example supervisor), which become
                # nullable outer joins; PostgreSQL rejects a plain FOR UPDATE
                # for those joined tables.
                session = session_qs.select_for_update(of=('self',)).first()
                if not session:
                    return Response({'error': 'Report not found.'}, status=status.HTTP_404_NOT_FOUND)

                doc = _service.get_session_document(session_id, session_obj=session) or {}

                from .pdf_generator import generate_first_piece_pdf
                try:
                    pdf_path = generate_first_piece_pdf(session, doc)
                except Exception:
                    logger.exception(
                        "Failed to generate inspection PDF for session %s",
                        session_id,
                    )
                    return Response(
                        {'error': 'Unable to generate the inspection PDF.'},
                        status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    )
                session.pdf_report_path = pdf_path
                session.save(update_fields=['pdf_report_path'])

            abs_pdf_path = os.path.join(settings.BASE_DIR, pdf_path)
            if not os.path.exists(abs_pdf_path):
                return Response({'error': 'PDF report file not found.'}, status=status.HTTP_404_NOT_FOUND)

            date_str = session.started_at.strftime('%Y-%m-%d') if getattr(session, 'started_at', None) else 'All'
            shift_str = f"Shift_{session.shift}" if getattr(session, 'shift', None) else "Shift_All"
            mc_code = session.machine.machine_code.replace('/', '_') if (hasattr(session, 'machine') and session.machine and session.machine.machine_code) else "MCH"
            part_no = session.part.part_number.replace('/', '_') if (hasattr(session, 'part') and session.part and session.part.part_number) else "PART"
            prefix = "Setup_Approval_Report" if getattr(session, 'is_setup_approval_only', False) else "FirstPiece_Report"
            download_filename = f"{prefix}_{date_str}_{shift_str}_{mc_code}_{part_no}.pdf"

            return FileResponse(open(abs_pdf_path, 'rb'), content_type='application/pdf', filename=download_filename)
        except Exception:
            logger.exception("Failed to download inspection PDF for session %s", session_id)
            return Response(
                {'error': 'Unable to download the inspection PDF.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


# ─── First Piece Authorization Status View ────────────────────────────────
class FirstPieceStatusView(APIView):
    """
    GET /api/inspections/first-piece-status/?machine_id=2&part_number=PN-101
    Checks if 1st Piece Inspection is finalized and passed for a machine/part.
    """
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def get(self, request):
        machine_id = request.query_params.get('machine_id') or request.query_params.get('machine')
        part_number = request.query_params.get('part_number')

        if not machine_id:
            return Response({'error': 'machine_id is required'}, status=status.HTTP_400_BAD_REQUEST)

        qs = InspectionSession.objects.filter(machine_id=machine_id, inspection_type='first_piece')
        if part_number:
            qs = qs.filter(part__part_number=part_number)

        passed_session = qs.filter(status=InspectionSession.Status.FINALIZED_PASSED).order_by('-finalized_at').first()

        if passed_session:
            return Response({
                'is_authorized': True,
                'status': 'finalized_passed',
                'session_id': str(passed_session.session_id),
                'pdf_url': f"/api/inspections/{passed_session.session_id}/pdf/",
                'message': 'First Piece Inspection is finalized and PASSED. Production authorized.'
            })

        latest_session = qs.order_by('-started_at').first()
        return Response({
            'is_authorized': False,
            'status': latest_session.status if latest_session else 'not_started',
            'session_id': str(latest_session.session_id) if latest_session else None,
            'message': 'First Piece Inspection has not been finalized as PASSED yet.'
        })


# ─── Clear Inspection History (Clean Slate) ──────────────────────────────
class ClearHistoryView(APIView):
    """
    DELETE /api/inspections/clear-history/?machine_code=CNC-01
    or DELETE /api/inspections/clear-history/?session_id=...
    Supervisors can clear live monitoring view for a machine.
    Finalized reports (First Piece, Setup Approval, Production) remain permanent in database.
    """
    permission_classes = [HasAccess]
    access_key = 'quality.inspections.review'

    @transaction.atomic
    def delete(self, request):
        machine_code = request.query_params.get('machine_code')
        session_id   = request.query_params.get('session_id')
        protected_statuses = [
            InspectionSession.Status.COMPLETED,
            InspectionSession.Status.APPROVED,
            InspectionSession.Status.FINALIZED_PASSED,
            InspectionSession.Status.FINALIZED_FAILED,
        ]

        if session_id:
            session = InspectionSession.objects.filter(session_id=session_id).first()
            if not session:
                return Response(
                    {'deleted': False, 'message': f'Session {session_id} was not found.'},
                    status=status.HTTP_404_NOT_FOUND,
                )

            is_protected = session.is_first_piece_finalized or session.status in protected_statuses
            if is_protected:
                return Response({
                    'deleted': False,
                    'retained': True,
                    'message': 'Finalized or completed report was retained and not deleted.',
                })

            # Capture the latest combined values before deleting a live companion
            # session. If refresh fails, keep the live session so history is safe.
            try:
                _service._refresh_finalized_report_snapshots(session)
            except Exception:
                logger.exception('Unable to snapshot report before deleting session %s', session_id)
                return Response(
                    {'deleted': False, 'message': 'Could not preserve the finalized report before cleanup.'},
                    status=status.HTTP_503_SERVICE_UNAVAILABLE,
                )

            session.delete()
            return Response({'deleted': True, 'retained': False, 'message': f'Session {session_id} deleted.'})

        if machine_code:
            # Safely clear only live sessions. Finalized First Piece sessions
            # contain the permanent combined report snapshot and must survive.
            all_sessions = InspectionSession.objects.filter(machine__machine_code=machine_code)
            protected_sessions = all_sessions.filter(
                Q(is_first_piece_finalized=True) | Q(status__in=protected_statuses)
            )
            try:
                for finalized_session in protected_sessions.filter(
                    inspection_type='first_piece',
                ).iterator():
                    _service._refresh_finalized_report_snapshots(finalized_session)
            except Exception:
                logger.exception('Unable to snapshot finalized reports before clearing machine %s', machine_code)
                return Response(
                    {'deleted': False, 'message': 'Could not preserve finalized reports before cleanup.'},
                    status=status.HTTP_503_SERVICE_UNAVAILABLE,
                )

            active_sessions = all_sessions.exclude(
                is_first_piece_finalized=True,
            ).exclude(status__in=protected_statuses)
            deleted_count = active_sessions.count()
            retained_count = protected_sessions.count()
            active_sessions.delete()

            return Response({
                'deleted': True,
                'deleted_count': deleted_count,
                'retained_count': retained_count,
                'message': (
                    f'Live sessions cleared for machine {machine_code}; '
                    f'{retained_count} completed/finalized report(s) retained.'
                ),
            })

        return Response({'error': 'machine_code or session_id parameter is required.'}, status=status.HTTP_400_BAD_REQUEST)


# ─── Setup Approval ────────────────────────────────────────────────────────
class SetupApprovalView(APIView):
    """
    POST /api/inspections/setup-approval/
        Inspector submits Setup Approval with Process Parameter readings for 1PC#1, 1PC#2, 1PC#3.
        Stored as a separate document in MongoDB (inspection_type='setup_approval').
        Architecturally SEPARATE from the normal First PC Inspection sessions.

    GET  /api/inspections/setup-approval/?template=<id>&machine=<id>
        Returns the most recent Setup Approval data for a template + machine combination.
        Used to pre-populate the SetupApprovalScreen on the mobile app.
    """
    # GET is also used by the web Quality Analyzer. HasAccess resolves the
    # method-specific access key below, while preserving the separate mobile
    # submission permission for POST.
    permission_classes = [SetupApprovalAccess]

    @staticmethod
    def _parameter_entry(parameter, values=None, process=False):
        values = values or {}
        return {
            'parameter_code': parameter.parameter_code,
            'parameter_name': parameter.parameter_name,
            'description': getattr(parameter, 'description', ''),
            'unit': getattr(parameter, 'unit', ''),
            'specification': getattr(parameter, 'specification', '') or '',
            'nominal_value': getattr(parameter, 'nominal_value', None),
            'upper_tolerance': getattr(parameter, 'upper_tolerance', None),
            'lower_tolerance': getattr(parameter, 'lower_tolerance', None),
            'upper_limit': getattr(parameter, 'upper_limit', None),
            'lower_limit': getattr(parameter, 'lower_limit', None),
            'is_critical': getattr(parameter, 'is_critical', False),
            'evaluation_technique': getattr(parameter, 'measurement_technique', '') or '',
            'sample_frequency': getattr(parameter, 'sample_size', '') or '',
            'sequence_order': getattr(parameter, 'sequence_order', 0),
            'process': process,
            'trial_1': values.get(1, '-'),
            'trial_2': values.get(2, '-'),
            'trial_3': values.get(3, '-'),
        }

    def _report_payload(self, setup, date_param=None):
        from apps.inspections.models import InspectionSession
        from apps.inspections import document_utils as doc_utils

        template = setup.template
        sessions = InspectionSession.objects.filter(
            machine_id=setup.machine_id,
            template_id=setup.template_id,
            inspection_type='first_piece',
        ).order_by('trial_number', 'started_at')
        if date_param:
            sessions = sessions.filter(started_at__date=date_param)

        product_values = {}
        for session in sessions:
            trial = session.trial_number or 1
            doc = doc_utils.get_document(session) or {}
            source = doc.get('parameter_summary') or doc.get('measurements') or []
            for item in source:
                if not isinstance(item, dict) or not item.get('parameter_code'):
                    continue
                value = item.get('measured_value', item.get('value'))
                if value is not None and str(value).strip() != '':
                    product_values.setdefault(item['parameter_code'], {})[trial] = value

        product_parameters = [
            self._parameter_entry(parameter, product_values.get(parameter.parameter_code), process=False)
            for parameter in template.parameters.filter().order_by('sequence_order')
        ]
        raw_process = {e.get('parameter_code'): e for e in (setup.process_param_entries or []) if isinstance(e, dict)}
        process_parameters = []
        for parameter in template.process_parameters.filter(is_active=True).order_by('sequence_order'):
            entry = raw_process.get(parameter.parameter_code, {})
            process_parameters.append(self._parameter_entry(parameter, {
                1: entry.get('trial_1', '-'), 2: entry.get('trial_2', '-'), 3: entry.get('trial_3', '-')
            }, process=True))

        return {
            '_id': str(setup.id),
            'setup_approval_id': str(setup.id),
            'inspection_type': 'setup_approval',
            'template_id': setup.template_id,
            'template_name': template.name or f'Operation {template.version}',
            'operation_key': str(template.operation_key),
            'machine_id': setup.machine_id,
            'machine_code': setup.machine.machine_code,
            'part_number': setup.part_number or template.part.part_number,
            'part_name': template.part.part_name,
            'inspector_id': setup.inspector_id,
            'inspector_name': setup.inspector_name,
            'operator_name': setup.inspector_name,
            'shift': getattr(setup, 'shift', 'I'),
            'process_param_entries': setup.process_param_entries,
            'product_parameters': product_parameters,
            'process_parameters': process_parameters,
            'submitted_at': setup.submitted_at,
            'status': setup.status,
        }

    def get(self, request):
        template_id = request.query_params.get('template')
        machine_id  = request.query_params.get('machine')

        if not machine_id:
            return Response(
                {'error': 'machine query parameter is required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        from apps.inspections.models import SetupApproval
        
        date_param = request.query_params.get('date')
        qs = SetupApproval.objects.filter(
            machine_id=int(machine_id),
        )
        if template_id:
            qs = qs.filter(template_id=int(template_id))
        if date_param:
            import datetime
            try:
                target_date = datetime.datetime.strptime(date_param, '%Y-%m-%d').date()
                qs = qs.filter(submitted_at__date=target_date)
            except ValueError:
                return Response({'error': 'date must use YYYY-MM-DD format.'}, status=status.HTTP_400_BAD_REQUEST)

        if getattr(request.user, 'plant_id', None):
            qs = qs.filter(machine__plant_id=request.user.plant_id)
        
        if request.query_params.get('list') in ('1', 'true', 'yes'):
            options = []
            for item in qs.select_related('template__part', 'machine').order_by('-submitted_at'):
                options.append({
                    'setup_approval_id': str(item.id),
                    'template_id': item.template_id,
                    'template_name': item.template.name or f'Operation {item.template.version}',
                    'operation_key': str(item.template.operation_key),
                    'part_number': item.part_number or item.template.part.part_number,
                    'part_name': item.template.part.part_name,
                    'machine_id': item.machine_id,
                    'machine_code': item.machine.machine_code,
                    'submitted_at': item.submitted_at,
                    'status': item.status,
                })
            return Response(options)

        setup = qs.select_related('template__part', 'machine').order_by('-submitted_at').first()

        if not setup:
            return Response(
                {'detail': 'No setup approval data found for this template and machine.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        return Response(self._report_payload(setup, target_date if date_param else None))

    def post(self, request):
        """Persist the inspector's three process-parameter trials."""
        from datetime import datetime, timezone as tz
        from apps.machines.models import Machine
        from apps.inspections.models import SetupApproval, InspectionSession
        from apps.inspections import document_utils as doc_utils

        template_id = request.data.get('template_id')
        machine_id = request.data.get('machine_id')
        entries = request.data.get('process_param_entries', [])
        if not template_id or not machine_id or not isinstance(entries, list):
            return Response({'error': 'template_id, machine_id and process_param_entries list are required.'}, status=status.HTTP_400_BAD_REQUEST)
        machine_qs = Machine.objects.filter(pk=int(machine_id), is_active=True)
        if getattr(request.user, 'plant_id', None):
            machine_qs = machine_qs.filter(plant_id=request.user.plant_id)
        if not machine_qs.exists():
            return Response({'error': 'Machine is not available for your plant.'}, status=status.HTTP_404_NOT_FOUND)
        now = datetime.now(tz.utc)
        setup = SetupApproval.objects.filter(template_id=int(template_id), machine_id=int(machine_id), submitted_at__date=now.date()).first()
        fields = dict(
            part_number=request.data.get('part_number', ''), inspector=request.user,
            inspector_name=request.data.get('inspector_name', request.user.get_full_name()),
            process_param_entries=entries, status='submitted', submitted_at=now,
        )
        if setup:
            for key, value in fields.items(): setattr(setup, key, value)
            setup.save()
        else:
            setup = SetupApproval.objects.create(template_id=int(template_id), machine_id=int(machine_id), **fields)
        for session in InspectionSession.objects.filter(machine_id=int(machine_id), started_at__date=now.date()):
            doc_utils.update_document(session, updates={'process_param_entries': entries}, save=True)
        return Response({'success': True, 'setup_approval_id': str(setup.id), 'template_id': template_id, 'machine_id': machine_id, 'entries_count': len(entries)}, status=status.HTTP_201_CREATED)


class SetupApprovalPDFView(APIView):
    """Generate the official F02 PDF directly from the persisted SetupApproval record."""

    permission_classes = [HasAccess]
    access_key = 'quality.reports.view'

    def get(self, request, setup_id):
        from apps.inspections.models import SetupApproval
        from .pdf_generator import generate_setup_approval_pdf

        qs = SetupApproval.objects.select_related('machine', 'template').filter(pk=setup_id)
        if getattr(request.user, 'plant_id', None):
            qs = qs.filter(machine__plant_id=request.user.plant_id)
        setup = qs.first()
        if not setup:
            return Response({'error': 'Setup approval report not found.'}, status=status.HTTP_404_NOT_FOUND)

        report = SetupApprovalView()._report_payload(setup, setup.submitted_at.date())
        try:
            pdf_path = generate_setup_approval_pdf(setup, report)
        except Exception:
            logger.exception("Failed to generate setup approval PDF for %s", setup_id)
            return Response({'error': 'Unable to generate the setup approval PDF.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        abs_pdf_path = os.path.join(settings.MEDIA_ROOT, '..', pdf_path)
        if not os.path.exists(abs_pdf_path):
            abs_pdf_path = os.path.join(settings.BASE_DIR, pdf_path)
        if not os.path.exists(abs_pdf_path):
            return Response({'error': 'PDF report file not found.'}, status=status.HTTP_404_NOT_FOUND)
        filename = f'Setup_Approval_{setup.submitted_at:%Y-%m-%d}_{setup.machine.machine_code}.pdf'
        return FileResponse(open(abs_pdf_path, 'rb'), content_type='application/pdf', as_attachment=True, filename=filename)

    def post(self, request):
        """
        Payload:
        {
            "template_id": 5,
            "machine_id": 3,
            "part_number": "FBT00222",
            "inspector_name": "Samruddhi Bartakke",
            "process_param_entries": [
                {
                    "parameter_code": "PR1",
                    "parameter_name": "RPM",
                    "trial_1": "1200",
                    "trial_2": "1250",
                    "trial_3": "1200"
                }
            ]
        }
        """
        from datetime import datetime, timezone as tz
        import uuid

        template_id    = request.data.get('template_id')
        machine_id     = request.data.get('machine_id')
        part_number    = request.data.get('part_number', '')
        entries        = request.data.get('process_param_entries', [])
        inspector_name = request.data.get('inspector_name', request.user.get_full_name())

        if not template_id or not machine_id:
            return Response(
                {'error': 'template_id and machine_id are required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        from apps.machines.models import Machine
        machine_qs = Machine.objects.filter(pk=int(machine_id), is_active=True)
        if getattr(request.user, 'plant_id', None):
            machine_qs = machine_qs.filter(plant_id=request.user.plant_id)
        if not machine_qs.exists():
            return Response({'error': 'Machine is not available for your plant.'}, status=status.HTTP_404_NOT_FOUND)

        if not isinstance(entries, list):
            return Response(
                {'error': 'process_param_entries must be a list.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        now = datetime.now(tz.utc)

        # Upsert : update today's existing document or insert new
        from apps.inspections.models import SetupApproval, InspectionSession
        today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        existing = SetupApproval.objects.filter(
            template_id=int(template_id),
            machine_id=int(machine_id),
            submitted_at__gte=today_start,
        ).first()

        if existing:
            existing.process_param_entries = entries
            existing.inspector = request.user
            existing.inspector_name = inspector_name
            existing.submitted_at = now
            existing.status = 'submitted'
            existing.save()
            result_id = str(existing.id)
            updated = True
        else:
            new_setup = SetupApproval.objects.create(
                template_id=int(template_id),
                machine_id=int(machine_id),
                part_number=part_number,
                inspector=request.user,
                inspector_name=inspector_name,
                process_param_entries=entries,
                status='submitted',
            )
            result_id = str(new_setup.id)
            updated = False

        # Sync process_param_entries to active sessions' document_payload for this machine
        from apps.inspections import document_utils as doc_utils
        # Process readings belong to the selected template/part. Do not copy
        # them to every active session on the machine when multiple products
        # are being run on that machine the same day.
        active_sessions = InspectionSession.objects.filter(
            machine_id=int(machine_id),
            template_id=int(template_id),
            started_at__date=now.date(),
        )
        for session in active_sessions:
            doc_utils.update_document(
                session,
                updates={'process_param_entries': entries},
                save=True
            )

        return Response(
            {
                'success': True,
                'message': 'Setup Approval process parameters submitted successfully.',
                'setup_approval_id': result_id,
                'template_id': template_id,
                'machine_id': machine_id,
                'submitted_at': now.isoformat(),
                'entries_count': len(entries),
                'updated': updated,
            },
            status=status.HTTP_201_CREATED,
        )


# ─── Daily Production Reports ──────────────────────────────────────────────
class DailyProductionReportViewSet(viewsets.ModelViewSet):
    """
    ViewSet for End-of-Day Daily Production Reports.
    GET /api/inspections/daily-production-reports/
    POST /api/inspections/daily-production-reports/
    GET /api/inspections/daily-production-reports/{id}/export_pdf/
    GET /api/inspections/daily-production-reports/export_excel/
    """
    serializer_class = DailyProductionReportSerializer

    def handle_exception(self, exc):
        if isinstance(exc, DjangoValidationError):
            detail = exc.message_dict if hasattr(exc, 'message_dict') else exc.messages
            return Response(detail, status=status.HTTP_400_BAD_REQUEST)
        return super().handle_exception(exc)

    def get_permissions(self):
        key = 'production.daily.view' if self.request.method in ('GET', 'HEAD', 'OPTIONS') else 'production.daily.manage'
        return [HasAccess(key)]

    def get_queryset(self):
        qs = DailyProductionReport.objects.select_related('machine', 'part', 'operator').all()

        date_str = self.request.query_params.get('date')
        if date_str:
            qs = qs.filter(date=date_str)

        machine_id = self.request.query_params.get('machine') or self.request.query_params.get('machine_id')
        if machine_id:
            qs = qs.filter(machine_id=machine_id)

        part_id = self.request.query_params.get('part') or self.request.query_params.get('part_id')
        if part_id:
            qs = qs.filter(part_id=part_id)

        shift = self.request.query_params.get('shift')
        if shift:
            qs = qs.filter(shift=shift)

        operation = self.request.query_params.get('operation')
        if operation:
            qs = qs.filter(operation__iexact=operation.strip())

        operator_id = self.request.query_params.get('operator') or self.request.query_params.get('operator_id')
        if operator_id:
            qs = qs.filter(operator_id=operator_id)

        return qs

    def perform_create(self, serializer):
        # Set operator to current user if not explicitly passed
        operator = serializer.validated_data.get('operator') or self.request.user
        machine = serializer.validated_data['machine']
        context = resolve_shift_context(
            requested_shift=serializer.validated_data.get('shift'),
            assigned_shift=getattr(operator, 'assigned_shift', 'ALL'),
            machine=machine,
        )
        effective_shift = context['shift']
        shift_hours, valid_shifts = _valid_shifts_for_machine(machine)
        if context['error']:
            raise DRFValidationError({
                'shift': [context['error']],
            })

        part = serializer.validated_data['part']
        operation = (serializer.validated_data.get('operation') or '').strip()
        effective_date = serializer.validated_data.get('date') or context['production_date']

        duplicate_qs = DailyProductionReport.objects.select_for_update().filter(
            date=effective_date,
            shift=effective_shift,
            machine=machine,
            part=part,
            status=DailyProductionReport.Status.SUBMITTED,
        )
        if operation:
            duplicate_qs = duplicate_qs.filter(operation__iexact=operation)
        else:
            duplicate_qs = duplicate_qs.filter(operation='')

        if duplicate_qs.exists():
            raise DRFValidationError({
                'detail': 'Daily Production Report already submitted for this date, shift, machine, part, and operation.'
            })

        serializer.save(
            operator=operator,
            shift=effective_shift,
            date=effective_date,
            operation=operation,
        )

    def create(self, request, *args, **kwargs):
        """Return the original report when a client safely retries a submission."""
        idempotency_key = request.data.get('idempotency_key')
        if idempotency_key:
            existing = self.get_queryset().filter(idempotency_key=idempotency_key, operator=request.user).first()
            if existing:
                return Response(self.get_serializer(existing).data, status=status.HTTP_200_OK)
        try:
            with transaction.atomic():
                return super().create(request, *args, **kwargs)
        except IntegrityError:
            # Two identical requests can pass the initial lookup at the same
            # time; the unique key makes one win and the other returns it.
            if idempotency_key:
                existing = self.get_queryset().filter(idempotency_key=idempotency_key, operator=request.user).first()
                if existing:
                    return Response(self.get_serializer(existing).data, status=status.HTTP_200_OK)
            raise

    @action(detail=True, methods=['get'])
    def export_pdf(self, request, pk=None):
        report = self.get_object()
        relative_path = generate_daily_production_pdf(report)
        full_path = os.path.join(settings.BASE_DIR, relative_path)
        if os.path.exists(full_path):
            date_str = str(report.date) if getattr(report, 'date', None) else 'All'
            shift_str = f"Shift_{report.shift}" if getattr(report, 'shift', None) else "Shift_All"
            mc_code = report.machine.machine_code.replace('/', '_') if (hasattr(report, 'machine') and report.machine and report.machine.machine_code) else 'MCH'
            part_no = report.part.part_number.replace('/', '_') if (hasattr(report, 'part') and report.part and report.part.part_number) else 'PART'
            filename = f"DailyProduction_Report_{date_str}_{shift_str}_{mc_code}_{part_no}.pdf"
            return FileResponse(open(full_path, 'rb'), content_type='application/pdf', filename=filename)
        return Response({"error": "PDF generation failed"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=False, methods=['get'])
    def export_excel(self, request):
        qs = self.filter_queryset(self.get_queryset())
        date_param = request.query_params.get('date', '')
        shift_param = request.query_params.get('shift', '')
        machine_param = request.query_params.get('machine__machine_code') or request.query_params.get('machine', '')
        part_param = request.query_params.get('part__part_number') or request.query_params.get('part', '')

        segments = []
        if date_param: segments.append(date_param)
        if shift_param: segments.append(f"Shift_{shift_param}")
        if machine_param: segments.append(machine_param.replace('/', '_'))
        if part_param: segments.append(part_param.replace('/', '_'))
        suffix = f"_{'_'.join(segments)}" if segments else ""

        response = HttpResponse(content_type='text/csv')
        response['Content-Disposition'] = f'attachment; filename="Daily_Production_Reports{suffix}.csv"'

        writer = csv.writer(response)
        writer.writerow([
            'Date', 'Machine Code', 'Machine Name', 'Part Number', 'Part Name', 'Operation',
            'Shift', 'Operator', 'Target', 'Completed', 'Correct', 'Incorrect',
            'CR', 'MR', 'RW', 'Achievement %', 'Remarks'
        ])

        for r in qs:
            op_name = r.operator.get_full_name().strip() if r.operator else ''
            if not op_name and r.operator:
                op_name = r.operator.username
            writer.writerow([
                str(r.date), r.machine.machine_code, r.machine.name,
                r.part.part_number, r.part.part_name, r.operation,
                r.shift, op_name, r.production_target, r.jobs_completed,
                r.correct_jobs, r.incorrect_jobs, r.cr_count, r.mr_count,
                r.rw_count, f"{r.achievement_percentage}%", r.remarks
            ])

        return response


def generate_downtime_xlsx(qs, date_str: str, shift_str: str) -> io.BytesIO:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Downtime Report"
    ws.views.sheetView[0].showGridLines = True

    cyan_fill = PatternFill(start_color="B0E0E6", end_color="B0E0E6", fill_type="solid")
    light_blue_fill = PatternFill(start_color="93C5FD", end_color="93C5FD", fill_type="solid")
    sky_fill = PatternFill(start_color="7DD3FC", end_color="7DD3FC", fill_type="solid")
    soft_cyan_fill = PatternFill(start_color="E0F2FE", end_color="E0F2FE", fill_type="solid")

    thin_border = Border(
        left=Side(style='thin', color='000000'),
        right=Side(style='thin', color='000000'),
        top=Side(style='thin', color='000000'),
        bottom=Side(style='thin', color='000000')
    )

    title_font = Font(name="Arial", size=13, bold=True)
    header_font = Font(name="Arial", size=20, bold=True)
    sub_font = Font(name="Arial", size=10, bold=True)
    bold_cell_font = Font(name="Arial", size=9, bold=True)
    regular_font = Font(name="Arial", size=9)
    note_font = Font(name="Arial", size=9, italic=True)

    align_center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    align_left = Alignment(horizontal="left", vertical="center")
    align_right = Alignment(horizontal="right", vertical="center")

    from .pdf_generator import get_factory_info
    fac_name, fac_code = get_factory_info(qs)

    # 1. Title Banner (Rows 1 to 3)
    ws.merge_cells("A1:C2")
    ws["A1"] = fac_name.upper()
    ws["A1"].font = title_font
    ws["A1"].alignment = align_center

    ws.merge_cells("A3:C3")
    ws["A3"] = f"Date: {date_str if date_str and date_str != 'All' else ''}"
    ws["A3"].font = sub_font
    ws["A3"].alignment = align_left

    ws.merge_cells("D1:T3")
    ws["D1"] = "DOWN TIME REPORT"
    ws["D1"].font = header_font
    ws["D1"].alignment = align_center

    ws.merge_cells("U1:W1")
    ws["U1"] = f"FORMAT NO. :- {fac_code}/QF/MF-06"
    ws["U1"].font = sub_font
    ws["U1"].alignment = align_right

    ws.merge_cells("U2:W2")
    ws["U2"] = "REV. No./ Date :- 00 / 30.09.2026"
    ws["U2"].font = sub_font
    ws["U2"].alignment = align_right

    ws.merge_cells("U3:W3")
    ws["U3"] = f"Shift: {shift_str if shift_str and shift_str != 'All' else ''}"
    ws["U3"].font = sub_font
    ws["U3"].alignment = align_left

    for row in range(1, 4):
        for col in range(1, 24):
            cell = ws.cell(row=row, column=col)
            cell.fill = cyan_fill
            cell.border = thin_border

    # 2. Merged Headers (Rows 4 & 5)
    ws.merge_cells("A4:A5")
    ws["A4"] = "Sr. No."

    ws.merge_cells("B4:B5")
    ws["B4"] = "Machine\nNo."

    ws.merge_cells("C4:C5")
    ws["C4"] = "Shift"

    ws.merge_cells("D4:D5")
    ws["D4"] = "Operator Name"

    ws.merge_cells("E4:E5")
    ws["E4"] = "Target"

    ws.merge_cells("F4:F5")
    ws["F4"] = "Produced"

    ws.merge_cells("G4:G5")
    ws["G4"] = "Accepted\n/ Actual"

    ws.merge_cells("H4:J4")
    ws["H4"] = "Rejection Summary"
    ws["H5"] = "CR"
    ws["I5"] = "MR"
    ws["J5"] = "RW"

    ws.merge_cells("K4:S4")
    ws["K4"] = "DOWN TIME IN MINUTES"
    ws["K5"] = "NO LOAD"
    ws["L5"] = "NO\nOPERATOR"
    ws["M5"] = "U/M"
    ws["N5"] = "SETTING"
    ws["O5"] = "INSP.\nWAIT"
    ws["P5"] = "TOOL\nCHANGE"
    ws["Q5"] = "P/O"
    ws["R5"] = "R/W"
    ws["S5"] = "TOOL\nPROB"

    ws.merge_cells("T4:T5")
    ws["T4"] = "Total Down\nTime (Min.)"

    ws.merge_cells("U4:W5")
    ws["U4"] = "Remarks"

    for row in (4, 5):
        for col in range(1, 24):
            cell = ws.cell(row=row, column=col)
            cell.font = bold_cell_font
            cell.alignment = align_center
            cell.border = thin_border
            if 8 <= col <= 10:
                cell.fill = light_blue_fill
            elif 11 <= col <= 19:
                cell.fill = sky_fill
            elif col == 20:
                cell.fill = soft_cyan_fill
            else:
                cell.fill = cyan_fill

    # 3. Data Rows (Row 6 onwards)
    current_row = 6
    for idx, obj in enumerate(qs, 1):
        prod = obj.production_report
        op_name = prod.operator.get_full_name().strip() if prod.operator else '-'
        if not op_name and prod.operator:
            op_name = prod.operator.username
        shift_label = f"Shift {prod.shift}" if prod.shift in ('I', 'II', 'III') else (prod.shift or '-')

        ws.cell(row=current_row, column=1, value=idx).alignment = align_center
        ws.cell(row=current_row, column=2, value=prod.machine.machine_code).alignment = align_center
        ws.cell(row=current_row, column=3, value=shift_label).alignment = align_center
        ws.cell(row=current_row, column=4, value=op_name).alignment = align_left
        ws.cell(row=current_row, column=5, value=prod.production_target).alignment = align_center
        ws.cell(row=current_row, column=6, value=prod.jobs_completed).alignment = align_center
        ws.cell(row=current_row, column=7, value=prod.correct_jobs).alignment = align_center

        ws.cell(row=current_row, column=8, value=prod.cr_count).alignment = align_center
        ws.cell(row=current_row, column=9, value=prod.mr_count).alignment = align_center
        ws.cell(row=current_row, column=10, value=prod.rw_count).alignment = align_center

        ws.cell(row=current_row, column=11, value=obj.no_load).alignment = align_center
        ws.cell(row=current_row, column=12, value=obj.no_operator).alignment = align_center
        ws.cell(row=current_row, column=13, value=obj.um).alignment = align_center
        ws.cell(row=current_row, column=14, value=obj.setting).alignment = align_center
        ws.cell(row=current_row, column=15, value=obj.inspection_wait).alignment = align_center
        ws.cell(row=current_row, column=16, value=obj.tool_change).alignment = align_center
        ws.cell(row=current_row, column=17, value=obj.power_off).alignment = align_center
        ws.cell(row=current_row, column=18, value=obj.rework).alignment = align_center
        ws.cell(row=current_row, column=19, value=obj.tool_problem).alignment = align_center

        ws.cell(row=current_row, column=20, value=f"=SUM(K{current_row}:S{current_row})").alignment = align_center
        ws.cell(row=current_row, column=20).font = bold_cell_font

        ws.merge_cells(start_row=current_row, start_column=21, end_row=current_row, end_column=23)
        ws.cell(row=current_row, column=21, value=obj.remarks or '').alignment = align_left

        for col in range(1, 24):
            c = ws.cell(row=current_row, column=col)
            c.border = thin_border
            if not c.font.bold:
                c.font = regular_font

        current_row += 1

    # Empty grid rows up to row 19 matching template layout
    while current_row < 20:
        ws.cell(row=current_row, column=1, value=current_row - 5).alignment = align_center
        ws.cell(row=current_row, column=20, value=f"=SUM(K{current_row}:S{current_row})").alignment = align_center
        ws.cell(row=current_row, column=20).font = bold_cell_font
        ws.merge_cells(start_row=current_row, start_column=21, end_row=current_row, end_column=23)

        for col in range(1, 24):
            c = ws.cell(row=current_row, column=col)
            c.border = thin_border
            if not c.font.bold:
                c.font = regular_font
        current_row += 1

    # 4. Total Breakdown & Production Totals Row (Row 20)
    total_row = current_row
    ws.merge_cells(start_row=total_row, start_column=1, end_row=total_row, end_column=4)
    ws.cell(row=total_row, column=1, value="TOTAL").alignment = align_center
    ws.cell(row=total_row, column=1).font = bold_cell_font

    ws.cell(row=total_row, column=5, value=f"=SUM(E6:E{total_row-1})").alignment = align_center
    ws.cell(row=total_row, column=5).font = bold_cell_font
    ws.cell(row=total_row, column=6, value=f"=SUM(F6:F{total_row-1})").alignment = align_center
    ws.cell(row=total_row, column=6).font = bold_cell_font
    ws.cell(row=total_row, column=7, value=f"=SUM(G6:G{total_row-1})").alignment = align_center
    ws.cell(row=total_row, column=7).font = bold_cell_font

    ws.merge_cells(start_row=total_row, start_column=8, end_row=total_row, end_column=19)
    ws.cell(row=total_row, column=8, value="Total breakdown Time(Min.)").alignment = align_right
    ws.cell(row=total_row, column=8).font = bold_cell_font

    ws.cell(row=total_row, column=20, value=f"=SUM(T6:T{total_row-1})").alignment = align_center
    ws.cell(row=total_row, column=20).font = bold_cell_font
    ws.cell(row=total_row, column=20).fill = soft_cyan_fill

    ws.merge_cells(start_row=total_row, start_column=21, end_row=total_row, end_column=23)
    for col in range(1, 24):
        ws.cell(row=total_row, column=col).border = thin_border

    # 4b. Efficiency Summary Row
    eff_row = total_row + 1
    total_target_val = sum(obj.production_report.production_target for obj in qs)
    total_accepted_val = sum(obj.production_report.correct_jobs for obj in qs)
    efficiency_pct = round((total_accepted_val / total_target_val) * 100, 1) if total_target_val > 0 else 0.0
    ws.merge_cells(start_row=eff_row, start_column=1, end_row=eff_row, end_column=23)
    ws.cell(
        row=eff_row,
        column=1,
        value=f"EFFICIENCY ({date_str}): {efficiency_pct:.1f}%  (Accepted: {total_accepted_val} / Target: {total_target_val})",
    ).alignment = align_left
    ws.cell(row=eff_row, column=1).font = bold_cell_font
    for col in range(1, 24):
        ws.cell(row=eff_row, column=col).fill = PatternFill(start_color="ECFDF5", end_color="ECFDF5", fill_type="solid")
        ws.cell(row=eff_row, column=col).border = thin_border

    # 5. Supervisor Sign Row
    sig_row = eff_row + 1
    ws.merge_cells(start_row=sig_row, start_column=1, end_row=sig_row + 1, end_column=23)
    ws.cell(row=sig_row, column=1, value="Supervisor Sign").alignment = Alignment(horizontal="left", vertical="top")
    ws.cell(row=sig_row, column=1).font = Font(name="Arial", size=11, bold=True)
    for r in range(sig_row, sig_row + 2):
        for c in range(1, 24):
            ws.cell(row=r, column=c).border = thin_border

    # 6. Footer Note
    note_row = sig_row + 2
    ws.merge_cells(start_row=note_row, start_column=1, end_row=note_row, end_column=19)
    ws.cell(row=note_row, column=1, value="Note: Actual Time to be Recorded in time (minutes)").alignment = align_left
    ws.cell(row=note_row, column=1).font = note_font

    ws.merge_cells(start_row=note_row, start_column=20, end_row=note_row, end_column=23)
    ws.cell(row=note_row, column=20, value="Checked By").alignment = align_right
    ws.cell(row=note_row, column=20).font = bold_cell_font

    for col in range(1, 24):
        ws.cell(row=note_row, column=col).border = thin_border

    # L8 FIX: Auto-adjust column widths dynamically based on actual cell content.
    # Replaces the previous hardcoded col_widths dictionary that caused long 
    # text (like remarks or part numbers) to get cut off.
    # L8B FIX: Guard against MergedCell stubs — openpyxl returns MergedCell proxy
    # objects for non-origin cells in a merge range; these lack a .column attribute
    # and must be skipped to avoid AttributeError.
    from openpyxl.utils import get_column_letter
    from openpyxl.cell import MergedCell
    for col in ws.columns:
        max_length = 0
        real_cells = [c for c in col if not isinstance(c, MergedCell)]
        if not real_cells:
            continue
        column = get_column_letter(real_cells[0].column)
        for cell in real_cells:
            try:
                if len(str(cell.value)) > max_length:
                    max_length = len(str(cell.value))
            except:
                pass

        # Add a little padding and cap the maximum width at 50 to avoid crazy wide columns
        adjusted_width = min(max_length + 2, 50)
        ws.column_dimensions[column].width = adjusted_width

    ws.row_dimensions[1].height = 20
    ws.row_dimensions[2].height = 20
    ws.row_dimensions[3].height = 18
    ws.row_dimensions[4].height = 20
    ws.row_dimensions[5].height = 22

    buffer = io.BytesIO()
    wb.save(buffer)
    # L6 FIX: Always close openpyxl workbooks after saving to free memory immediately.
    # Otherwise, unclosed workbooks linger until garbage collection, causing a slow
    # memory leak that can eventually OOM a small server during heavy report generation.
    wb.close()
    buffer.seek(0)
    return buffer


# ─── Downtime Reports ──────────────────────────────────────────────────────
class DowntimeReportViewSet(viewsets.ModelViewSet):
    """
    ViewSet for Downtime Reports attached to Daily Production Reports.
    GET  /api/inspections/downtime-reports/?date=...&shift=...
    POST /api/inspections/downtime-reports/
    POST /api/inspections/downtime-reports/bulk_save/
    GET  /api/inspections/downtime-reports/export_excel/?date=...&shift=...
    GET  /api/inspections/downtime-reports/export_pdf/?date=...&shift=...
    """
    serializer_class = DowntimeReportSerializer

    def get_permissions(self):
        key = 'production.downtime.view' if self.request.method in ('GET', 'HEAD', 'OPTIONS') else 'production.downtime.manage'
        return [HasAccess(key)]

    def get_queryset(self):
        # Fetch only SUBMITTED Daily Production Reports
        prod_qs = DailyProductionReport.objects.filter(status='SUBMITTED').select_related('machine', 'operator')

        date_str = self.request.query_params.get('date')
        if date_str:
            prod_qs = prod_qs.filter(date=date_str)

        date_from = self.request.query_params.get('date_from')
        if date_from:
            prod_qs = prod_qs.filter(date__gte=date_from)

        date_to = self.request.query_params.get('date_to')
        if date_to:
            prod_qs = prod_qs.filter(date__lte=date_to)

        month_str = self.request.query_params.get('month')
        if month_str and '-' in month_str:
            parts = month_str.split('-', 1)
            if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                prod_qs = prod_qs.filter(date__year=int(parts[0]), date__month=int(parts[1]))

        shift = self.request.query_params.get('shift')
        if shift:
            prod_qs = prod_qs.filter(shift=shift)

        machine_id = self.request.query_params.get('machine') or self.request.query_params.get('machine_id')
        if machine_id:
            prod_qs = prod_qs.filter(machine_id=machine_id)

        # Ensure a DowntimeReport exists for each submitted production report (bulk, no N+1)
        existing_prod_ids = set(
            DowntimeReport.objects.filter(production_report__in=prod_qs)
            .values_list('production_report_id', flat=True)
        )
        missing_reports = [
            DowntimeReport(production_report_id=pid)
            for pid in prod_qs.values_list('id', flat=True)
            if pid not in existing_prod_ids
        ]
        if missing_reports:
            DowntimeReport.objects.bulk_create(missing_reports, ignore_conflicts=True)

        return DowntimeReport.objects.filter(
            production_report__in=prod_qs
        ).select_related(
            'production_report',
            'production_report__machine',
            'production_report__part',
            'production_report__operator',
            'created_by'
        ).order_by('-production_report__date', '-production_report__id', 'production_report__shift', 'production_report__machine__machine_code')

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(created_by=self.request.user)

    @action(detail=False, methods=['post'])
    def bulk_save(self, request):
        data_list = request.data if isinstance(request.data, list) else request.data.get('reports', [])
        if not isinstance(data_list, list):
            return Response({"error": "Expected a list of downtime report records."}, status=status.HTTP_400_BAD_REQUEST)

        updated_reports = []
        for item in data_list:
            prod_id = item.get('production_report_id') or item.get('production_report')
            report_obj = None

            if item.get('id'):
                report_obj = DowntimeReport.objects.filter(id=item['id']).first()

            if not report_obj and prod_id:
                prod = DailyProductionReport.objects.filter(id=prod_id).first()
                if prod:
                    report_obj, _ = DowntimeReport.objects.get_or_create(production_report=prod)

            if not report_obj:
                continue

            serializer = DowntimeReportSerializer(report_obj, data=item, partial=True)
            if serializer.is_valid():
                obj = serializer.save(created_by=request.user)
                if item.get('mark_completed'):
                    obj.status = DowntimeReport.Status.COMPLETED
                    obj.save()
                updated_reports.append(serializer.data)
            else:
                return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        return Response(updated_reports, status=status.HTTP_200_OK)

    @staticmethod
    def _export_labels(request):
        date_from = request.query_params.get('date_from')
        date_to = request.query_params.get('date_to')
        month_str = request.query_params.get('month')
        if date_from and date_to:
            date_label = date_from if date_from == date_to else f"{date_from}_to_{date_to}"
        elif date_from:
            date_label = f"from_{date_from}"
        elif date_to:
            date_label = f"until_{date_to}"
        elif month_str:
            date_label = month_str
        else:
            date_label = request.query_params.get('date') or 'All'
        shift_label = request.query_params.get('shift') or 'All_Shifts'
        machine_code = request.query_params.get('machine__machine_code') or request.query_params.get('machine_code') or request.query_params.get('machine', '')
        mc_suffix = f"_{machine_code.replace('/', '_')}" if machine_code and machine_code.lower() != 'all' else ""
        return date_label, shift_label, mc_suffix

    @action(detail=False, methods=['get'])
    def export_excel(self, request):
        qs = self.filter_queryset(self.get_queryset())
        date_str, shift_str, mc_suffix = self._export_labels(request)

        excel_buffer = generate_downtime_xlsx(qs, date_str, shift_str)
        response = HttpResponse(
            excel_buffer.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        response['Content-Disposition'] = f'attachment; filename="Downtime_Report_{date_str}_Shift_{shift_str}{mc_suffix}.xlsx"'
        return response

    @action(detail=False, methods=['get'])
    def export_pdf(self, request):
        qs = self.filter_queryset(self.get_queryset())
        date_str, shift_str, mc_suffix = self._export_labels(request)

        relative_path = generate_downtime_pdf(qs, date_str, shift_str)
        full_path = os.path.join(settings.BASE_DIR, relative_path)
        if os.path.exists(full_path):
            return FileResponse(
                open(full_path, 'rb'),
                content_type='application/pdf',
                filename=f"Downtime_Report_{date_str}_Shift_{shift_str}{mc_suffix}.pdf"
            )
        return Response({"error": "PDF generation failed"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=False, methods=['get'])
    def history(self, request):
        """
        Returns date-wise and shift-wise summary of submitted downtime reports for history tracking.

        M3 FIX: Added date-range cap : defaults to last 90 days.
        Use ?days=N (max 365) to customise the lookback window.
        Without a cap, this fetched ALL records ever created, causing server-side
        memory spikes and slow responses after months of factory operation.
        """
        from django.utils import timezone as django_tz
        import datetime as dt

        # Parse ?days= query param : default 90, hard cap at 365
        try:
            days = min(int(request.query_params.get('days', 90)), 365)
        except (ValueError, TypeError):
            days = 90

        since_date = (django_tz.now() - dt.timedelta(days=days)).date()

        reports = DowntimeReport.objects.select_related(
            'production_report',
            'production_report__machine',
            'created_by'
        ).filter(
            production_report__date__gte=since_date,   # ← limit to recent records
            status='COMPLETED',
        ).order_by('-production_report__date')

        date_groups = {}
        for r in reports:
            prod = r.production_report
            if not prod:
                continue
            d_str = str(prod.date)
            shift = prod.shift
            key = f"{d_str}_{shift}"

            if key not in date_groups:
                date_groups[key] = {
                    'key': key,
                    'date': d_str,
                    'shift': shift,
                    'count': 0,
                    'completed_count': 0,
                    'total_downtime': 0,
                    'status': 'COMPLETED' if r.status == 'COMPLETED' else 'PENDING',
                    'updated_at': r.updated_at,
                    'submitted_by': (r.created_by.get_full_name() or r.created_by.username) if r.created_by else 'Supervisor',
                    'machines': []
                }

            date_groups[key]['count'] += 1
            if r.status == 'COMPLETED':
                date_groups[key]['completed_count'] += 1
            date_groups[key]['total_downtime'] += r.total_downtime
            if prod.machine and prod.machine.machine_code not in date_groups[key]['machines']:
                date_groups[key]['machines'].append(prod.machine.machine_code)

        history_list = list(date_groups.values())
        return Response({
            'count':   len(history_list),
            'days':    days,
            'since':   str(since_date),
            'results': history_list,
        }, status=status.HTTP_200_OK)


# ─── JH (Autonomous Maintenance) Views ───────────────────────────────────────

class JHChecklistItemsView(APIView):
    """
    GET /api/inspections/jh/items/?machine=<id_or_code>
    Returns active JH checklist checkpoints ordered by sort_order.
    If machine has custom active checkpoints, returns those.
    Otherwise, falls back to default factory template checkpoints (machine__isnull=True).
    """
    permission_classes = [MobileInspectionAccess]
    access_key = 'production.jh.view'

    def get(self, request):
        machine_param = request.query_params.get('machine')
        target_machine = None
        if machine_param:
            if str(machine_param).isdigit():
                target_machine = Machine.objects.filter(id=int(machine_param)).first()
            else:
                target_machine = Machine.objects.filter(machine_code__iexact=str(machine_param).strip()).first()

        items = None
        is_custom = False
        if target_machine:
            custom_items = JHChecklistItem.objects.filter(machine=target_machine, is_active=True).order_by('sort_order', 'sub_no')
            if custom_items.exists():
                items = custom_items
                is_custom = True
            else:
                items = JHChecklistItem.objects.filter(machine__isnull=True, is_active=True).order_by('sort_order', 'sub_no')
        else:
            items = JHChecklistItem.objects.filter(machine__isnull=True, is_active=True).order_by('sort_order', 'sub_no')

        serializer = JHChecklistItemSerializer(items, many=True)
        return Response({
            'count': items.count(),
            'is_custom': is_custom,
            'machine_id': target_machine.id if target_machine else None,
            'machine_code': target_machine.machine_code if target_machine else None,
            'results': serializer.data,
        }, status=status.HTTP_200_OK)


class JHInspectionSubmitView(APIView):
    """
    POST /api/inspections/jh/submit/
    Submits a shift's Autonomous Maintenance checklist.
    Stored in PostgreSQL under JHInspectionRecord and JHInspectionItemResult.
    """
    permission_classes = [MobileInspectionAccess]
    access_key = 'production.jh.submit'

    def post(self, request):
        serializer = JHInspectionSubmitSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        machine_id = data['machine_id']
        insp_date = data.get('date')
        requested_shift = data.get('shift')
        remarks = data.get('overall_remarks', '')
        results_data = data['results']

        machine = Machine.objects.select_related('plant', 'plant__factory').filter(id=machine_id).first()
        if not machine:
            return Response({'error': f"Machine ID {machine_id} not found."}, status=status.HTTP_404_NOT_FOUND)

        context = resolve_shift_context(
            requested_shift=requested_shift,
            assigned_shift=getattr(request.user, 'assigned_shift', 'ALL'),
            machine=machine,
        )
        if context['error']:
            return Response({'error': context['error']}, status=status.HTTP_400_BAD_REQUEST)
        shift = context['shift']
        insp_date = insp_date or context['production_date']

        if not request.user.has_access('production.jh.submit'):
            return Response(
                {'error': "पहुंच अस्वीकृत (Access Denied): J-H (Autonomous Maintenance) निरीक्षण केवल मशीन ऑपरेटरों के लिए है।"},
                status=status.HTTP_403_FORBIDDEN
            )

        # Enforce operator assigned shift restriction
        user_shift = getattr(request.user, 'assigned_shift', 'ALL')
        if user_shift and user_shift != 'ALL' and user_shift != shift:
            return Response(
                {'error': f"पहुंच अस्वीकृत (Access Denied): आप केवल शिफ्ट {user_shift} के लिए अधिकृत हैं। आप शिफ्ट {shift} का निरीक्षण सबमिट नहीं कर सकते।"},
                status=status.HTTP_403_FORBIDDEN
            )

        with transaction.atomic():
            record, _ = JHInspectionRecord.objects.update_or_create(
                machine=machine,
                date=insp_date,
                shift=shift,
                defaults={
                    'operator': request.user,
                    'overall_remarks': remarks,
                }
            )

            record.item_results.all().delete()

            ok_count = 0
            not_ok_count = 0
            corrected_count = 0

            item_ids = [r['item_id'] for r in results_data]
            items_dict = {item.id: item for item in JHChecklistItem.objects.filter(id__in=item_ids)}

            new_results = []
            for r in results_data:
                item_obj = items_dict.get(r['item_id'])
                if not item_obj:
                    continue

                item_status = r['status']
                if item_status == 'OK':
                    ok_count += 1
                elif item_status == 'NOT_OK':
                    not_ok_count += 1
                elif item_status == 'CORRECTED':
                    corrected_count += 1

                new_results.append(
                    JHInspectionItemResult(
                        inspection=record,
                        item=item_obj,
                        status=item_status,
                        remark=r.get('remark', ''),
                        action_taken=r.get('action_taken', ''),
                    )
                )

            JHInspectionItemResult.objects.bulk_create(new_results)

            record.total_items = len(new_results)
            record.ok_items = ok_count
            record.not_ok_items = not_ok_count
            record.corrected_items = corrected_count

            if not_ok_count > 0:
                record.status = JHInspectionRecord.Status.HAS_ISSUES
            elif corrected_count > 0:
                record.status = JHInspectionRecord.Status.CORRECTED
            else:
                record.status = JHInspectionRecord.Status.ALL_OK

            record.save()

        output_serializer = JHInspectionRecordSerializer(record)
        return Response(output_serializer.data, status=status.HTTP_201_CREATED)


class JHInspectionReportsView(APIView):
    """
    GET /api/inspections/jh/reports/
    Lists shift inspection records with filters (machine, date range, shift, status).
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.view'

    def get(self, request):
        qs = JHInspectionRecord.objects.select_related('machine', 'operator').prefetch_related('item_results', 'item_results__item').all()

        machine_param = request.query_params.get('machine')
        if machine_param:
            if machine_param.isdigit():
                qs = qs.filter(machine_id=int(machine_param))
            else:
                qs = qs.filter(machine__machine_code__iexact=machine_param)

        date_param = request.query_params.get('date')
        if date_param:
            qs = qs.filter(date=date_param)

        start_date = request.query_params.get('start_date')
        if start_date:
            qs = qs.filter(date__gte=start_date)

        end_date = request.query_params.get('end_date')
        if end_date:
            qs = qs.filter(date__lte=end_date)

        shift_param = request.query_params.get('shift')
        if shift_param and shift_param != 'All':
            qs = qs.filter(shift=shift_param)

        status_param = request.query_params.get('status')
        if status_param and status_param != 'All':
            qs = qs.filter(status=status_param)

        serializer = JHInspectionRecordSerializer(qs[:100], many=True)
        return Response({
            'count': qs.count(),
            'results': serializer.data
        }, status=status.HTTP_200_OK)


class JHInspectionDetailView(APIView):
    """
    GET /api/inspections/jh/reports/<pk>/
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.view'

    def get(self, request, pk):
        import uuid
        qs = JHInspectionRecord.objects.select_related('machine', 'operator').prefetch_related('item_results', 'item_results__item')
        if pk.isdigit():
            record = qs.filter(id=int(pk)).first()
        else:
            try:
                u = uuid.UUID(pk)
                record = qs.filter(record_id=u).first()
            except ValueError:
                record = None

        if not record:
            return Response({'error': 'JH Inspection record not found.'}, status=status.HTTP_404_NOT_FOUND)

        serializer = JHInspectionRecordSerializer(record)
        return Response(serializer.data, status=status.HTTP_200_OK)


class JHInspectionMatrixView(APIView):
    """
    GET /api/inspections/jh/matrix/?machine=<machine_id_or_code>&month=<YYYY-MM>
    Returns the full 31-day compliance grid with Shift I, II, III for each checklist item.
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.view'

    def get(self, request):
        import calendar
        from datetime import datetime, date

        machine_param = request.query_params.get('machine')
        month_param = request.query_params.get('month')

        now = datetime.now()
        year = now.year
        month = now.month

        if month_param:
            try:
                parts = month_param.split('-')
                year = int(parts[0])
                month = int(parts[1])
            except Exception:
                pass

        _, days_in_month = calendar.monthrange(year, month)

        machine = None
        if machine_param:
            if machine_param.isdigit():
                machine = Machine.objects.select_related('plant', 'plant__factory').filter(id=int(machine_param)).first()
            else:
                machine = Machine.objects.select_related('plant', 'plant__factory').filter(machine_code__iexact=machine_param).first()

        if not machine:
            machine = Machine.objects.select_related('plant', 'plant__factory').first()

        # Determine shift duration from query param or machine.plant / factory
        shift_hours_param = request.query_params.get('shift_hours')
        if shift_hours_param and shift_hours_param in ('8', '12'):
            shift_hours = int(shift_hours_param)
        elif machine and machine.plant and machine.plant.shift_duration_hours:
            shift_hours = machine.plant.shift_duration_hours
        elif machine and machine.plant and machine.plant.factory and machine.plant.factory.shift_hours:
            shift_hours = machine.plant.factory.shift_hours
        else:
            shift_hours = 8

        if shift_hours == 12:
            active_shifts = ['I', 'II']
            shift_count = 2
        else:
            shift_hours = 8
            active_shifts = ['I', 'II', 'III']
            shift_count = 3

        # Load machine-specific checkpoints if available, else fallback to default template
        if machine:
            custom_items = list(JHChecklistItem.objects.filter(machine=machine, is_active=True).order_by('sort_order', 'sub_no'))
            if custom_items:
                items = custom_items
            else:
                items = list(JHChecklistItem.objects.filter(machine__isnull=True, is_active=True).order_by('sort_order', 'sub_no'))
        else:
            items = list(JHChecklistItem.objects.filter(machine__isnull=True, is_active=True).order_by('sort_order', 'sub_no'))

        items_data = JHChecklistItemSerializer(items, many=True).data

        matrix = {}
        for it in items:
            matrix[it.sub_no] = {}

        records_data = []

        if machine:
            start_date = date(year, month, 1)
            end_date = date(year, month, days_in_month)

            records = JHInspectionRecord.objects.filter(
                machine=machine,
                date__gte=start_date,
                date__lte=end_date
            ).select_related('operator').prefetch_related('item_results', 'item_results__item')

            for rec in records:
                day_num = rec.date.day
                shift_code = rec.shift
                col_key = f"{day_num}_{shift_code}"

                records_data.append({
                    'id': rec.id,
                    'record_id': str(rec.record_id),
                    'date': str(rec.date),
                    'day': day_num,
                    'shift': rec.shift,
                    'status': rec.status,
                    'operator_name': rec.operator.get_full_name() or rec.operator.username if rec.operator else '-',
                    'ok_items': rec.ok_items,
                    'not_ok_items': rec.not_ok_items,
                    'corrected_items': rec.corrected_items,
                })

                for res in rec.item_results.all():
                    if res.item.sub_no in matrix:
                        matrix[res.item.sub_no][col_key] = {
                            'status': res.status,
                            'remark': res.remark,
                            'action_taken': res.action_taken,
                            'operator': rec.operator.get_full_name() or rec.operator.username if rec.operator else '-',
                        }

        return Response({
            'month': f"{year:04d}-{month:02d}",
            'year': year,
            'month_num': month,
            'days_in_month': days_in_month,
            'shift_hours': shift_hours,
            'shift_count': shift_count,
            'shifts': active_shifts,
            'machine': {
                'id': machine.id if machine else None,
                'machine_code': machine.machine_code if machine else '-',
                'name': machine.name if machine else '-',
                'shift_duration_hours': shift_hours,
            } if machine else None,
            'items': items_data,
            'matrix': matrix,
            'records': records_data,
        }, status=status.HTTP_200_OK)


class JHInspectionMatrixExportExcelView(APIView):
    """
    GET /api/inspections/jh/matrix/export_excel/?machine=<id_or_code>&month=<YYYY-MM>
    Exports the official Form QF/MF-08 Jishu Hozen 31-day monitoring sheet in authentic Excel (.xlsx) format.
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.view'

    def get(self, request):
        from datetime import datetime
        from django.http import HttpResponse
        from .jh_excel_generator import generate_jh_matrix_xlsx

        machine_param = request.query_params.get('machine')
        month_param = request.query_params.get('month')

        now = datetime.now()
        year = now.year
        month = now.month

        if month_param:
            try:
                parts = month_param.split('-')
                year = int(parts[0])
                month = int(parts[1])
            except Exception:
                pass

        machine = None
        if machine_param:
            if machine_param.isdigit():
                machine = Machine.objects.select_related('plant', 'plant__factory').filter(id=int(machine_param)).first()
            else:
                machine = Machine.objects.select_related('plant', 'plant__factory').filter(machine_code__iexact=machine_param).first()

        if not machine:
            machine = Machine.objects.select_related('plant', 'plant__factory').first()

        # Determine shift duration
        shift_hours_param = request.query_params.get('shift_hours')
        if shift_hours_param and shift_hours_param in ('8', '12'):
            shift_hours = int(shift_hours_param)
        elif machine and machine.plant and machine.plant.shift_duration_hours:
            shift_hours = machine.plant.shift_duration_hours
        elif machine and machine.plant and machine.plant.factory and machine.plant.factory.shift_hours:
            shift_hours = machine.plant.factory.shift_hours
        else:
            shift_hours = 8

        excel_buffer = generate_jh_matrix_xlsx(
            machine=machine,
            year=year,
            month=month,
            shift_hours=shift_hours,
        )

        mc_code = machine.machine_code if machine else "Machine"
        filename = f"JH_Matrix_{mc_code}_{year:04d}-{month:02d}.xlsx"

        response = HttpResponse(
            excel_buffer.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response


class JHChecklistUploadParseView(APIView):
    """
    POST /api/inspections/jh/checklist/upload_parse/
    Accepts multipart/form-data with 'file' (PDF or Excel).
    Parses table checkpoints and returns structured JSON for review/preview.
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.manage'

    def post(self, request):
        from .jh_checklist_parser import parse_jh_checklist_file

        uploaded_file = request.FILES.get('file')
        if not uploaded_file:
            return Response({'error': 'No file uploaded. Please select a .pdf or .xlsx file.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            items = parse_jh_checklist_file(uploaded_file, uploaded_file.name)
            if not items:
                return Response({'error': 'No checklist items could be parsed from the uploaded file. Please check file format.'}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)

            return Response({
                'success': True,
                'filename': uploaded_file.name,
                'count': len(items),
                'items': items,
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return Response({'error': f'Failed to parse file: {str(e)}'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class JHChecklistStatusView(APIView):
    """
    GET /api/inspections/jh/checklist/status/?machine=<id_or_code>
    Returns checklist configuration status for a given machine (or default template).
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.view'

    def get(self, request):
        from .models import JHChecklistVersion, JHChecklistItem

        machine_param = request.query_params.get('machine')
        target_machine = None
        if machine_param:
            if str(machine_param).isdigit():
                target_machine = Machine.objects.filter(id=int(machine_param)).first()
            else:
                target_machine = Machine.objects.filter(machine_code__iexact=str(machine_param).strip()).first()

        if target_machine:
            custom_ver = JHChecklistVersion.objects.filter(machine=target_machine, is_active=True).select_related('uploaded_by').first()
            custom_items_count = JHChecklistItem.objects.filter(machine=target_machine, is_active=True).count()

            if custom_items_count > 0:
                uploader_name = 'System'
                if custom_ver and custom_ver.uploaded_by:
                    uploader_name = f"{custom_ver.uploaded_by.first_name} {custom_ver.uploaded_by.last_name}".strip() or custom_ver.uploaded_by.username

                return Response({
                    'machine_id': target_machine.id,
                    'machine_code': target_machine.machine_code,
                    'machine_name': target_machine.name,
                    'has_custom_checklist': True,
                    'is_default': False,
                    'version_number': custom_ver.version_number if custom_ver else 1,
                    'total_items': custom_items_count,
                    'filename': custom_ver.filename if custom_ver else '',
                    'uploaded_at': custom_ver.uploaded_at.isoformat() if custom_ver and custom_ver.uploaded_at else None,
                    'uploaded_by': uploader_name,
                    'status_label': f"Custom Machine Checklist (v{custom_ver.version_number if custom_ver else 1} • {custom_items_count} checkpoints)",
                }, status=status.HTTP_200_OK)

            # Target machine has no custom checklist -> fallback to default template
            default_ver = JHChecklistVersion.objects.filter(machine__isnull=True, is_active=True).first()
            default_count = JHChecklistItem.objects.filter(machine__isnull=True, is_active=True).count()
            if default_count > 0:
                return Response({
                    'machine_id': target_machine.id,
                    'machine_code': target_machine.machine_code,
                    'machine_name': target_machine.name,
                    'has_custom_checklist': False,
                    'is_default': True,
                    'version_number': default_ver.version_number if default_ver else None,
                    'total_items': default_count,
                    'filename': default_ver.filename if default_ver else '',
                    'uploaded_at': default_ver.uploaded_at.isoformat() if default_ver and default_ver.uploaded_at else None,
                    'uploaded_by': None,
                    'status_label': f"Using Factory Default Template ({default_count} checkpoints)",
                }, status=status.HTTP_200_OK)

            return Response({
                'machine_id': target_machine.id,
                'machine_code': target_machine.machine_code,
                'machine_name': target_machine.name,
                'has_custom_checklist': False,
                'is_default': False,
                'version_number': None,
                'total_items': 0,
                'filename': '',
                'uploaded_at': None,
                'uploaded_by': None,
                'status_label': "No Checklist Uploaded",
            }, status=status.HTTP_200_OK)

        # No machine specified: return factory default template info
        default_ver = JHChecklistVersion.objects.filter(machine__isnull=True, is_active=True).first()
        default_count = JHChecklistItem.objects.filter(machine__isnull=True, is_active=True).count()

        if default_count > 0:
            return Response({
                'machine_id': None,
                'machine_code': None,
                'machine_name': 'Default Factory Template',
                'has_custom_checklist': False,
                'is_default': True,
                'version_number': default_ver.version_number if default_ver else None,
                'total_items': default_count,
                'filename': default_ver.filename if default_ver else '',
                'uploaded_at': default_ver.uploaded_at.isoformat() if default_ver and default_ver.uploaded_at else None,
                'uploaded_by': None,
                'status_label': f"Factory Default Template ({default_count} checkpoints)",
            }, status=status.HTTP_200_OK)

        return Response({
            'machine_id': None,
            'machine_code': None,
            'machine_name': 'Default Factory Template',
            'has_custom_checklist': False,
            'is_default': False,
            'version_number': None,
            'total_items': 0,
            'filename': '',
            'uploaded_at': None,
            'uploaded_by': None,
            'status_label': "No Default Template Configured",
        }, status=status.HTTP_200_OK)


class JHChecklistBulkSaveView(APIView):
    """
    POST /api/inspections/jh/checklist/bulk_save/
    Saves or replaces checklist items in the database atomically, recording version audit history.
    Can be scoped to a specific machine via machine_id or machine_code.
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.manage'

    def post(self, request):
        from django.db import transaction
        from .models import JHChecklistItem, JHChecklistVersion

        items_data = request.data.get('items', [])
        replace_all = request.data.get('replace_all', True)
        filename = request.data.get('filename') or 'uploaded_checklist.xlsx'
        notes = request.data.get('notes') or ''
        machine_param = request.data.get('machine_id') or request.data.get('machine')

        target_machine = None
        if machine_param:
            if str(machine_param).isdigit():
                target_machine = Machine.objects.filter(id=int(machine_param)).first()
            else:
                target_machine = Machine.objects.filter(machine_code__iexact=str(machine_param).strip()).first()

        if not items_data or not isinstance(items_data, list):
            return Response({'error': 'A list of checklist items is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                # Compute next version number for this machine (or default)
                if target_machine:
                    last_ver = JHChecklistVersion.objects.filter(machine=target_machine).order_by('-version_number').values_list('version_number', flat=True).first() or 0
                else:
                    last_ver = JHChecklistVersion.objects.filter(machine__isnull=True).order_by('-version_number').values_list('version_number', flat=True).first() or 0
                next_ver = last_ver + 1

                if replace_all:
                    # Deactivate existing active items and versions ONLY for this machine or default
                    if target_machine:
                        JHChecklistVersion.objects.filter(machine=target_machine, is_active=True).update(is_active=False)
                        JHChecklistItem.objects.filter(machine=target_machine, is_active=True).update(is_active=False)
                    else:
                        JHChecklistVersion.objects.filter(machine__isnull=True, is_active=True).update(is_active=False)
                        JHChecklistItem.objects.filter(machine__isnull=True, is_active=True).update(is_active=False)

                # Create new version record
                ver_obj = JHChecklistVersion.objects.create(
                    machine=target_machine,
                    version_number=next_ver,
                    filename=filename,
                    uploaded_by=request.user if request.user.is_authenticated else None,
                    total_items=len(items_data),
                    notes=notes,
                    is_active=True,
                )

                created_records = []
                for idx, row in enumerate(items_data, start=1):
                    sub_no = str(row.get('sub_no') or f"1.{idx}").strip()
                    assembly = str(row.get('assembly') or "General Inspection").strip()
                    sub_assembly = str(row.get('sub_assembly') or "").strip()
                    check_point = str(row.get('check_point') or "").strip()
                    standard = str(row.get('standard') or "").strip()

                    if not check_point:
                        continue

                    tool_type = str(row.get('tool_type') or 'VISUAL').upper()
                    if tool_type not in ('VISUAL', 'TOUCH', 'TOOL'):
                        tool_type = 'VISUAL'

                    item = JHChecklistItem(
                        machine=target_machine,
                        version=ver_obj,
                        sub_no=sub_no,
                        assembly=assembly,
                        sub_assembly=sub_assembly,
                        check_point=check_point,
                        standard=standard,
                        tool_type=tool_type,
                        rank=str(row.get('rank') or 'D').strip(),
                        frequency=str(row.get('frequency') or 'D').strip(),
                        timing_sec=str(row.get('timing_sec') or '5 DPT').strip(),
                        action_clean=bool(row.get('action_clean', False)),
                        action_lubricate=bool(row.get('action_lubricate', False)),
                        action_inspect=bool(row.get('action_inspect', True)),
                        action_retighten=bool(row.get('action_retighten', False)),
                        sort_order=int(row.get('sort_order') or idx),
                        is_active=True,
                    )
                    created_records.append(item)

                JHChecklistItem.objects.bulk_create(created_records)

                # Update count
                ver_obj.total_items = len(created_records)
                ver_obj.save(update_fields=['total_items'])

            m_code = target_machine.machine_code if target_machine else 'Default'
            return Response({
                'success': True,
                'message': f'Successfully saved {len(created_records)} checklist items as Version v{next_ver} for machine [{m_code}].',
                'machine_id': target_machine.id if target_machine else None,
                'machine_code': target_machine.machine_code if target_machine else None,
                'version_number': next_ver,
                'count': len(created_records),
            }, status=status.HTTP_200_OK)

        except Exception as e:
            return Response({'error': f'Database save error: {str(e)}'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class JHChecklistVersionListView(APIView):
    """
    GET /api/inspections/jh/checklist/versions/?machine=<id_or_code>
    Returns audit history of all uploaded checklist versions, optionally filtered by machine.
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.view'

    def get(self, request):
        from .models import JHChecklistVersion
        machine_param = request.query_params.get('machine')
        qs = JHChecklistVersion.objects.select_related('uploaded_by', 'machine').order_by('-version_number')

        if machine_param:
            if str(machine_param).isdigit():
                qs = qs.filter(machine_id=int(machine_param))
            elif machine_param.lower() in ('default', 'none', 'null'):
                qs = qs.filter(machine__isnull=True)
            else:
                qs = qs.filter(machine__machine_code__iexact=str(machine_param).strip())

        versions = qs
        data = []
        for v in versions:
            uploader_name = 'System'
            if v.uploaded_by:
                uploader_name = f"{v.uploaded_by.first_name} {v.uploaded_by.last_name}".strip() or v.uploaded_by.username
            data.append({
                'id': v.id,
                'machine_id': v.machine_id,
                'machine_code': v.machine.machine_code if v.machine else None,
                'version_number': v.version_number,
                'filename': v.filename,
                'uploaded_by': uploader_name,
                'uploaded_at': v.uploaded_at.isoformat(),
                'total_items': v.total_items,
                'notes': v.notes,
                'is_active': v.is_active,
            })
        return Response(data, status=status.HTTP_200_OK)


class JHChecklistVersionDetailView(APIView):
    """
    GET /api/inspections/jh/checklist/versions/<int:version_number>/?machine=<id_or_code>
    Returns items for a specific historical checklist version.
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.view'

    def get(self, request, version_number):
        from .models import JHChecklistVersion, JHChecklistItem
        machine_param = request.query_params.get('machine')
        qs = JHChecklistVersion.objects.all()
        if machine_param:
            if str(machine_param).isdigit():
                qs = qs.filter(machine_id=int(machine_param))
            elif machine_param.lower() in ('default', 'none', 'null'):
                qs = qs.filter(machine__isnull=True)
            else:
                qs = qs.filter(machine__machine_code__iexact=str(machine_param).strip())

        ver = qs.filter(version_number=version_number).first()
        if not ver:
            ver = JHChecklistVersion.objects.filter(id=version_number).first()
        if not ver:
            ver = JHChecklistVersion.objects.filter(version_number=version_number).first()
        if not ver:
            return Response({'error': 'Version not found.'}, status=status.HTTP_404_NOT_FOUND)

        items = JHChecklistItem.objects.filter(version=ver).order_by('sort_order', 'sub_no')
        items_data = [{
            'id': it.id,
            'sub_no': it.sub_no,
            'assembly': it.assembly,
            'sub_assembly': it.sub_assembly,
            'check_point': it.check_point,
            'standard': it.standard,
            'tool_type': it.tool_type,
            'rank': it.rank,
            'frequency': it.frequency,
            'timing_sec': it.timing_sec,
            'sort_order': it.sort_order,
        } for it in items]

        return Response({
            'version_number': ver.version_number,
            'machine_id': ver.machine_id,
            'machine_code': ver.machine.machine_code if ver.machine else None,
            'filename': ver.filename,
            'is_active': ver.is_active,
            'total_items': len(items_data),
            'items': items_data,
        }, status=status.HTTP_200_OK)


class JHChecklistVersionRestoreView(APIView):
    """
    POST /api/inspections/jh/checklist/versions/<int:version_number>/restore/?machine=<id_or_code>
    Rolls back / restores a previous checklist version as active for this machine.
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.manage'

    def post(self, request, version_number):
        from django.db import transaction
        from .models import JHChecklistVersion, JHChecklistItem

        machine_param = request.query_params.get('machine') or request.data.get('machine_id')
        qs = JHChecklistVersion.objects.all()
        if machine_param:
            if str(machine_param).isdigit():
                qs = qs.filter(machine_id=int(machine_param))
            elif str(machine_param).lower() in ('default', 'none', 'null'):
                qs = qs.filter(machine__isnull=True)
            else:
                qs = qs.filter(machine__machine_code__iexact=str(machine_param).strip())

        ver = qs.filter(version_number=version_number).first()
        if not ver:
            ver = JHChecklistVersion.objects.filter(id=version_number).first()
        if not ver:
            ver = JHChecklistVersion.objects.filter(version_number=version_number).first()
        if not ver:
            return Response({'error': 'Version not found.'}, status=status.HTTP_404_NOT_FOUND)

        try:
            with transaction.atomic():
                # Deactivate all active versions/items for this machine ONLY
                if ver.machine:
                    JHChecklistVersion.objects.filter(machine=ver.machine, is_active=True).update(is_active=False)
                    JHChecklistItem.objects.filter(machine=ver.machine, is_active=True).update(is_active=False)
                else:
                    JHChecklistVersion.objects.filter(machine__isnull=True, is_active=True).update(is_active=False)
                    JHChecklistItem.objects.filter(machine__isnull=True, is_active=True).update(is_active=False)

                # Activate selected version and its items
                ver.is_active = True
                ver.save(update_fields=['is_active'])

                JHChecklistItem.objects.filter(version=ver).update(is_active=True)

            m_code = ver.machine.machine_code if ver.machine else 'Default'
            return Response({
                'success': True,
                'message': f'Version v{ver.version_number} ({ver.filename}) restored as active checklist for machine [{m_code}].',
                'machine_id': ver.machine_id,
                'machine_code': m_code,
                'version_number': ver.version_number,
            }, status=status.HTTP_200_OK)

        except Exception as e:
            return Response({'error': f'Failed to restore version: {str(e)}'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class JHChecklistTemplateDownloadView(APIView):
    """
    GET /api/inspections/jh/checklist/template/?machine=<id_or_code>
    Downloads blank Form QF/MF-08 Excel template, optionally customized for a specific machine.
    """
    permission_classes = [HasAccess]
    access_key = 'production.jh.view'

    def get(self, request):
        from django.http import HttpResponse
        from .jh_checklist_parser import generate_jh_template_xlsx

        machine_param = request.query_params.get('machine')
        machine_code = ""
        if machine_param:
            if str(machine_param).isdigit():
                m = Machine.objects.filter(id=int(machine_param)).first()
                if m:
                    machine_code = m.machine_code
            else:
                machine_code = str(machine_param).strip().upper()

        buf = generate_jh_template_xlsx(machine_code=machine_code)
        response = HttpResponse(
            buf.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        fn = f"JH_Checklist_Template_{machine_code}.xlsx" if machine_code else "JH_Checklist_Template_Form_QF_MF_08.xlsx"
        response['Content-Disposition'] = f'attachment; filename="{fn}"'
        return response










