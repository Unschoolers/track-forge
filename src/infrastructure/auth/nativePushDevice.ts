import { Capacitor, registerPlugin } from '@capacitor/core'
import type { PushNotificationDevice } from '@/application/progression/pushNotificationPreferences'

const nativePush = registerPlugin<PushNotificationDevice>('TrackForgePush')

export function createNativePushDevice(): PushNotificationDevice | undefined {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('TrackForgePush') ? nativePush : undefined
}
