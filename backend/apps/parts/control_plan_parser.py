"""
Robust multi-format Control Plan Excel (.xlsx, .xlsm, .xls) parser.

Extracts Part metadata, Operations, Machine references, and Parameters with
exact Decimal upper/lower limits for preview and approval before saving.
"""

from decimal import Decimal, InvalidOperation
import os
import re


_NON_PARAM_SHEET_HINTS = ('ecn', 'pfd', 'revision', 'history', 'summary', 'index', 'list of')


def _clean(val):
    if val is None:
        return ''
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    return re.sub(r'\s+', ' ', str(val)).strip()


def _to_decimal(val):
    try:
        return Decimal(str(val).strip())
    except (InvalidOperation, ValueError, TypeError):
        return None


def _normalize_header_token(text):
    return re.sub(r'[^a-z0-9]+', ' ', _clean(text).lower()).strip()


def _iter_sheets_from_file(uploaded_file, filename=''):
    """
    Yield (sheet_name, rows_matrix) where rows_matrix is a 2D list of strings
    with merged cells expanded into every covered cell.
    Supports .xlsx/.xlsm via openpyxl and .xls via xlrd.
    """
    ext = os.path.splitext(filename or getattr(uploaded_file, 'name', '') or '')[1].lower()
    if ext == '.xls':
        import xlrd
        data = uploaded_file.read()
        if hasattr(uploaded_file, 'seek'):
            uploaded_file.seek(0)
        try:
            wb = xlrd.open_workbook(file_contents=data, formatting_info=True)
        except Exception:
            wb = xlrd.open_workbook(file_contents=data, formatting_info=False)
        for sheet_name in wb.sheet_names():
            ws = wb.sheet_by_name(sheet_name)
            grid = []
            for r in range(ws.nrows):
                row_vals = []
                for c in range(ws.ncols):
                    val = ws.cell_value(r, c)
                    if isinstance(val, (int, float)) and getattr(wb, 'formatting_info', False):
                        try:
                            xf_idx = ws.cell_xf_index(r, c)
                            fmt_str = wb.format_map[wb.xf_list[xf_idx].format_key].format_str or ''
                            if '%' in fmt_str:
                                row_vals.append(f"{round(float(val) * 100, 4):g}%")
                                continue
                        except Exception:
                            pass
                    row_vals.append(_clean(val))
                grid.append(row_vals)
            for rlo, rhi, clo, chi in getattr(ws, 'merged_cells', []):
                top_val = grid[rlo][clo] if rlo < len(grid) and clo < len(grid[rlo]) else ''
                if top_val:
                    for r in range(rlo, min(rhi, ws.nrows)):
                        for c in range(clo, min(chi, ws.ncols)):
                            if not grid[r][c]:
                                grid[r][c] = top_val
            yield sheet_name, grid
    else:
        import openpyxl
        wb = openpyxl.load_workbook(uploaded_file, data_only=True)
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            max_r = min(ws.max_row or 0, 1000)
            max_c = min(ws.max_column or 0, 40)
            grid = []
            for r in range(1, max_r + 1):
                row_vals = []
                for c in range(1, max_c + 1):
                    cell = ws.cell(r, c)
                    val = cell.value
                    if isinstance(val, (int, float)) and '%' in (cell.number_format or ''):
                        row_vals.append(f"{round(float(val) * 100, 4):g}%")
                    else:
                        row_vals.append(_clean(val))
                grid.append(row_vals)
            for rng in ws.merged_cells.ranges:
                if rng.min_row > max_r or rng.min_col > max_c:
                    continue
                top_val = grid[rng.min_row - 1][rng.min_col - 1]
                if top_val:
                    for r in range(rng.min_row - 1, min(rng.max_row, max_r)):
                        for c in range(rng.min_col - 1, min(rng.max_col, max_c)):
                            if not grid[r][c]:
                                grid[r][c] = top_val
            yield sheet_name, grid


