import { ClipboardList, LayoutDashboard, Download, MoreHorizontal, Plus, Sparkles, Upload, Users } from 'lucide-react';
import './PPCNavigation.css';
import PPCDisclosure from './PPCDisclosure';

const TABS = [
  { id: 'orders', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'entries', label: 'Orders', icon: ClipboardList },
  { id: 'planner', label: 'Insights', icon: Sparkles },
  { id: 'clients', label: 'Clients & Vendors', icon: Users },
];

export default function PPCNavigation({ activeTab, onTabChange, onImport, onExport, onNewOrder, children }) {
  return (
    <>
    <section className="ppc-toolbar" aria-label="PPC controls">
      <div className="ppc-toolbar-main">
        <nav className="ppc-navigation" aria-label="PPC module navigation">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`ppc-nav-link${activeTab === id ? ' active' : ''}`}
              aria-current={activeTab === id ? 'page' : undefined}
              onClick={() => onTabChange(id)}
            >
              <Icon size={16} aria-hidden="true" /> {label}
            </button>
          ))}
        </nav>
        <div className="ppc-toolbar-actions">
          <PPCDisclosure label="More" icon={MoreHorizontal}>
            <button type="button" data-close-disclosure onClick={onImport}><Upload size={16} aria-hidden="true" /> Import sheet</button>
            <button type="button" data-close-disclosure onClick={onExport}><Download size={16} aria-hidden="true" /> Export Excel</button>
          </PPCDisclosure>
          <button type="button" className="ppc-toolbar-action ppc-toolbar-primary" onClick={onNewOrder}>
            <Plus size={16} aria-hidden="true" /> New PO
          </button>
        </div>
      </div>
    </section>
    {children && <div className="ppc-filter-panel">{children}</div>}
    </>
  );
}
