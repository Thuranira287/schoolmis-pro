import { apiFetch } from '../sync/postgres-client.js';

export const getMySchoolDeletionRequest = () => apiFetch('/school-deletion/request');
export const submitSchoolDeletionRequest = (reason = '') => apiFetch('/school-deletion/request', {
  method: 'POST',
  body: JSON.stringify({ reason })
});
export const getSchoolDeletionRequests = () => apiFetch('/school-deletion/requests');
export const initiateSchoolDeletion = (id) => apiFetch(`/school-deletion/requests/${encodeURIComponent(id)}/initiate`, {
  method: 'POST',
  body: JSON.stringify({})
});
export const restoreSchoolDeletion = (id) => apiFetch(`/school-deletion/requests/${encodeURIComponent(id)}/restore`, {
  method: 'POST',
  body: JSON.stringify({})
});
export const getPlatformNotifications = () => apiFetch('/school-deletion/notifications');
export const markPlatformNotificationRead = (id) => apiFetch(`/school-deletion/notifications/${encodeURIComponent(id)}/read`, {
  method: 'PATCH',
  body: JSON.stringify({})
});
