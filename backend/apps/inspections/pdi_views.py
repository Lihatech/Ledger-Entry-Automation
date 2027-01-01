from datetime import datetime
from decimal import Decimal, InvalidOperation
import io
import uuid

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.inventory.models import InventoryReceipt
from apps.machines.models import Machine
from apps.parts.models import InspectionParameter, InspectionTemplate, Part
from apps.users.permissions import HasAccess, MobileInspectionAccess

from .models import PDIReading, PDIReport


def _user_name(user):
    return (
        getattr(user, 'display_name', '')
        or user.get_full_name()
        or user.username
    )


def _parameter_snapshot(parameter):
    return {
        'id': parameter.id,
        'parameter_code': parameter.parameter_code,
        'parameter_name': parameter.parameter_name,
        'unit': parameter.unit,
        'specification': f'{parameter.lower_limit} to {parameter.upper_limit} {parameter.unit}'.strip(),
        'inspection_method': parameter.measurement_technique,
        'lower_limit': str(parameter.lower_limit) if parameter.lower_limit is not None else None,
        'upper_limit': str(parameter.upper_limit) if parameter.upper_limit is not None else None,
        'measurement_type': parameter.measurement_type,
        'is_critical': bool(getattr(parameter, 'is_critical', False)),
        'sc_cc': 'CC' if getattr(parameter, 'is_critical', False) else '-',
        'sequence_order': parameter.sequence_order,
    }


def _report_data(report, include_readings=True):
    snapshot = report.parameter_snapshot or []
    factory = getattr(getattr(getattr(report.machine, 'plant', None), 'factory', None), 'name', None)
    company_name = (report.customer_name or factory or '').strip()
    readings = []
    if include_readings:
        readings = [
            {
                'reading_id': str(reading.reading_id),
                'parameter_id': reading.parameter_id,
                'parameter_code': reading.parameter_code,
                'sample_number': reading.sample_number,
                'value_text': reading.value_text,
                'numeric_value': str(reading.numeric_value) if reading.numeric_value is not None else None,
                'judgement': reading.judgement,
                'remarks': reading.remarks,
                'entered_by': _user_name(reading.entered_by),
                'entered_at': reading.entered_at.isoformat(),
            }
            for reading in report.readings.select_related('entered_by').order_by('parameter__sequence_order', 'sample_number')
        ]
    return {
        'report_id': str(report.report_id),
        'report_number': report.report_number,
        'report_date': report.report_date.isoformat(),
        'shift': report.shift,
        'machine_id': report.machine_id,
        'machine_code': report.machine.machine_code,
        'machine_name': report.machine.name,
        'part_id': report.part_id,
        'part_number': report.part.part_number,
        'part_name': report.part.part_name,
        'template_id': report.template_id,
        'operation_name': report.template.name or 'Operation',
        'company_name': company_name,
        'factory_name': (factory or '').strip(),
        'customer_name': report.customer_name,
        'invoice_number': report.invoice_number,
        'supplied_quantity': report.supplied_quantity,
        'remarks': report.remarks,
        'status': report.status,
        'overall_judgement': report.overall_judgement,
        'created_by': _user_name(report.created_by),
        'submitted_by': _user_name(report.submitted_by) if report.submitted_by else None,
        'reviewed_by': _user_name(report.reviewed_by) if report.reviewed_by else None,
        'approved_by': _user_name(report.approved_by) if report.approved_by else None,
        'parameter_snapshot': snapshot,
        'readings': readings,
    }


def _parse_date(value):
    if not value:
        return timezone.localdate()
    try:
        return datetime.strptime(str(value), '%Y-%m-%d').date()
    except ValueError:
        return None


def _pdi_templates(machine_id, request=None):
    filters = {
        'part__is_active': True,
        'is_active': True,
        'is_published': True,
        'status': InspectionTemplate.Status.APPROVED,
    }
    plant_id = getattr(getattr(request, 'user', None), 'plant_id', None)
    qs = InspectionTemplate.objects.filter(**filters)
    if plant_id:
        qs = qs.filter(
            Q(machine__plant_id=plant_id)
            | Q(machine__isnull=True, part__machine__plant_id=plant_id)
            | Q(machine__isnull=True, part__machine__plant__isnull=True)
        )
    return (
        qs.select_related('part', 'machine')
        .prefetch_related('parameters')
        .order_by('part__part_number', 'operation_number', 'operation_key', '-version')
    )


