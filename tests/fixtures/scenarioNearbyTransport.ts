import type { NearbyTransport } from '@/application/multiplayer/nearbyRace'

export function nearbyTransportStub(overrides: Partial<NearbyTransport> = {}): NearbyTransport {
  return {
    subscribe: () => () => undefined,
    host: async () => undefined,
    scan: async () => undefined,
    connect: async () => undefined,
    respond: async () => undefined,
    lock: async () => undefined,
    send: async () => undefined,
    stop: async () => undefined,
    ...overrides,
  }
}
