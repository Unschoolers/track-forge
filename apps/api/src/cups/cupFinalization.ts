import type { ApiConfig } from '../infrastructure/config.js'
import { beginCupFinalization, reapUnstartedCupWriters, type CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { changeCupLifecycleChecked, commitCupFinalizationSnapshot, readCupLifecycle } from './cupLifecycleStore.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { CupFinalizingError, withEffectiveCupWindow } from './cupEffectiveSchedule.js'
import { sameCupClosingIdentity, type CupClosingIdentity } from '../../../../src/domain/race/cupProofReservation.js'
import { freezeCupStandings } from './cupFrozenStandings.js'

async function closingSelection(config: ApiConfig, week: number, revision: string) {
  const manifest = await readCupManifest(config, week, 'current')
  if (!manifest || manifest.revision !== revision) throw new Error('Cup closure revision changed.')
  const selection = await withEffectiveCupWindow(config, { schemaVersion: 1, source: 'published',
    revision, snapshot: manifest.snapshot })
  return { identity: { week, revision, endsAt: (selection.effectiveWindow ?? selection.snapshot).endsAt },
    car: manifest.snapshot.car }
}

function closeObservedGate(current: CupLifecycle, identity: CupClosingIdentity, now: number): CupLifecycle | undefined {
  if (now < identity.endsAt) throw new CupFinalizingError()
  if (current.committed) {
    if (!sameCupClosingIdentity(current.committed.plan.previous, identity) ||
        (current.committed.frozenTimes === undefined && !current.committed.verifiedPending))
      throw new Error('Invalid committed Cup closure.')
    return current
  }
  const fresh = reapUnstartedCupWriters(current, now)
  if (fresh.writers.some(writer => writer.week === identity.week && writer.purpose === 'schedule'))
    throw new CupFinalizingError()
  return beginCupFinalization(fresh, identity, now)
}

function readyToFreeze(state: CupLifecycle, identity: CupClosingIdentity): boolean {
  const closure = state.finalization ?? state.committed?.plan.previous
  return !!closure && sameCupClosingIdentity(closure, identity) &&
    !state.writers.some(writer => writer.week === identity.week)
}

/** Use the same gate for natural and early closure. No result is frozen while
 * an accepted proof or score mutation still holds the previous-week fence. */
export async function finalizeVerifiedCup(config: ApiConfig, week: number, revision: string, clock = Date.now): Promise<readonly number[]> {
  const { identity, car } = await closingSelection(config, week, revision)
  const state = await changeCupLifecycleChecked(config, week, async current => {
    const fresh = await closingSelection(config, week, revision)
    if (!sameCupClosingIdentity(fresh.identity, identity)) throw new CupFinalizingError()
    return closeObservedGate(current, identity, clock())
  })
  const frozen = state.committed?.frozenTimes ?? state.finalization?.frozenTimes
  if (frozen !== undefined) return frozen
  if (state.writers.some(writer => writer.week === week)) throw new CupFinalizingError()
  const observed = await readCupLifecycle(config, week, 'current')
  if (!observed || !readyToFreeze(observed.state, identity)) throw new CupFinalizingError()
  const saved = observed.state.finalization?.frozenTimes ?? observed.state.committed?.frozenTimes
  if (saved !== undefined) return saved
  const times = await freezeCupStandings(config, week, car)
  return commitCupFinalizationSnapshot(config, observed, identity, times)
}
