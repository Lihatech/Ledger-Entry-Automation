import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { canOpenPath } from '../utils/access';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import { Package, ArrowRight, Store } from 'lucide-react';

export default function StoreModulePage() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const storeCards = [
    {
      id: 'inventory-management',
      title: 'Inventory Management',
      badge: '● Incoming Challans, Stock & Outward Dispatch',
      badgeBg: '#F0FDF4',
      badgeColor: '#15803D',
      icon: Package,
      iconBg: '#DCFCE7',
      iconColor: '#16A34A',
      description:
        'Track incoming vendor/customer job-work challans, monitor current stock in inventory, record outward dispatches, and print incoming & outward delivery challans.',
      details: [
        'Incoming Challan & Batch Entry',
        'Live In-Inventory vs Discharged Counts',
        'Outward Delivery Challan Printing & History',
      ],
      actionText: 'Open Inventory Management',
      link: '/inventory',
    },
  ];

  const visibleCards = storeCards.filter((card) => canOpenPath(user, card.link));

  return (
    <>
      <Header
        title="Store"
        subtitle="Inventory, Warehouse & Stock Management"
      />

      <div className="page-content bg-gradient-animated" style={{ padding: '28px', background: '#F8FAFC', minHeight: '100vh' }}>
        <div style={{ maxWidth: '1400px', margin: '0 auto' }}>
          <Breadcrumbs items={[{ label: 'Store' }]} />

          {visibleCards.length === 0 ? (
            <div
              className="card"
              style={{
                padding: '48px',
                borderRadius: '16px',
                textAlign: 'center',
                background: '#ffffff',
                border: '1px dashed #cbd5e1',
                minHeight: '300px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <div style={{ background: '#F0FDF4', padding: '16px', borderRadius: '50%', marginBottom: '16px' }}>
                <Store size={36} color="#16a34a" />
              </div>
              <h2 style={{ fontSize: '20px', fontWeight: '700', color: '#0f172a', margin: '0 0 8px 0' }}>
                Store Module
              </h2>
              <p style={{ fontSize: '14px', color: '#64748b', maxWidth: '450px', margin: 0 }}>
                No sub-modules are currently enabled for your account in Store.
              </p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '24px' }}>
              {visibleCards.map((card) => {
                const IconComponent = card.icon;
                return (
                  <div
                    key={card.id}
                    className="card shadow-hover-elevate transition-all duration-300"
                    style={{
                      borderRadius: '16px',
                      padding: '24px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      border: '1px solid #E2E8F0',
                      backgroundColor: '#ffffff',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
                        <div style={{ background: card.iconBg, padding: '12px', borderRadius: '12px' }}>
                          <IconComponent size={26} color={card.iconColor} />
                        </div>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 600,
                            padding: '4px 10px',
                            borderRadius: '999px',
                            background: card.badgeBg,
                            color: card.badgeColor,
                          }}
                        >
                          {card.badge}
                        </span>
                      </div>

                      <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#0F172A', margin: '0 0 8px 0' }}>
                        {card.title}
                      </h3>
                      <p style={{ fontSize: '13.5px', color: '#475569', lineHeight: 1.55, margin: '0 0 16px 0' }}>
                        {card.description}
                      </p>

                      <ul style={{ margin: '0 0 20px 0', paddingLeft: '18px', color: '#64748B', fontSize: '12.5px', lineHeight: 1.7 }}>
                        {card.details.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => navigate(card.link)}
                      style={{
                        width: '100%',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px',
                      }}
                    >
                      <span>{card.actionText}</span>
                      <ArrowRight size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
