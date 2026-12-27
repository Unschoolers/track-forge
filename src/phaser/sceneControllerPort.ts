import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Unsubscribe } from '@/application/eventBus'

export interface SceneControllerPort {
  snapshot(): AppSnapshot
  dispatch(command: AppCommand): void
  subscribe(listener: (snapshot: AppSnapshot) => void): Unsubscribe
}
