import { Capacitor, CapacitorException, ExceptionCode, registerPlugin } from '@capacitor/core'
import type { PushNotificationDevice } from '@/application/progression/pushNotificationPreferences'

const PLUGIN_NAME = 'TrackForgePush'
const nativePush = registerPlugin<Omit<PushNotificationDevice, 'platform'> & {
  markAutoPrompted(): Promise<void>
  consumeTap(): Promise<unknown>
}>(PLUGIN_NAME)

function nativePushAvailable(): boolean {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable(PLUGIN_NAME)
}

export function createNativePushDevice(): PushNotificationDevice | undefined {
  if (!nativePushAvailable()) return undefined
  return { platform: 'android', state: () => nativePush.state(), requestNotificationPermission: () => nativePush.requestNotificationPermission(),
    markAutoPrompted: () => nativePush.markAutoPrompted(),
    getToken: () => nativePush.getToken(), activate: registration => nativePush.activate(registration), deactivate: () => nativePush.deactivate() }
}

export async function consumeNativePushTap(): Promise<unknown> {
  if (!nativePushAvailable()) return undefined
  try {
    return await nativePush.consumeTap()
  } catch (error) {
    // Older Android binaries expose the registration plugin without the tap method.
    if (error instanceof CapacitorException && error.code === ExceptionCode.Unimplemented) return undefined
    throw error
  }
}
