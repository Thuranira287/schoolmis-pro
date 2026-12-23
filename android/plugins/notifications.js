// Existing API preserved: sendLocalNotification, scheduleFeeReminders
const isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

export async function sendLocalNotification(title, body) {
  if (!isNative) {
    // Browser / Electron without Capacitor — optional Notification API
    try {
      if (typeof Notification !== 'undefined') {
        if (Notification.permission === 'default') await Notification.requestPermission();
        if (Notification.permission === 'granted') new Notification(String(title || ''), { body: String(body || '') });
      }
    } catch { /* ignore */ }
    return;
  }
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  await LocalNotifications.requestPermissions();
  await LocalNotifications.schedule({
    notifications: [{
      id: Date.now() % 100000,
      title: String(title || 'School MIS Pro'),
      body: String(body || ''),
      schedule: { at: new Date(Date.now() + 500) }
    }]
  });
}

export async function scheduleFeeReminders(unpaidStudents) {
  if (!isNative) return;
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  await LocalNotifications.schedule({
    notifications: [{
      id: 9001,
      title: 'Fee Reminder',
      body: `${unpaidStudents} students have outstanding fees`,
      schedule: { at: tomorrow, repeats: true, every: 'day' }
    }]
  });
}
