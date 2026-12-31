import { checkRaceLines, type RaceLineJob } from '@/application/calibration/checkRaceLines'

globalThis.addEventListener('message', (event: MessageEvent<RaceLineJob>) => {
  void checkRaceLines(event.data, update => globalThis.postMessage({ update })).then(
    () => globalThis.postMessage({ done: true }),
    (error: unknown) => globalThis.postMessage({ error: error instanceof Error ? error.message : 'Race line search failed.' }),
  )
}, { once: true })