class PDIReportOperationsView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def get(self, request, machine_id):
        machine_qs = Machine.objects.filter(pk=machine_id, is_active=True)
        if getattr(request.user, 'plant_id', None):
            machine_qs = machine_qs.filter(plant_id=request.user.plant_id)
        if not machine_qs.exists():
            return Response({'error': 'Machine not found.'}, status=status.HTTP_404_NOT_FOUND)
        seen = set()
        operations = []
        for template in _pdi_templates(machine_id, request):
            key = (template.part_id, str(template.operation_key), template.inspection_type)
            if key in seen:
                continue
            seen.add(key)
            operations.append({
                'id': template.id,
                'operation_key': str(template.operation_key),
                'operation_number': template.operation_number,
                'name': template.name or 'Operation',
                'part_id': template.part_id,
                'part_number': template.part.part_number,
                'part_name': template.part.part_name,
                'parameter_count': len(template.parameters.all()),
            })
        return Response(operations)


class PDIReportParametersView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def get(self, request, template_id):
        template_qs = InspectionTemplate.objects.filter(
            pk=template_id,
            is_active=True,
            is_published=True,
            status=InspectionTemplate.Status.APPROVED,
        ).select_related('part')
        if getattr(request.user, 'plant_id', None):
            template_qs = template_qs.filter(
                Q(machine__plant_id=request.user.plant_id) |
                Q(machine__isnull=True, part__machine__plant_id=request.user.plant_id)
            )
        template = template_qs.first()
        if not template:
            return Response({'error': 'Approved operation not found.'}, status=status.HTTP_404_NOT_FOUND)
        parameters = template.parameters.order_by('sequence_order', 'id')
        return Response([_parameter_snapshot(parameter) for parameter in parameters])


class PDIFinalOptionsView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def get(self, request):
        plant_id = getattr(request.user, 'plant_id', None)
        receipts = InventoryReceipt.objects.exclude(company_name='')
        if plant_id:
            receipts = receipts.filter(Q(plant_id=plant_id) | Q(plant__isnull=True))
        companies = sorted(
            {c.strip() for c in receipts.values_list('company_name', flat=True) if c and c.strip()},
            key=str.lower,
        )

        templates_qs = (
            InspectionTemplate.objects.select_related('part', 'part__machine', 'machine')
            .prefetch_related('parameters')
            .filter(
                Q(inspection_type='final') | Q(name__iexact='final inspection'),
                is_active=True,
                is_published=True,
                status='approved',
                part__is_active=True,
            )
            .order_by('part__part_number', 'operation_number', 'name')
        )
        if plant_id:
            templates_qs = templates_qs.filter(
                Q(machine__plant_id=plant_id)
                | Q(machine__isnull=True, part__machine__plant_id=plant_id)
                | Q(machine__isnull=True, part__machine__plant__isnull=True)
            )

        parts_map = {}
        for tmpl in templates_qs:
            part = tmpl.part
            if not part:
                continue
            params = [
                _parameter_snapshot(p)
                for p in tmpl.parameters.all().order_by('sequence_order', 'id')
            ]
            if not params:
                continue
            entry = parts_map.setdefault(
                part.id,
                {
                    'id': part.id,
                    'part_number': part.part_number,
                    'part_name': part.part_name,
                    'machine_id': tmpl.machine_id or part.machine_id,
                    'templates': [],
                },
            )
            entry['templates'].append(
                {
                    'id': tmpl.id,
                    'name': tmpl.name,
                    'operation_number': tmpl.operation_number,
                    'inspection_type': tmpl.inspection_type,
                    'machine_id': tmpl.machine_id or part.machine_id,
                    'parameter_count': len(params),
                    'parameters': params,
                }
            )

        return Response(
            {
                'companies': companies,
                'parts': list(parts_map.values()),
            }
        )


