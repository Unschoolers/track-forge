import { isRaceLapCount } from '@/domain/race/raceLaps'
import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import { type CupRoundSettings, MAX_CUP_ROUND_LAPS } from '@/domain/race/cupRoundSettings'
import { MAX_DRIFT_CALIBRATION_BYTES } from '@/domain/race/driftCupPrivateDraft'
import { circuit, driftTrack, type Layout, normalizeDriftLayout, sprint } from '@/domain/race/driftLayouts'
import { encodeTrackFile } from '@/domain/track/trackFile'
import { element } from '@/ui/dom'

interface Course {
  name: string
  settings: CupRoundSettings
  seconds: number
  content: string
}

function course(name: string, layout: Layout): Course {
  if (!isRaceLapCount(layout.laps) || layout.laps > MAX_CUP_ROUND_LAPS) throw new Error('Choose a Drift course with at most five laps.')
  return { name, settings: { laps: layout.laps, weather: 'clear', lighting: 'day' },
    seconds: layout.seconds, content: encodeTrackFile({ ...driftTrack(layout), name }) }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Imports geometry and the clock only. Recompute all evidence for the featured car. */
function importCourses(value: unknown): Course[] {
  if (!record(value)) throw new Error('Invalid Drift file.')
  const source = record(value.calibration) && Array.isArray(value.calibration.courses) ? value.calibration : value
  const rows: unknown[] = Array.isArray(source.courses) ? source.courses : [source]
  if (!rows.length || rows.length > MAX_CUP_ROUNDS) throw new Error('Invalid Drift course count.')
  return rows.map(row => {
    if (!record(row)) throw new Error('Invalid Drift course.')
    const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : 'Drift'
    return course(name, normalizeDriftLayout(row.layout ?? row))
  })
}

export function createCupDriftRound(changed: () => void) {
  const root = element('details', 'admin-cup-track-import')
  const label = element('label', 'admin-announcement-field', 'Drift course')
  const picker = element('select', 'admin-announcement-input')
  picker.setAttribute('aria-label', 'Drift course')
  const detail = element('p', 'admin-muted')
  const file = element('input', 'admin-announcement-input')
  file.type = 'file'
  file.accept = '.json'
  file.setAttribute('aria-label', 'Import Drift course')
  const upload = element('details', 'admin-cup-track-import')
  upload.append(element('summary', 'admin-muted', 'Import a Drift course or calibration file'), file)
  label.append(picker)
  root.append(element('summary', 'admin-muted', 'Drift presets and imports'), label, detail, upload)

  let courses: Course[] = []
  let version = 0
  let pending = false
  const selected = () => courses[picker.selectedIndex - 1]
  function updateDescription() {
    const row = selected()
    detail.textContent = row ? `${row.settings.laps} lap${row.settings.laps === 1 ? '' : 's'} · ${row.seconds}s limit · Day · Clear` : ''
  }
  function fill(imports: Course[]) {
    courses = [...imports, course('S-bend', sprint), course('Parking loop', circuit)]
    picker.replaceChildren(...['Choose a course', ...courses.map(row => row.name)].map(name => element('option', '', name)))
    picker.selectedIndex = imports.length ? 1 : 0
    updateDescription()
  }
  function reset(imports: Course[] = []) {
    version++
    file.value = ''
    pending = false
    upload.open = false
    fill(imports)
  }
  file.addEventListener('change', async () => {
    const input = file.files?.[0]
    if (!input) return
    const attempt = ++version
    pending = true
    picker.selectedIndex = 0
    detail.textContent = 'Reading course…'
    changed()
    try {
      if (input.size > MAX_DRIFT_CALIBRATION_BYTES) throw new Error('Drift file is too large.')
      const text = await input.text()
      if (attempt === version) { reset(importCourses(JSON.parse(text))); changed() }
    } catch (error) {
      if (attempt === version) detail.textContent = error instanceof Error ? error.message : 'Invalid Drift course.'
    } finally {
      if (attempt === version) pending = false
    }
  })
  picker.addEventListener('change', () => { version++; pending = false; updateDescription(); changed() })
  reset()
  return { root, selected, reset, pending: () => pending, setBusy(value: boolean) { picker.disabled = file.disabled = value },
    validate: () => pending ? 'Wait for the Drift import.' : selected() ? undefined : 'Choose a Drift course.' }
}
