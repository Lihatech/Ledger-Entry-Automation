import { useState } from 'react';
import { Printer, X } from 'lucide-react';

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
        padding: 18,
        zIndex: 110,
      }}
    >
      <div
        style={{
          width: 'min(840px, 100%)',
          maxHeight: '90vh',
          overflowY: 'auto',
          background: '#fff',
          borderRadius: 12,
          border: '1px solid #CBD5E1',
          padding: 20,
          boxShadow: '0 20px 45px rgba(15, 23, 42, 0.25)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#166534' }}>
              Print Outward Delivery Challan
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: '#64748B' }}>
              Verify or fill dispatch details, then click Print Outward Challan.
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

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
          {[
            ['Issued By (Company)', 'issued_by_name'],
            ['Issued By Address', 'issued_by_address'],
            ['Issued By GSTIN', 'issued_by_gstin'],
            ['Issued By Contact / Email', 'issued_by_contact'],
            ['Outward Challan No.', 'challan_no'],
            ['Challan Date', 'challan_date', 'date'],
            ['Reference No. (Incoming)', 'reference_no'],
            ['Place of Supply', 'place_of_supply'],
            ['Deliver To / Consignee', 'consignee_name'],
            ['Consignee Address', 'consignee_address'],
            ['Consignee GSTIN / State', 'consignee_gstin'],
            ['Consignee Contact No.', 'consignee_contact'],
            ['Transport Mode', 'transport_mode'],
            ['Vehicle No.', 'vehicle_no'],
            ['E-Way Bill No.', 'eway_bill_no'],
            ['Destination', 'destination'],
            ['Description of Goods', 'description'],
            ['HSN', 'hsn'],
            ['Qty', 'qty'],
            ['Unit', 'unit'],
            ['Item Remarks', 'item_remarks'],
            ['Reason for Movement', 'reason_for_movement'],
            ['Related Document / PO No.', 'related_po_no'],
            ['No. of Packages', 'no_of_packages'],
            ['Approx. Value', 'approx_value'],
            ['Special Instructions', 'special_instructions'],
            ['Prepared By', 'prepared_by'],
          ].map(([label, key, type]) => (
            <div key={key}>
              <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                {label}
              </label>
              <input
                type={type || 'text'}
                value={form[key]}
                onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '6px 9px',
                  borderRadius: 6,
                  border: '1px solid #CBD5E1',
                  fontSize: 12.5,
                }}
              />
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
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
