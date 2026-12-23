import api from './axios';

export const getPOClients = () => api.get('/api/purchase/clients/');
export const createPOClient = (data) => api.post('/api/purchase/clients/', data);

export const getPOVendors = () => api.get('/api/purchase/vendors/');
export const createPOVendor = (data) => api.post('/api/purchase/vendors/', data);

export const getPOPhases = () => api.get('/api/purchase/phases/');
export const createPOPhase = (data) => api.post('/api/purchase/phases/', data);
export const updatePOPhase = (id, data) => api.patch(`/api/purchase/phases/${id}/`, data);
export const deletePOPhase = (id) => api.delete(`/api/purchase/phases/${id}/`);

export const getPOItems = (params = {}) => api.get('/api/purchase/items/', { params });
export const createPOItem = (data) => api.post('/api/purchase/items/', data);
export const updatePOItem = (id, data) => api.patch(`/api/purchase/items/${id}/`, data);
export const deletePOItem = (id) => api.delete(`/api/purchase/items/${id}/`);

export const receivePOStock = (id, data) => api.post(`/api/purchase/items/${id}/receive_stock/`, data);
export const updatePOPhaseQty = (id, data) => api.post(`/api/purchase/items/${id}/update_phase_qty/`, data);
export const sendPOReminder = (id, data) => api.post(`/api/purchase/items/${id}/send_reminder/`, data);
export const bulkUpdatePOItems = (data) => api.post('/api/purchase/items/bulk_update/', data);
export const getPOSummary = () => api.get('/api/purchase/items/summary/');
export const getPOAIInsights = (refresh = false) =>
  api.get('/api/purchase/items/ai_insights/', { params: refresh ? { refresh: 'true' } : {} });
export const askPOAI = (question) =>
  api.post('/api/purchase/items/ai_ask/', { question });
export const checkPOFeasibility = (data) => api.post('/api/purchase/items/check_feasibility/', data);

export const importPOExcel = (formData) =>
  api.post('/api/purchase/items/import_excel/', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });

export const exportPOExcel = (params = {}) =>
  api.get('/api/purchase/items/export_excel/', { params, responseType: 'blob' });

export const getPOPunctuality = (params = {}) => api.get('/api/purchase/items/punctuality/', { params });

export const getPOPerformance = (params = {}) => api.get('/api/purchase/items/performance/', { params });
export const getPOItem = (id) => api.get(`/api/purchase/items/${id}/`);
export const getPOCompletionCards = (params = {}) => api.get('/api/purchase/items/completion_cards/', { params });