def _extract_top_metadata(grid, header_row_idx):
    """Extract Part No., Part Name / Description, and Control Plan No. above the table header."""
    part_number = ''
    part_name = ''
    control_plan_no = ''

    for r in range(min(header_row_idx, len(grid))):
        row = grid[r]
        for c, cell in enumerate(row):
            if not cell:
                continue
            low = cell.lower()
            # Handle inline "Label: Value" in the same cell
            if ':' in cell:
                label_part, val_part = cell.split(':', 1)
                val_part = val_part.strip()
                l_low = label_part.lower()
                if val_part:
                    if not part_number and ('part no' in l_low or 'part number' in l_low):
                        part_number = val_part.split('/')[0].strip()
                    elif not part_name and ('part name' in l_low or 'part/family' in l_low or 'description' in l_low):
                        part_name = val_part
                    elif not control_plan_no and ('control plan no' in l_low or 'document no' in l_low):
                        control_plan_no = val_part

            # Look for value in the next non-empty cell(s) to the right
            next_val = ''
            for nc in range(c + 1, min(c + 4, len(row))):
                if row[nc] and row[nc] != cell:
                    next_val = row[nc]
                    break
            if not next_val:
                continue

            if not part_number and ('part no' in low or 'part number' in low or 'part / process' not in low and 'part no.' in low):
                if 'part' in low and ('no' in low or 'number' in low):
                    part_number = next_val.split('/')[0].strip()
            elif not part_name and (low.startswith('description') or 'part/family description' in low or 'part name' in low):
                part_name = next_val
            elif not control_plan_no and ('control plan no' in low or 'document no' in low):
                control_plan_no = next_val

    return {
        'part_number': part_number,
        'part_name': part_name,
        'control_plan_no': control_plan_no,
    }


def _find_header_and_columns(grid):
    """
    Locate the multi-row Control Plan table header and map column indices.
    Returns (data_start_row_idx, col_map) or (None, None) if not a parameter sheet.
    """
    best_row = None
    for r in range(min(len(grid), 35)):
        joined = ' | '.join(_normalize_header_token(c) for c in grid[r] if c)
        has_spec = 'specification' in joined or 'tolerance' in joined
        has_op = 'process name' in joined or 'operation description' in joined or 'opn no' in joined or 'part process number' in joined
        has_char = 'characteristics' in joined or ('product' in joined and 'process' in joined)
        if has_spec or (has_op and has_char):
            best_row = r
            if has_spec:
                break

    if best_row is None:
        return None, None

    # Merge up to 3 stacked header rows (e.g., R10, R11, R12) to inspect each column's full header
    start_h = max(0, best_row - 1)
    # Check if row above best_row is part of the header (contains Characteristics / Methods / Opn No)
    if start_h < best_row:
        above_joined = ' | '.join(_normalize_header_token(c) for c in grid[start_h] if c)
        if not any(k in above_joined for k in ('characteristics', 'operation', 'machine', 'methods', 'part process')):
            start_h = best_row

    end_h = best_row
    for rr in range(best_row + 1, min(len(grid), best_row + 3)):
        non_empty = [_normalize_header_token(c) for c in grid[rr] if c]
        if not non_empty:
            continue
        # Stop immediately if this looks like a data row (e.g. starts with op/char number or contains digits)
        if any(tok.isdigit() for tok in non_empty[:5]):
            break
        if any(tok in ('size', 'freq', 'frequency', 'record', 'resp', 'no', 'product', 'process') for tok in non_empty):
            end_h = rr
        else:
            break

    max_cols = max((len(grid[r]) for r in range(start_h, end_h + 1)), default=0)
    col_map = {}

    for c in range(max_cols):
        # Inspect bottom-most header cell first, then combined stack
        stack = [grid[r][c] for r in range(start_h, end_h + 1) if c < len(grid[r]) and grid[r][c]]
        if not stack:
            continue
        leaf = _normalize_header_token(stack[-1])
        full = _normalize_header_token(' '.join(stack))

        if 'opn no' in full or 'part process number' in full or ('process' in full and 'number' in full and 'op_no' not in col_map):
            col_map.setdefault('op_no', c)
        elif 'operation description' in full or 'process name' in full:
            col_map.setdefault('op_name', c)
        elif 'machine' in full or 'jig' in full or 'device' in full:
            col_map.setdefault('machine', c)
        elif leaf == 'no' or leaf == 'sr no' or ('characteristics' in full and leaf == 'no'):
            col_map.setdefault('char_no', c)
        elif leaf == 'product':
            col_map.setdefault('product_char', c)
        elif leaf == 'process':
            col_map.setdefault('process_char', c)
        elif 'special char' in full or 'sp chara' in full or 'class' in leaf:
            col_map.setdefault('special_class', c)
        elif 'specification' in full or 'tolerance' in full:
            col_map.setdefault('spec', c)
        elif 'evaluation' in full or 'measurement' in full or 'technique' in full:
            col_map.setdefault('technique', c)
        elif 'sample' in full and 'freq' in leaf:
            col_map.setdefault('sample_freq', c)
        elif 'sample' in full and 'size' in leaf:
            col_map.setdefault('sample_size', c)
        elif 'control method' in full or leaf == 'record':
            col_map.setdefault('control_method', c)

    if 'spec' not in col_map or ('product_char' not in col_map and 'process_char' not in col_map):
        return None, None

    return end_h + 1, col_map


