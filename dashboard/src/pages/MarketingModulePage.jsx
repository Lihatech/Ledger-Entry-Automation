import React from 'react';
import { useNavigate } from 'react-router-dom';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import { ArrowRight, ClipboardList } from 'lucide-react';

export default function MarketingModulePage() {
  const navigate = useNavigate();

  const cards = [
    {
      id: 'add-purchase-order',
      title: 'Add Purchase Order',
      badge: 'New Client PO & Phase Route',
      badgeBg: '#EFF6FF',
      badgeColor: '#1D4ED8',
      icon: ClipboardList,
      iconBg: '#DBEAFE',
      iconColor: '#2563EB',
      actionText: 'Add Purchase Order',
      link: '/marketing/add-po',
    },
  ];

  return (
    <>
      <Header
        title="Marketing"
        subtitle="Sales & Customer Purchase Order Intake"
      />

      <div className="page-content bg-gradient-animated" style={{ padding: '24px' }}>
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
          <Breadcrumbs items={[{ label: 'Marketing' }]} />

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
              gap: '24px',
            }}
          >
            {cards.map((card) => {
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
        </div>
      </div>
    </>
  );
}
