import type { RaceLineMessage } from '@/application/calibration/checkRaceLines'
import { createCupLineQueue, type CupLineTask } from '@/application/calibration/cupLineQueue'
import type { RaceLineWitness } from '@/application/calibration/raceLineSearch'
import { button, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createCupLineProgress, createLineMeter } from './cupLineProgress'
import { startRoundSearch } from './cupRoundSearch'

interface LineCheck extends CupLineTask {
  readonly names: readonly string[]
  readonly tracks: readonly string[]
  readonly certified: readonly (number | null)[]
  readonly ready: () => void
  readonly searched: () => void
  readonly download: (json: string, name: string) => void
}

const time = (micros: number) => formatRaceTime(micros / 1_000_000)

function proofPanel(options: LineCheck, progress: ReturnType<typeof createCupLineProgress>) {
  const meter = createLineMeter('Server verification')
  const rows = progress.rounds.map(round => {
    const label = element('small', 'admin-line-verification', 'Looking for a clean finish')
    round.row.append(label)
    return label
  })
  progress.root.prepend(meter.row)
  const certified = new Set<number>()
  function label(index: number, message: string) {
    const node = rows[index]
    if (node) node.textContent = message
  }
  function accepted(index: number, micros: number) {
    if (certified.has(index)) return
    certified.add(index)
    label(index, `Server verified · ${time(micros)}`)
    meter.set(certified.size / rows.length, `${certified.size} of ${rows.length} verified`)
    if (certified.size === rows.length) options.ready()
  }
  meter.set(0, `0 of ${rows.length} verified`)
  options.certified.forEach((micros, index) => { if (micros !== null) accepted(index, micros) })
  const enqueue = createCupLineQueue(options, {
    waiting(index, fraction, phase) {
      label(index, phase === 'waiting' ? `Waiting for replay time · ${Math.floor(100 * fraction)}%` : 'Verifying on server…')
    },
    accepted, failed: (index, error) => label(index, `Verification stopped · ${error}`),
  })
  return (index: number, message: RaceLineMessage) => {
    if (certified.has(index)) return
    if (message.kind === 'first') {
      label(index, 'Queued for server verification')
      void enqueue(index, message)
    }
    if (message.kind === 'done' && !message.best) label(index, 'No clean finish to verify')
    if (message.kind === 'error') label(index, message.error)
  }
}

function lineDetail(message: Extract<RaceLineMessage, {kind: 'search'}>) {
  const { attempts, budget, best } = message
  if (attempts === budget && best) return 'Replaying best line…'
  return `${attempts}/${budget} attempts · ${best ? time(best) : 'Searching'}`
}

export function createCupRaceLineCheck(options: LineCheck) {
  const { draftId, configuration, signal, tracks, names } = options
  const { car, roundSettings } = configuration.snapshot
  const progress = createCupLineProgress('Line optimization', names, 'searches finished')
  const proof = proofPanel(options, progress)
  let finished = 0
  const lines = Array<RaceLineWitness | null>(tracks.length).fill(null)
  const save = button('Export best lines', 'export-race-lines', () => {
    const courses = names.map((name, index) => ({ name, trackId: configuration.snapshot.trackIds[index], best: lines[index] }))
    options.download(JSON.stringify({ version: 1, draftId, revision: configuration.revision, car, roundSettings, courses }), 'cup-racing-lines.json')
  }, 'tf-menu-action')
  save.disabled = true
  progress.root.append(save)
  function receive(index: number, message: RaceLineMessage) {
    if (signal.aborted) return
    proof(index, message)
    if (message.kind === 'first') return
    if (message.kind === 'search') {
      progress.update({ index, completed: Math.min(message.attempts, message.budget - 1), total: message.budget, detail: lineDetail(message) })
      return
    }
    const best = message.kind === 'done' ? message.best : null
    lines[index] = best
    if (++finished === tracks.length) {
      options.searched()
      save.disabled = !lines.some(Boolean)
    }
    const detail = best ? `Local best · ${time(best.timeMicros)}` : message.kind === 'error' ? message.error : 'No finish found in this search'
    progress.update({ index, completed: 1, total: 1, detail })
  }
  tracks.forEach((content, index) => {
    startRoundSearch({ car, content, index, roundSettings }, signal, message => receive(index, message))
  })
  return progress.root
}