class PDIReportCreateView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request):
        raw_machine_id = request.data.get('machine_id')
        try:
            template_id = int(request.data.get('template_id'))
        except (TypeError, ValueError):
            return Response({'error': 'template_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
        machine_id = None
        if raw_machine_id not in (None, ''):
            try:
                machine_id = int(raw_machine_id)
            except (TypeError, ValueError):
                return Response({'error': 'machine_id must be a valid integer.'}, status=status.HTTP_400_BAD_REQUEST)
        report_date = _parse_date(request.data.get('report_date'))
        if report_date is None:
            return Response({'error': 'report_date must use YYYY-MM-DD format.'}, status=status.HTTP_400_BAD_REQUEST)
        if machine_id is not None:
            template = _pdi_templates(machine_id, request).filter(pk=template_id).first()
            if not template:
                return Response({'error': 'Approved operation is not available for this machine.'}, status=status.HTTP_400_BAD_REQUEST)
        else:
            qs = (
                InspectionTemplate.objects.select_related('part', 'part__machine', 'machine')
                .prefetch_related('parameters')
                .filter(pk=template_id, is_active=True, is_published=True, status='approved')
            )
            plant_id = getattr(request.user, 'plant_id', None)
            if plant_id:
                qs = qs.filter(
                    Q(machine__plant_id=plant_id)
                    | Q(machine__isnull=True, part__machine__plant_id=plant_id)
                    | Q(machine__isnull=True, part__machine__plant__isnull=True)
                )
            template = qs.first()
            if not template:
                return Response({'error': 'Approved operation is not available.'}, status=status.HTTP_400_BAD_REQUEST)
            machine_id = template.machine_id or getattr(template.part, 'machine_id', None)
            if not machine_id:
                return Response({'error': 'No machine is associated with this part or operation.'}, status=status.HTTP_400_BAD_REQUEST)
        snapshot = [_parameter_snapshot(p) for p in template.parameters.order_by('sequence_order', 'id')]
        if not snapshot:
            return Response({'error': 'This operation has no active inspection parameters.'}, status=status.HTTP_400_BAD_REQUEST)
        shift = str(request.data.get('shift') or getattr(request.user, 'assigned_shift', '') or 'I')
        supplied_raw = request.data.get('supplied_quantity', 0)
        try:
            supplied_quantity = int(supplied_raw)
        except (TypeError, ValueError):
            return Response({'error': 'supplied_quantity must be a non-negative whole number.'}, status=status.HTTP_400_BAD_REQUEST)
        if supplied_quantity < 0 or str(supplied_raw).strip() != str(supplied_quantity):
            return Response({'error': 'supplied_quantity must be a non-negative whole number.'}, status=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            report = PDIReport.objects.select_for_update().filter(
                machine_id=machine_id, template=template, report_date=report_date,
                shift=shift, created_by=request.user,
                status__in=[PDIReport.Status.DRAFT, PDIReport.Status.IN_PROGRESS],
            ).first()
            customer_val = str(request.data.get('customer_name') or request.data.get('company_name') or '').strip()
            invoice_val = str(request.data.get('invoice_number') or '').strip()
            if report:
                update_fields = []
                if report.parameter_snapshot != snapshot:
                    report.parameter_snapshot = snapshot
                    update_fields.append('parameter_snapshot')
                if customer_val and report.customer_name != customer_val:
                    report.customer_name = customer_val
                    update_fields.append('customer_name')
                if invoice_val and report.invoice_number != invoice_val:
                    report.invoice_number = invoice_val
                    update_fields.append('invoice_number')
                if supplied_raw not in (None, '') and report.supplied_quantity != supplied_quantity:
                    report.supplied_quantity = supplied_quantity
                    update_fields.append('supplied_quantity')
                if update_fields:
                    report.save(update_fields=update_fields)
            if not report:
                prefix = f'PDI-{report_date:%Y%m%d}'
                for _ in range(3):
                    try:
                        with transaction.atomic():
                            report = PDIReport.objects.create(
                                report_number=f'{prefix}-{uuid.uuid4().hex[:8].upper()}', report_date=report_date,
                                shift=shift, machine_id=machine_id, part=template.part,
                                template=template, created_by=request.user, parameter_snapshot=snapshot,
                                customer_name=customer_val,
                                invoice_number=invoice_val,
                                supplied_quantity=supplied_quantity,
                            )
                        break
                    except IntegrityError:
                        report = PDIReport.objects.select_for_update().filter(
                            machine_id=machine_id, template=template, report_date=report_date,
                            shift=shift, created_by=request.user,
                            status__in=[PDIReport.Status.DRAFT, PDIReport.Status.IN_PROGRESS],
                        ).first()
                        if report:
                            break
                if not report:
                    return Response({'error': 'The report is being created by another request. Please retry.'}, status=status.HTTP_409_CONFLICT)
        return Response(_report_data(report), status=status.HTTP_201_CREATED)


class PDIReportReadingView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request, report_id):
        try:
            sample_number = int(request.data.get('sample_number'))
            parameter_id = int(request.data.get('parameter_id'))
        except (TypeError, ValueError):
            return Response({'error': 'parameter_id and sample_number are required.'}, status=status.HTTP_400_BAD_REQUEST)
        if not 1 <= sample_number <= 5:
            return Response({'error': 'sample_number must be between 1 and 5.'}, status=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            report = PDIReport.objects.select_for_update().select_related('machine', 'part', 'template').filter(
                pk=report_id, created_by=request.user
            ).first()
            if not report:
                return Response({'error': 'PDI report not found or you are not allowed to edit it.'}, status=status.HTTP_404_NOT_FOUND)
            if report.status in [PDIReport.Status.SUBMITTED, PDIReport.Status.APPROVED]:
                return Response({'error': 'Submitted reports cannot be edited.'}, status=status.HTTP_409_CONFLICT)
            snapshot_by_id = {str(item.get('id')): item for item in (report.parameter_snapshot or [])}
            snapshot = snapshot_by_id.get(str(parameter_id))
            parameter = InspectionParameter.objects.filter(pk=parameter_id, template_id=report.template_id).first()
            if not parameter or not snapshot:
                return Response({'error': 'Parameter is not part of this operation.'}, status=status.HTTP_400_BAD_REQUEST)
            value_text = str(request.data.get('value_text') or '').strip()
            measurement_type = snapshot.get('measurement_type') or parameter.measurement_type
            numeric_value = None
            judgement = str(request.data.get('judgement') or '').lower().strip()
            if measurement_type == InspectionParameter.MeasurementType.VISUAL:
                if judgement not in {PDIReading.Judgement.PASS, PDIReading.Judgement.FAIL, PDIReading.Judgement.NA}:
                    return Response({'error': 'Visual parameters require Pass, Fail, or Not Applicable.'}, status=status.HTTP_400_BAD_REQUEST)
            else:
                try:
                    numeric_value = Decimal(str(request.data.get('numeric_value', value_text)))
                    lower = Decimal(str(snapshot['lower_limit'])) if snapshot.get('lower_limit') is not None else None
                    upper = Decimal(str(snapshot['upper_limit'])) if snapshot.get('upper_limit') is not None else None
                except (InvalidOperation, TypeError, ValueError, KeyError):
                    return Response({'error': 'A numeric value is required for this parameter.'}, status=status.HTTP_400_BAD_REQUEST)
                judgement = PDIReading.Judgement.PASS if (lower is not None and upper is not None and lower <= numeric_value <= upper) else PDIReading.Judgement.FAIL
                value_text = str(numeric_value)
            reading, _ = PDIReading.objects.update_or_create(
                report=report, parameter=parameter, sample_number=sample_number,
                defaults={
                    'parameter_code': snapshot.get('parameter_code', parameter.parameter_code),
                    'parameter_name': snapshot.get('parameter_name', parameter.parameter_name),
                    'unit': snapshot.get('unit', parameter.unit),
                    'specification': snapshot.get('specification', ''),
                    'inspection_method': snapshot.get('inspection_method', parameter.measurement_technique),
                    'lower_limit': snapshot.get('lower_limit'), 'upper_limit': snapshot.get('upper_limit'),
                    'value_text': value_text, 'numeric_value': numeric_value, 'judgement': judgement,
                    'remarks': str(request.data.get('remarks') or ''), 'entered_by': request.user,
                },
            )
            if report.status == PDIReport.Status.DRAFT:
                report.status = PDIReport.Status.IN_PROGRESS
                report.save(update_fields=['status', 'updated_at'])
            response = {'reading_id': str(reading.reading_id), 'judgement': reading.judgement, 'status': report.status}
        return Response(response)


class PDIReportDetailView(APIView):
    permission_classes = [HasAccess]
    access_key = {'GET': 'quality.reports.view', 'PATCH': 'quality.inspections.record'}

    def get(self, request, report_id):
        reports = PDIReport.objects.select_related('machine', 'part', 'template', 'created_by', 'submitted_by', 'reviewed_by', 'approved_by').filter(pk=report_id)
        if getattr(request.user, 'plant_id', None):
            reports = reports.filter(machine__plant_id=request.user.plant_id)
        report = reports.first()
        if not report:
            return Response({'error': 'PDI report not found.'}, status=status.HTTP_404_NOT_FOUND)
        return Response(_report_data(report))


class PDIReportSubmitView(APIView):
    permission_classes = [MobileInspectionAccess]
    access_key = 'quality.inspections.record'

    def post(self, request, report_id):
        with transaction.atomic():
            report = PDIReport.objects.select_for_update().filter(pk=report_id, created_by=request.user).first()
            if not report:
                return Response({'error': 'PDI report not found.'}, status=status.HTTP_404_NOT_FOUND)
            if report.status in [PDIReport.Status.SUBMITTED, PDIReport.Status.APPROVED]:
                return Response({'error': 'This report has already been submitted and cannot be submitted again.'}, status=status.HTTP_409_CONFLICT)
            expected = len(report.parameter_snapshot or []) * 5
            readings = list(report.readings.all())
            if len(readings) < expected:
                return Response({'error': f'Complete all five samples for every parameter before submitting. {len(readings)}/{expected} entered.'}, status=status.HTTP_400_BAD_REQUEST)
            report.overall_judgement = PDIReport.Judgement.FAIL if any(r.judgement == PDIReading.Judgement.FAIL for r in readings) else PDIReport.Judgement.PASS
            report.status = PDIReport.Status.SUBMITTED
            report.submitted_by = request.user
            report.submitted_at = timezone.now()
            report.save(update_fields=['overall_judgement', 'status', 'submitted_by', 'submitted_at', 'updated_at'])
        return Response(_report_data(report))


class PDIReportListView(APIView):
    permission_classes = [HasAccess]
    access_key = 'quality.reports.view'

    def get(self, request):
        reports = PDIReport.objects.select_related('machine', 'part', 'template', 'created_by', 'submitted_by').all()
        if getattr(request.user, 'plant_id', None):
            reports = reports.filter(machine__plant_id=request.user.plant_id)
        if request.query_params.get('date'):
            report_date = _parse_date(request.query_params.get('date'))
            if report_date is None:
                return Response({'error': 'date must use YYYY-MM-DD format.'}, status=status.HTTP_400_BAD_REQUEST)
            reports = reports.filter(report_date=report_date)
        if request.query_params.get('machine_id'):
            reports = reports.filter(machine_id=request.query_params['machine_id'])
        if request.query_params.get('status'):
            reports = reports.filter(status=request.query_params['status'])
        else:
            reports = reports.filter(status__in=[PDIReport.Status.SUBMITTED, PDIReport.Status.APPROVED, PDIReport.Status.REJECTED])
        page_size = min(max(int(request.query_params.get('page_size', 50)), 1), 200)
        try:
            page = max(int(request.query_params.get('page', 1)), 1)
        except (TypeError, ValueError):
            return Response({'error': 'page must be a positive integer.'}, status=status.HTTP_400_BAD_REQUEST)
        offset = (page - 1) * page_size
        items = list(reports[offset:offset + page_size + 1])
        has_more = len(items) > page_size
        return Response({'results': [_report_data(report, include_readings=False) for report in items[:page_size]], 'page': page, 'page_size': page_size, 'has_more': has_more})


def generate_pdi_qa_fr06_xlsx(report):
    """Generate the official Format No. QA/FR-06 Pre-Dispatch Inspection Excel workbook."""
    data = _report_data(report, include_readings=True)
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "PDI Report"

    thin_side = Side(style='thin', color='111827')
    border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)
    title_font = Font(name="Arial", size=14, bold=True)
    bold_font = Font(name="Arial", size=10, bold=True)
    reg_font = Font(name="Arial", size=10)
    header_fill = PatternFill(start_color="E0F2FE", end_color="E0F2FE", fill_type="solid")
    sub_fill = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    left_align = Alignment(horizontal="left", vertical="center", wrap_text=True)

    # Row 1-2: Title Banner
    ws.merge_cells("A1:B2")
    ws["A1"] = (data.get('factory_name') or data.get('company_name') or 'PRE-DISPATCH').upper()
    ws["A1"].font = bold_font
    ws["A1"].alignment = center

    ws.merge_cells("C1:I2")
    ws["C1"] = "PRE-DISPATCH INSPECTION REPORT"
    ws["C1"].font = title_font
    ws["C1"].alignment = center

    ws.merge_cells("J1:K1")
    ws["J1"] = "Format No.:- QA/FR-06"
    ws["J1"].font = bold_font
    ws["J1"].alignment = left_align

    ws.merge_cells("J2:K2")
    ws["J2"] = "Rev. No.-00/01.07.2024"
    ws["J2"].font = reg_font
    ws["J2"].alignment = left_align

    for r in (1, 2):
        for c in range(1, 12):
            cell = ws.cell(row=r, column=c)
            cell.fill = header_fill
            cell.border = border

    # Row 3: Company / Machine metadata
    ws.merge_cells("A3:D3")
    ws["A3"] = f"Company Name:- {data.get('company_name') or '—'}"
    ws["A3"].font = bold_font
    ws["A3"].alignment = left_align

    ws.merge_cells("E3:K3")
    ws["E3"] = f"Machine:- {data.get('machine_code')} ({data.get('machine_name')})  |  Operation:- {data.get('operation_name')}"
    ws["E3"].font = reg_font
    ws["E3"].alignment = left_align
    for c in range(1, 12):
        ws.cell(row=3, column=c).border = border

    # Row 4: Date, Heat No., Part Name & No.
    ws.merge_cells("A4:D4")
    ws["A4"] = f"Date:- {data.get('report_date')}"
    ws["A4"].font = bold_font
    ws["A4"].alignment = left_align

    ws["E4"] = "Heat No. :- —"
    ws["E4"].font = reg_font
    ws["E4"].alignment = left_align

    ws.merge_cells("F4:K4")
    ws["F4"] = f"Part Name & No.:- {data.get('part_name')} ({data.get('part_number')})"
    ws["F4"].font = bold_font
    ws["F4"].alignment = left_align
    for c in range(1, 12):
        ws.cell(row=4, column=c).border = border

    # Rows 5-6: Table Headers
    ws.merge_cells("A5:A6")
    ws["A5"] = "Sr No"
    ws.merge_cells("B5:B6")
    ws["B5"] = "Description of Parameter"
    ws.merge_cells("C5:C6")
    ws["C5"] = "SC/CC"
    ws.merge_cells("D5:D6")
    ws["D5"] = "Specification"
    ws.merge_cells("E5:E6")
    ws["E5"] = "TYPE OF GAUGE & TOOL"
    ws.merge_cells("F5:J5")
    ws["F5"] = "SIPL Observations"
    for idx in range(1, 6):
        ws.cell(row=6, column=5 + idx, value=float(idx))
    ws.merge_cells("K5:K6")
    ws["K5"] = "Remarks"

    for r in (5, 6):
        for c in range(1, 12):
            cell = ws.cell(row=r, column=c)
            cell.font = bold_font
            cell.fill = sub_fill
            cell.alignment = center
            cell.border = border

    # Readings lookup
    by_param_sample = {
        (r['parameter_id'], r['sample_number']): r
        for r in data.get('readings', [])
    }

    current_row = 7
    snapshot = data.get('parameter_snapshot') or []
    for idx, param in enumerate(snapshot, 1):
        ws.cell(row=current_row, column=1, value=idx).alignment = center
        ws.cell(row=current_row, column=2, value=f"{param.get('parameter_code', '')} - {param.get('parameter_name', '')}").alignment = left_align
        sc_cc = param.get('sc_cc') or ('CC' if param.get('is_critical') else '-')
        ws.cell(row=current_row, column=3, value=sc_cc).alignment = center
        ws.cell(row=current_row, column=4, value=param.get('specification') or '-').alignment = center
        ws.cell(row=current_row, column=5, value=param.get('inspection_method') or '-').alignment = center

        row_remarks = []
        for s in range(1, 6):
            reading = by_param_sample.get((param.get('id'), s))
            cell_val = (reading.get('value_text') or reading.get('numeric_value') or reading.get('judgement', '').upper()) if reading else '—'
            ws.cell(row=current_row, column=5 + s, value=cell_val).alignment = center
            if reading and reading.get('remarks'):
                row_remarks.append(reading['remarks'])

        remark_text = '; '.join(row_remarks) if row_remarks else (
            'FAIL' if any((by_param_sample.get((param.get('id'), s)) or {}).get('judgement') == 'fail' for s in range(1, 6)) else 'OK'
        )
        ws.cell(row=current_row, column=11, value=remark_text).alignment = center

        for c in range(1, 12):
            cell = ws.cell(row=current_row, column=c)
            cell.font = reg_font
            cell.border = border
        current_row += 1

    # Pad blank rows up to at least 12 data rows to match template proportions
    while current_row < 19:
        for c in range(1, 12):
            ws.cell(row=current_row, column=c, value='').border = border
        current_row += 1

    # Footer Row 1: Inspection by | Total lot size | Approved by
    inspector_name = data.get('submitted_by') or data.get('created_by') or '—'
    ws.merge_cells(start_row=current_row, start_column=1, end_row=current_row, end_column=4)
    ws.cell(row=current_row, column=1, value=f"Inspection by: {inspector_name}").alignment = left_align
    ws.cell(row=current_row, column=1).font = bold_font

    ws.merge_cells(start_row=current_row, start_column=5, end_row=current_row, end_column=7)
    ws.cell(row=current_row, column=5, value=f"Total lot size: {data.get('supplied_quantity') or 0}").alignment = left_align
    ws.cell(row=current_row, column=5).font = bold_font

    ws.merge_cells(start_row=current_row, start_column=8, end_row=current_row, end_column=11)
    ws.cell(row=current_row, column=8, value=f"Approved by: {data.get('approved_by') or '____________________'}").alignment = left_align
    ws.cell(row=current_row, column=8).font = bold_font
    for c in range(1, 12):
        ws.cell(row=current_row, column=c).border = border
    current_row += 1

    # Footer Row 2: Invoice No.
    ws.merge_cells(start_row=current_row, start_column=1, end_row=current_row, end_column=4)
    ws.cell(row=current_row, column=1, value=f"Report No.: {data.get('report_number')}").alignment = left_align
    ws.cell(row=current_row, column=1).font = reg_font

    ws.merge_cells(start_row=current_row, start_column=5, end_row=current_row, end_column=11)
    ws.cell(row=current_row, column=5, value=f"Invoice No.: {data.get('invoice_number') or '—'}").alignment = left_align
    ws.cell(row=current_row, column=5).font = bold_font
    for c in range(1, 12):
        ws.cell(row=current_row, column=c).border = border

    col_widths = [8, 30, 10, 24, 24, 10, 10, 10, 10, 10, 16]
    for idx, w in enumerate(col_widths, 1):
        ws.column_dimensions[get_column_letter(idx)].width = w

    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.page_setup.paperSize = ws.PAPERSIZE_A4

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)
    return output


class PDIReportExcelView(APIView):
    permission_classes = [HasAccess]
    access_key = 'quality.reports.view'

    def get(self, request, report_id):
        report_qs = PDIReport.objects.select_related(
            'machine__plant__factory', 'part', 'template', 'created_by', 'submitted_by', 'approved_by'
        ).filter(pk=report_id)
        if getattr(request.user, 'plant_id', None):
            report_qs = report_qs.filter(machine__plant_id=request.user.plant_id)
        report = report_qs.first()
        if not report:
            return Response({'error': 'PDI report not found.'}, status=status.HTTP_404_NOT_FOUND)
        excel_buf = generate_pdi_qa_fr06_xlsx(report)
        filename = f"PDI_Report_{report.report_number}_{report.report_date}.xlsx"
        response = HttpResponse(
            excel_buf.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response
