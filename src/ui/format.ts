const millisecondsPerSecond = 1000
const secondsPerMinute = 60
const millisecondTolerance = 1e-6

export function formatRaceTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--.---'
  // Normalize once before splitting the units so rounding tolerance can carry
  // into the next second/minute instead of producing a fourth fractional digit.
  const totalMilliseconds = Math.floor(seconds * millisecondsPerSecond + millisecondTolerance)
  const totalSeconds = Math.floor(totalMilliseconds / millisecondsPerSecond)
  const minutes = Math.floor(totalSeconds / secondsPerMinute)
  const wholeSeconds = totalSeconds % secondsPerMinute
  const milliseconds = totalMilliseconds % millisecondsPerSecond
  return `${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`
}

export function ordinalSuffix(place: number): string {
  if (place % 100 >= 11 && place % 100 <= 13) return 'TH'
  if (place % 10 === 1) return 'ST'
  if (place % 10 === 2) return 'ND'
  if (place % 10 === 3) return 'RD'
  return 'TH'
}


export function formatTrainingTime(value: number | null | undefined): string {
  return value != null && Number.isFinite(value) && value >= 0 ? formatRaceTime(value) : '—'
}

export function formatTrainingGap(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${value < 0 ? '−' : '+'}${formatRaceTime(Math.abs(value))}`
}
