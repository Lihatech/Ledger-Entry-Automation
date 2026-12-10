import React from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  FileSpreadsheet,
  Cog,
  Package,
  Users,
  Ruler,
  ArrowLeft,
} from 'lucide-react';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';

const MODULE_META = {
  'control-plans': {
    title: 'List of Control Plans',
    subtitle: 'Master registry of all process control plans',
    icon: FileSpreadsheet,
    iconBg: '#EFF6FF',
    iconColor: '#2563EB',
  },
  machines: {
    title: 'List of Machines',
    subtitle: 'Master registry of all plant machines and equipment',
    icon: Cog,
    iconBg: '#F0FDF4',
    iconColor: '#16A34A',
  },
  products: {
    title: 'List of Products',
    subtitle: 'Master registry of all manufactured parts and products',
    icon: Package,
    iconBg: '#FAF5FF',
    iconColor: '#9333EA',
  },
  employees: {
    title: 'List of Employees',
    subtitle: 'Master registry of all employees and operators',
    icon: Users,
    iconBg: '#ECFEFF',
    iconColor: '#0891B2',
  },
  'instruments-gauges': {
    title: 'List of Instruments & Gauges',
    subtitle: 'Master registry of all measuring instruments and gauges',
    icon: Ruler,
    iconBg: '#FEF3C7',
    iconColor: '#D97706',
  },
};

export default function MasterDatabaseModulePage() {
  const { moduleSlug } = useParams();
  const navigate = useNavigate();
  const meta = MODULE_META[moduleSlug] || {
    title: 'Master List',
    subtitle: 'Master Database Module',
    icon: FileSpreadsheet,
    iconBg: '#F1F5F9',
    iconColor: '#475569',
  };
  const IconComponent = meta.icon;

  return (
    <>
      <Header title={meta.title} subtitle={meta.subtitle} />

      <div
        className="page-content"
        style={{
          padding: '28px',
          background: '#F8FAFC',
          minHeight: '100vh',
        }}
      >
        <div style={{ maxWidth: '1400px', margin: '0 auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <Breadcrumbs
              items={[
                { label: 'Master Database', to: '/master-database' },
                { label: meta.title },
              ]}
            />

            <button
              type="button"
              onClick={() => navigate('/master-database')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                background: '#FFFFFF',
                color: '#334155',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <ArrowLeft size={15} />
              Back to Master Database
            </button>
          </div>

          <div
            style={{
              background: '#FFFFFF',
              borderRadius: '16px',
              border: '1px solid #E2E8F0',
              padding: '56px 24px',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                width: 60,
                height: 60,
                borderRadius: '14px',
                background: meta.iconBg,
                color: meta.iconColor,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '16px',
              }}
            >
              <IconComponent size={28} />
            </div>
            <h2 style={{ margin: '0 0 8px', fontSize: '20px', fontWeight: 700, color: '#0F172A' }}>
              {meta.title}
            </h2>
            <p style={{ margin: 0, fontSize: '14px', color: '#64748B', maxWidth: '480px', marginInline: 'auto' }}>
              {meta.subtitle}. Module created — ready to configure columns, data, and actions next.
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
