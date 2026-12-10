import { useState } from 'react';
import { Printer, X } from 'lucide-react';

const cellInputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  border: 'none',
  borderBottom: '1px dashed #CBD5E1',
  background: 'transparent',
  padding: '2px 4px',
  fontSize: 12,
  color: '#0F172A',
  outline: 'none',
  fontFamily: 'inherit',
};

const bannerStyle = {
  background: '#166534',
  color: '#FFFFFF',
  fontWeight: 700,
  textAlign: 'center',
  fontSize: 13,
  letterSpacing: '0.5px',
  padding: '6px 8px',
  border: '1px solid #334155',
};

const subheadStyle = {
  background: '#DCFCE7',
  color: '#14532D',
  fontWeight: 700,
  fontSize: 11.5,
  padding: '5px 8px',
  border: '1px solid #334155',
};

const labelCellStyle = {
  background: '#F8FAFC',
  fontWeight: 700,
  fontSize: 11.5,
  color: '#1E293B',
  padding: '5px 8px',
  border: '1px solid #334155',
  whiteSpace: 'nowrap',
};

const valueCellStyle = {
  padding: '4px 7px',
  border: '1px solid #334155',
  background: '#FFFFFF',
};

export default function OutwardChallanModal({ receipt, dispatchEvent, onClose }) {
  const dispatchDate = dispatchEvent?.created_at
    ? new Date(dispatchEvent.created_at).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const qtyStr = String(dispatchEvent?.quantity || receipt?.dispatched_quantity || '');

  const [form, setForm] = useState({
    issued_by_name: receipt?.factory_name || 'SUNIL INDUSTRIES',
    issued_by_address: 'F-2 MIDC Gokul Shirgaon, Kolhapur',
    issued_by_gstin: '',
    issued_by_contact: '',
    challan_no: `OUT-${receipt?.challan_number || ''}`,
    challan_date: dispatchDate,
    reference_no: receipt?.challan_number || '',
    place_of_supply: '',
    consignee_name: receipt?.company_name || '',
    consignee_address: '',
    consignee_gstin: '',
    consignee_contact: '',
    transport_mode: 'Road',
    vehicle_no: receipt?.vehicle_number || '',
    eway_bill_no: '',
    destination: '',
    description: receipt?.part_name || '',
    hsn: '',
    qty: qtyStr,
    unit: 'NOS',
    item_remarks: '',
    reason_for_movement: 'Outward Dispatch after Job Work',
    related_po_no: '',
    special_instructions: '',
    no_of_packages: '',
    approx_value: '',
    declaration_remarks: '',
    prepared_by: dispatchEvent?.dispatched_by || '',
  });

  const setField = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handlePrint = () => {
    const win = window.open('', '_blank', 'width=960,height=820');
    if (!win) return;
    const esc = (s) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Outward Delivery Challan - ${esc(form.challan_no)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0F172A; margin: 0; padding: 12px; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; margin-top: -1px; }
    td, th { border: 1px solid #334155; padding: 5px 7px; vertical-align: middle; }
    .banner { background: #166534; color: #fff; font-weight: 700; text-align: center; font-size: 13px; letter-spacing: 0.5px; padding: 6px; }
    .subhead { background: #DCFCE7; color: #14532D; font-weight: 700; font-size: 11px; }
    .label { font-weight: 700; width: 22%; background: #F8FAFC; }
    .center { text-align: center; }
    .sig-box { height: 58px; vertical-align: bottom; text-align: center; font-weight: 700; }
    .footer-note { background: #F7FBF8; text-align: center; font-size: 10px; color: #334155; padding: 6px; }
    @media print {
      body { padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <table>
    <tr>
      <td colspan="4" class="banner" style="font-size:15px; padding:8px;">DELIVERY CHALLAN</td>
    </tr>
    <tr>
      <td colspan="2" class="subhead" style="width:62%;">ISSUED BY</td>
      <td colspan="2" class="subhead" style="width:38%;">CHALLAN DETAILS</td>
    </tr>
    <tr>
      <td class="label">Business / Company Name:</td>
      <td>${esc(form.issued_by_name)}</td>
      <td class="label">Challan No.:</td>
      <td><strong>${esc(form.challan_no)}</strong></td>
    </tr>
    <tr>
      <td class="label">Address:</td>
      <td>${esc(form.issued_by_address)}</td>
      <td class="label">Date:</td>
      <td>${esc(form.challan_date)}</td>
    </tr>
    <tr>
      <td class="label">GSTIN:</td>
      <td>${esc(form.issued_by_gstin)}</td>
      <td class="label">Reference No.:</td>
      <td>${esc(form.reference_no)}</td>
    </tr>
    <tr>
      <td class="label">Contact / Email:</td>
      <td>${esc(form.issued_by_contact)}</td>
      <td class="label">Place of Supply:</td>
      <td>${esc(form.place_of_supply)}</td>
    </tr>
  </table>

  <table>
    <tr>
      <td colspan="2" class="subhead" style="width:50%;">DELIVER TO / CONSIGNEE</td>
      <td colspan="2" class="subhead" style="width:50%;">DISPATCH DETAILS</td>
    </tr>
    <tr>
      <td class="label">Name:</td>
      <td><strong>${esc(form.consignee_name)}</strong></td>
      <td class="label">Transport Mode:</td>
      <td>${esc(form.transport_mode)}</td>
    </tr>
    <tr>
      <td class="label">Address:</td>
      <td>${esc(form.consignee_address)}</td>
      <td class="label">Vehicle No.:</td>
      <td>${esc(form.vehicle_no)}</td>
    </tr>
    <tr>
      <td class="label">GSTIN / State:</td>
      <td>${esc(form.consignee_gstin)}</td>
      <td class="label">E-Way Bill No.:</td>
      <td>${esc(form.eway_bill_no)}</td>
    </tr>
    <tr>
      <td class="label">Contact No.:</td>
      <td>${esc(form.consignee_contact)}</td>
      <td class="label">Destination:</td>
      <td>${esc(form.destination)}</td>
    </tr>
  </table>

  <table>
    <tr>
      <td colspan="6" class="banner">GOODS / MATERIAL DETAILS</td>
    </tr>
    <tr class="subhead">
      <th style="width:8%;">S.No.</th>
      <th style="width:38%;">Description of Goods / Material</th>
      <th style="width:14%;">HSN</th>
      <th style="width:12%;">Qty</th>
      <th style="width:10%;">Unit</th>
      <th style="width:18%;">Remarks</th>
    </tr>
    <tr>
      <td class="center" style="height:90px;">1</td>
      <td><strong>${esc(form.description)}</strong></td>
      <td class="center">${esc(form.hsn)}</td>
      <td class="center"><strong>${esc(form.qty)}</strong></td>
      <td class="center">${esc(form.unit)}</td>
      <td>${esc(form.item_remarks)}</td>
    </tr>
  </table>

  <table>
    <tr>
      <td colspan="2" class="subhead" style="width:62%;">MOVEMENT DETAILS</td>
      <td colspan="2" class="subhead" style="width:38%;">SUMMARY</td>
    </tr>
    <tr>
      <td class="label">Reason for Movement:</td>
      <td>${esc(form.reason_for_movement)}</td>
      <td class="label">Total Quantity:</td>
      <td><strong>${esc(form.qty)} ${esc(form.unit)}</strong></td>
    </tr>
    <tr>
      <td class="label">Related Document / PO No.:</td>
      <td>${esc(form.related_po_no)}</td>
      <td class="label">No. of Packages:</td>
      <td>${esc(form.no_of_packages)}</td>
    </tr>
    <tr>
      <td class="label">Special Instructions:</td>
      <td>${esc(form.special_instructions)}</td>
      <td class="label">Approx. Value (if applicable):</td>
      <td>${esc(form.approx_value)}</td>
    </tr>
  </table>

  <table>
    <tr>
      <td colspan="3" class="banner">DECLARATION &amp; ACKNOWLEDGEMENT</td>
    </tr>
    <tr>
      <td class="label" style="width:22%;">Remarks / Declaration:</td>
      <td colspan="2">${esc(form.declaration_remarks)}</td>
    </tr>
    <tr class="subhead center">
      <td style="width:33.3%;">Prepared By</td>
      <td style="width:33.3%;">Authorized Signatory</td>
      <td style="width:33.3%;">Receiver's Name &amp; Signature</td>
    </tr>
    <tr>
      <td class="sig-box">${esc(form.prepared_by)}</td>
      <td class="sig-box"></td>
      <td class="sig-box"></td>
    </tr>
    <tr>
      <td colspan="3" class="footer-note">
        This delivery challan is issued for movement of goods and is not a tax invoice.
      </td>
    </tr>
  </table>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`);
    win.document.close();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        zIndex: 110,
      }}
    >
      <div
        style={{
          width: 'min(920px, 100%)',
          maxHeight: '92vh',
          overflowY: 'auto',
          background: '#fff',
          borderRadius: 12,
          border: '1px solid #CBD5E1',
          padding: 20,
          boxShadow: '0 20px 45px rgba(15, 23, 42, 0.25)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#166534' }}>
              Outward Delivery Challan
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: '#64748B' }}>
              Click any field directly inside the challan to edit before printing.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Live Editable Challan Document */}
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
            <tbody>
              <tr>
                <td colSpan={4} style={{ ...bannerStyle, fontSize: 15, padding: '8px' }}>
                  DELIVERY CHALLAN
                </td>
              </tr>
              <tr>
                <td colSpan={2} style={{ ...subheadStyle, width: '58%' }}>ISSUED BY</td>
                <td colSpan={2} style={{ ...subheadStyle, width: '42%' }}>CHALLAN DETAILS</td>
              </tr>
              <tr>
                <td style={{ ...labelCellStyle, width: '20%' }}>Business / Company Name:</td>
                <td style={valueCellStyle}>
                  <input value={form.issued_by_name} onChange={setField('issued_by_name')} style={{ ...cellInputStyle, fontWeight: 600 }} />
                </td>
                <td style={{ ...labelCellStyle, width: '16%' }}>Challan No.:</td>
                <td style={valueCellStyle}>
                  <input value={form.challan_no} onChange={setField('challan_no')} style={{ ...cellInputStyle, fontWeight: 700 }} />
                </td>
              </tr>
              <tr>
                <td style={labelCellStyle}>Address:</td>
                <td style={valueCellStyle}>
                  <input value={form.issued_by_address} onChange={setField('issued_by_address')} style={cellInputStyle} placeholder="Company address" />
                </td>
                <td style={labelCellStyle}>Date:</td>
                <td style={valueCellStyle}>
                  <input type="date" value={form.challan_date} onChange={setField('challan_date')} style={cellInputStyle} />
                </td>
              </tr>
              <tr>
                <td style={labelCellStyle}>GSTIN:</td>
                <td style={valueCellStyle}>
                  <input value={form.issued_by_gstin} onChange={setField('issued_by_gstin')} style={cellInputStyle} placeholder="Enter GSTIN" />
                </td>
                <td style={labelCellStyle}>Reference No.:</td>
                <td style={valueCellStyle}>
                  <input value={form.reference_no} onChange={setField('reference_no')} style={cellInputStyle} />
                </td>
              </tr>
              <tr>
                <td style={labelCellStyle}>Contact / Email:</td>
                <td style={valueCellStyle}>
                  <input value={form.issued_by_contact} onChange={setField('issued_by_contact')} style={cellInputStyle} placeholder="Phone / Email" />
                </td>
                <td style={labelCellStyle}>Place of Supply:</td>
                <td style={valueCellStyle}>
                  <input value={form.place_of_supply} onChange={setField('place_of_supply')} style={cellInputStyle} placeholder="City / State" />
                </td>
              </tr>

              <tr>
                <td colSpan={2} style={subheadStyle}>DELIVER TO / CONSIGNEE</td>
                <td colSpan={2} style={subheadStyle}>DISPATCH DETAILS</td>
              </tr>
              <tr>
                <td style={labelCellStyle}>Name:</td>
                <td style={valueCellStyle}>
                  <input value={form.consignee_name} onChange={setField('consignee_name')} style={{ ...cellInputStyle, fontWeight: 700 }} />
                </td>
                <td style={labelCellStyle}>Transport Mode:</td>
                <td style={valueCellStyle}>
                  <input value={form.transport_mode} onChange={setField('transport_mode')} style={cellInputStyle} />
                </td>
              </tr>
              <tr>
                <td style={labelCellStyle}>Address:</td>
                <td style={valueCellStyle}>
                  <input value={form.consignee_address} onChange={setField('consignee_address')} style={cellInputStyle} placeholder="Consignee address" />
                </td>
                <td style={labelCellStyle}>Vehicle No.:</td>
                <td style={valueCellStyle}>
                  <input value={form.vehicle_no} onChange={setField('vehicle_no')} style={cellInputStyle} />
                </td>
              </tr>
              <tr>
                <td style={labelCellStyle}>GSTIN / State:</td>
                <td style={valueCellStyle}>
                  <input value={form.consignee_gstin} onChange={setField('consignee_gstin')} style={cellInputStyle} placeholder="Consignee GSTIN" />
                </td>
                <td style={labelCellStyle}>E-Way Bill No.:</td>
                <td style={valueCellStyle}>
                  <input value={form.eway_bill_no} onChange={setField('eway_bill_no')} style={cellInputStyle} placeholder="Optional" />
                </td>
              </tr>
              <tr>
                <td style={labelCellStyle}>Contact No.:</td>
                <td style={valueCellStyle}>
                  <input value={form.consignee_contact} onChange={setField('consignee_contact')} style={cellInputStyle} placeholder="Phone number" />
                </td>
                <td style={labelCellStyle}>Destination:</td>
                <td style={valueCellStyle}>
                  <input value={form.destination} onChange={setField('destination')} style={cellInputStyle} placeholder="Destination city" />
                </td>
              </tr>
            </tbody>
          </table>

          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: -1, minWidth: 720 }}>
            <tbody>
              <tr>
                <td colSpan={6} style={bannerStyle}>GOODS / MATERIAL DETAILS</td>
              </tr>
              <tr>
                <th style={{ ...subheadStyle, width: '7%', textAlign: 'center' }}>S.No.</th>
                <th style={{ ...subheadStyle, width: '39%', textAlign: 'left' }}>Description of Goods / Material</th>
                <th style={{ ...subheadStyle, width: '14%', textAlign: 'center' }}>HSN</th>
                <th style={{ ...subheadStyle, width: '12%', textAlign: 'center' }}>Qty</th>
                <th style={{ ...subheadStyle, width: '10%', textAlign: 'center' }}>Unit</th>
                <th style={{ ...subheadStyle, width: '18%', textAlign: 'left' }}>Remarks</th>
              </tr>
              <tr>
                <td style={{ ...valueCellStyle, textAlign: 'center', fontWeight: 600 }}>1</td>
                <td style={valueCellStyle}>
                  <input value={form.description} onChange={setField('description')} style={{ ...cellInputStyle, fontWeight: 700 }} />
                </td>
                <td style={valueCellStyle}>
                  <input value={form.hsn} onChange={setField('hsn')} style={{ ...cellInputStyle, textAlign: 'center' }} placeholder="HSN" />
                </td>
                <td style={valueCellStyle}>
                  <input value={form.qty} onChange={setField('qty')} style={{ ...cellInputStyle, textAlign: 'center', fontWeight: 700 }} />
                </td>
                <td style={valueCellStyle}>
                  <input value={form.unit} onChange={setField('unit')} style={{ ...cellInputStyle, textAlign: 'center' }} />
                </td>
                <td style={valueCellStyle}>
                  <input value={form.item_remarks} onChange={setField('item_remarks')} style={cellInputStyle} placeholder="Remarks" />
                </td>
              </tr>
            </tbody>
          </table>

          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: -1, minWidth: 720 }}>
            <tbody>
              <tr>
                <td colSpan={2} style={{ ...subheadStyle, width: '58%' }}>MOVEMENT DETAILS</td>
                <td colSpan={2} style={{ ...subheadStyle, width: '42%' }}>SUMMARY</td>
              </tr>
              <tr>
                <td style={{ ...labelCellStyle, width: '22%' }}>Reason for Movement:</td>
                <td style={valueCellStyle}>
                  <input value={form.reason_for_movement} onChange={setField('reason_for_movement')} style={cellInputStyle} />
                </td>
                <td style={{ ...labelCellStyle, width: '20%' }}>Total Quantity:</td>
                <td style={{ ...valueCellStyle, fontWeight: 700, fontSize: 12 }}>
                  {form.qty} {form.unit}
                </td>
              </tr>
              <tr>
                <td style={labelCellStyle}>Related Document / PO No.:</td>
                <td style={valueCellStyle}>
                  <input value={form.related_po_no} onChange={setField('related_po_no')} style={cellInputStyle} placeholder="PO / Ref No." />
                </td>
                <td style={labelCellStyle}>No. of Packages:</td>
                <td style={valueCellStyle}>
                  <input value={form.no_of_packages} onChange={setField('no_of_packages')} style={cellInputStyle} placeholder="e.g. 2 Boxes" />
                </td>
              </tr>
              <tr>
                <td style={labelCellStyle}>Special Instructions:</td>
                <td style={valueCellStyle}>
                  <input value={form.special_instructions} onChange={setField('special_instructions')} style={cellInputStyle} placeholder="Optional" />
                </td>
                <td style={labelCellStyle}>Approx. Value (if applicable):</td>
                <td style={valueCellStyle}>
                  <input value={form.approx_value} onChange={setField('approx_value')} style={cellInputStyle} placeholder="Optional" />
                </td>
              </tr>
            </tbody>
          </table>

          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: -1, minWidth: 720 }}>
            <tbody>
              <tr>
                <td colSpan={3} style={bannerStyle}>DECLARATION &amp; ACKNOWLEDGEMENT</td>
              </tr>
              <tr>
                <td style={{ ...labelCellStyle, width: '22%' }}>Remarks / Declaration:</td>
                <td colSpan={2} style={valueCellStyle}>
                  <input value={form.declaration_remarks} onChange={setField('declaration_remarks')} style={cellInputStyle} placeholder="Optional remarks or declaration" />
                </td>
              </tr>
              <tr>
                <td style={{ ...subheadStyle, width: '33.3%', textAlign: 'center' }}>Prepared By</td>
                <td style={{ ...subheadStyle, width: '33.3%', textAlign: 'center' }}>Authorized Signatory</td>
                <td style={{ ...subheadStyle, width: '33.3%', textAlign: 'center' }}>Receiver&apos;s Name &amp; Signature</td>
              </tr>
              <tr>
                <td style={{ ...valueCellStyle, height: 48, verticalAlign: 'bottom', textAlign: 'center' }}>
                  <input value={form.prepared_by} onChange={setField('prepared_by')} style={{ ...cellInputStyle, textAlign: 'center', fontWeight: 700 }} />
                </td>
                <td style={{ ...valueCellStyle, height: 48 }} />
                <td style={{ ...valueCellStyle, height: 48 }} />
              </tr>
              <tr>
                <td
                  colSpan={3}
                  style={{
                    background: '#F7FBF8',
                    border: '1px solid #334155',
                    textAlign: 'center',
                    fontSize: 10.5,
                    color: '#334155',
                    padding: '6px',
                  }}
                >
                  This delivery challan is issued for movement of goods and is not a tax invoice.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: '1px solid #CBD5E1',
              background: '#fff',
              color: '#334155',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Close
          </button>
          <button
            type="button"
            onClick={handlePrint}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              padding: '8px 16px',
              borderRadius: 8,
              border: 'none',
              background: '#166534',
              color: '#fff',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            <Printer size={15} />
            Print Outward Challan
          </button>
        </div>
      </div>
    </div>
  );
}
