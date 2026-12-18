// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInboxChallengeReveal } from '@/ui/components/inboxChallengeReveal'
import type { InboxEvent } from '@/domain/progression/inbox'

type Challenge = Extract<InboxEvent, { kind: 'track-challenge' }>
const challenge: Challenge = {
  kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64),
  trackName: 'City Harbor', revision: 'b'.repeat(64), targetTime: 84.382,
}
const action = (root: HTMLElement, name: string) => root.querySelector<HTMLButtonElement>(`[data-action="inbox-challenge-${name}"]`)

afterEach(() => vi.useRealTimers())

describe('inbox challenge reveal', () => {
  it('reveals details after opening when no reaction was sent', () => {
    vi.useFakeTimers()
    const race = vi.fn()
    const reveal = createInboxChallengeReveal(challenge, { race }, new AbortController().signal)
    try {
      expect(reveal.element.dataset.phase).toBe('opening')
      expect(reveal.element.textContent).not.toContain(challenge.trackName)
      expect(action(reveal.element, 'race')).toBeNull()
      vi.runAllTimers()
      expect(reveal.element.dataset.phase).toBe('details')
      expect(reveal.element.querySelector('.inbox-challenge-track')?.textContent).toBe(challenge.trackName)
      expect(reveal.element.querySelector('.inbox-challenge-reaction')).toBeNull()
      action(reveal.element, 'race')?.click()
      expect(action(reveal.element, 'back')).toBeNull()
      expect(race).toHaveBeenCalledOnce()
      expect(action(reveal.element, 'race')?.textContent).toBe('Race challenge')
    } finally { reveal.dispose() }
  })

  it('displays a starter portrait from the compatible challenge field', () => {
    vi.useFakeTimers()
    const reveal = createInboxChallengeReveal({ ...challenge, senderStarterAvatar: { starterId: 'starter:rebel', rarity: 'Common' } }, {}, new AbortController().signal)
    try {
      vi.runAllTimers()
      expect(reveal.element.querySelector('.inbox-racer-identity .racer-portrait')?.getAttribute('data-rarity')).toBe('Common')
      expect(reveal.element.querySelector('.inbox-racer-identity img')?.getAttribute('src')).toContain('rebel')
    } finally { reveal.dispose() }
  })

  it.each(['smile', 'seriously'] as const)('shows the %s reaction before revealing details', reaction => {
    vi.useFakeTimers()
    const reveal = createInboxChallengeReveal({ ...challenge, reaction }, {}, new AbortController().signal)
    try {
      vi.advanceTimersToNextTimer()
      expect(reveal.element.dataset.phase).toBe('reaction')
      expect(reveal.element.querySelector('.inbox-challenge-reaction .race-reaction')?.getAttribute('aria-label')).toBe(reaction)
      expect(reveal.element.textContent).not.toContain(challenge.trackName)
      vi.runAllTimers()
      expect(reveal.element.dataset.phase).toBe('details')
      expect(action(reveal.element, 'race')).toBeNull()
    } finally { reveal.dispose() }
  })

  it('settles the same reaction into the verified reply margin without spoiling it early', () => {
    vi.useFakeTimers()
    const reveal = createInboxChallengeReveal({ ...challenge, previousTargetTime: 85.382, senderAvatar: { car: 'red', rarity: 'Legendary' }, reaction: 'taunt' },
      { race: vi.fn() }, new AbortController().signal)
    try {
      expect(reveal.element.textContent).not.toContain('1.000')
      vi.advanceTimersToNextTimer()
      const reaction = reveal.element.querySelector('.race-reaction')
      expect(reaction).not.toBeNull()
      expect(reveal.element.textContent).not.toContain('1.000')
      expect(reveal.element.textContent).not.toContain(challenge.trackName)
      vi.runAllTimers()
      expect(reveal.element.querySelector('.race-reaction')).toBe(reaction)
      expect(reveal.element.querySelector('.inbox-challenge-gap')?.textContent).toBe('1.000s')
      expect(reveal.element.textContent).toContain('Racer One beat you by')
      expect(action(reveal.element, 'race')?.textContent).toBe('GET REVENGE')
      expect(reveal.element.querySelector('.racer-portrait img')).not.toBeNull()
      expect(reveal.element.textContent).toContain('01:25.382')
      expect(reveal.element.textContent).toContain('01:24.382')
    } finally { reveal.dispose() }
  })

  it('skips the animation and cancels pending transitions on abort', () => {
    vi.useFakeTimers()
    const abort = new AbortController()
    const reveal = createInboxChallengeReveal({ ...challenge, reaction: 'seriously' }, {}, abort.signal)
    vi.advanceTimersToNextTimer()
    action(reveal.element, 'skip')?.click()
    expect(reveal.element.dataset.phase).toBe('details')
    abort.abort()
    vi.runAllTimers()
    expect(reveal.element.dataset.phase).toBe('details')
    reveal.dispose()
  })

  it('does not update a disposed or aborted opening', () => {
    vi.useFakeTimers()
    const abort = new AbortController()
    const reveal = createInboxChallengeReveal({ ...challenge, reaction: 'smile' }, {}, abort.signal)
    abort.abort()
    vi.runAllTimers()
    expect(reveal.element.dataset.phase).toBe('opening')
    expect(reveal.element.textContent).not.toContain(challenge.trackName)
    reveal.dispose()
  })
})
