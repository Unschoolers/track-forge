import { vi } from 'vitest'
import type { FeedbackPort } from '@/application/ports/feedback'

export function raceFeedback() {
  return {
    unlock: vi.fn(),
    setEnabled: vi.fn(),
    handle: vi.fn(),
    silenceContinuous: vi.fn(),
    destroy: vi.fn(),
  } satisfies FeedbackPort
}
