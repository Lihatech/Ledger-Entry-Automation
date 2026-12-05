import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { reopenDCR } from '../../api/documentControl';

export default function DCRRevisionPanel({ dcr, onEdit }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const files = (dcr.attachments || []).filter(file => file.generation === dcr.submission_number);
  async function edit() {
    setBusy(true);
    try {
      if (dcr.status !== 'draft' && !window.confirm('Reopen this DCR? Existing files and decisions remain in history. A new revised file and fresh review and approval will be required.')) return;
      onEdit(dcr.status === 'draft' ? dcr : (await reopenDCR(dcr.id)).data);
    } catch (failure) { setError(failure.response?.data?.error || 'Could not reopen this DCR.'); }
    finally { setBusy(false); }
  }
  return <section style={{ padding: 16, border: '1px solid #cbd5e1', borderRadius: 8, marginBottom: 16 }}>
    <h3>Revision files — submission {dcr.submission_number}</h3>
    <p><strong>What changed:</strong> {dcr.change_summary || 'Not provided (legacy DCR)'}</p>
    {dcr.cloudinary_url && <p><a href={dcr.cloudinary_url} target="_blank" rel="noreferrer">Open current / source document</a></p>}
    {!files.some(file => file.kind === 'revised') && <p>A revised document must be attached and reviewed before publication.</p>}
    {files.map(file => <p key={file.id}><strong>{file.kind === 'revised' ? 'Proposed document' : 'Supporting evidence'}: </strong><a href={file.url} target="_blank" rel="noreferrer">{file.file_name}</a></p>)}
    {dcr.status === 'implemented' && <p>Published successfully. The new version is linked to this DCR.</p>}
    {String(dcr.raised_by) === String(user?.id) && dcr.status !== 'implemented' && <button disabled={busy} onClick={edit}>{dcr.status === 'draft' ? 'Edit draft / submit' : 'Reopen and revise'}</button>}
    {error && <p role="alert">{error}</p>}
    <details><summary>Submission and decision history</summary>
      {(dcr.audit_log || []).map((event, index) => <div key={index}><p>{event.at} — {event.actor?.name}: {event.action.replaceAll('_', ' ')} (submission {event.submission})</p>{event.remarks && <p>{event.remarks}</p>}</div>)}
      {(dcr.attachments || []).filter(file => file.generation !== dcr.submission_number).map(file => <p key={file.id}>Submission {file.generation}: <a href={file.url} target="_blank" rel="noreferrer">{file.file_name}</a></p>)}
    </details>
  </section>;
}
