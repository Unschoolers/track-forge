import type { ApiConfig } from '../infrastructure/config.js'
import { beginCupFinalization, reapUnstartedCupWriters } from '../../../../src/domain/race/cupLifecycle.js'
import { changeCupLifecycleChecked, commitCupFinalizationSnapshot, readCupLifecycle } from './cupLifecycleStore.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { CupFinalizingError, withEffectiveCupWindow } from './cupEffectiveSchedule.js'
import { freezeCupStandings } from './cupFrozenStandings.js'

async function closingSelection(config: ApiConfig, week: number, revision: string) {
  const manifest = await readCupManifest(config, week, 'Strong')
  if (!manifest || manifest.revision !== revision) throw new Error('Cup closure revision changed.')
  const selection = await withEffectiveCupWindow(config, { schemaVersion: 1, source: 'published',
    revision, snapshot: manifest.snapshot })
  return { identity: { week, revision, endsAt: (selection.effectiveWindow ?? selection.snapshot).endsAt },
    car: manifest.snapshot.car }
}

/** Internal only: the verified scoring contract must integrate all record
 * writers and account erasure before calling this for a public event.
 * Legacy settlement and the existing early-advance path are unchanged. */
export async function finalizeVerifiedCup(config: ApiConfig, week: number, revision: string, clock = Date.now): Promise<readonly number[]> {
  const { identity, car } = await closingSelection(config, week, revision)
  const state = await changeCupLifecycleChecked(config, week, async current => {
    const fresh = await closingSelection(config, week, revision)
    const now = clock()
    if (fresh.identity.endsAt !== identity.endsAt || now < identity.endsAt) throw new CupFinalizingError()
    if (current.committed) {
      if (current.committed.plan.previous.revision !== revision ||
          current.committed.plan.previous.endsAt !== identity.endsAt ||
          (current.committed.frozenTimes === undefined && !current.committed.verifiedPending)) throw new Error('Invalid committed Cup closure.')
      return current
    }
    return beginCupFinalization(reapUnstartedCupWriters(current, now), identity, now)
  })
  const frozen = state.committed?.frozenTimes ?? state.finalization?.frozenTimes
  if (frozen !== undefined) return frozen
  if (state.writers.some(writer => writer.week === week)) throw new CupFinalizingError()
  const observed = await readCupLifecycle(config, week, 'Strong')
  if (!observed || (!observed.state.finalization && !observed.state.committed?.verifiedPending && observed.state.committed?.frozenTimes === undefined) ||
      observed.state.writers.some(writer => writer.week === week))
    throw new CupFinalizingError()
  const saved = observed.state.finalization?.frozenTimes ?? observed.state.committed?.frozenTimes
  if (saved !== undefined) return saved
  const times = await freezeCupStandings(config, week, car)
  return commitCupFinalizationSnapshot(config, observed, identity, times)
}
