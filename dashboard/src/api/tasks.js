import api from './axios';

export const getTasks = () => api.get('/api/tasks/');
export const createTask = (data) => api.post('/api/tasks/', data);
export const updateTask = (taskId, data) => api.patch(`/api/tasks/${taskId}/`, data);
export const deleteTask = (taskId) => api.delete(`/api/tasks/${taskId}/`);
export const acceptTask = (taskId) => api.post(`/api/tasks/${taskId}/accept/`);
export const completeTask = (taskId, formData = null) => {
  if (formData) {
    return api.post(`/api/tasks/${taskId}/complete/`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  }
  return api.post(`/api/tasks/${taskId}/complete/`);
};
export const flagIssue = (taskId, issueDescription) => api.post(`/api/tasks/${taskId}/flag_issue/`, { issue_description: issueDescription });
export const resolveIssue = (taskId, data = {}) => api.post(`/api/tasks/${taskId}/resolve_issue/`, data);
