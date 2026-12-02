// Opens the screen a notification points at: the weekly digest opens Offers near me.
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';

import { showNotificationsInApp } from '@/lib/push';

export function NotificationTaps() {
  const last = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    showNotificationsInApp();
  }, []);
  useEffect(() => {
    if (!last) return;
    const id = last.notification.request.identifier;
    const path = last.notification.request.content.data?.path;
    if (handled.current === id || typeof path !== 'string' || !path.startsWith('/')) return;
    handled.current = id;
    router.push(path);
  }, [last]);
  return null;
}
