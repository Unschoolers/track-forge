import { decodeSeasonCardFraming, type SeasonCardFraming } from '@/domain/progression/seasonCardFraming'
import { TRACKFORGE_API_BASE } from './apiBase'

const TIMEOUT_MS = 5000

/** The browser honors the endpoint's short Cache-Control lifetime. Share concurrent reads only. */
export function createFramingReader(transport: typeof fetch = fetch) {
  let pending: Promise<SeasonCardFraming> | undefined
  async function read() {
    const response = await transport(`${TRACKFORGE_API_BASE}/trackforge/season-card-framing?scenes=1`, {
      credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`Season card placement unavailable (${response.status}).`)
    const result = decodeSeasonCardFraming(await response.json())
    if (!result) throw new Error('Invalid published season card placement.')
    return result
  }
  return () => {
    pending ??= read().finally(() => { pending = undefined })
    return pending
  }
}
