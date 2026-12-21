import { TRACK_FORGE_CREATOR } from './track/trackCreator.js'

/** Player-facing names are independent of file formats, protocol IDs and saved creator attribution. */
export const GAME_NAME = 'Wheeligans'
export const PASS_NAME = 'Season Pass'

/** Both the original system credit and the current display name belong to the game. */
export function isReservedPlayerName(normalizedName: string): boolean {
  const lower = normalizedName.toLowerCase()
  return lower === TRACK_FORGE_CREATOR.name.toLowerCase() || lower === GAME_NAME.toLowerCase()
}
