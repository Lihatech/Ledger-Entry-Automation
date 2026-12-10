import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, ArrowUpRight, Download, FileText, History, Loader2, LockKeyhole, X } from 'lucide-react';
import { getVersionHistory, getChangeReport, getDocumentById } from '../../api/documentControl';
import './DocumentVersionHistory.css';

function formatDate(value) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export default function DocumentVersionHistory({ documentId, onSelect, onClose }) {
  const dialog = useRef(null);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [opening, setOpening] = useState(null);
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      element.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    getVersionHistory(documentId).then(response => { if (!cancelled) setHistory(response.data); })
      .catch(() => { if (!cancelled) setError('Could not load version history.'); });
    return () => { cancelled = true; };
  }, [documentId]);
  async function download() {
    setDownloading(true);
    setError('');
    try {
      const response = await getChangeReport(documentId);
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'document-change-report.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError('Could not download the report. Please try again.'); }
    finally { setDownloading(false); }
  }
  async function open(id) {
    setOpening(id);
    setError('');
    try { onSelect((await getDocumentById(id)).data); }
    catch { setError('You do not have access to open this historical version.'); }
    finally { setOpening(null); }
  }
  return createPortal(<dialog ref={dialog} className="doc-history" aria-labelledby="version-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="doc-history__layout">
      <header className="doc-history__header">
        <span className="doc-history__icon"><History size={24} aria-hidden="true" /></span>
        <div className="doc-history__heading"><p>DOCUMENT CONTROL</p><h2 id="version-title">Version history</h2><span>{history ? `${history.document_number} · ${history.title}` : 'Document versions and change report'}</span></div>
        <button type="button" className="doc-history__close" onClick={onClose} aria-label="Close version history" autoFocus><X size={20} aria-hidden="true" /></button>
      </header>
      <div className="doc-history__body" aria-busy={!history && !error}>
        <p className="doc-history__notice"><LockKeyhole size={17} aria-hidden="true" />Previous versions are retained for reference. Change requests can only be raised against the current approved version.</p>
        {error && <p className="doc-history__error" role="alert"><AlertCircle size={18} aria-hidden="true" />{error}</p>}
        {!history && !error && <p role="status">Loading version history…</p>}
        {history && <><p className="doc-history__count">{history.versions.length} {history.versions.length === 1 ? 'version' : 'versions'} · Latest first</p>
          {[...history.versions].sort((a, b) => b.version - a.version).map(version => <article className={`doc-history__card${version.is_current ? ' doc-history__card--current' : ''}`} key={version.id}>
            <div className="doc-history__card-header"><div><h3>Version {version.version}<span className={`doc-history__badge${version.is_current ? ' doc-history__badge--current' : ''}`}>{version.is_current ? 'Current' : 'Previous'}</span></h3><p>{version.dcr_number || 'Initial document'}</p></div>
              <button type="button" className="doc-history__button" disabled={opening !== null} onClick={() => open(version.id)}>{opening === version.id ? <Loader2 size={16} aria-hidden="true" /> : <ArrowUpRight size={16} aria-hidden="true" />}{opening === version.id ? 'Opening…' : 'Open version'}</button>
            </div>
            <p className="doc-history__filename"><FileText size={16} aria-hidden="true" />{version.file_name}</p>
            <dl className="doc-history__changes"><div><dt>What changed</dt><dd>{version.what || 'Initial document'}</dd></div><div><dt>Reason for change</dt><dd>{version.why || 'Not provided'}</dd></div></dl>
            <div className="doc-history__people">{[
              ['Uploaded', version.uploaded_by, version.uploaded_at],
              ['Reviewed', version.reviewed_by, version.reviewed_at],
              ['Approved', version.approved_by, version.approved_at],
            ].map(([label, person, date]) => <div key={label}><span>{label} by</span><strong>{person?.name || 'Not recorded'}</strong><time dateTime={date || undefined}>{formatDate(date)}</time></div>)}</div>
            <dl className="doc-history__remarks"><div><dt>Review remarks</dt><dd>{version.review_remark || 'No remarks'}</dd></div><div><dt>Approval remarks</dt><dd>{version.approval_remark || 'No remarks'}</dd></div></dl>
          </article>)}
        </>}
      </div>
      <footer className="doc-history__footer"><span>Download the complete history as a PDF.</span><button type="button" className="doc-history__button doc-history__button--primary" onClick={download} disabled={!history || downloading}>{downloading ? <Loader2 size={17} aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}{downloading ? 'Preparing report…' : 'Download PDF report'}</button></footer>
    </div>
  </dialog>, document.body);
}
