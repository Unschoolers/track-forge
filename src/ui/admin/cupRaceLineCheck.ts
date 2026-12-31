import type { RaceLineJob, RaceLineUpdate } from '@/application/calibration/checkRaceLines'
import { button, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createCupLineProgress } from './cupLineProgress'

type Reply = { update: RaceLineUpdate } | { done: true } | { error: string }

function raceLineDetail({ completed, total, timeMicros, error }: RaceLineUpdate) {
  if (error) return error
  if (!completed) return 'Reading track…'
  const time = timeMicros === null ? null : formatRaceTime(timeMicros / 1_000_000)
  if (completed === total) return time ? `Replayed locally · ${time}` : 'No finish found in this search'
  if (completed === total - 1 && time) return `Replaying · ${time}`
  return `${completed}/${total - 1} attempts · ${time ?? 'Looking for a finish'}`
}

export function createCupRaceLineCheck(job: RaceLineJob, names: readonly string[], current: () => boolean) {
  const progress = createCupLineProgress('Racing lines', names)
  const status = element('small', 'admin-muted', 'Checking the stock car locally. Server certification is still required.')
  status.setAttribute('role', 'status')
  const stop = button('Stop search', 'stop-line-search', () => finish('Search stopped. Results are partial.'), 'tf-menu-action')
  progress.root.append(status, stop)
  let worker: Worker | undefined
  let verified = 0
  function finish(message: string) {
    worker?.terminate()
    worker = undefined
    stop.hidden = true
    status.textContent = message
  }
  function receive({ data }: MessageEvent<Reply>) {
    if (!worker) return
    if (!current() || !progress.root.isConnected) return finish('Search stopped.')
    if ('error' in data) return finish(data.error)
    if ('done' in data) return finish(`${verified}/${names.length} stock finishes replayed locally. Server certification is still required.`)
    const { update } = data
    if (update.completed === update.total && update.timeMicros !== null) verified++
    progress.update({ ...update, detail: raceLineDetail(update) })
  }
  try {
    worker = new Worker(new URL('./cupRaceLineWorker.ts', import.meta.url), { type: 'module' })
    worker.addEventListener('message', receive)
    worker.addEventListener('error', () => finish('Race line search failed.'), { once: true })
    worker.postMessage(job)
  } catch (error) { finish(error instanceof Error ? error.message : 'Could not start the race line search.') }
  return progress.root
}
