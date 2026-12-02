// The weekly digest by push notification, switched on and off from the Me tab. We keep this
// phone's Expo push token and the city to tell it about, never its location.
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { supabase } from './supabase';

const KEY = 'digest-push-token';
const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;

/** Show notifications that arrive while the app is open, too. */
export function showNotificationsInApp() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

export async function digestIsOn(): Promise<boolean> {
  const token = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!token) return false;
  const { data } = await supabase.from('push_tokens').select('token').eq('token', token).maybeSingle();
  return Boolean(data);
}

/** Switch the digest on for this phone. Returns why it couldn't be, or null when it's on. */
export async function turnOnDigest(city: string): Promise<string | null> {
  if (!Device.isDevice) return 'Notifications need a real phone, not a simulator.';
  if (!projectId) return "This version of the app can't receive notifications yet.";
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('digest', { name: 'Weekly digest', importance: AndroidImportance.DEFAULT });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== 'granted') return 'Notifications are off for ratemyGuin. You can turn them on in Settings.';
  let token: string;
  try {
    ({ data: token } = await Notifications.getExpoPushTokenAsync({ projectId }));
  } catch {
    // No Apple push key for this app yet, or no connection.
    return "Notifications aren't set up for this version of the app yet. Please try again later.";
  }
  const { error } = await supabase.rpc('save_push_token', { p_token: token, p_city: city, p_platform: Platform.OS === 'ios' ? 'ios' : 'android' });
  if (error) return 'Please sign in again, then try once more.';
  await AsyncStorage.setItem(KEY, token).catch(() => {});
  return null;
}

/** Switch the digest off for this phone, and forget its token. */
export async function turnOffDigest() {
  const token = await AsyncStorage.getItem(KEY).catch(() => null);
  if (token) await supabase.from('push_tokens').delete().eq('token', token);
  await AsyncStorage.removeItem(KEY).catch(() => {});
}
