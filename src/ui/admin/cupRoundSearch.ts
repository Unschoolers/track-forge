import type { RaceLineJob, RaceLineMessage } from '@/application/calibration/checkRaceLines'

function startRoundSearch(job: RaceLineJob, signal: AbortSignal, emit: (message: RaceLineMessage) => void) {
  let worker: Worker | undefined
  function close() {
    worker?.terminate()
    worker = undefined
    signal.removeEventListener('abort', close)
  }
  function fail(error: string) {
    close()
    emit({ kind: 'error', error })
  }
  if (signal.aborted) return
  try {
    worker = new Worker(new URL('./cupRaceLineWorker.ts', import.meta.url), { type: 'module' })
    signal.addEventListener('abort', close, { once: true })
    worker.addEventListener('message', ({ data }: MessageEvent<RaceLineMessage>) => {
      if (!worker) return
      if (data.kind === 'done' || data.kind === 'error') close()
      emit(data)
    })
    worker.addEventListener('error', () => { if (worker) fail('Race line worker failed.') }, { once: true })
    worker.postMessage(job)
  } catch (error) { fail(error instanceof Error ? error.message : 'Could not start the search.') }
}

const MAX_SEARCH_WORKERS = 2

/** Keep one worker per active course without loading the simulator twelve times. */
export function createRoundSearchQueue(signal: AbortSignal) {
  const pending: (() => void)[] = []
  let running = 0
  function pump() {
    if (signal.aborted || running >= MAX_SEARCH_WORKERS) return
    pending.shift()?.()
  }
  return (job: RaceLineJob, emit: (message: RaceLineMessage) => void) => {
    pending.push(() => {
      running++
      startRoundSearch(job, signal, message => {
        emit(message)
        if (message.kind !== 'done' && message.kind !== 'error') return
        running--
        pump()
      })
    })
    pump()
  }
}
