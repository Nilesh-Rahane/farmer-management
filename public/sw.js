/**
 * Farm Ledger - Agricultural Service Worker
 * Handles real-time Web Push Notifications and offline navigation
 */

self.addEventListener('install', (event) => {
  // Activate worker immediately
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Claim active clients immediately
  event.waitUntil(self.clients.claim());
});

/**
 * Handle incoming Web Push notification event
 */
self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { title: 'Farm Ledger Weather Alert', body: event.data.text() };
    }
  } else {
    data = {
      title: 'Farm Ledger Weather Alert',
      body: 'Weather forecast updated for your farm location.',
    };
  }

  const title = data.title || 'Farm Ledger Weather Alert';
  const options = {
    body: data.body || '',
    icon: data.icon || '/images/icons/icon-192.png',
    badge: data.badge || '/images/icons/badge-72.png',
    tag: data.tag || 'farm-ledger-weather-alert',
    renotify: true,
    data: data.data || { url: '/#weather' },
    actions: data.actions || [
      { action: 'open', title: 'View Alert' },
      { action: 'close', title: 'Dismiss' },
    ],
    vibrate: [200, 100, 200],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

/**
 * Handle notification click event
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'close') {
    return;
  }

  const targetUrl = (event.notification.data && event.notification.data.url) ? event.notification.data.url : '/#weather';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      // Check if there is already a window open
      for (const client of windowClients) {
        if (client.url && 'focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      // If no window open, open new window
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

