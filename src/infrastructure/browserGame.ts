import browserGame from '../../config/browser-game.json'

export const BROWSER_GAME_ORIGIN = browserGame.origin

// The shared itch player can launch the standalone game, but never receives
// its credentials or a reference to the authenticated window.
export function playOnlineAction(origin: string, open: typeof window.open): (() => void) | undefined {
  if (origin !== 'https://html-classic.itch.zone') return undefined
  return () => { open(BROWSER_GAME_ORIGIN, '_blank', 'noopener,noreferrer') }
}