def parse_specification(raw_spec, param_name=''):
    """
    Parse engineering specification text into exact Decimal tolerances and limits.
    Returns dict: measurement_type, unit, nominal_value, upper_tolerance, lower_tolerance, upper_limit, lower_limit, parse_note.
    """
    raw = _clean(raw_spec)
    pname_low = _clean(param_name).lower()

    def _visual(note=''):
        return {
            'measurement_type': 'visual',
            'unit': '',
            'nominal_value': '1.0000',
            'upper_tolerance': '0.0000',
            'lower_tolerance': '0.0000',
            'upper_limit': '1.0000',
            'lower_limit': '0.0000',
            'parse_note': note,
        }

    if not raw or raw in ('-', '--', 'N/A', 'NA'):
        return _visual('No numeric spec; set as Visual')

    # Unit detection
    unit = ''
    if re.search(r'kg\s*/\s*cm', raw, re.I):
        unit = 'kg/cm2'
    elif re.search(r'\bbhn\b', raw, re.I):
        unit = 'BHN'
    elif re.search(r'\bhrc\b', raw, re.I):
        unit = 'HRC'
    elif re.search(r'\bra\b', raw, re.I) or 'µm' in raw or 'um' in raw.lower():
        unit = 'µm'
    elif '°' in raw or re.search(r'\bdeg\b', raw, re.I):
        unit = 'deg'
    elif '%' in raw:
        unit = '%'
    elif 'ph' in pname_low:
        unit = 'pH'
    elif 'coolant' in pname_low or 'concentration' in pname_low:
        unit = '%'
    elif 'mm' in raw.lower() or 'ø' in raw.lower() or '±' in raw:
        unit = 'mm'

    # Strip leading diameter / GD&T symbols for numeric matching
    cleaned = raw.replace('Ø', '').replace('ø', '').replace('+/-', '±').replace('+ / -', '±')

    # 1. Surface roughness: Ra 3.2, Ra 25
    m_ra = re.search(r'\bra\s*([0-9]+(?:\.[0-9]+)?)\b', cleaned, re.I)
    if m_ra:
        nom = _to_decimal(m_ra.group(1))
        if nom is not None:
            return {
                'measurement_type': 'surface',
                'unit': 'µm',
                'nominal_value': str(nom),
                'upper_tolerance': '0.0000',
                'lower_tolerance': '0.0000',
                'upper_limit': str(nom),
                'lower_limit': '0.0000',
                'parse_note': '',
            }

    # 2. Thread / Chamfer / Visual patterns (e.g., M18x1.5, 1.5x30°, NO BLOW HOLES, AS PER DRAWING)
    if re.search(r'\bm\d+\s*[x×]\s*\d+', cleaned, re.I) or re.search(r'\b(no |free from|as per|visually|verify|manual|done)\b', cleaned, re.I):
        return _visual()

    # 3. Symmetric ± : e.g. 50.0±0.8, 14.75 ± 0.2
    m_pm = re.search(r'([0-9]+(?:\.[0-9]+)?)\s*±\s*([0-9]+(?:\.[0-9]+)?)', cleaned)
    if m_pm:
        nom = _to_decimal(m_pm.group(1))
        tol = _to_decimal(m_pm.group(2))
        if nom is not None and tol is not None:
            return {
                'measurement_type': 'dimensional',
                'unit': unit or 'mm',
                'nominal_value': str(nom),
                'upper_tolerance': str(tol),
                'lower_tolerance': str(-tol),
                'upper_limit': str(nom + tol),
                'lower_limit': str(nom - tol),
                'parse_note': '',
            }

    # 4. Asymmetric +a / -b : e.g. 50.0 +0.05 / -0.02
    m_asym = re.search(r'([0-9]+(?:\.[0-9]+)?)\s*\+\s*([0-9]+(?:\.[0-9]+)?)\s*/\s*-\s*([0-9]+(?:\.[0-9]+)?)', cleaned)
    if m_asym:
        nom = _to_decimal(m_asym.group(1))
        up = _to_decimal(m_asym.group(2))
        dn = _to_decimal(m_asym.group(3))
        if nom is not None and up is not None and dn is not None:
            return {
                'measurement_type': 'dimensional',
                'unit': unit or 'mm',
                'nominal_value': str(nom),
                'upper_tolerance': str(up),
                'lower_tolerance': str(-dn),
                'upper_limit': str(nom + up),
                'lower_limit': str(nom - dn),
                'parse_note': '',
            }

    # 5. Unilateral + : e.g. 120.0+0.035, 41.5 + 0.5
    m_plus = re.search(r'([0-9]+(?:\.[0-9]+)?)\s*\+\s*([0-9]+(?:\.[0-9]+)?)', cleaned)
    if m_plus:
        nom = _to_decimal(m_plus.group(1))
        up = _to_decimal(m_plus.group(2))
        if nom is not None and up is not None:
            return {
                'measurement_type': 'dimensional',
                'unit': unit or 'mm',
                'nominal_value': str(nom),
                'upper_tolerance': str(up),
                'lower_tolerance': '0.0000',
                'upper_limit': str(nom + up),
                'lower_limit': str(nom),
                'parse_note': '',
            }

    # 6. Slash range : e.g. 10.795/10.540 or 158.768 / 158.794
    m_slash = re.search(r'([0-9]+(?:\.[0-9]+)?)\s*/\s*([0-9]+(?:\.[0-9]+)?)', cleaned)
    if m_slash:
        a = _to_decimal(m_slash.group(1))
        b = _to_decimal(m_slash.group(2))
        if a is not None and b is not None:
            lo, hi = min(a, b), max(a, b)
            nom = ((lo + hi) / Decimal('2')).quantize(Decimal('0.0001'))
            return {
                'measurement_type': 'dimensional',
                'unit': unit or 'mm',
                'nominal_value': str(nom),
                'upper_tolerance': str(hi - nom),
                'lower_tolerance': str(lo - nom),
                'upper_limit': str(hi),
                'lower_limit': str(lo),
                'parse_note': '',
            }

    # 7. Range with TO or hyphen (where second number is larger, e.g. 170-230 BHN, 8.5 TO 9.2)
    m_range = re.search(r'([0-9]+(?:\.[0-9]+)?)\s*(?:-|TO|to)\s*([0-9]+(?:\.[0-9]+)?)', cleaned)
    if m_range:
        a = _to_decimal(m_range.group(1))
        b = _to_decimal(m_range.group(2))
        if a is not None and b is not None:
            if b > a:
                nom = ((a + b) / Decimal('2')).quantize(Decimal('0.0001'))
                return {
                    'measurement_type': 'dimensional',
                    'unit': unit or 'mm',
                    'nominal_value': str(nom),
                    'upper_tolerance': str(b - nom),
                    'lower_tolerance': str(a - nom),
                    'upper_limit': str(b),
                    'lower_limit': str(a),
                    'parse_note': '',
                }
            else:
                # Unilateral minus tolerance: e.g. 20.0 - 0.5
                return {
                    'measurement_type': 'dimensional',
                    'unit': unit or 'mm',
                    'nominal_value': str(a),
                    'upper_tolerance': '0.0000',
                    'lower_tolerance': str(-b),
                    'upper_limit': str(a),
                    'lower_limit': str(a - b),
                    'parse_note': '',
                }

    # 8. Explicit Min / Max limit: e.g. "Dia 165.0 Min", "0.01 mm" for runout/flatness/parallelism
    m_single = re.search(r'([0-9]+(?:\.[0-9]+)?)', cleaned)
    if m_single and ('min' in cleaned.lower() or 'max' in cleaned.lower() or any(
        k in pname_low for k in ('run out', 'runout', 'flatness', 'parallel', 'perpendic', 'concentric', 'cylindric', 'symmetric')
    )):
        val = _to_decimal(m_single.group(1))
        if val is not None:
            is_min = 'min' in cleaned.lower()
            return {
                'measurement_type': 'min_limit' if is_min else 'max_limit',
                'unit': unit or 'mm',
                'nominal_value': str(val),
                'upper_tolerance': '0.0000',
                'lower_tolerance': '0.0000',
                'upper_limit': '99999.0000' if is_min else str(val),
                'lower_limit': str(val) if is_min else '0.0000',
                'parse_note': '',
            }

    return _visual('Could not auto-parse numeric limits; review if dimensional')


