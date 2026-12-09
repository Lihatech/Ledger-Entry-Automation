import api from './axios';

export const getOOCTrend = (days = 7, plantId) =>
  api.get('/api/analytics/ooc-trend/', { params: { days, plant: plantId } });

export const getReport = (fromDate, toDate, machineCode) =>
  api.get('/api/analytics/report/', {
    params: { from: fromDate, to: toDate, machine: machineCode },
  });

export const getMachinePerformance = (machineId, days = 30) =>
  api.get(`/api/analytics/machine/${machineId}/performance/`, {
    params: { days },
  });

export const getOperatorStats = (operatorId, days = 30) =>
  api.get(`/api/analytics/operator/${operatorId}/stats/`, {
    params: { days },
  });

export const getParameterOOCRate = (partNumber) =>
  api.get('/api/analytics/parameters/ooc-rate/', {
    params: { part: partNumber },
  });

export const getDailyCompletedReports = (params) =>
  api.get('/api/analytics/daily-completed-reports/', { params });

export const getDailyCompletedReportOptions = () =>
  api.get('/api/analytics/daily-completed-report-options/');

export const getPdiReports = (params) =>
  api.get('/api/inspections/pdi/reports/', { params });

export const getPdiReport = (reportId) =>
  api.get(`/api/inspections/pdi/reports/${reportId}/`);

export const downloadPdiReportExcel = (reportId) =>
  api.get(`/api/inspections/pdi/reports/${reportId}/xlsx/`, { responseType: 'blob' });

export const getPdiFinalOptions = () =>
  api.get('/api/inspections/pdi/final-options/');

export const createPdiReport = (payload) =>
  api.post('/api/inspections/pdi/reports/create/', payload);

export const savePdiReading = (reportId, payload) =>
  api.post(`/api/inspections/pdi/reports/${reportId}/readings/`, payload);

export const submitPdiReport = (reportId) =>
  api.post(`/api/inspections/pdi/reports/${reportId}/submit/`);

