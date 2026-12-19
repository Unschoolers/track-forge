import { Capacitor, registerPlugin } from '@capacitor/core'
import type { GuestRecoveryStorage } from '@/application/progression/guestRecoveryCredential'

interface NativeGuestRecovery {
  readGuestRecovery(): Promise<{ data?: string }>
  createGuestRecovery(options: { data: string }): Promise<{ created: boolean }>
  clearGuestRecovery(options: { data: string }): Promise<{ cleared: boolean }>
}

const plugin = registerPlugin<NativeGuestRecovery>('TrackForgeGoogleIdentity')

export interface NativeGuestRecoveryStorage extends GuestRecoveryStorage {
  clearIfMatches(value: string): Promise<boolean>
}

/** The browser and desktop stores do not currently offer atomic secure creation. */
export function createNativeGuestRecoveryStorage(): NativeGuestRecoveryStorage | undefined {
  if (Capacitor.getPlatform() !== 'android') return undefined
  return {
    read: async () => (await plugin.readGuestRecovery()).data,
    createIfAbsent: async data => (await plugin.createGuestRecovery({ data })).created,
    clearIfMatches: async data => (await plugin.clearGuestRecovery({ data })).cleared,
  }
}
