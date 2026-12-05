import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, AlertCircle, CheckCircle2, ChevronDown, FileText, Info, Loader2, LockKeyhole, Paperclip, Save, Send, Upload, UserCheck, X } from 'lucide-react';
import { submitDCR, updateDCR, getAssignableUsers, getDocuments } from '../../api/documentControl';
import './DCRSubmissionModal.css';

const fileTypes = '.pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx';
const fieldLabels = { document_description: 'Current content / section', change_summary: 'What changed', basis_for_change: 'Reason for change' };

function SectionHeading({ number, title, description }) {
  return <div className="dcr-section__heading">
    <span className="dcr-section__number" aria-hidden="true">{number}</span>
    <div><h3>{title}</h3>{description && <p>{description}</p>}</div>
  </div>;
}

function FieldError({ name, errors }) {
  return errors[name] ? <span className="dcr-field__error" id={'dcr-error-' + name}>{errors[name]}</span> : null;
}

function UploadField({ evidence = false, files, savedFiles, onChange, disabled, error }) {
  const input = useRef(null);
  const [dragging, setDragging] = useState(false);
  const name = evidence ? 'evidence_files' : 'revised_file';
  const Icon = evidence ? Paperclip : Upload;
  const choose = incoming => onChange(evidence ? incoming : incoming.slice(0, 1));
  return <div className={'dcr-upload' + (evidence ? ' dcr-upload--evidence' : '') + (dragging ? ' is-dragging' : '') + (error ? ' has-error' : '')}
    onDragOver={event => { event.preventDefault(); if (!disabled) setDragging(true); }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
    onDrop={event => { event.preventDefault(); setDragging(false); if (!disabled) choose([...event.dataTransfer.files]); }}>
    <div className="dcr-upload__top"><span className="dcr-upload__icon"><Icon size={21} aria-hidden="true" /></span>
      <span className={'dcr-tag ' + (evidence ? 'dcr-tag--neutral' : '')}>{evidence ? 'Optional' : 'Required'}</span>
    </div>
    <h4>{evidence ? 'Supporting evidence' : 'Revised document'}</h4>
    <p>{evidence ? 'Add photos, test results, or instructions to support this change.' : 'Upload the updated file that will become the next published version.'}</p>
    <input ref={input} id={'dcr-' + name} name={name} type="file" hidden multiple={evidence} accept={fileTypes}
      disabled={disabled} onChange={event => { choose([...event.target.files]); event.target.value = ''; }} />
    <button type="button" className="dcr-button dcr-button--secondary dcr-upload__choose" disabled={disabled}
      data-field={name} onClick={() => input.current?.click()} aria-describedby={'dcr-hint-' + name + (error ? ' dcr-error-' + name : '')} aria-invalid={Boolean(error)}>
      <Icon size={16} aria-hidden="true" />{evidence ? 'Choose evidence' : (files.length || savedFiles.length ? 'Replace document' : 'Choose revised file')}
    </button>
    <span className="dcr-upload__hint" id={'dcr-hint-' + name}>{evidence ? 'Up to 10 files · 50 MB each' : 'Drop a file here · 50 MB maximum'}</span>
    {(files.length > 0 || savedFiles.length > 0) && <ul className="dcr-file-list" aria-label={evidence ? 'Evidence files' : 'Revised document files'}>
      {files.map((file, index) => <li key={file.name + index}>
        <FileText size={16} aria-hidden="true" /><span><strong>{file.name}</strong><small>{(file.size / 1024 / 1024).toFixed(2)} MB · Ready to upload</small></span>
        <button type="button" className="dcr-file-list__remove" disabled={disabled} aria-label={'Remove ' + file.name} onClick={() => onChange(files.filter((_, i) => i !== index))}><X size={15} /></button>
      </li>)}
      {(evidence || files.length === 0) && savedFiles.map(file => <li key={file.id}><CheckCircle2 size={16} aria-hidden="true" /><span><strong>{file.file_name}</strong><small>Saved with this draft</small></span></li>)}
    </ul>}
    {error && <span className="dcr-field__error" id={'dcr-error-' + name}>{error}</span>}
  </div>;
}

export default function DCRSubmissionModal({ doc, dcr, onClose, onSuccess }) {
  const dialog = useRef(null);
  const formElement = useRef(null);
  const errorSummary = useRef(null);
  const [users, setUsers] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [busy, setBusy] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [revised, setRevised] = useState(null);
  const [evidence, setEvidence] = useState([]);
  const [form, setForm] = useState(() => ({
    document: dcr?.document || doc?.id || '',
    document_description: dcr?.document_description || '',
    change_summary: dcr?.change_summary || '',
    basis_for_change: dcr?.basis_for_change || '',
    assigned_cft_reviewer: dcr?.assigned_cft_reviewer || '',
    assigned_approver: dcr?.assigned_approver || '',
    form_doc_no: dcr?.form_doc_no || 'DKI/MR/F/05',
    issue_no_date: dcr?.issue_no_date || '01/01.04.2018',
    rev_no_date: dcr?.rev_no_date || '01/01.04.2018',
  }));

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
    Promise.all([getAssignableUsers(), getDocuments({ status: 'approved' })])
      .then(([people, docs]) => {
        if (cancelled) return;
        setUsers(people.data);
        setDocuments(docs.data.results || docs.data);
      })
      .catch(() => { if (!cancelled) setError('Could not load documents or assignees. Close and try again.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const existingFiles = (dcr?.attachments || []).filter(file => file.generation === dcr.submission_number);
  const existingRevised = existingFiles.filter(file => file.kind === 'revised');
  const selected = doc || documents.find(item => String(item.id) === String(form.document));
  const sourceVersion = selected?.revision_number ?? dcr?.document_version;
  const set = (name, value) => {
    setForm(previous => ({ ...previous, [name]: value }));
    setFieldErrors(previous => ({ ...previous, [name]: undefined }));
  };
  const chooseFiles = (name, incoming) => {
    if (name === 'revised_file') setRevised(incoming[0] || null);
    else setEvidence(incoming);
    setFieldErrors(previous => ({ ...previous, [name]: undefined }));
  };

  function showErrors(errors) {
    setFieldErrors(errors);
    setError('Please check the highlighted fields before continuing.');
    const name = Object.keys(errors)[0];
    requestAnimationFrame(() => {
      const target = formElement.current?.querySelector('[data-field="' + name + '"]');
      (target || errorSummary.current)?.focus();
    });
  }

  async function save(event) {
    event.preventDefault();
    if (busy || loading) return;
    const draft = event.nativeEvent.submitter?.value === 'draft';
    const errors = {};
    if (!form.document) errors.document = 'Select the current approved document.';
    if (!draft) {
      Object.keys(fieldLabels).forEach(name => { if (!form[name].trim()) errors[name] = 'Please enter ' + fieldLabels[name].toLowerCase() + '.'; });
      if (!form.assigned_cft_reviewer) errors.assigned_cft_reviewer = 'Choose a reviewer.';
      if (!form.assigned_approver) errors.assigned_approver = 'Choose an approver.';
      if (!revised && !existingRevised.length) errors.revised_file = 'Attach the revised document to submit for review.';
    }
    const invalidSize = file => file.size === 0 || file.size > 50 * 1024 * 1024;
    if (revised && invalidSize(revised)) errors.revised_file = 'Choose a non-empty file of 50 MB or less.';
    if (evidence.some(invalidSize)) errors.evidence_files = 'Each evidence file must be non-empty and 50 MB or less.';
    if (evidence.length + existingFiles.filter(file => file.kind === 'evidence').length > 10) errors.evidence_files = 'You can attach up to 10 supporting files.';
    if (Object.keys(errors).length) return showErrors(errors);
    const payload = new FormData();
    Object.entries(form).forEach(([key, value]) => payload.append(key, value));
    payload.append('save_draft', String(draft));
    if (revised) payload.append('revised_file', revised);
    evidence.forEach(file => payload.append('evidence_files', file));
    setBusy(true);
    setSavingDraft(draft);
    setError('');
    setFieldErrors({});
    try {
      const response = dcr ? await updateDCR(dcr.id, payload) : await submitDCR(payload);
      onSuccess?.(response.data);
    } catch (failure) {
      const data = failure.response?.data;
      const fields = data && typeof data === 'object' ? Object.fromEntries(Object.entries(data).map(([key, value]) => [key, Array.isArray(value) ? value.join(', ') : String(value)])) : {};
      setFieldErrors(fields);
      setError(data ? Object.values(fields).join(' · ') || String(data) : 'Could not save the DCR. Please try again.');
      requestAnimationFrame(() => errorSummary.current?.focus());
    } finally { setBusy(false); }
  }

  const invalid = name => ({ 'aria-invalid': Boolean(fieldErrors[name]), 'aria-describedby': fieldErrors[name] ? 'dcr-error-' + name : undefined });
  return createPortal(<dialog ref={dialog} className="dcr-modal" aria-labelledby="dcr-form-title" aria-describedby="dcr-form-description"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form ref={formElement} onSubmit={save} noValidate className="dcr-form" aria-busy={busy || loading}>
      <header className="dcr-form__header">
        <div className="dcr-form__title-icon"><FileText size={25} aria-hidden="true" /></div>
        <div className="dcr-form__title"><span className="dcr-form__eyebrow">DOCUMENT CONTROL / CHANGE REQUEST</span>
          <h2 id="dcr-form-title">{dcr ? 'Edit document change request' : 'Request document change'}</h2>
          <p id="dcr-form-description">Prepare a revision and send it for review and approval.</p>
        </div>
        <button type="button" className="dcr-form__close" disabled={busy} onClick={onClose} aria-label="Close document change request"><X size={21} /></button>
      </header>

      <div className="dcr-form__body">
        <div className="dcr-form__notice"><Info size={17} aria-hidden="true" /><p>The current document stays published until the revised file is approved.</p></div>
        {error && <div ref={errorSummary} tabIndex={-1} role="alert" className="dcr-form__error"><AlertCircle size={18} aria-hidden="true" /><p>{error}</p></div>}
        {loading && <p className="dcr-form__loading" role="status"><Loader2 size={16} className="dcr-spin" /> Loading documents and assignees…</p>}

        <fieldset className="dcr-form__fields" disabled={busy || loading}>
          <section className="dcr-section">
            <SectionHeading number="01" title="Select document" description="Choose the approved document you want to revise." />
            <label className="dcr-field" htmlFor="dcr-document"><span>Current approved document <span className="dcr-required">*</span></span>
              <select id="dcr-document" name="document" data-field="document" value={form.document} disabled={Boolean(doc || dcr)} {...invalid('document')} onChange={event => set('document', event.target.value)}>
                <option value="">Select a document</option>
                {(doc ? [doc] : documents).map(item => <option key={item.id} value={item.id}>{item.document_number} — {item.title} (V{item.revision_number})</option>)}
                {dcr && !documents.some(item => String(item.id) === String(form.document)) && <option value={form.document}>{dcr.document_number} — {dcr.document_title}</option>}
              </select>
              <FieldError name="document" errors={fieldErrors} />
            </label>
            {sourceVersion != null && <div className="dcr-version-path"><span><span className="dcr-status-dot" />Current version <strong>V{sourceVersion}</strong></span><ArrowRight size={15} aria-hidden="true" /><span>Proposed version <strong>V{sourceVersion + 1}</strong></span></div>}
          </section>

          <section className="dcr-section">
            <SectionHeading number="02" title="Describe the change" description="Give your reviewer the context and reason for this revision." />
            <div className="dcr-field-grid">
              {Object.entries(fieldLabels).map(([name, label], index) => <label className={'dcr-field' + (index === 0 ? ' dcr-field--full' : '')} key={name} htmlFor={'dcr-' + name}>
                <span>{label} <span className="dcr-required">*</span></span>
                <textarea id={'dcr-' + name} name={name} data-field={name} rows={index === 0 ? 2 : 3} value={form[name]} {...invalid(name)}
                  placeholder={index === 0 ? 'e.g. Section 4.2 — inspection frequency is once per shift' : index === 1 ? 'e.g. Change the inspection frequency to every hour' : 'e.g. Updated customer requirement or audit finding'}
                  onChange={event => set(name, event.target.value)} />
                <FieldError name={name} errors={fieldErrors} />
              </label>)}
            </div>
          </section>

          <section className="dcr-section">
            <SectionHeading number="03" title="Attach files" description="Keep the document to publish separate from the proof supporting it." />
            <div className="dcr-upload-grid">
              <UploadField files={revised ? [revised] : []} savedFiles={existingRevised} onChange={files => chooseFiles('revised_file', files)} disabled={busy || loading} error={fieldErrors.revised_file} />
              <UploadField evidence files={evidence} savedFiles={existingFiles.filter(file => file.kind === 'evidence')} onChange={files => chooseFiles('evidence_files', files)} disabled={busy || loading} error={fieldErrors.evidence_files} />
            </div>
          </section>

          <section className="dcr-section dcr-section--last">
            <SectionHeading number="04" title="Assign review and approval" description="Both people must be selected before you submit." />
            <div className="dcr-field-grid">
              {[['assigned_cft_reviewer', 'Reviewer', 'can_review'], ['assigned_approver', 'Approver', 'can_approve']].map(([name, label, capability]) => <label key={name} className="dcr-field" htmlFor={'dcr-' + name}>
                <span>{label} <span className="dcr-required">*</span></span>
                <select id={'dcr-' + name} name={name} data-field={name} value={form[name]} {...invalid(name)} onChange={event => set(name, event.target.value)}>
                  <option value="">Select {label.toLowerCase()}</option>
                  {users.filter(person => person[capability]).map(person => <option key={person.id} value={person.id}>{person.name} ({person.role})</option>)}
                </select>
                <FieldError name={name} errors={fieldErrors} />
              </label>)}
            </div>
            <p className="dcr-routing"><UserCheck size={16} aria-hidden="true" />Review <ArrowRight size={13} aria-hidden="true" />Approval <ArrowRight size={13} aria-hidden="true" />Publish new version</p>
          </section>

          <details className="dcr-references"><summary><span><FileText size={16} aria-hidden="true" />Form references <span className="dcr-references__optional">Advanced</span></span><ChevronDown size={16} aria-hidden="true" /></summary>
            <div className="dcr-references__fields">{[['form_doc_no', 'Form document number'], ['issue_no_date', 'Issue number / date'], ['rev_no_date', 'Revision number / date']].map(([name, label]) =>
              <label key={name} className="dcr-field" htmlFor={'dcr-' + name}><span>{label}</span><input id={'dcr-' + name} name={name} value={form[name]} onChange={event => set(name, event.target.value)} /></label>)}</div>
          </details>
          <p className="dcr-required-note"><span className="dcr-required">*</span> Required to submit. You can save an incomplete draft.</p>
        </fieldset>
      </div>

      <footer className="dcr-form__footer">
        <div className="dcr-form__footer-left"><button type="button" className="dcr-button dcr-button--quiet" disabled={busy} onClick={onClose}>Cancel</button><span className="dcr-form__lock-note"><LockKeyhole size={14} aria-hidden="true" />Files lock after submission</span></div>
        <div className="dcr-form__footer-actions">
          <button type="submit" value="draft" className="dcr-button dcr-button--secondary" disabled={busy || loading}>{busy && savingDraft ? <Loader2 size={17} className="dcr-spin" /> : <Save size={17} aria-hidden="true" />}{busy && savingDraft ? 'Saving draft…' : 'Save draft'}</button>
          <button type="submit" value="submit" className="dcr-button dcr-button--primary" disabled={busy || loading}>{busy && !savingDraft ? <Loader2 size={17} className="dcr-spin" /> : <Send size={17} aria-hidden="true" />}{busy && !savingDraft ? 'Submitting…' : 'Submit for review'}</button>
        </div>
      </footer>
    </form>
  </dialog>, document.body);
}
