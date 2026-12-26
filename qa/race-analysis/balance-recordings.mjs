import { isDeepStrictEqual } from 'node:util'
import { DEFAULT_CARS } from '../optimization/candidates.mjs'
import { replayRuleset, summarizeRace } from './summary.mjs'

const DIFFICULTIES = ['easy', 'normal', 'hard']
const SURFACES = ['street', 'dirt', 'grass', 'ice']
const SPECIAL_SETUP_FIELDS = ['cupPractice', 'cupTraining', 'skinTrial', 'shopTrial', 'driftBoostRules']
const MAX_RACE_LAPS = 10
const GRID_SIZE = 4
const CLOCK_PRECISION_SECONDS = 1e-8
// Replay timestamps are rounded to milliseconds while split times are exact.
const HALF_MILLISECOND = 0.0005
const CLOCK_TOLERANCE_SECONDS = HALF_MILLISECOND + CLOCK_PRECISION_SECONDS
const HIGH_HILL_LEVEL = 2

function check(condition, reason) {
  if (!condition) throw new Error(reason)
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isNormalMode = (mode) => mode === undefined || mode === 'normal'
const isUnitRatio = (ratio) => Number.isFinite(ratio) && ratio >= 0 && ratio < 1
const isPositiveTime = (time) => Number.isFinite(time) && time > 0

function readSetup(exported) {
  const { setup, result } = exported
  check(replayRuleset(exported) === 'arcade', 'Expected Arcade handling')
  check(isRecord(setup) && isNormalMode(setup.mode) && SPECIAL_SETUP_FIELDS.every(field => setup[field] === undefined),
    'Expected an ordinary single-player race setup')
  check(DEFAULT_CARS.includes(setup.car) && DIFFICULTIES.includes(setup.difficulty), 'Invalid player car or difficulty')
  check(Number.isInteger(setup.laps) && setup.laps > 0 && setup.laps <= MAX_RACE_LAPS, 'Invalid lap count')
  check(isRecord(result) && result.outcome === 'finished' && isPositiveTime(result.playerTime), 'Expected a finished race result')
  check(isNormalMode(result.mode) && result.practiceOnly !== true && result.playerWrecked !== true, 'Expected an ordinary race result')
  check((exported.droppedEvents ?? 0) === 0, 'Capture dropped events')
  return setup
}

function readGrid(grid) {
  if (grid == null) return null
  check(Array.isArray(grid) && grid.length === GRID_SIZE && new Set(grid).size === GRID_SIZE &&
    grid.every(slot => Number.isInteger(slot) && slot >= 0 && slot < GRID_SIZE), 'Invalid starting grid')
  return grid
}

function readStart(start) {
  // Track.start is optional. The race factory defaults to ratio 0 and forward.
  if (start === undefined) return [0, false]
  check(isRecord(start) && isUnitRatio(start.ratio) && typeof start.reversed === 'boolean',
    'Invalid start position or direction')
  return [start.ratio, start.reversed]
}

function courseLayout(track, result) {
  check(isRecord(track) && (track.routeKind ?? 'circuit') === 'circuit' && (result.routeKind ?? 'circuit') === 'circuit',
    'Expected a circuit course')
  const start = readStart(track.start)
  const markers = track.recoveryCheckpoints ?? []
  check(Array.isArray(markers) && markers.every(isUnitRatio), 'Invalid recovery markers')
  // The general track fingerprint omits start, recovery markers and hill levels.
  const hills = (track.terrain?.cells ?? []).filter(cell => cell.kind === 'hill' && cell.level === HIGH_HILL_LEVEL)
    .map(cell => `${cell.row},${cell.column}`).sort()
  return { 'start position or direction': start, 'recovery markers': [...new Set(markers)].sort((a, b) => a - b),
    'terrain elevation': hills }
}

function readSplits(result, laps) {
  const { splits, finishGate } = result
  check(Array.isArray(splits) && Number.isInteger(finishGate) && finishGate > 0 && splits.length === laps * finishGate,
    'Missing or incomplete timing splits')
  let previous = 0
  for (const [index, split] of splits.entries()) {
    check(split?.lap === Math.floor(index / finishGate) && split.gate === index % finishGate + 1,
      'Invalid lap or gate sequence in timing splits')
    check(isPositiveTime(split.time) && split.time > previous, 'Invalid split time')
    previous = split.time
  }
  check(previous === result.playerTime, 'Last timing split disagrees with player finish time')
  return splits
}

function checkClock(sample, tickSeconds) {
  check(Number.isSafeInteger(sample?.tick) && sample.tick >= 0 && Number.isFinite(sample.t) && sample.t >= 0 &&
    Math.abs(sample.t - sample.tick * tickSeconds) <= CLOCK_TOLERANCE_SECONDS, 'Invalid capture timestamp')
}

function readEvents(events, tickSeconds) {
  check(Array.isArray(events), 'Missing race events')
  let finish = null
  let previousTick = 0
  for (const row of events) {
    checkClock(row, tickSeconds)
    check(row.tick >= previousTick && typeof row.event?.type === 'string', 'Invalid race event')
    previousTick = row.tick
    if (row.event.type === 'race-finished') {
      check(finish === null && row.event.reason === 'finished', 'Invalid race finish event')
      finish = row
    }
  }
  check(finish !== null, 'Missing race finish event')
  return finish
}

function checkFinishFrame(frames, finish, player, tickSeconds) {
  const finishTime = finish.tick * tickSeconds
  check(player.finishTime >= finishTime - tickSeconds - CLOCK_PRECISION_SECONDS &&
    player.finishTime <= finishTime + CLOCK_PRECISION_SECONDS, 'Player time disagrees with finish tick')
  const frame = frames.find(candidate => candidate.tick === finish.tick)
  check(frame?.vehicles.find(vehicle => vehicle.id === player.id)?.finishedAt === player.finishTime,
    'Missing or inconsistent player finish frame')
}

function readSamples(frames, playerId, { tickSeconds, sampleTicks }) {
  check(Number.isSafeInteger(sampleTicks) && sampleTicks > 0, 'Invalid replay sample interval')
  check(frames[0]?.tick === 0, 'Missing first frame at tick 0')
  return frames.map((frame, index) => {
    checkClock(frame, tickSeconds)
    const ticks = frame.tick - (frames[index - 1]?.tick ?? -1)
    check(ticks > 0 && ticks <= sampleTicks, 'Missing or nonmonotonic capture frame ticks')
    const { braking, currentSurface } = frame.vehicles.find(vehicle => vehicle.id === playerId)
    check(typeof braking === 'boolean' && SURFACES.includes(currentSurface), 'Missing or invalid player braking or surface sample')
    return { time: frame.tick * tickSeconds, braking, surface: currentSurface }
  })
}

function readPlayer(vehicles, setup, result) {
  const players = vehicles.filter(vehicle => vehicle.player)
  const [player] = players
  check(players.length === 1 && player.car === setup.car && vehicles.length > 1, 'Inconsistent recorded player or rival cars')
  check(player.finishTime === result.playerTime && player.completedLaps === setup.laps, 'Invalid recorded player standing')
  return player
}

function checkStandings(vehicles, standings) {
  check(Array.isArray(standings) && standings.length === vehicles.length, 'Missing or incomplete race standings')
  const byId = new Map(standings.map(standing => [standing.id, standing]))
  for (const vehicle of vehicles) {
    const standing = byId.get(vehicle.id)
    check(standing?.car === vehicle.car && DEFAULT_CARS.includes(vehicle.car), 'Invalid recorded standing car')
    check(standing.finishTime === null || isPositiveTime(standing.finishTime), 'Invalid recorded finish time')
  }
}

function checkGateEvents(events, splits, playerId) {
  const splitKey = ({ lap, gate, time }) => `${lap}:${gate}:${time}`
  const recorded = new Set(events.filter(({ event }) => event.type === 'gate-crossed' && event.vehicleId === playerId)
    .map(({ event }) => splitKey(event)))
  check(splits.every(split => recorded.has(splitKey(split))), 'Timing splits disagree with recorded player gates')
}

function incidentTimes(events, finish, vehicles, tickSeconds) {
  const knownIds = new Set(vehicles.map(vehicle => vehicle.id))
  const byVehicle = new Map()
  for (const { tick, event } of events) {
    if (tick > finish.tick) break
    if (event.type !== 'manual-reset' && event.type !== 'vehicle-recovered') continue
    check(knownIds.has(event.vehicleId), 'Unknown vehicle in recovery event')
    const incidents = byVehicle.get(event.vehicleId) ?? []
    // A recovery at the terminal tick belongs to the race that just finished.
    incidents.push({ time: Math.min(finish.time, tick * tickSeconds), type: event.type })
    byVehicle.set(event.vehicleId, incidents)
  }
  return byVehicle
}

function addSampleOverlap(sector, sample, seconds) {
  if (sample.braking) sector.brakingSeconds += seconds
  if (sample.surface === 'grass') sector.grassSeconds += seconds
  if (sample.surface === 'ice') sector.iceSeconds += seconds
}

function readSectors(splits, samples, incidents) {
  let start = 0
  let sampleIndex = 0
  let incidentIndex = 0
  return splits.map(({ lap, gate, time }) => {
    const sector = { lap, gate, seconds: time - start, brakingSeconds: 0, grassSeconds: 0, iceSeconds: 0,
      manualResets: 0, recoveries: 0 }
    while (sampleIndex + 1 < samples.length && samples[sampleIndex].time < time) {
      const sample = samples[sampleIndex]
      const nextTime = samples[sampleIndex + 1].time
      addSampleOverlap(sector, sample, Math.min(time, nextTime) - Math.max(start, sample.time))
      if (nextTime > time) break
      sampleIndex++
    }
    // Incidents on a sector boundary belong to the closing sector. Include tick 0.
    while (incidentIndex < incidents.length && incidents[incidentIndex].time <= time) {
      if (incidents[incidentIndex++].type === 'manual-reset') sector.manualResets++
      else sector.recoveries++
    }
    start = time
    return sector
  })
}

function readRecording(exported) {
  const setup = readSetup(exported)
  const { track, result, frames, events, tickSeconds } = exported
  const layout = courseLayout(track, result)
  const splits = readSplits(result, setup.laps)
  const gridPositions = readGrid(setup.gridPositions)
  const playerTuning = setup.playerTuning ?? null
  check(playerTuning === null || isRecord(playerTuning), 'Invalid recorded player tuning')
  check(result.playerTuning === undefined || isDeepStrictEqual(result.playerTuning, playerTuning),
    'Setup and result garage builds disagree')
  check(isPositiveTime(tickSeconds), 'Invalid replay tick duration')
  const finish = readEvents(events, tickSeconds)
  check(Array.isArray(result.standings) && result.standings.every(isRecord), 'Invalid race standings')
  const summary = summarizeRace(exported)
  const { vehicles } = summary
  checkStandings(vehicles, result.standings)
  const player = readPlayer(vehicles, setup, result)
  const samples = readSamples(frames, player.id, exported)
  checkFinishFrame(frames, finish, player, tickSeconds)
  checkGateEvents(events, splits, player.id)
  const byVehicle = incidentTimes(events, { tick: finish.tick, time: player.finishTime }, vehicles, tickSeconds)
  const playerIncidents = byVehicle.get(player.id) ?? []
  const manualResets = playerIncidents.filter(event => event.type === 'manual-reset').length
  const recoveries = playerIncidents.length - manualResets
  const rivals = vehicles.filter(vehicle => !vehicle.player).map(({ id, car, finishTime }) => ({
    id, car, seconds: finishTime, recoveries: (byVehicle.get(id) ?? []).filter(event => event.type === 'vehicle-recovered').length,
  }))
  const fingerprint = summary.track.fingerprint
  return {
    track, fingerprint, difficulty: setup.difficulty, laps: setup.laps,
    compatibility: { ...layout, 'geometry or terrain': fingerprint, 'timing layout': result.finishGate,
      difficulty: setup.difficulty, 'lap count': setup.laps },
    recording: { car: player.car, seconds: player.finishTime, playerTuning, gridPositions, manualResets, recoveries,
      clean: playerIncidents.length === 0, sectors: readSectors(splits, samples, playerIncidents), rivals },
  }
}

function comparisonWarnings(recordings) {
  const [first] = recordings
  const warnings = []
  if (recordings.some(recording => recording.gridPositions === null)) warnings.push('One or more starting grids were not recorded.')
  const grids = recordings.map(recording => recording.gridPositions).filter(grid => grid !== null)
  if (grids.some(grid => !isDeepStrictEqual(grid, grids[0]))) warnings.push('Recorded starting grids differ.')
  if (recordings.some(recording => !isDeepStrictEqual(recording.playerTuning, first.playerTuning))) {
    warnings.push('Recorded player builds differ.')
  }
  return warnings
}

/** Read comparable finished races while preserving build, traffic and recovery context. */
export function readBalanceRecordings(exports) {
  check(Array.isArray(exports) && exports.length > 0, 'At least one recorded race export is required')
  const parsed = exports.map((exported, index) => {
    try {
      return readRecording(exported)
    } catch (error) {
      throw new Error(`Recording ${index + 1}: ${error.message}`, { cause: error })
    }
  })
  const [{ track, fingerprint, difficulty, laps, compatibility }] = parsed
  for (const [index, race] of parsed.entries()) {
    for (const key of Object.keys(compatibility)) {
      check(isDeepStrictEqual(race.compatibility[key], compatibility[key]), `Recording ${index + 1}: different ${key}`)
    }
  }
  const recordings = parsed.map(race => race.recording)
  return { track, difficulty, laps, fingerprint, recordings, warnings: comparisonWarnings(recordings) }
}
