from io import BytesIO

from reportlab.graphics.shapes import Circle, Drawing, Line, PolyLine, Rect, String
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table
from xml.sax.saxutils import escape
from .run_chart_logic import warning_boundaries


def _chart_drawing(report, readings):
    width, height = 245 * mm, 112 * mm
    drawing = Drawing(width, height)
    left, right, bottom, top = 20 * mm, 8 * mm, 16 * mm, 8 * mm
    plot_w = width - left - right
    plot_h = height - bottom - top

    lower = float(report.lower_limit)
    upper = float(report.upper_limit)
    nominal = float(report.nominal_value)
    span = max(upper - lower, 0.001)
    min_y = lower - span * 0.15
    max_y = upper + span * 0.15

    def y(value):
        return bottom + ((value - min_y) / (max_y - min_y)) * plot_h

    warning_low, warning_high = map(float, warning_boundaries(
        report.lower_limit, report.nominal_value, report.upper_limit,
        getattr(report.parameter, 'measurement_type', 'dimensional'),
    ))
    bands = (
        (min_y, lower, '#EF4444'),
        (lower, warning_low, '#FEF08A'),
        (warning_low, warning_high, '#A3D63F'),
        (warning_high, upper, '#FEF08A'),
        (upper, max_y, '#EF4444'),
    )
    for band_low, band_high, color in bands:
        drawing.add(Rect(
            left, y(band_low), plot_w, y(band_high) - y(band_low),
            fillColor=colors.HexColor(color), strokeColor=None,
        ))

    # Use the same 30-row stop-light grid as the mobile run-chart view.
    for row in range(31):
        py = bottom + (row / 30) * plot_h
        drawing.add(Line(left, py, left + plot_w, py,
                         strokeColor=colors.HexColor('#334155'), strokeWidth=0.35))
    columns = max(33, len(readings))
    for column in range(columns + 1):
        px = left + (column / columns) * plot_w
        drawing.add(Line(px, bottom, px, bottom + plot_h,
                         strokeColor=colors.HexColor('#334155'), strokeWidth=0.35))

    for value, label, color in [
        (lower, 'LSL', '#DC2626'),
        (nominal, 'Nominal', '#2563EB'),
        (upper, 'USL', '#DC2626'),
    ]:
        py = y(value)
        drawing.add(Line(left, py, left + plot_w, py, strokeColor=colors.HexColor(color), strokeWidth=1.1 if label != 'Nominal' else 1.5))
        drawing.add(String(left + 2, py + 2, f'{label} {value:g}', fontSize=7, fillColor=colors.HexColor(color)))

    drawing.add(Line(left, bottom, left, bottom + plot_h, strokeColor=colors.HexColor('#0F172A'), strokeWidth=1))
    drawing.add(Line(left, bottom, left + plot_w, bottom, strokeColor=colors.HexColor('#0F172A'), strokeWidth=1))

    if readings:
        count = len(readings)
        points = []
        for index, reading in enumerate(readings):
            px = left + ((index + 0.5) / max(columns, 1)) * plot_w
            py = y(float(reading.measured_value))
            points.extend([px, py])
        if len(points) >= 4:
            drawing.add(PolyLine(points, strokeColor=colors.HexColor('#0F172A'), strokeWidth=1.5))
        zone_colors = {'green': '#16A34A', 'yellow': '#D97706', 'red': '#DC2626'}
        for index, reading in enumerate(readings):
            px = left + ((index + 0.5) / max(columns, 1)) * plot_w
            py = y(float(reading.measured_value))
            drawing.add(Circle(px, py, 2.6, fillColor=colors.HexColor(zone_colors[reading.zone]), strokeColor=colors.white, strokeWidth=0.7))
            drawing.add(String(px - 2, bottom - 10, str(reading.piece_number), fontSize=6, fillColor=colors.HexColor('#475569')))
        drawing.add(String(left, 3, 'Piece number', fontSize=7, fillColor=colors.HexColor('#475569')))
        drawing.add(String(left + plot_w - 34, 3, f'{len(readings)} readings', fontSize=7, fillColor=colors.HexColor('#475569')))
    else:
        drawing.add(String(left + plot_w / 2 - 35, bottom + plot_h / 2, 'No readings recorded', fontSize=10, fillColor=colors.HexColor('#64748B')))
    return drawing


def _fit_text(pdf, text, font_name, font_size, max_width):
    """Truncate text with ellipsis if it exceeds max_width."""
    text = str(text or '')
    if pdf.stringWidth(text, font_name, font_size) <= max_width:
        return text
    ellipsis = '...'
    while text and pdf.stringWidth(text + ellipsis, font_name, font_size) > max_width:
        text = text[:-1]
    return text + ellipsis