def _is_operator_sample(sample_size):
    """
    Return True when sample frequency is allocated to Operators:
      - 100%
      - 1 NO. PER 10 JOB (including 1 / 10)
      - 1 NO. PER 5 JOB (including 1 / 5)
    All other frequencies belong to Inspectors.
    """
    text = re.sub(r'\s+', ' ', str(sample_size or '').strip().upper())
    if not text:
        return False
    if re.search(r'\b100\s*%', text):
        return True
    if re.search(r'\b1\s*NO\.?\s*PER\s*(?:5|10)\s*JOBS?\b', text):
        return True
    if re.match(r'^1\s*/\s*(?:5|10)\b', text):
        return True
    return False


_NOTE_PREFIX_RE = re.compile(
    r'^(?:notes?\b(?:\s*[:\-])?|legend\b|abbreviations?\b|i\.?\s*p\.?\s*i\.?\s*r\.?\s*[:\-]|p\.?\s*d\.?\s*i\.?\s*r\.?\s*[:\-]|remarks?\s*[:\-])',
    re.I,
)


def _is_note_or_banner_row(op_name_cell, param_name, raw_spec, char_no):
    """Detect horizontally-merged note, legend, abbreviation, or report-legend rows."""
    p_low = _clean(param_name).lower()
    s_low = _clean(raw_spec).lower()
    o_low = _clean(op_name_cell).lower()
    c_low = _clean(char_no).lower()

    if not p_low:
        return False
    # Horizontally merged across parameter + specification (or operation/char_no/spec)
    if s_low and p_low == s_low:
        return True
    if o_low and p_low == o_low:
        return True
    if o_low and s_low and o_low == s_low:
        return True
    if c_low and p_low == c_low:
        return True
    # Explicit NOTE / LEGEND / I.P.I.R / P.D.I.R banner prefixes
    if _NOTE_PREFIX_RE.match(p_low):
        return True
    if not c_low and s_low and _NOTE_PREFIX_RE.match(s_low):
        return True
    return False


