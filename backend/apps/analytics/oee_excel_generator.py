import calendar
from datetime import date, timedelta
from io import BytesIO
import openpyxl
from openpyxl.styles import Font, Alignment, Border, Side, PatternFill

from apps.inspections.models import DailyProductionReport, DowntimeReport
from apps.machines.models import Machine
from apps.parts.models import InspectionTemplate


def _populate_oee_sheet(ws, machine_code: str, start_date: date, end_date: date, shift_filter: str = 'ALL'):
    """Populate a single worksheet with OEE rows for one machine across [start_date, end_date]."""
    ws.title = machine_code[:31]

    machine = Machine.objects.select_related('plant', 'plant__factory').filter(machine_code=machine_code).first()
    company_name = "AUTO ASSEMBLY CENTRE"
    if machine and machine.plant and hasattr(machine.plant, 'factory') and machine.plant.factory:
        company_name = machine.plant.factory.name
    elif machine and machine.plant:
        company_name = machine.plant.name

    period_label = (
        f"{start_date.strftime('%d %b %Y').upper()} TO {end_date.strftime('%d %b %Y').upper()}"
        if (start_date.year != end_date.year or start_date.month != end_date.month)
        else f"{calendar.month_abbr[start_date.month].upper()} {start_date.year}"
    )
    
    # Define Styles
    bold_font = Font(bold=True)
    center_align = Alignment(horizontal='center', vertical='center', wrap_text=True)
    thin_border = Border(
        left=Side(style='thin'), right=Side(style='thin'),
        top=Side(style='thin'), bottom=Side(style='thin')
    )
    header_fill = PatternFill(start_color="D9E1F2", end_color="D9E1F2", fill_type="solid")

    def set_cell(row, col, value, font=None, alignment=center_align, border=thin_border, fill=None):
        cell = ws.cell(row=row, column=col, value=value)
        if font: cell.font = font
        if alignment: cell.alignment = alignment
        if border: cell.border = border
        if fill: cell.fill = fill
        return cell

    # Row 1: Company Name & Title
    ws.merge_cells('A1:D1')
    set_cell(1, 1, company_name, font=Font(bold=True, size=14), alignment=Alignment(horizontal='left'))
    ws.merge_cells('E1:M1')
    set_cell(1, 5, "O.E.E. SHEET", font=Font(bold=True, size=16))
    ws.merge_cells('N1:T1')
    set_cell(1, 14, "Form No.: SGF/AAC/PRD/F/06", alignment=Alignment(horizontal='right'))

    # Row 2: Period & Machine
    ws.merge_cells('A2:H2')
    set_cell(2, 1, f"PERIOD - {period_label}", font=bold_font, alignment=Alignment(horizontal='left'))
    ws.merge_cells('I2:T2')
    set_cell(2, 9, f"MACHINE - {machine_code}", font=bold_font, alignment=Alignment(horizontal='left'))

    # Define Header Matrix (Rows 3, 4, 5, 6)
    headers = [
        # Col 1: A
        ("SR.NO.", "", "", ""),
        # Col 2: B
        ("DATE", "", "", ""),
        # Col 3: C
        ("AVAILABLE TIME", "A", "MINUTES", ""),
        # Col 4: D
        ("PLANNED DOWNTIME", "B", "MINUTES", ""),
        # Col 5: E
        ("NET AVAILABLE TIME", "C", "MINUTES", "C=A-B"),
        # Col 6: F
        ("DOWN TIME LOSSES", "D", "MINUTES", ""),
        # Col 7: G
        ("DOWN TIME RES.", "ST", "", ""),
        # Col 8: H
        ("", "NL", "", ""),
        # Col 9: I
        ("", "NO", "", ""),
        # Col 10: J
        ("", "MM", "", ""),
        # Col 11: K
        ("", "OW", "", ""),
        # Col 12: L
        ("", "PF", "", ""),
        # Col 13: M
        ("OPERATING TIME", "E", "MINUTES", "E=C-D"),
        # Col 14: N
        ("AVAILABILITY", "F", "%", "F=E/C"),
        # Col 15: O
        ("TOTAL QUANTITY PRODUCED", "G", "BATCH (nos)", ""),
        # Col 16: P
        ("THEORETICAL CYCLE TIME", "H", "MINUTES", ""),
        # Col 17: Q
        ("PERFORMANCE EFFICIENCY", "I", "%", "I=(G*H/E)"),
        # Col 18: R
        ("REJECTION", "J", "NOS.", ""),
        # Col 19: S
        ("RATE OF QUALITY PRODUCT", "K", "%", "K=(G-J)/G"),
        # Col 20: T
        ("O.E.E", "L", "%", "L=F*I*K*100"),
    ]

    # Write Headers (Rows 3 to 6)
    for col_idx, (r3, r4, r5, r6) in enumerate(headers, start=1):
        set_cell(3, col_idx, r3, font=bold_font, fill=header_fill)
        set_cell(4, col_idx, r4, font=bold_font, fill=header_fill)
        set_cell(5, col_idx, r5, font=bold_font, fill=header_fill)
        set_cell(6, col_idx, r6, font=bold_font, fill=header_fill)

    # Set Column Widths
    column_widths = {
        'A': 8, 'B': 12, 'C': 12, 'D': 12, 'E': 12, 'F': 12,
        'G': 6, 'H': 6, 'I': 6, 'J': 6, 'K': 6, 'L': 6,
        'M': 12, 'N': 12, 'O': 12, 'P': 12, 'Q': 12, 'R': 10, 'S': 12, 'T': 12
    }
    for col_letter, width in column_widths.items():
        ws.column_dimensions[col_letter].width = width

    # Fetch Data
    reports_qs = DailyProductionReport.objects.filter(
        machine__machine_code=machine_code,
        date__range=[start_date, end_date],
        status=DailyProductionReport.Status.SUBMITTED
    ).select_related('downtime_report', 'part').order_by('date', 'shift')
    if shift_filter and shift_filter.upper() != 'ALL':
        reports_qs = reports_qs.filter(shift=shift_filter.upper())
    reports = list(reports_qs)

    part_ids = {r.part_id for r in reports if r.part_id}
    templates = InspectionTemplate.objects.filter(part_id__in=part_ids)
    template_map = {}
    for t in templates:
        template_map[(t.part_id, t.name)] = t
        if (t.part_id, None) not in template_map:
            template_map[(t.part_id, None)] = t

    current_row = 7

    reports_dict = {}
    for r in reports:
        reports_dict[(r.date, r.shift)] = r

    default_available = 480
    total_shifts_per_day = 3
    if machine and machine.plant:
        if hasattr(machine.plant, 'factory') and machine.plant.factory:
            fac = machine.plant.factory
            if fac.shift_hours:
                default_available = fac.shift_hours * 60
            if fac.total_shifts_per_day:
                total_shifts_per_day = fac.total_shifts_per_day
        elif machine.plant.shift_duration_hours:
            default_available = machine.plant.shift_duration_hours * 60
            if machine.plant.shift_duration_hours > 0:
                total_shifts_per_day = 24 // machine.plant.shift_duration_hours

    dynamic_shifts_list = ['I', 'II', 'III', 'IV'][:total_shifts_per_day]
    if shift_filter and shift_filter.upper() != 'ALL':
        dynamic_shifts_list = [shift_filter.upper()]

    date_obj = start_date
    while date_obj <= end_date:
        date_str = f"{date_obj.day}-{date_obj.strftime('%b-%y')}"

        start_row_for_day = current_row

        for shift_val in dynamic_shifts_list:
            report = reports_dict.get((date_obj, shift_val))
            
            set_cell(current_row, 1, shift_val)
            set_cell(current_row, 2, date_str)
            
            available_time = default_available
            planned_downtime = 0
            cycle_time = 0.0
            
            if report:
                planned_downtime = 60
                if machine and machine.plant:
                    if hasattr(machine.plant, 'factory') and machine.plant.factory and machine.plant.factory.shift_hours:
                        fac = machine.plant.factory
                        planned_downtime = fac.lunch_break_minutes + fac.tea_break_minutes
                    elif machine.plant.shift_duration_hours:
                        planned_downtime = machine.plant.total_break_mins or 0
                
                if report.part_id:
                    template = template_map.get((report.part_id, report.operation)) or template_map.get((report.part_id, None))
                    if template and getattr(template, 'cycle_time_mins', 0) > 0:
                        cycle_time = template.cycle_time_mins
            else:
                planned_downtime = 60
                if machine and machine.plant:
                    if hasattr(machine.plant, 'factory') and machine.plant.factory and machine.plant.factory.shift_hours:
                        fac = machine.plant.factory
                        planned_downtime = fac.lunch_break_minutes + fac.tea_break_minutes
                    elif machine.plant.shift_duration_hours:
                        planned_downtime = machine.plant.total_break_mins or 0

            set_cell(current_row, 3, available_time)
            set_cell(current_row, 4, planned_downtime)
            
            ws.cell(row=current_row, column=5).value = f"=C{current_row}-D{current_row}"
            ws.cell(row=current_row, column=5).alignment = center_align
            ws.cell(row=current_row, column=5).border = thin_border
            
            dt = getattr(report, 'downtime_report', None) if report else None
            hidden_downtime = 0
            if dt:
                hidden_downtime = (dt.tool_change or 0) + (dt.rework or 0) + (dt.tool_problem or 0)
                
            ws.cell(row=current_row, column=6).value = f"=SUM(G{current_row}:L{current_row}) + {hidden_downtime}"
            ws.cell(row=current_row, column=6).alignment = center_align
            ws.cell(row=current_row, column=6).border = thin_border
            
            set_cell(current_row, 7, dt.setting if dt and dt.setting else 0)
            set_cell(current_row, 8, dt.no_load if dt and dt.no_load else 0)
            set_cell(current_row, 9, dt.no_operator if dt and dt.no_operator else 0)
            set_cell(current_row, 10, dt.um if dt and dt.um else 0)
            set_cell(current_row, 11, dt.inspection_wait if dt and dt.inspection_wait else 0)
            set_cell(current_row, 12, dt.power_off if dt and dt.power_off else 0)
            
            ws.cell(row=current_row, column=13).value = f"=E{current_row}-F{current_row}"
            ws.cell(row=current_row, column=13).alignment = center_align
            ws.cell(row=current_row, column=13).border = thin_border
            
            ws.cell(row=current_row, column=14).value = f"=M{current_row}/E{current_row}"
            ws.cell(row=current_row, column=14).alignment = center_align
            ws.cell(row=current_row, column=14).border = thin_border
            ws.cell(row=current_row, column=14).number_format = '0.00'
            
            set_cell(current_row, 15, report.jobs_completed if report else 0)
            set_cell(current_row, 16, round(cycle_time, 5))
            
            ws.cell(row=current_row, column=17).value = f"=(O{current_row}*P{current_row})/M{current_row}"
            ws.cell(row=current_row, column=17).alignment = center_align
            ws.cell(row=current_row, column=17).border = thin_border
            ws.cell(row=current_row, column=17).number_format = '0.00'
            
            set_cell(current_row, 18, report.incorrect_jobs if report else 0)
            
            ws.cell(row=current_row, column=19).value = f"=(O{current_row}-R{current_row})/O{current_row}"
            ws.cell(row=current_row, column=19).alignment = center_align
            ws.cell(row=current_row, column=19).border = thin_border
            ws.cell(row=current_row, column=19).number_format = '0.00'
            
            ws.cell(row=current_row, column=20).value = f"=N{current_row}*Q{current_row}*S{current_row}*100"
            ws.cell(row=current_row, column=20).alignment = center_align
            ws.cell(row=current_row, column=20).border = thin_border
            ws.cell(row=current_row, column=20).number_format = '0.00'
            
            current_row += 1

        if len(dynamic_shifts_list) > 1:
            ws.merge_cells(start_row=start_row_for_day, start_column=2, end_row=start_row_for_day + (len(dynamic_shifts_list) - 1), end_column=2)
        date_obj += timedelta(days=1)

    # Freeze panes below headers
    ws.freeze_panes = 'A7'


