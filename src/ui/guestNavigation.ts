import type { AppCommand } from '@/application/appState'
import type { UiControllerPort } from './uiHostPorts'

/** UI affordance only. The server remains the authority for restricted actions. */
function restricted(command: AppCommand): boolean {
  switch (command.type) {
    case 'open-forge-pass':
    case 'open-friends':
    case 'open-inbox':
    case 'open-track-publication':
    case 'open-profile-avatar':
    case 'set-profile-avatar':
    case 'prepare-weekly-cup':
    case 'start-weekly-cup':
    case 'restart-verified-cup':
    case 'abandon-verified-cup':
    case 'cup-publish-completed':
      return true
    case 'open-inbox-action':
      return command.action.kind === 'view-friends' || command.action.kind === 'view-racer-cards'
    default:
      return false
  }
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
