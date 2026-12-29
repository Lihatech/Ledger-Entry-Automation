import { useState, useRef } from 'react';
import { X, Plus, Trash2, ClipboardPaste, Save, AlertCircle } from 'lucide-react';
import { bulkCreateParameters } from '../../api/parts';

const createEmptyRow = (idx) => ({
  _key: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${idx}`,
  parameter_code: '',
  parameter_name: '',
  unit: 'mm',
  nominal_value: '',
  upper_tolerance: '0.05',
  lower_tolerance: '-0.05',
  measurement_type: 'dimensional',
  measurement_technique: 'Vernier',
  sample_size: '5 Nos / Shift',
  is_critical: false,
  send_to_operator: false,
});

const HEADER_KEYWORDS = ['code', 'parameter', 'name', 'nominal', 'unit', 'tolerance', 'sr'];

function parsePastedText(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return [];

  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const delimiter = lines[i].includes('\t') ? '\t' : ',';
    const cols = lines[i].split(delimiter).map((c) => c.trim());
    if (i === 0 && cols.some((c) => HEADER_KEYWORDS.includes(c.toLowerCase()))) {
      continue;
    }

    // Support both:
    // A) [Name, Unit, Nominal, +Tol, -Tol, Instrument, Sample] (7+ cols)
    // B) [Code, Name, Unit, Nominal, +Tol, -Tol, Instrument, Sample] (if col0 looks like P1/D1 or >= 8 cols)
    // C) [Name, Nominal, +Tol, -Tol] (4 cols)
    let code = '';
    let name = '';
    let unit = 'mm';
    let nom = '0';
    let uTol = '0';
    let lTol = '0';
    let tech = '';
    let sample = '';

    if (cols.length >= 8 || (/^[A-Za-z]{1,4}\d+$/.test(cols[0]) && cols.length >= 3)) {
      code = cols[0] || '';
      name = cols[1] || '';
      unit = cols[2] || 'mm';
      nom = cols[3] ?? '0';
      uTol = cols[4] ?? '0';
      lTol = cols[5] ?? '0';
      tech = cols[6] || '';
      sample = cols[7] || '';
    } else if (cols.length >= 5) {
      name = cols[0] || '';
      unit = Number.isNaN(Number(cols[1])) ? (cols[1] || 'mm') : 'mm';
      const numStart = Number.isNaN(Number(cols[1])) ? 2 : 1;
      nom = cols[numStart] ?? '0';
      uTol = cols[numStart + 1] ?? '0';
      lTol = cols[numStart + 2] ?? '0';
      tech = cols[numStart + 3] || '';
      sample = cols[numStart + 4] || '';
    } else {
      name = cols[0] || '';
      nom = cols[1] ?? '0';
      uTol = cols[2] ?? '0';
      lTol = cols[3] ?? '0';
    }

    if (!name) continue;
    rows.push({
      ...createEmptyRow(i),
      parameter_code: code,
      parameter_name: name,
      unit,
      nominal_value: String(nom),
      upper_tolerance: String(uTol),
      lower_tolerance: String(lTol),
      measurement_technique: tech || 'Vernier',
      sample_size: sample || '5 Nos / Shift',
    });
  }
  return rows;
}

export default function BulkParameterGridModal({ template, existingCount = 0, onClose, onSaved }) {
  const [rows, setRows] = useState(() => [
    createEmptyRow(1),
    createEmptyRow(2),
    createEmptyRow(3),
    createEmptyRow(4),
    createEmptyRow(5),
  ]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pasteHint, setPasteHint] = useState('');
  const tableRef = useRef(null);

  const updateCell = (idx, field, value) => {
    setRows((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: value };
      return next;
    });
  };

  const addRow = () => {
    setRows((prev) => [...prev, createEmptyRow(prev.length + 1)]);
  };

  const removeRow = (idx) => {
    setRows((prev) => (prev.length <= 1 ? [createEmptyRow(1)] : prev.filter((_, i) => i !== idx)));
  };

  const applyPastedText = (text, targetIdx = null) => {
    const parsed = parsePastedText(text);
    if (!parsed.length) {
      setError('Could not detect any parameter rows in clipboard text.');
      return;
    }
    setError('');
    setPasteHint(`Pasted ${parsed.length} row(s)`);
    setTimeout(() => setPasteHint(''), 3000);

    setRows((prev) => {
      const nonEmpty = prev.filter((r) => r.parameter_name.trim() !== '');
      if (targetIdx === null || nonEmpty.length === 0) {
        return [...nonEmpty, ...parsed];
      }
      const next = [...prev];
      next.splice(targetIdx, 1, ...parsed);
      return next;
    });
  };

  const handleTablePaste = (e, rowIdx) => {
    const text = e.clipboardData?.getData('text/plain') || '';
    if (!text.includes('\t') && !text.includes('\n')) return;
    e.preventDefault();
    applyPastedText(text, rowIdx);
  };

  const handleClipboardButton = async () => {
    try {
      const text = await navigator.clipboard.readText();
      applyPastedText(text, null);
    } catch {
      setError('Clipboard read blocked by browser. Click any cell and press Ctrl+V instead.');
    }
  };

  const handleKeyDown = (e, rowIdx) => {
    if (e.key === 'Enter' && !e.shiftKey && rowIdx === rows.length - 1) {
      e.preventDefault();
      addRow();
    }
  };

  const validRows = rows.filter((r) => r.parameter_name.trim() !== '');

  const handleSaveAll = async () => {
    if (!validRows.length) {
      setError('Enter or paste at least one parameter name before saving.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const payload = validRows.map((r, i) => ({
        parameter_code: r.parameter_code.trim() || `P${existingCount + i + 1}`,
        parameter_name: r.parameter_name.trim(),
        unit: r.unit.trim() || 'mm',
        nominal_value: r.nominal_value === '' ? '0' : String(Number(r.nominal_value) || 0),
        upper_tolerance: r.upper_tolerance === '' ? '0' : String(Number(r.upper_tolerance) || 0),
        lower_tolerance: r.lower_tolerance === '' ? '0' : String(Number(r.lower_tolerance) || 0),
        measurement_type: r.measurement_type || 'dimensional',
        measurement_technique: r.measurement_technique.trim(),
        sample_size: r.sample_size.trim(),
        is_critical: Boolean(r.is_critical),
        send_to_operator: Boolean(r.send_to_operator),
      }));
      const res = await bulkCreateParameters(template.id, payload);
      if (onSaved) await onSaved(res.data);
      onClose();
    } catch (err) {
      const detail = err?.response?.data?.error || err?.response?.data?.[0] || err?.message || 'Bulk save failed.';
      setError(typeof detail === 'string' ? detail : JSON.stringify(detail));
    } finally {
      setSaving(false);
    }
  };

  const cellStyle = {
    width: '100%',
    padding: '6px 8px',
    border: '1px solid #E2E8F0',
    borderRadius: 4,
    fontSize: 12.5,
    background: '#FFFFFF',
    color: '#0F172A',
  };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1200, padding: 16,
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: '#FFFFFF', borderRadius: 12, width: '100%', maxWidth: 1180,
          maxHeight: '90vh', display: 'flex', flexDirection: 'column',
          boxShadow: '0 20px 50px rgba(15,23,42,0.25)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{
          padding: '14px 20px', borderBottom: '1px solid #E2E8F0',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0F172A' }}>
              Inline Bulk Parameter Grid — {template?.name || 'Template'} ({template?.inspection_type?.toUpperCase()})
            </h3>
            <p style={{ margin: '3px 0 0', fontSize: 12, color: '#64748B' }}>
              Type directly with Tab/Enter, or copy rows from Excel/Sheets/PDF and press <b>Ctrl+V</b> in any cell.
            </p>
          </div>
          <button type="button" onClick={onClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748B' }}>
            <X size={20} />
          </button>
        </div>

        <div style={{
          padding: '10px 20px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0',
          display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap',
        }}>
          <button
            type="button"
            onClick={handleClipboardButton}
            style={{
              padding: '6px 12px', borderRadius: 6, border: '1px solid #CBD5E1',
              background: '#FFFFFF', color: '#0F172A', fontSize: 12.5, fontWeight: 600,
              cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
            }}
          >
            <ClipboardPaste size={14} /> Paste from Clipboard
          </button>
          <button
            type="button"
            onClick={addRow}
            style={{
              padding: '6px 12px', borderRadius: 6, border: '1px solid #CBD5E1',
              background: '#FFFFFF', color: '#0F172A', fontSize: 12.5, fontWeight: 600,
              cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
            }}
          >
            <Plus size={14} /> Add Row
          </button>
          {pasteHint && (
            <span style={{ fontSize: 12, fontWeight: 600, color: '#059669' }}>{pasteHint}</span>
          )}
          <span style={{ marginLeft: 'auto', fontSize: 12, color: '#475569', fontWeight: 600 }}>
            Ready to save: {validRows.length} parameter(s)
          </span>
        </div>

        {error && (
          <div style={{
            margin: '10px 20px 0', padding: '8px 12px', borderRadius: 6,
            background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C',
            fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <AlertCircle size={15} /> {error}
          </div>
        )}

        <div ref={tableRef} style={{ flex: 1, overflow: 'auto', padding: '12px 20px' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 960 }}>
            <thead>
              <tr style={{ background: '#F1F5F9', textAlign: 'left', fontSize: 11.5, color: '#475569' }}>
                <th style={{ padding: '8px 6px', width: 70 }}>Code</th>
                <th style={{ padding: '8px 6px', width: 200 }}>Parameter Name *</th>
                <th style={{ padding: '8px 6px', width: 65 }}>Unit</th>
                <th style={{ padding: '8px 6px', width: 85 }}>Nominal</th>
                <th style={{ padding: '8px 6px', width: 80 }}>+Tol</th>
                <th style={{ padding: '8px 6px', width: 80 }}>-Tol</th>
                <th style={{ padding: '8px 6px', width: 120 }}>Limits</th>
                <th style={{ padding: '8px 6px', width: 110 }}>Type</th>
                <th style={{ padding: '8px 6px', width: 120 }}>Instrument</th>
                <th style={{ padding: '8px 6px', width: 110 }}>Sample</th>
                <th style={{ padding: '8px 6px', width: 55, textAlign: 'center' }}>Crit</th>
                <th style={{ padding: '8px 6px', width: 55, textAlign: 'center' }}>Op</th>
                <th style={{ padding: '8px 6px', width: 38 }}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => {
                const nom = Number(row.nominal_value || 0);
                const u = Number(row.upper_tolerance || 0);
                const l = Number(row.lower_tolerance || 0);
                const minL = (nom + l).toFixed(3);
                const maxL = (nom + u).toFixed(3);
                return (
                  <tr key={row._key} style={{ borderBottom: '1px solid #F1F5F9' }}>
                    <td style={{ padding: 4 }}>
                      <input
                        style={cellStyle}
                        placeholder={`P${existingCount + idx + 1}`}
                        value={row.parameter_code}
                        onChange={(e) => updateCell(idx, 'parameter_code', e.target.value)}
                        onPaste={(e) => handleTablePaste(e, idx)}
                        onKeyDown={(e) => handleKeyDown(e, idx)}
                      />
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        style={cellStyle}
                        placeholder="e.g. Bore Diameter"
                        value={row.parameter_name}
                        onChange={(e) => updateCell(idx, 'parameter_name', e.target.value)}
                        onPaste={(e) => handleTablePaste(e, idx)}
                        onKeyDown={(e) => handleKeyDown(e, idx)}
                      />
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        style={cellStyle}
                        value={row.unit}
                        onChange={(e) => updateCell(idx, 'unit', e.target.value)}
                        onPaste={(e) => handleTablePaste(e, idx)}
                        onKeyDown={(e) => handleKeyDown(e, idx)}
                      />
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        type="number"
                        step="any"
                        style={cellStyle}
                        placeholder="0"
                        value={row.nominal_value}
                        onChange={(e) => updateCell(idx, 'nominal_value', e.target.value)}
                        onPaste={(e) => handleTablePaste(e, idx)}
                        onKeyDown={(e) => handleKeyDown(e, idx)}
                      />
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        type="number"
                        step="any"
                        style={cellStyle}
                        value={row.upper_tolerance}
                        onChange={(e) => updateCell(idx, 'upper_tolerance', e.target.value)}
                        onPaste={(e) => handleTablePaste(e, idx)}
                        onKeyDown={(e) => handleKeyDown(e, idx)}
                      />
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        type="number"
                        step="any"
                        style={cellStyle}
                        value={row.lower_tolerance}
                        onChange={(e) => updateCell(idx, 'lower_tolerance', e.target.value)}
                        onPaste={(e) => handleTablePaste(e, idx)}
                        onKeyDown={(e) => handleKeyDown(e, idx)}
                      />
                    </td>
                    <td style={{ padding: '4px 6px', fontSize: 11.5, color: '#475569', fontFamily: 'monospace' }}>
                      {row.measurement_type === 'visual' ? 'OK / Not OK' : `${minL} .. ${maxL}`}
                    </td>
                    <td style={{ padding: 4 }}>
                      <select
                        style={cellStyle}
                        value={row.measurement_type}
                        onChange={(e) => updateCell(idx, 'measurement_type', e.target.value)}
                      >
                        <option value="dimensional">Dimensional</option>
                        <option value="visual">Visual</option>
                        <option value="min_limit">Min Limit</option>
                        <option value="max_limit">Max Limit</option>
                        <option value="surface">Surface</option>
                        <option value="weight">Weight</option>
                      </select>
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        style={cellStyle}
                        value={row.measurement_technique}
                        onChange={(e) => updateCell(idx, 'measurement_technique', e.target.value)}
                        onPaste={(e) => handleTablePaste(e, idx)}
                        onKeyDown={(e) => handleKeyDown(e, idx)}
                      />
                    </td>
                    <td style={{ padding: 4 }}>
                      <input
                        style={cellStyle}
                        value={row.sample_size}
                        onChange={(e) => updateCell(idx, 'sample_size', e.target.value)}
                        onPaste={(e) => handleTablePaste(e, idx)}
                        onKeyDown={(e) => handleKeyDown(e, idx)}
                      />
                    </td>
                    <td style={{ padding: 4, textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={row.is_critical}
                        onChange={(e) => updateCell(idx, 'is_critical', e.target.checked)}
                      />
                    </td>
                    <td style={{ padding: 4, textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={row.send_to_operator}
                        onChange={(e) => updateCell(idx, 'send_to_operator', e.target.checked)}
                      />
                    </td>
                    <td style={{ padding: 4, textAlign: 'center' }}>
                      <button
                        type="button"
                        onClick={() => removeRow(idx)}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#94A3B8' }}
                        title="Remove row"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div style={{
          padding: '12px 20px', borderTop: '1px solid #E2E8F0',
          display: 'flex', justifyContent: 'flex-end', gap: 10,
        }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 16px', borderRadius: 6, border: '1px solid #CBD5E1',
              background: '#FFFFFF', color: '#334155', fontWeight: 600, cursor: 'pointer',
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || validRows.length === 0}
            onClick={handleSaveAll}
            style={{
              padding: '8px 18px', borderRadius: 6, border: 'none',
              background: saving || validRows.length === 0 ? '#94A3B8' : '#0F172A',
              color: '#FFFFFF', fontWeight: 600, cursor: saving ? 'wait' : 'pointer',
              display: 'flex', alignItems: 'center', gap: 6,
            }}
          >
            <Save size={14} />
            {saving ? 'Saving...' : `Save All (${validRows.length}) Parameters`}
          </button>
        </div>
      </div>
    </div>
  );
}