def generate_run_chart_pdf(report):
    buffer = BytesIO()
    readings = list(report.readings.select_related('recorded_by').order_by('piece_number'))
    page_size = landscape(A4)
    page_width, page_height = page_size
    page_count = max(1, (len(readings) + 32) // 33)
    pdf = canvas.Canvas(buffer, pagesize=page_size)
    pdf.setTitle(f'Run Chart - {report.parameter_name}')

    factory = getattr(getattr(getattr(report.machine, 'plant', None), 'factory', None), 'name', None)
    company_name = (factory or 'SAPOTECH COMPONENTS PVT. LTD.').strip().upper()

    for page_index in range(page_count):
        page_readings = readings[page_index * 33:(page_index + 1) * 33]
        left, right = 24, page_width - 24
        plot_left, plot_right = left + 40, right - 52
        header_top = page_height - 24
        row_h = 22
        title_h = 24
        header_bottom = header_top - title_h - (3 * row_h)  # 4 clean rows total
        grid_top = header_bottom - 8
        job_row_h = 20
        grid_bottom = 126
        plot_width, plot_height = plot_right - plot_left, grid_top - grid_bottom
        border_color = colors.HexColor('#111827')

        # ── 1. Header Table (4 rows: Title + 3 metadata rows) ───────────────
        pdf.setStrokeColor(border_color)
        pdf.setLineWidth(0.8)
        pdf.rect(left, header_bottom, right - left, header_top - header_bottom)

        y_title_bottom = header_top - title_h
        y_row2_bottom = y_title_bottom - row_h
        y_row3_bottom = y_row2_bottom - row_h

        pdf.setLineWidth(0.6)
        for y_line in (y_title_bottom, y_row2_bottom, y_row3_bottom):
            pdf.line(left, y_line, right, y_line)

        # Row 1 (Title row): [Company | Run Chart Title | Page]
        col1_x = left + 196
        col3_x = right - 120
        pdf.line(col1_x, y_title_bottom, col1_x, header_top)
        pdf.line(col3_x, y_title_bottom, col3_x, header_top)

        # Rows 2-4 (4 equal-ish metadata columns)
        meta_cols = [left, left + 196, left + 406, left + 616, right]
        for x_line in meta_cols[1:-1]:
            pdf.line(x_line, header_bottom, x_line, y_title_bottom)

        # Title row text
        pdf.setFillColor(border_color)
        comp_font_size = 8.5 if pdf.stringWidth(company_name, 'Helvetica-Bold', 8.5) <= 186 else 7.5
        pdf.setFont('Helvetica-Bold', comp_font_size)
        pdf.drawCentredString((left + col1_x) / 2, y_title_bottom + 8, _fit_text(pdf, company_name, 'Helvetica-Bold', comp_font_size, 188))

        pdf.setFont('Helvetica-Bold', 12)
        pdf.drawCentredString((col1_x + col3_x) / 2, y_title_bottom + 7, 'Run Chart (Stop Light Control Chart)')

        pdf.setFont('Helvetica-Bold', 8)
        pdf.drawCentredString((col3_x + right) / 2, y_title_bottom + 8, f'Page: {page_index + 1} / {page_count}')

        # Metadata rows text
        op_display = report.operator.display_name if report.operator else '-'
        meta_rows = [
            (
                y_row2_bottom + 7,
                [
                    f'Part: {report.part.part_number} - {report.part.part_name}',
                    f'Characteristic: {report.parameter_name}',
                    f'Machine: {report.machine.machine_code} - {report.machine.name}',
                    'Sample Freq: 100%',
                ],
            ),
            (
                y_row3_bottom + 7,
                [
                    f'Operation: {report.template.name}',
                    f'Spec: {report.lower_limit} to {report.upper_limit} {report.unit}',
                    f'Date / Shift: {report.report_date} / Shift {report.shift}',
                    f'Operator: {op_display}',
                ],
            ),
            (
                header_bottom + 7,
                [
                    f'Lower Limit: {report.lower_limit} {report.unit}',
                    f'Mean Size: {report.nominal_value} {report.unit}',
                    f'Upper Limit: {report.upper_limit} {report.unit}',
                    f'Total Readings: {len(readings)}',
                ],
            ),
        ]
        pdf.setFont('Helvetica', 7.5)
        for y_text, cells in meta_rows:
            for col_idx, cell_text in enumerate(cells):
                x0 = meta_cols[col_idx] + 5
                max_w = (meta_cols[col_idx + 1] - meta_cols[col_idx]) - 10
                pdf.drawString(x0, y_text, _fit_text(pdf, cell_text, 'Helvetica', 7.5, max_w))

        # ── 2. Stop-Light Bands & Grid ──────────────────────────────────────
        lower, nominal, upper = map(float, (report.lower_limit, report.nominal_value, report.upper_limit))
        span = max(upper - lower, 0.001)
        graph_min, graph_max = lower - span * 0.15, upper + span * 0.15
        warning_low, warning_high = map(float, warning_boundaries(
            report.lower_limit, report.nominal_value, report.upper_limit,
            getattr(report.parameter, 'measurement_type', 'dimensional'),
        ))

        def y(value):
            value = max(graph_min, min(graph_max, float(value)))
            return grid_bottom + ((value - graph_min) / (graph_max - graph_min)) * plot_height

        bands = (
            (graph_min, lower, '#EF4444'),
            (lower, warning_low, '#FEF08A'),
            (warning_low, warning_high, '#A3D63F'),
            (warning_high, upper, '#FEF08A'),
            (upper, graph_max, '#EF4444'),
        )
        for low, high, fill in bands:
            pdf.setFillColor(colors.HexColor(fill))
            pdf.rect(plot_left, y(low), plot_width, y(high) - y(low), stroke=0, fill=1)

        pdf.setStrokeColor(colors.HexColor('#334155'))
        pdf.setLineWidth(0.35)
        for row in range(31):
            gy = grid_bottom + row * plot_height / 30
            pdf.line(plot_left, gy, plot_right, gy)
        for column in range(34):
            gx = plot_left + column * plot_width / 33
            pdf.line(gx, grid_bottom, gx, grid_top)

        # Limit & Nominal lines
        pdf.setLineWidth(1.3)
        for value, color in ((lower, '#DC2626'), (nominal, '#111827'), (upper, '#DC2626')):
            pdf.setStrokeColor(colors.HexColor(color))
            pdf.line(plot_left, y(value), plot_right, y(value))

        # Left "IN MICRONS" label box + zone boundary values
        pdf.setStrokeColor(border_color)
        pdf.setLineWidth(0.8)
        pdf.rect(left, grid_bottom, plot_left - left, plot_height)
        pdf.setFillColor(border_color)
        pdf.setFont('Helvetica-Bold', 6)
        pdf.drawCentredString((left + plot_left) / 2, grid_bottom + plot_height / 2 + 4, 'IN')
        pdf.drawCentredString((left + plot_left) / 2, grid_bottom + plot_height / 2 - 4, 'MICRONS')

        pdf.setFont('Helvetica-Bold', 6.5)
        for boundary_val, text_color in (
            (upper, '#B91C1C'),
            (warning_high, '#B45309'),
            (warning_low, '#B45309'),
            (lower, '#B91C1C'),
        ):
            by = y(boundary_val)
            pdf.setStrokeColor(colors.HexColor(text_color))
            pdf.setLineWidth(0.8)
            pdf.line(plot_left - 3, by, plot_left, by)
            pdf.setFillColor(colors.HexColor(text_color))
            pdf.drawRightString(plot_left - 4, by - 2.2, f'{round(boundary_val, 4):g}')

        # ── 3. Bold Black Connecting Line, Dots & Readable Values ───────────
        coords = [
            (plot_left + ((index + 0.5) / 33) * plot_width, y(reading.measured_value), reading)
            for index, reading in enumerate(page_readings)
        ]
        if len(coords) >= 2:
            pdf.setStrokeColor(colors.HexColor('#000000'))
            pdf.setLineWidth(2.0)
            path = pdf.beginPath()
            path.moveTo(coords[0][0], coords[0][1])
            for px, py, _ in coords[1:]:
                path.lineTo(px, py)
            pdf.drawPath(path, stroke=1, fill=0)

        for px, py, reading in coords:
            zone_color = {'green': '#15803D', 'yellow': '#D97706', 'red': '#B91C1C'}.get(reading.zone, '#15803D')
            pdf.setStrokeColor(colors.HexColor('#000000'))
            pdf.setLineWidth(1.0)
            pdf.setFillColor(colors.HexColor(zone_color))
            pdf.circle(px, py, 3.2, stroke=1, fill=1)

            value_label = f'{float(reading.measured_value):g}'
            pdf.setFont('Helvetica-Bold', 7.5)
            value_width = pdf.stringWidth(value_label, 'Helvetica-Bold', 7.5)
            label_y = py - 12 if py + 14 > grid_top else py + 6
            pdf.setFillColor(colors.white)
            pdf.rect(px - value_width / 2 - 1.5, label_y - 1.5, value_width + 3, 9.5, stroke=0, fill=1)
            pdf.setFillColor(colors.HexColor('#0F172A'))
            pdf.drawCentredString(px, label_y, value_label)

            reason = str(getattr(reading, 'warning_reason', '') or '').strip()
            if reason:
                short_reason = reason if len(reason) <= 28 else f'{reason[:25]}...'
                label_width = min(150, max(34, len(short_reason) * 3.3 + 8))
                reason_y = py + 15 if label_y < py else py - 14
                pdf.setFillColor(colors.white)
                pdf.setStrokeColor(colors.HexColor('#475569'))
                pdf.setLineWidth(0.4)
                pdf.roundRect(px + 4, reason_y, label_width, 10, 2, stroke=1, fill=1)
                pdf.setFillColor(colors.HexColor('#111827'))
                pdf.setFont('Helvetica-Bold', 6)
                pdf.drawString(px + 8, reason_y + 2.5, short_reason)

        # ── 4. Job No. Row with Proper Individual Column Boxes ───────────────
        job_bottom = grid_bottom - job_row_h
        pdf.setStrokeColor(border_color)
        pdf.setLineWidth(0.8)
        pdf.rect(left, job_bottom, plot_left - left, job_row_h)
        pdf.rect(plot_left, job_bottom, plot_width, job_row_h)
        pdf.setLineWidth(0.4)
        for column in range(1, 33):
            gx = plot_left + column * plot_width / 33
            pdf.line(gx, job_bottom, gx, grid_bottom)

        pdf.setFillColor(border_color)
        pdf.setFont('Helvetica-Bold', 7)
        pdf.drawCentredString((left + plot_left) / 2, job_bottom + 7, 'Job No.')
        pdf.setFont('Helvetica-Bold', 7)
        for idx in range(33):
            px = plot_left + ((idx + 0.5) / 33) * plot_width
            piece_no = page_readings[idx].piece_number if idx < len(page_readings) else (page_index * 33 + idx + 1)
            pdf.drawCentredString(px, job_bottom + 7, str(piece_no))

        # ── 5. Right-Side Zone Labels Box with Band Dividers ────────────────
        zone_w = right - plot_right
        pdf.setStrokeColor(border_color)
        pdf.setLineWidth(0.8)
        pdf.rect(plot_right, grid_bottom, zone_w, plot_height)
        pdf.rect(plot_right, job_bottom, zone_w, job_row_h)
        pdf.setLineWidth(0.5)
        for boundary_val in (lower, warning_low, warning_high, upper):
            by = y(boundary_val)
            pdf.line(plot_right, by, right, by)

        pdf.setFillColor(border_color)
        pdf.setFont('Helvetica-Bold', 6.5)
        zone_bands = [
            (upper, graph_max, 'Red Zone'),
            (warning_high, upper, 'Yellow Zone'),
            (warning_low, warning_high, 'Green Zone'),
            (lower, warning_low, 'Yellow Zone'),
            (graph_min, lower, 'Red Zone'),
        ]
        for z_low, z_high, z_label in zone_bands:
            z_mid = (y(z_low) + y(z_high)) / 2 - 2
            pdf.drawCentredString(plot_right + zone_w / 2, z_mid, z_label)

        # Outer border around entire chart block
        pdf.setStrokeColor(border_color)
        pdf.setLineWidth(0.9)
        pdf.rect(left, job_bottom, right - left, grid_top - job_bottom)

        # ── 6. Footer Box ───────────────────────────────────────────────────
        footer_top = 100
        pdf.setLineWidth(0.8)
        pdf.rect(left, 28, right - left, footer_top - 28)
        pdf.setLineWidth(0.6)
        pdf.line(left, 56, right, 56)
        pdf.line(310, 28, 310, footer_top)
        pdf.line(560, 28, 560, footer_top)
        pdf.setFont('Helvetica-Bold', 6.5)
        pdf.drawString(left + 5, footer_top - 11, 'Process Control Rules:')
        pdf.setFont('Helvetica', 6.5)
        pdf.drawString(left + 5, footer_top - 21, '1. Check the first piece before production continues.')
        pdf.drawString(left + 5, footer_top - 31, '2. Stop production if any reading reaches the red zone.')
        pdf.drawString(left + 5, footer_top - 41, '3. Review the process when repeated readings enter the yellow zone.')
        pdf.setFont('Helvetica-Bold', 7)
        pdf.drawString(316, footer_top - 12, 'Remarks:')
        pdf.drawCentredString(167, 38, f'Inspected By: {op_display}')
        pdf.drawCentredString(435, 38, 'SCPL/FT/PRD -')
        pdf.drawCentredString(690, 38, 'Approved By: ____________________')
        pdf.showPage()

    pdf.save()
    buffer.seek(0)
    return buffer
