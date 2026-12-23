import { useEffect, useRef } from 'react';

export default function PPCDisclosure({ label, icon: Icon, count = 0, children, align = 'right' }) {
  const ref = useRef(null);
  useEffect(() => {
    const dismiss = (event) => {
      if (ref.current && !ref.current.contains(event.target)) ref.current.open = false;
    };
    const escape = (event) => {
      if (event.key === 'Escape' && ref.current?.open) {
        ref.current.open = false;
        ref.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  return (
    <details ref={ref} className="ppc-disclosure" onClick={(event) => {
      if (event.target.closest('button[data-close-disclosure]')) ref.current.open = false;
    }}>
      <summary>{Icon && <Icon size={16} aria-hidden="true" />}{label}{count > 0 && <span className="ppc-filter-count">{count}</span>}</summary>
      <div className={`ppc-disclosure-panel ppc-disclosure-${align}`}>{children}</div>
    </details>
  );
}
