import { describe, expect, it } from 'vitest'
import { FORGE_PASS } from '@/domain/progression/forgePass'
import { canShowRehearsalControls, isExpectedRehearsalTransition, type RehearsalAccount, type RehearsalAction } from '@/ui/rehearsalTransition'

const owner = 'player'
const live = { userId: owner }
const first = { userId: owner, rehearsal: { runId: 'first' } }
const second = { userId: owner, rehearsal: { runId: 'second' } }

function check(kind: RehearsalAction, before: { epoch: number; runId: string | undefined },
  result: RehearsalAccount, current: RehearsalAccount | null, epoch: number) {
  return isExpectedRehearsalTransition(kind, { owner, ...before }, { result, current, epoch })
}

describe('rehearsal navigation transitions', () => {
  it('accepts start and close only with the expected generation and run change', () => {
    const before = { epoch: 4, runId: undefined }
    expect(check('start', before, first, first, 5)).toBe(true)
    expect(check('start', before, first, first, 6)).toBe(false)
    expect(check('close', { epoch: 5, runId: 'first' }, live, live, 6)).toBe(true)
    expect(check('close', { epoch: 5, runId: 'first' }, first, first, 6)).toBe(false)
  })
  it('requires advancement to remain in the same run and generation', () => {
    const before = { epoch: 5, runId: 'first' }
    expect(check('advance', before, first, first, 5)).toBe(true)
    expect(check('advance', before, second, second, 5)).toBe(false)
    expect(check('advance', before, first, first, 6)).toBe(false)
  })
  it('rejects a switched account or a snapshot that differs from the response', () => {
    const before = { epoch: 4, runId: undefined }
    expect(check('start', before, first, { ...first, userId: 'other' }, 5)).toBe(false)
    expect(check('start', before, first, second, 5)).toBe(false)
    expect(check('close', { epoch: 5, runId: 'first' }, live, null, 6)).toBe(false)
  })
})

it('shows controls for an active scoped response without an availability marker', () => {
  const now = FORGE_PASS.startsAt - 2
  expect(canShowRehearsalControls({ rehearsalAvailable: true }, now)).toBe(true)
  expect(canShowRehearsalControls({ rehearsal: { expiresAt: now + 1 } }, now)).toBe(true)
  expect(canShowRehearsalControls({ rehearsal: { expiresAt: now } }, now)).toBe(false)
  expect(canShowRehearsalControls({}, now)).toBe(false)
  expect(canShowRehearsalControls({ rehearsalAvailable: true }, FORGE_PASS.startsAt)).toBe(false)
})
