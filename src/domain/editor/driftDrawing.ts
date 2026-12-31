import { MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS, normalizeDriftLayout, type Layout } from '@/domain/race/driftLayouts'

export function layoutIssue(layout: Layout): string | undefined {
  try {
    normalizeDriftLayout(layout)
    return undefined
  } catch (error: unknown) {
    switch (error instanceof Error ? error.message : undefined) {
      case 'Invalid drift point count':
        return layout.routeKind === 'circuit' ? 'Add at least 3 points.' : 'Add at least 2 points.'
      case 'Invalid drift point placement':
        return 'Keep points farther apart.'
      case 'Drift course is too long':
        return 'Shorten the course.'
      case 'Drift sections overlap':
        return 'Leave more space between sections.'
      case 'Invalid drift lap count':
        return 'Set a valid lap count.'
      case 'Invalid drift time limit':
        return `Set the time limit to ${MIN_DRIFT_SECONDS}–${MAX_DRIFT_SECONDS} seconds.`
      default:
        return 'Check the route layout.'
    }
  }
}
