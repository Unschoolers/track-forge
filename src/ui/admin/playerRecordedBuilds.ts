import { CAR_IDS, isCarId } from '@/domain/carId'
import { createPlayerTuning } from '@/domain/race/playerTuningContract'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { PLAYER_ATTRIBUTES, PLAYER_STAT_MAX } from '@/domain/race/playerStatAllocation'
import { createAllocationMeter, TUNING_STAT_LABELS } from '@/ui/components/tuningStatPresentation'
import { createUiSurface, element, statusText } from '@/ui/dom'
import { adminTime } from './adminTime'
import { playerRecord, validCount } from './playerData'

function invalid(): never { throw new Error('Invalid recorded setups response.') }

function readBuild(value: unknown) {
  const row = playerRecord(value)
  if (!row || !isCarId(row.car) || !validCount(row.at) || (row.source !== 'cup' && row.source !== 'arcade')) invalid()
  return { car: row.car, at: row.at, source: row.source, tuning: createPlayerTuning(row.tuning) }
}

function readBuilds(value: unknown) {
  const data = playerRecord(value)
  if (!data || !Array.isArray(data.rows) || data.rows.length > CAR_IDS.length) invalid()
  const rows = data.rows.map(readBuild)
  if (new Set(rows.map(row => row.car)).size !== rows.length) invalid()
  return rows
}

type RecordedBuild = ReturnType<typeof readBuild>

function savedBuild(row: RecordedBuild) {
  const line = element('div', 'admin-player-recorded-build')
  const name = element('strong', '', vehicleBodyLabel(row.car))
  const source = row.source === 'cup' ? 'Official Cup' : 'Arcade'
  const { meter, description } = createAllocationMeter(PLAYER_ATTRIBUTES, row.tuning.allocation, TUNING_STAT_LABELS, PLAYER_STAT_MAX, 'labelled')
  const legend = element('span', 'admin-sr-only', description)
  line.append(name, element('span', 'admin-muted', source), meter, legend, adminTime(row.at))
  return line
}

export function playerRecordedBuilds(request?: () => Promise<unknown>) {
  const root = createUiSurface('section', 'admin-player-garage__section', 'dense')
  const details = element('details', 'admin-player-builds')
  const status = statusText('admin-muted')
  const race = element('div', 'admin-list')
  race.append(element('h4', '', 'Race'), status)
  const drift = element('div', 'admin-list')
  drift.append(element('h4', '', 'Drift'), element('p', 'admin-muted', 'Verified Solo Drift receipts do not include the saved allocation. Official Cup Drift uses a fixed setup.'))
  details.append(element('summary', '', 'Race & Drift setups'),
    element('p', 'admin-muted', 'Saved tuning stays on the player’s device.'), race, drift)
  root.append(details)
  let state: 'idle' | 'loading' | 'done' = 'idle'
  details.addEventListener('toggle', () => { if (details.open && state === 'idle') void load() })
  async function load() {
    if (!request) { status.textContent = 'Recorded Race allocations are unavailable.'; return }
    state = 'loading'
    status.textContent = 'Loading recorded Race allocations…'
    try {
      const rows = readBuilds(await request())
      if (!root.isConnected) { state = 'idle'; return }
      state = 'done'
      status.textContent = rows.length ? 'Most recent setup per car from verified Cup and Arcade runs.'
        : 'No Race allocation found in retained Cup and Arcade evidence.'
      race.append(...rows.map(savedBuild))
    } catch (error) {
      state = 'idle'
      if (root.isConnected) status.textContent = error instanceof Error ? error.message : 'Recorded Race allocations unavailable.'
    }
  }
  return root
}
