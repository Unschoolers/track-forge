import { vi } from 'vitest'

// In-memory adapters and DOM observers usually settle on the next turn.
// Keep Vitest's immediate check, timeout and last assertion failure.
export function waitForUpdate<T>(assertion: () => T) {
  return vi.waitFor(assertion, { interval: 5 })
}
