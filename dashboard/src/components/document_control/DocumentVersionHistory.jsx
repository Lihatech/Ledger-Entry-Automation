import { useEffect, useState } from 'react';
import { getVersionHistory, getChangeReport, getDocumentById } from '../../api/documentControl';

export default function DocumentVersionHistory({ documentId, onSelect, onClose }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    getVersionHistory(documentId).then(response => { if (!cancelled) setHistory(response.data); })
      .catch(() => { if (!cancelled) setError('Could not load version history.'); });
    return () => { cancelled = true; };
  }, [documentId]);
  async function download() {
    try {
      const response = await getChangeReport(documentId);
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'document-change-report.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError('Could not download the report.'); }
  }
  async function open(id) {
    try { onSelect((await getDocumentById(id)).data); }
    catch { setError('You do not have access to open this historical version.'); }
  }
  return <div role="dialog" aria-modal="true" aria-labelledby="version-title" style={{ position: 'fixed', inset: 0, zIndex: 1800, background: '#0f172aaa', display: 'grid', placeItems: 'center', padding: 16 }}>
    <section style={{ padding: 24, background: 'white', width: 'min(960px, 100%)', boxSizing: 'border-box', maxHeight: '90vh', overflow: 'auto', borderRadius: 12 }}>
      <h2 id="version-title">Version history and change report</h2>
      <button onClick={onClose}>Close</button> <button onClick={download}>Download PDF report</button>
      {error && <p role="alert">{error}</p>}
      {!history && !error && <p>Loading history…</p>}
      {history && <><h3>{history.document_number} — {history.title}</h3>
        {history.versions.map(version => <article key={version.id} style={{ borderTop: '1px solid #cbd5e1', paddingBlock: 14 }}>
          <h4>V{version.version} ({version.revision}) — {version.is_current ? 'Current' : 'Previous'}</h4>
          <p>{version.dcr_number || 'Initial document'} · {version.file_name}</p>
          <p><strong>What:</strong> {version.what}<br /><strong>Why:</strong> {version.why || '—'}</p>
          <p>Uploaded by {version.uploaded_by?.name} · {version.uploaded_at}<br />Reviewed by {version.reviewed_by?.name || '—'} · {version.reviewed_at || '—'}<br />Approved by {version.approved_by?.name || '—'} · {version.approved_at || '—'}</p>
          <p>Review: {version.review_remark || '—'}<br />Approval: {version.approval_remark || '—'}</p>
          <button onClick={() => open(version.id)}>Open this version</button>
        </article>)}
      </>}
    </section>
  </div>;
}
