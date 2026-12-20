import { describe, expect, it } from 'vitest'
import { isExpectedRehearsalTransition } from '@/ui/rehearsalTransition'

const owner = 'player'
const live = { userId: owner }
const first = { userId: owner, rehearsal: { runId: 'first' } }
const second = { userId: owner, rehearsal: { runId: 'second' } }

describe('rehearsal navigation transitions', () => {
  it('accepts start and close only with the expected generation and run change', () => {
    expect(isExpectedRehearsalTransition('start', owner, 4, undefined, first, first, 5)).toBe(true)
    expect(isExpectedRehearsalTransition('close', owner, 5, 'first', live, live, 6)).toBe(true)
    expect(isExpectedRehearsalTransition('start', owner, 4, undefined, first, first, 6)).toBe(false)
    expect(isExpectedRehearsalTransition('close', owner, 5, 'first', first, first, 6)).toBe(false)
  })
  it('requires advancement to remain in the same run and generation', () => {
    expect(isExpectedRehearsalTransition('advance', owner, 5, 'first', first, first, 5)).toBe(true)
    expect(isExpectedRehearsalTransition('advance', owner, 5, 'first', second, second, 5)).toBe(false)
    expect(isExpectedRehearsalTransition('advance', owner, 5, 'first', first, first, 6)).toBe(false)
  })
  it('rejects a switched account or a snapshot that differs from the response', () => {
    expect(isExpectedRehearsalTransition('start', owner, 4, undefined, first, { ...first, userId: 'other' }, 5)).toBe(false)
    expect(isExpectedRehearsalTransition('start', owner, 4, undefined, first, second, 5)).toBe(false)
    expect(isExpectedRehearsalTransition('close', owner, 5, 'first', live, null, 6)).toBe(false)
  })
})
