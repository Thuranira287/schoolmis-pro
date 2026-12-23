self.syncPendingData = async function syncPendingData() {
  const clientsList = await self.clients.matchAll({ type: 'window' });
  clientsList.forEach(client => client.postMessage({ type: 'RUN_BACKGROUND_SYNC' }));
};
