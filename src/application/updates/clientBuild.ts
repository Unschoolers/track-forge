/** Release identities are independent of marketing version strings. */
function positive(value: number): boolean { return Number.isSafeInteger(value) && value > 0 }

export function installedClientHeader(channel: string | undefined, run: number, attempt: number, playCode: number): string | undefined {
  if (channel === 'play') return positive(playCode) ? `play/${playCode}` : undefined
  return positive(run) && positive(attempt) ? `${channel === 'steam' ? 'steam' : 'github'}/${run}.${attempt}` : undefined
}