def generate_oee_excel(machine_code: str, start_date: date, end_date: date, shift_filter: str = 'ALL') -> BytesIO:
    """
    Generates an OEE Excel workbook for either a single machine or ALL machines
    (one sheet per machine) over the given date range and optional shift filter.
    """
    wb = openpyxl.Workbook()

    if machine_code.upper() == 'ALL':
        qs = DailyProductionReport.objects.filter(
            date__range=[start_date, end_date],
            status=DailyProductionReport.Status.SUBMITTED,
        )
        if shift_filter and shift_filter.upper() != 'ALL':
            qs = qs.filter(shift=shift_filter.upper())
        machine_codes = list(
            qs.values_list('machine__machine_code', flat=True).distinct().order_by('machine__machine_code')
        )
        if not machine_codes:
            machine_codes = ['ALL']
        for idx, m_code in enumerate(machine_codes):
            ws = wb.active if idx == 0 else wb.create_sheet()
            _populate_oee_sheet(ws, m_code, start_date, end_date, shift_filter)
    else:
        _populate_oee_sheet(wb.active, machine_code, start_date, end_date, shift_filter)

    buffer = BytesIO()
    wb.save(buffer)
    buffer.seek(0)
    return buffer


def generate_monthly_oee_excel(machine_code: str, year: int, month: int) -> BytesIO:
    """Backwards-compatible wrapper for single-month OEE Excel export."""
    num_days = calendar.monthrange(year, month)[1]
    return generate_oee_excel(machine_code, date(year, month, 1), date(year, month, num_days))
