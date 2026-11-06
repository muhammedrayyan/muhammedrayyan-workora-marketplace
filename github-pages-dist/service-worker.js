/* GoWorkora Web Push entry point. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { payload = { body: event.data?.text() || '' }; }
  const title = String(payload.title || 'GoWorkora update').slice(0, 120);
  const body = String(payload.body || 'There is a new update in your GoWorkora account.').slice(0, 240);
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: payload.notification_id ? 'goworkora-' + payload.notification_id : 'goworkora-update',
    data: { action_url: payload.action_url },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const action = typeof event.notification.data?.action_url === 'string'
    && /^#[A-Za-z0-9_/?=&.-]+$/.test(event.notification.data.action_url)
    ? event.notification.data.action_url
    : '#notifications';
  const target = new URL('/' + action, self.location.origin);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === target.origin && 'navigate' in client) {
        await client.navigate(target.href);
        return client.focus();
      }
    }
    return self.clients.openWindow(target.href);
  })());
});