def _is_non_machine_operation(op_name, machine_raw):
    """Return True for non-machining stages (Final Inspection, Oiling, Packing, Dispatch, Incoming)."""
    combined = f"{_clean(op_name)} {_clean(machine_raw)}".lower()
    return any(
        kw in combined
        for kw in ('final inspection', 'oiling', 'packing', 'dispatch', 'incoming', 'manual', 'inspection table')
    )


def _match_machine(machine_text, machines):
    """Fuzzy-match extracted machine text against Machine records from the database."""
    text = _clean(machine_text).lower()
    if not text or not machines:
        return None
    for m in machines:
        if m['machine_code'].lower() in text or m['machine_name'].lower() in text:
            return m['id']
    # Keyword fallback (VMC, HMC, CNC, BROACH, LATHE, etc.)
    tokens = [t for t in re.split(r'[^a-z0-9]+', text) if len(t) >= 3 and t not in ('machine', 'fixture', 'table', 'manual', 'all')]
    for t in tokens:
        for m in machines:
            if t in m['machine_name'].lower() or t in m['machine_code'].lower():
                return m['id']
    return None


def parse_control_plan_workbook(uploaded_file, filename='', machines=None):
    """
    Parse an uploaded Control Plan Excel file into structured preview rows.
    Returns dict: { part_number, part_name, control_plan_no, sheets_parsed, warnings, rows }.
    """
    machines = machines or []
    rows = []
    warnings = []
    sheets_parsed = []
    detected_part_number = ''
    detected_part_name = ''
    detected_cp_no = ''

    for sheet_name, grid in _iter_sheets_from_file(uploaded_file, filename):
        sname_low = sheet_name.lower().strip()
        if any(h in sname_low for h in _NON_PARAM_SHEET_HINTS):
            continue

        data_start, col_map = _find_header_and_columns(grid)
        if data_start is None:
            continue

        sheets_parsed.append(sheet_name)
        meta = _extract_top_metadata(grid, data_start)
        if not detected_part_number and meta['part_number']:
            detected_part_number = meta['part_number']
        if not detected_part_name and meta['part_name']:
            detected_part_name = meta['part_name']
        if not detected_cp_no and meta['control_plan_no']:
            detected_cp_no = meta['control_plan_no']

        cur_op_no = sheet_name if sheet_name.strip().isdigit() else ''
        cur_op_name = ''
        cur_machine_raw = ''
        cur_machine_id = None
        seq_counter = 0

        for r_idx in range(data_start, len(grid)):
            row = grid[r_idx]
            if not any(row):
                continue

            joined_row = ' '.join(c for c in row if c).lower()
            if any(k in joined_row for k in ('prepared by', 'approved by', 'reviewed by', 'legend')):
                break

            def _get(key):
                idx = col_map.get(key)
                return row[idx] if idx is not None and idx < len(row) else ''

            op_no_cell = _get('op_no')
            op_name_cell = _get('op_name')
            machine_cell = _get('machine')
            prod_char = _get('product_char')
            proc_char = _get('process_char')
            param_name = prod_char or proc_char
            raw_spec = _get('spec')
            char_no = _get('char_no')

            if _is_note_or_banner_row(op_name_cell, param_name, raw_spec, char_no):
                continue

            if op_no_cell and len(op_no_cell) <= 15:
                cur_op_no = op_no_cell
            if op_name_cell:
                cur_op_name = op_name_cell
            if machine_cell and not machine_cell.upper().startswith('FIX'):
                cur_machine_raw = machine_cell
                cur_machine_id = _match_machine(machine_cell, machines)

            # Skip footer/continuation lines with no parameter name and no spec
            if not param_name or (not raw_spec and not char_no):
                continue

            seq_counter += 1
            spec_parsed = parse_specification(raw_spec, param_name)
            special_class = _get('special_class')
            is_critical = any(tag in special_class.upper() for tag in ('CC', 'SC', 'KC', 'MC', 'CRITICAL'))

            s_size = _get('sample_size')
            s_freq = _get('sample_freq')
            if s_size and s_freq and s_size.lower() != s_freq.lower():
                sample_size = f"{s_size} / {s_freq}"[:100]
            else:
                sample_size = (s_size or s_freq)[:100]

            is_non_machine = _is_non_machine_operation(cur_op_name, cur_machine_raw)
            rows.append({
                'sheet_name': sheet_name,
                'row_number': r_idx + 1,
                'part_number': meta['part_number'] or detected_part_number,
                'part_name': meta['part_name'] or detected_part_name,
                'operation_number': cur_op_no,
                'operation_name': cur_op_name,
                'machine_raw': cur_machine_raw,
                'machine_id': None if is_non_machine else cur_machine_id,
                'no_machine_pdi': is_non_machine,
                'sequence_order': seq_counter,
                'parameter_name': param_name[:150],
                'raw_spec': raw_spec,
                'measurement_type': spec_parsed['measurement_type'],
                'unit': spec_parsed['unit'],
                'nominal_value': spec_parsed['nominal_value'],
                'upper_tolerance': spec_parsed['upper_tolerance'],
                'lower_tolerance': spec_parsed['lower_tolerance'],
                'upper_limit': spec_parsed['upper_limit'],
                'lower_limit': spec_parsed['lower_limit'],
                'is_critical': is_critical,
                'measurement_technique': _get('technique')[:100],
                'sample_size': sample_size,
                'send_to_operator': _is_operator_sample(sample_size),
                'control_method': _get('control_method')[:100],
                'parse_note': spec_parsed['parse_note'],
            })

    if not sheets_parsed:
        warnings.append(
            'No parameter-level Control Plan sheets were found in this workbook (document index/PFD/ECN sheets are skipped).'
        )

    return {
        'part_number': detected_part_number,
        'part_name': detected_part_name,
        'control_plan_no': detected_cp_no,
        'sheets_parsed': sheets_parsed,
        'warnings': warnings,
        'rows': rows,
        'total_count': len(rows),
    }
