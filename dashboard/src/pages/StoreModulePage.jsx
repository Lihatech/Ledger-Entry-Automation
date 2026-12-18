import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { canOpenPath } from '../utils/access';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import { Package, ArrowRight, Store, ClipboardList } from 'lucide-react';

export default function StoreModulePage() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const storeCards = [
    {
      id: 'inventory-management',
      title: 'Inventory Management',
      badge: 'Incoming Challans & Stock',
      badgeBg: '#F0FDF4',
      badgeColor: '#15803D',
      icon: Package,
      iconBg: '#DCFCE7',
      iconColor: '#16A34A',
      actionText: 'Open Inventory Management',
      link: '/inventory',
    },
    {
      id: 'po-manager',
      title: 'PO Manager',
      badge: 'Orders, Phases & Delivery Load',
      badgeBg: '#EFF6FF',
      badgeColor: '#1D4ED8',
      icon: ClipboardList,
      iconBg: '#DBEAFE',
      iconColor: '#2563EB',
      actionText: 'Open PO Manager',
      link: '/store/po-manager',
    },
  ];

  const visibleCards = storeCards.filter((card) => canOpenPath(user, card.link));

  return (
    <>
      <Header
        title="Store"
        subtitle="Inventory, Warehouse & Stock Management"
      />

      <div className="page-content bg-gradient-animated" style={{ padding: '24px' }}>
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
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
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
                gap: '24px',
              }}
            >
              {visibleCards.map((card) => {
                const CardIcon = card.icon;
                return (
                  <div
                    key={card.id}
                    className="card shadow-hover-elevate transition-all duration-300"
                    style={{
                      background: '#ffffff',
                      border: '1px solid #E2E8F0',
                      borderRadius: '16px',
                      padding: '24px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
                        <div
                          style={{
                            width: '48px',
                            height: '48px',
                            borderRadius: '12px',
                            background: card.iconBg,
                            color: card.iconColor,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <CardIcon size={24} />
                        </div>

                        <span
                          style={{
                            background: card.badgeBg,
                            color: card.badgeColor,
                            fontSize: '11px',
                            fontWeight: '700',
                            padding: '4px 10px',
                            borderRadius: '20px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <span
                            style={{
                              width: '6px',
                              height: '6px',
                              borderRadius: '50%',
                              background: card.badgeColor,
                            }}
                          />
                          {card.badge}
                        </span>
                      </div>

                      <h3 style={{ fontSize: '18px', fontWeight: '800', color: '#0F172A', marginBottom: '24px' }}>
                        {card.title}
                      </h3>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => navigate(card.link)}
                      style={{
                        width: '100%',
                        padding: '12px 16px',
                        borderRadius: '10px',
                        fontSize: '13px',
                        fontWeight: '700',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px',
                        backgroundColor: '#EA580C',
                        borderColor: '#EA580C',
                        color: '#ffffff',
                        cursor: 'pointer',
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
