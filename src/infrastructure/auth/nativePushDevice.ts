import { Capacitor, registerPlugin } from '@capacitor/core'
import type { PushNotificationDevice } from '@/application/progression/pushNotificationPreferences'

const nativePush = registerPlugin<Omit<PushNotificationDevice, 'platform'> & { markAutoPrompted(): Promise<void> }>('TrackForgePush')

export function createNativePushDevice(): PushNotificationDevice | undefined {
  if (Capacitor.getPlatform() !== 'android' || !Capacitor.isPluginAvailable('TrackForgePush')) return undefined
  return { platform: 'android', state: () => nativePush.state(), requestNotificationPermission: () => nativePush.requestNotificationPermission(),
    markAutoPrompted: () => nativePush.markAutoPrompted(),
    getToken: () => nativePush.getToken(), activate: registration => nativePush.activate(registration), deactivate: () => nativePush.deactivate() }
}
