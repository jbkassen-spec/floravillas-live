// Shows a notification when the server taps this phone. It keeps no copies of pages or data.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => e.waitUntil((async () => {
  // The tap is empty. The text comes from our own server, and only while this person is signed in.
  let news = { title: 'Flora Villas', body: 'There is something new for you.', page: 'account.html', id: 'new' };
  try {
    const res = await fetch('api/notices?quiet=1', { cache: 'no-store' });
    const next = res.ok && (await res.json()).notices.find((n) => !n.seen);
    if (next) news = next;
  } catch { /* no connection: show the general text */ }
  await self.registration.showNotification(news.title, { body: news.body, icon: 'icon-192.png', badge: 'icon-192.png', tag: `fv-${news.id}`, data: news.page });
})()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data || 'account.html', self.registration.scope);
  if (url.origin !== self.location.origin) return;
  e.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window' });
    if (!open) return self.clients.openWindow(url.href);
    await open.focus();
    return open.navigate(url.href);
  })());
});
