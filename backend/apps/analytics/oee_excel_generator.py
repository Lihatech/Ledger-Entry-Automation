import calendar
from datetime import date, timedelta
from io import BytesIO
import openpyxl
from openpyxl.styles import Font, Alignment, Border, Side, PatternFill

from apps.inspections.models import DailyProductionReport, DowntimeReport
from apps.machines.models import Machine
from apps.parts.models import InspectionTemplate


def _populate_oee_sheet(ws, machine_code: str, start_date: date, end_date: date, shift_filter: str = 'ALL'):
    """Populate a single worksheet with OEE rows for one machine or ALL machines across [start_date, end_date]."""
    is_all = machine_code.upper() == 'ALL'
    ws.title = 'ALL MACHINES' if is_all else machine_code[:31]

    machine = None if is_all else Machine.objects.select_related('plant', 'plant__factory').filter(machine_code=machine_code).first()
    company_name = "AUTO ASSEMBLY CENTRE"
    if machine and machine.plant and hasattr(machine.plant, 'factory') and machine.plant.factory:
        company_name = machine.plant.factory.name
    elif machine and machine.plant:
        company_name = machine.plant.name
    elif is_all:
        first_m = Machine.objects.select_related('plant', 'plant__factory').first()
        if first_m and first_m.plant and hasattr(first_m.plant, 'factory') and first_m.plant.factory:
            company_name = first_m.plant.factory.name
        elif first_m and first_m.plant:
            company_name = first_m.plant.name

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
    last_col_letter = 'U' if is_all else 'T'
    ws.merge_cells('A1:D1')
    set_cell(1, 1, company_name, font=Font(bold=True, size=14), alignment=Alignment(horizontal='left'))
    ws.merge_cells('E1:M1')
    set_cell(1, 5, "O.E.E. SHEET", font=Font(bold=True, size=16))
    ws.merge_cells(f'N1:{last_col_letter}1')
    set_cell(1, 14, "Form No.: SGF/AAC/PRD/F/06", alignment=Alignment(horizontal='right'))

    # Row 2: Period & Machine
    ws.merge_cells('A2:H2')
    set_cell(2, 1, f"PERIOD - {period_label}", font=bold_font, alignment=Alignment(horizontal='left'))
    ws.merge_cells(f'I2:{last_col_letter}2')
    set_cell(2, 9, f"MACHINE - {'ALL MACHINES' if is_all else machine_code}", font=bold_font, alignment=Alignment(horizontal='left'))

    # Define Header Matrix (Rows 3, 4, 5, 6)
    headers = [
        ("SR.NO.", "", "", ""),
        ("DATE", "", "", ""),
    ]
    if is_all:
        headers.append(("MACHINE", "", "", ""))
    headers.extend([
        ("AVAILABLE TIME", "A", "MINUTES", ""),
        ("PLANNED DOWNTIME", "B", "MINUTES", ""),
        ("NET AVAILABLE TIME", "C", "MINUTES", "C=A-B"),
        ("DOWN TIME LOSSES", "D", "MINUTES", ""),
        ("DOWN TIME RES.", "ST", "", ""),
        ("", "NL", "", ""),
        ("", "NO", "", ""),
        ("", "MM", "", ""),
        ("", "OW", "", ""),
        ("", "PF", "", ""),
        ("OPERATING TIME", "E", "MINUTES", "E=C-D"),
        ("AVAILABILITY", "F", "%", "F=E/C"),
        ("TOTAL QUANTITY PRODUCED", "G", "BATCH (nos)", ""),
        ("THEORETICAL CYCLE TIME", "H", "MINUTES", ""),
        ("PERFORMANCE EFFICIENCY", "I", "%", "I=(G*H/E)"),
        ("REJECTION", "J", "NOS.", ""),
        ("RATE OF QUALITY PRODUCT", "K", "%", "K=(G-J)/G"),
        ("O.E.E", "L", "%", "L=F*I*K*100"),
    ])

    # Write Headers (Rows 3 to 6)
    for col_idx, (r3, r4, r5, r6) in enumerate(headers, start=1):
        set_cell(3, col_idx, r3, font=bold_font, fill=header_fill)
        set_cell(4, col_idx, r4, font=bold_font, fill=header_fill)
        set_cell(5, col_idx, r5, font=bold_font, fill=header_fill)
        set_cell(6, col_idx, r6, font=bold_font, fill=header_fill)

    # Set Column Widths
    widths_list = [8, 12] + ([14] if is_all else []) + [
        12, 12, 12, 12, 6, 6, 6, 6, 6, 6, 12, 12, 12, 12, 12, 10, 12, 12
    ]
    for idx, width in enumerate(widths_list, start=1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(idx)].width = width

    # Fetch Data
    reports_qs = DailyProductionReport.objects.filter(
        date__range=[start_date, end_date],
        status=DailyProductionReport.Status.SUBMITTED
    ).select_related('downtime_report', 'part', 'machine', 'machine__plant', 'machine__plant__factory').order_by('date', 'machine__machine_code', 'shift')
    if not is_all:
        reports_qs = reports_qs.filter(machine__machine_code=machine_code)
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
    col_offset = 1 if is_all else 0

    def write_oee_row(row_idx, shift_val, date_str, m_obj, report):
        set_cell(row_idx, 1, shift_val)
        set_cell(row_idx, 2, date_str)
        if is_all:
            set_cell(row_idx, 3, m_obj.machine_code if m_obj else '')

        avail = 480
        planned_dt = 60
        if m_obj and m_obj.plant:
            if hasattr(m_obj.plant, 'factory') and m_obj.plant.factory and m_obj.plant.factory.shift_hours:
                fac = m_obj.plant.factory
                avail = fac.shift_hours * 60
                planned_dt = fac.lunch_break_minutes + fac.tea_break_minutes
            elif m_obj.plant.shift_duration_hours:
                avail = m_obj.plant.shift_duration_hours * 60
                planned_dt = m_obj.plant.total_break_mins or 0

        cycle_time = 0.0
        if report and report.part_id:
            template = template_map.get((report.part_id, report.operation)) or template_map.get((report.part_id, None))
            if template and getattr(template, 'cycle_time_mins', 0) > 0:
                cycle_time = template.cycle_time_mins

        set_cell(row_idx, 3 + col_offset, avail)
        set_cell(row_idx, 4 + col_offset, planned_dt)

        net_available = avail - planned_dt
        set_cell(row_idx, 5 + col_offset, net_available)

        dt = getattr(report, 'downtime_report', None) if report else None
        st = dt.setting if dt and dt.setting else 0
        nl = dt.no_load if dt and dt.no_load else 0
        no = dt.no_operator if dt and dt.no_operator else 0
        mm = dt.um if dt and dt.um else 0
        ow = dt.inspection_wait if dt and dt.inspection_wait else 0
        pf = dt.power_off if dt and dt.power_off else 0
        hidden_downtime = (dt.tool_change or 0) + (dt.rework or 0) + (dt.tool_problem or 0) if dt else 0
        downtime_losses = dt.total_downtime if dt and dt.total_downtime else (st + nl + no + mm + ow + pf + hidden_downtime)

        set_cell(row_idx, 6 + col_offset, downtime_losses)
        set_cell(row_idx, 7 + col_offset, st)
        set_cell(row_idx, 8 + col_offset, nl)
        set_cell(row_idx, 9 + col_offset, no)
        set_cell(row_idx, 10 + col_offset, mm)
        set_cell(row_idx, 11 + col_offset, ow)
        set_cell(row_idx, 12 + col_offset, pf)

        operating_time = net_available - downtime_losses
        set_cell(row_idx, 13 + col_offset, operating_time)

        availability = operating_time / net_available if net_available > 0 else 0
        c14 = set_cell(row_idx, 14 + col_offset, round(availability, 4))
        c14.number_format = '0.00'

        total_qty = report.jobs_completed or 0 if report else 0
        rejection = report.incorrect_jobs or 0 if report else 0
        set_cell(row_idx, 15 + col_offset, total_qty)
        set_cell(row_idx, 16 + col_offset, round(cycle_time, 5))

        performance = (total_qty * cycle_time) / operating_time if operating_time > 0 else 0
        c17 = set_cell(row_idx, 17 + col_offset, round(performance, 4))
        c17.number_format = '0.00'

        set_cell(row_idx, 18 + col_offset, rejection)

        quality_rate = (total_qty - rejection) / total_qty if total_qty > 0 else 0
        c19 = set_cell(row_idx, 19 + col_offset, round(quality_rate, 4))
        c19.number_format = '0.00'

        oee = availability * performance * quality_rate * 100
        c20 = set_cell(row_idx, 20 + col_offset, round(oee, 2))
        c20.number_format = '0.00'

    if is_all:
        by_day_shift = {}
        for r in reports:
            by_day_shift.setdefault((r.date, r.shift), []).append(r)

        dynamic_shifts_list = ['I', 'II', 'III']
        if shift_filter and shift_filter.upper() != 'ALL':
            dynamic_shifts_list = [shift_filter.upper()]

        date_obj = start_date
        while date_obj <= end_date:
            date_str = f"{date_obj.day}-{date_obj.strftime('%b-%y')}"
            start_row_for_day = current_row
            for shift_val in dynamic_shifts_list:
                group_reports = by_day_shift.get((date_obj, shift_val), [])
                set_cell(current_row, 1, shift_val)
                set_cell(current_row, 2, date_str)
                set_cell(current_row, 3, "All Machines")

                if not group_reports:
                    avail, planned_dt = 480, 60
                    net_available = 420
                    st = nl = no = mm = ow = pf = downtime_losses = 0
                    operating_time = 420
                    total_qty = rejection = 0
                    avg_cycle = 0.0
                    availability = 1.0
                    performance = 0.0
                    quality_rate = 0.0
                    oee = 0.0
                else:
                    avail = planned_dt = 0
                    st = nl = no = mm = ow = pf = downtime_losses = 0
                    total_qty = rejection = 0
                    ideal_time = 0.0
                    cycle_vals = []
                    for r in group_reports:
                        m_obj = r.machine
                        r_avail, r_pdt = 480, 60
                        if m_obj and m_obj.plant:
                            if hasattr(m_obj.plant, 'factory') and m_obj.plant.factory and m_obj.plant.factory.shift_hours:
                                fac = m_obj.plant.factory
                                r_avail = fac.shift_hours * 60
                                r_pdt = fac.lunch_break_minutes + fac.tea_break_minutes
                            elif m_obj.plant.shift_duration_hours:
                                r_avail = m_obj.plant.shift_duration_hours * 60
                                r_pdt = m_obj.plant.total_break_mins or 0
                        avail += r_avail
                        planned_dt += r_pdt

                        dt = getattr(r, 'downtime_report', None)
                        r_st = dt.setting if dt and dt.setting else 0
                        r_nl = dt.no_load if dt and dt.no_load else 0
                        r_no = dt.no_operator if dt and dt.no_operator else 0
                        r_mm = dt.um if dt and dt.um else 0
                        r_ow = dt.inspection_wait if dt and dt.inspection_wait else 0
                        r_pf = dt.power_off if dt and dt.power_off else 0
                        r_hid = (dt.tool_change or 0) + (dt.rework or 0) + (dt.tool_problem or 0) if dt else 0
                        r_dt_loss = dt.total_downtime if dt and dt.total_downtime else (r_st + r_nl + r_no + r_mm + r_ow + r_pf + r_hid)
                        st += r_st; nl += r_nl; no += r_no; mm += r_mm; ow += r_ow; pf += r_pf
                        downtime_losses += r_dt_loss

                        r_qty = r.jobs_completed or 0
                        r_rej = r.incorrect_jobs or 0
                        total_qty += r_qty
                        rejection += r_rej

                        r_ct = 0.0
                        if r.part_id:
                            tmpl = template_map.get((r.part_id, r.operation)) or template_map.get((r.part_id, None))
                            if tmpl and getattr(tmpl, 'cycle_time_mins', 0) > 0:
                                r_ct = tmpl.cycle_time_mins
                        if r_ct > 0:
                            cycle_vals.append(r_ct)
                        ideal_time += r_qty * r_ct

                    avg_cycle = sum(cycle_vals) / len(cycle_vals) if cycle_vals else 0.0
                    net_available = avail - planned_dt
                    operating_time = net_available - downtime_losses
                    availability = operating_time / net_available if net_available > 0 else 0
                    performance = ideal_time / operating_time if operating_time > 0 else 0
                    quality_rate = (total_qty - rejection) / total_qty if total_qty > 0 else 0
                    oee = availability * performance * quality_rate * 100

                set_cell(current_row, 3 + col_offset, avail)
                set_cell(current_row, 4 + col_offset, planned_dt)
                set_cell(current_row, 5 + col_offset, net_available)
                set_cell(current_row, 6 + col_offset, downtime_losses)
                set_cell(current_row, 7 + col_offset, st)
                set_cell(current_row, 8 + col_offset, nl)
                set_cell(current_row, 9 + col_offset, no)
                set_cell(current_row, 10 + col_offset, mm)
                set_cell(current_row, 11 + col_offset, ow)
                set_cell(current_row, 12 + col_offset, pf)
                set_cell(current_row, 13 + col_offset, operating_time)
                set_cell(current_row, 14 + col_offset, round(availability, 4)).number_format = '0.00'
                set_cell(current_row, 15 + col_offset, total_qty)
                set_cell(current_row, 16 + col_offset, round(avg_cycle, 5))
                set_cell(current_row, 17 + col_offset, round(performance, 4)).number_format = '0.00'
                set_cell(current_row, 18 + col_offset, rejection)
                set_cell(current_row, 19 + col_offset, round(quality_rate, 4)).number_format = '0.00'
                set_cell(current_row, 20 + col_offset, round(oee, 2)).number_format = '0.00'
                current_row += 1

            if len(dynamic_shifts_list) > 1:
                ws.merge_cells(start_row=start_row_for_day, start_column=2, end_row=start_row_for_day + (len(dynamic_shifts_list) - 1), end_column=2)
            date_obj += timedelta(days=1)
    else:
        reports_dict = {(r.date, r.shift): r for r in reports}
        total_shifts_per_day = 3
        if machine and machine.plant:
            if hasattr(machine.plant, 'factory') and machine.plant.factory and machine.plant.factory.total_shifts_per_day:
                total_shifts_per_day = machine.plant.factory.total_shifts_per_day
            elif machine.plant.shift_duration_hours and machine.plant.shift_duration_hours > 0:
                total_shifts_per_day = 24 // machine.plant.shift_duration_hours

        dynamic_shifts_list = ['I', 'II', 'III', 'IV'][:total_shifts_per_day]
        if shift_filter and shift_filter.upper() != 'ALL':
            dynamic_shifts_list = [shift_filter.upper()]

        date_obj = start_date
        while date_obj <= end_date:
            date_str = f"{date_obj.day}-{date_obj.strftime('%b-%y')}"
            start_row_for_day = current_row
            for shift_val in dynamic_shifts_list:
                write_oee_row(current_row, shift_val, date_str, machine, reports_dict.get((date_obj, shift_val)))
                current_row += 1
            if len(dynamic_shifts_list) > 1:
                ws.merge_cells(start_row=start_row_for_day, start_column=2, end_row=start_row_for_day + (len(dynamic_shifts_list) - 1), end_column=2)
            date_obj += timedelta(days=1)

    # Freeze panes below headers
    ws.freeze_panes = 'A7'


def generate_oee_excel(machine_code: str, start_date: date, end_date: date, shift_filter: str = 'ALL') -> BytesIO:
    """
    Generates a single-sheet OEE Excel workbook for a single machine or ALL machines
    over the given date range and optional shift filter.
    """
    wb = openpyxl.Workbook()
    _populate_oee_sheet(wb.active, machine_code, start_date, end_date, shift_filter)

    buffer = BytesIO()
    wb.save(buffer)
    buffer.seek(0)
    return buffer


def generate_monthly_oee_excel(machine_code: str, year: int, month: int) -> BytesIO:
    """Backwards-compatible wrapper for single-month OEE Excel export."""
    num_days = calendar.monthrange(year, month)[1]
    return generate_oee_excel(machine_code, date(year, month, 1), date(year, month, num_days))
