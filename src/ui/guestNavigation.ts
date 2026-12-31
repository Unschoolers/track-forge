import type { AppCommand } from '@/application/appState'
import type { UiControllerPort } from './uiHostPorts'

/** UI affordance only. The server remains the authority for restricted actions. */
const accountActions = new Set<AppCommand['type']>([
  'open-forge-pass', 'open-friends', 'open-inbox', 'open-track-publication', 'open-profile-avatar', 'set-profile-avatar',
  'review-verified-cup', 'prepare-weekly-cup', 'start-weekly-cup', 'restart-verified-cup', 'abandon-verified-cup', 'cup-publish-completed',
])

function restricted(command: AppCommand): boolean {
  if (command.type === 'open-inbox-action') return command.action.kind === 'view-friends' || command.action.kind === 'view-racer-cards'
  return accountActions.has(command.type)
}

export function guestNavigationController(controller: UiControllerPort, isGuest: () => boolean, prompt: () => void): UiControllerPort {
  return new Proxy(controller, {
    get(target, property) {
      if (property === 'dispatch') return (command: AppCommand) => {
        if (isGuest() && restricted(command)) prompt()
        else target.dispatch(command)
      }
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
