import type { AppOverlay } from '../appState'
import type { ArcadeBoard } from '@/domain/playground/arcade'
import type { ArcadeClient } from './arcadeClient'

type Selection = Extract<AppOverlay, { type: 'arcade' }>
interface Verification {
  readonly request: Promise<ArcadeBoard>
  status: 'pending' | 'verified' | 'failed'
}

// The same completed run can be mounted several times during a cloud refresh.
// Retain its outcome only for the lifetime of that return to Arcade.
const checks = new WeakMap<Selection, Verification>()

export function arcadeVerificationPending(overlay: AppOverlay): boolean {
  return overlay.type === 'arcade' && checks.get(overlay)?.status === 'pending'
}

export function verifyArcadeScore(selection: Selection, client: Pick<ArcadeClient, 'ranked' | 'submit'>, retry = false) {
  const { card, proof } = selection
  if (!card || proof === undefined || !client.ranked()) return
  const last = checks.get(selection)
  if (last && !(retry && last.status === 'failed')) return last.request
  const check: Verification = { status: 'pending', request: client.submit(card, proof) }
  checks.set(selection, check)
  void check.request.then(
    () => { check.status = 'verified' },
    () => { check.status = 'failed' },
  )
  return check.request
}
