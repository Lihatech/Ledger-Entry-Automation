import { useState } from 'react';
import { ExternalLink, FileText } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { reopenDCR } from '../../api/documentControl';
import './DCRRevisionPanel.css';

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
  return <section className="dcr-revision-panel" style={{ padding: 16, border: '1px solid #cbd5e1', borderRadius: 8, marginBottom: 16 }}>
    <h3>Revision files — submission {dcr.submission_number}</h3>
    <p><strong>What changed:</strong> {dcr.change_summary || 'Not provided (legacy DCR)'}</p>
    {dcr.cloudinary_url && <p className="dcr-revision-panel__source"><a className="dcr-revision-panel__button" href={dcr.cloudinary_url} target="_blank" rel="noreferrer"><FileText size={16} aria-hidden="true" />Open current / source document<ExternalLink size={14} aria-hidden="true" /></a></p>}
    {!files.some(file => file.kind === 'revised') && <p>A revised document must be attached and reviewed before publication.</p>}
    {files.map(file => <div className="dcr-revision-panel__file" key={file.id}>
      <div className="dcr-revision-panel__file-info"><strong>{file.kind === 'revised' ? 'Proposed document' : 'Supporting evidence'}</strong><span>{file.file_name}</span></div>
      <a className={`dcr-revision-panel__button${file.kind === 'revised' ? ' dcr-revision-panel__button--primary' : ''}`} href={file.url} target="_blank" rel="noreferrer" aria-label={`Open ${file.file_name} in a new tab`}><FileText size={16} aria-hidden="true" />{file.kind === 'revised' ? 'Open proposed document' : 'Open evidence'}<ExternalLink size={14} aria-hidden="true" /></a>
    </div>)}
    {dcr.status === 'implemented' && <p>Published successfully. The new version is linked to this DCR.</p>}
    {String(dcr.raised_by) === String(user?.id) && dcr.status !== 'implemented' && <button disabled={busy} onClick={edit}>{dcr.status === 'draft' ? 'Edit draft / submit' : 'Reopen and revise'}</button>}
    {error && <p role="alert">{error}</p>}
    <details><summary>Submission and decision history</summary>
      {(dcr.audit_log || []).map((event, index) => <div key={index}><p>{event.at} — {event.actor?.name}: {event.action.replaceAll('_', ' ')} (submission {event.submission})</p>{event.remarks && <p>{event.remarks}</p>}</div>)}
      {(dcr.attachments || []).filter(file => file.generation !== dcr.submission_number).map(file => <div className="dcr-revision-panel__file" key={file.id}><div className="dcr-revision-panel__file-info"><strong>Submission {file.generation}</strong><span>{file.file_name}</span></div><a className="dcr-revision-panel__button" href={file.url} target="_blank" rel="noreferrer" aria-label={`Open ${file.file_name} in a new tab`}>Open file<ExternalLink size={14} aria-hidden="true" /></a></div>)}
    </details>
  </section>;
}
