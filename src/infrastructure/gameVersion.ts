/** Source revision of the shipped game bundle. */
const GIT_REVISION_LENGTH = 40

export function parseGameVersion(value: unknown): string | null {
  return typeof value === 'string' && value.length === GIT_REVISION_LENGTH && !/[^0-9a-f]/.test(value) ? value : null
}

export function readGameVersion(): string | null {
  return parseGameVersion(import.meta.env.TRACKFORGE_GAME_VERSION)
}
