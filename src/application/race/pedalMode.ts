import type { PedalMode } from '@/application/ports/storage'
import type { PartyMode } from '@/domain/party/rules'

/** Hide & Ride needs a neutral throttle for creeping, parking and searching. */
export function racePedalMode(saved: PedalMode | undefined, party: PartyMode | undefined): PedalMode {
  return party === 'hide' ? 'manual' : saved ?? 'auto'
}
