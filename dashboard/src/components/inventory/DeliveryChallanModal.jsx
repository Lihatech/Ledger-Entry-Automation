import { useState } from 'react';
import { Printer, X } from 'lucide-react';

export default function DeliveryChallanModal({ receipt, onClose }) {
  const defaultDate = receipt?.created_at
    ? new Date(receipt.created_at).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const [form, setForm] = useState({
    company_title: receipt?.factory_name || 'SUNIL INDUSTRIES',
    company_address: 'F-2 MIDC Gokul Shirgaon Kolhapur phone :{0231} 2672340 FAX: {0231} 2672340',
    mvat_tin: 'MVAT TIN No.27300043142 V',
    cst_tin: 'CST TIN No. 27300043143 C',
    format_no: 'FORMAT NO:-ST/FR-06   REV.NO.:-01  19.08.2010',
    vendor_name: receipt?.company_name || '',
    vendor_address: '',
    vendor_code: '',
    challan_number: receipt?.challan_number || '',
    challan_date: defaultDate,
    po_number: '',
    po_date: '',
    part_number: '',
    description: receipt?.part_name || '',
    quantity: String(receipt?.dispatched_quantity || receipt?.current_quantity || receipt?.received_quantity || ''),
    uom: 'NOS',
    weight: '',
    returnable_basis: 'Yes (Returnable)',
    transport_name: receipt?.vehicle_number || '',
  });

  const handlePrint = () => {
    const win = window.open('', '_blank', 'width=960,height=780');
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
  <title>Delivery Challan - ${esc(form.challan_number)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #000; margin: 0; padding: 12px; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; }
    td, th { border: 1px solid #000; padding: 5px 7px; vertical-align: top; }
    .no-border td { border: none; }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .title-bar { font-size: 14px; font-weight: 700; text-align: center; letter-spacing: 0.5px; padding: 6px; }
    .note { font-size: 10px; line-height: 1.4; }
    .sig-row td { height: 64px; vertical-align: bottom; text-align: center; font-weight: 700; font-size: 10px; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <table>
    <tr>
      <td style="width:28%; font-size:10px;">
        <div>${esc(form.mvat_tin)}</div>
        <div>${esc(form.cst_tin)}</div>
      </td>
      <td style="width:44%; text-align:center;">
        <div style="font-size:15px; font-weight:700;">${esc(form.company_title)}</div>
        <div style="font-size:9.5px; margin-top:2px;">${esc(form.company_address)}</div>
      </td>
      <td style="width:28%; font-size:9.5px; text-align:right;">
        ${esc(form.format_no)}
      </td>
    </tr>
    <tr>
      <td colspan="3" class="title-bar">DELIVERY CHALLAN FOR VENDORS</td>
    </tr>
  </table>

  <table style="margin-top:-1px;">
    <tr>
      <td style="width:60%;"><strong>Vendor Name :</strong> ${esc(form.vendor_name)}</td>
      <td style="width:40%;"><strong>Challan No. :</strong> ${esc(form.challan_number)}</td>
    </tr>
    <tr>
      <td><strong>Address :</strong> ${esc(form.vendor_address)}</td>
      <td><strong>Date :</strong> ${esc(form.challan_date)}</td>
    </tr>
    <tr>
      <td><strong>Vendor Code :</strong> ${esc(form.vendor_code)}</td>
      <td><strong>P.O. No. :</strong> ${esc(form.po_number)} &nbsp;&nbsp; <strong>Date :</strong> ${esc(form.po_date)}</td>
    </tr>
    <tr>
      <td colspan="2" class="note">
        * Please receive the following material and acknowledge the receipt duly stamped.<br/>
        * Please Quote our Challan No., Date, P.O. No., Part No., Batch No. in your challan during returning the same material after machining.
      </td>
    </tr>
  </table>

  <table style="margin-top:-1px;">
    <thead>
      <tr style="background:#f3f4f6;">
        <th style="width:7%;">Sr.No.</th>
        <th style="width:16%;">Part No.</th>
        <th style="width:35%;">Description</th>
        <th style="width:10%;">Qty.</th>
        <th style="width:8%;">UOM</th>
        <th style="width:10%;">Weight</th>
        <th style="width:14%;">On Returnable Basis</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td class="center" style="height:180px;">1</td>
        <td>${esc(form.part_number)}</td>
        <td>${esc(form.description)}</td>
        <td class="center bold">${esc(form.quantity)}</td>
        <td class="center">${esc(form.uom)}</td>
        <td class="center">${esc(form.weight)}</td>
        <td class="center">${esc(form.returnable_basis)}</td>
      </tr>
    </tbody>
  </table>

  <table style="margin-top:-1px;">
    <tr>
      <td colspan="4"><strong>Name of Transport / Vehicle :</strong> ${esc(form.transport_name)}</td>
    </tr>
    <tr class="sig-row">
      <td style="width:25%;">RECOMMENDED BY</td>
      <td style="width:25%;">FOR ${esc(form.company_title)}<br/><br/>AUTHORISED SIGNATORY</td>
      <td style="width:25%;">CARRIERS / DRIVERS SIGNATURE</td>
      <td style="width:25%;">RECEIVER'S SIGN. &amp; STAMP</td>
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
        background: 'rgba(15, 23, 42, 0.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 18,
        zIndex: 100,
      }}
    >
      <div
        style={{
          width: 'min(760px, 100%)',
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
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0F172A' }}>
              Print Delivery Challan (ST/FR-06)
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: '#64748B' }}>
              Review or fill optional challan details, then click Print Challan.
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
            ['Vendor Name', 'vendor_name'],
            ['Vendor Code', 'vendor_code'],
            ['Vendor Address', 'vendor_address'],
            ['Challan No.', 'challan_number'],
            ['Challan Date', 'challan_date', 'date'],
            ['P.O. No.', 'po_number'],
            ['P.O. Date', 'po_date', 'date'],
            ['Part No.', 'part_number'],
            ['Description (Part)', 'description'],
            ['Qty.', 'quantity'],
            ['UOM', 'uom'],
            ['Weight', 'weight'],
            ['On Returnable Basis', 'returnable_basis'],
            ['Name of Transport / Vehicle', 'transport_name'],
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
                  padding: '7px 9px',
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
              background: '#1D4ED8',
              color: '#fff',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            <Printer size={15} />
            Print Challan
          </button>
        </div>
      </div>
    </div>
  );
}
