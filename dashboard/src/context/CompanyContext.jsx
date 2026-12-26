import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { getCompanyDetails } from '../api/company';
import { useAuth } from './AuthContext';

const CompanyContext = createContext();

export const useCompany = () => {
  return useContext(CompanyContext);
};

export const CompanyProvider = ({ children }) => {
  const { user } = useAuth();
  const [companyName, setCompanyName] = useState('Liha Tech Factory 1');
  const [companyCode, setCompanyCode] = useState('LIHA-F1');
  const [logoUrl, setLogoUrl] = useState('');
  const [shiftHours, setShiftHours] = useState(8);
  const [totalShiftsPerDay, setTotalShiftsPerDay] = useState(3);

  const fetchCompany = useCallback(() => {
    let mounted = true;
    getCompanyDetails()
      .then((res) => {
        if (!mounted) return;
        const compData = res?.data?.results || res?.data;
        if (compData && compData.length > 0) {
          const primary = compData[0];
          setCompanyName(primary.name || 'Liha Tech Factory 1');
          setCompanyCode(primary.code || 'LIHA-F1');
          setLogoUrl(primary.logo_url || '');
          const hrs = Number(primary.shift_hours) === 12 ? 12 : 8;
          setShiftHours(hrs);
          setTotalShiftsPerDay(hrs === 12 ? 2 : 3);
        }
      })
      .catch((err) => {
        console.error("Failed to load company details:", err);
      });
    return () => { mounted = false; };
  }, []);

  // Dynamically update browser tab favicon and touch icons if custom logo_url is provided
  useEffect(() => {
    if (logoUrl) {
      const iconLinks = document.querySelectorAll("link[rel*='icon'], link[rel='apple-touch-icon']");
      iconLinks.forEach((link) => {
        link.href = logoUrl;
      });
    }
  }, [logoUrl]);

  // Only fetch after the user is authenticated
  useEffect(() => {
    if (!user) return;
    const cleanup = fetchCompany();
    return cleanup;
  }, [user, fetchCompany]);

  const value = useMemo(
    () => ({
      companyName,
      companyCode,
      logoUrl,
      shiftHours,
      totalShiftsPerDay,
      availableShifts: shiftHours === 12 ? ['I', 'II'] : ['I', 'II', 'III'],
      refreshCompany: fetchCompany,
    }),
    [companyName, companyCode, logoUrl, shiftHours, totalShiftsPerDay, fetchCompany]
  );

  return (
    <CompanyContext.Provider value={value}>
      {children}
    </CompanyContext.Provider>
  );
};
