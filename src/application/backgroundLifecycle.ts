import type { AppCommand, AppSnapshot } from '@/application/appState'

interface BackgroundController {
  snapshot(): Pick<AppSnapshot, 'mode' | 'overlay' | 'shopTrial'>
  dispatch(command: AppCommand): void
}

export function handleBackground(controller: BackgroundController): void {
  const snapshot = controller.snapshot()
  if (snapshot.mode === 'race' && snapshot.overlay.type !== 'results') {
    controller.dispatch({ type: snapshot.shopTrial ? 'go-home' : 'pause-race' })
  }
}
