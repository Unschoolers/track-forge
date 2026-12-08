import { diagnoseTimeline } from './diagnostics.mjs'
import { createHash } from 'node:crypto'

function assert(valid, reason) {
  if (!valid) throw new Error('Invalid Track Forge export: ' + reason)
}
const finite = (n) => typeof n === 'number' && Number.isFinite(n)
const round = (n) => Math.round(n * 1000) / 1000
const identity = (v) => (v.player ? 'player' : 'AI') + ':' + v.car

/** Read the original replay contract, including historical Simulation races. */
export function replayRuleset(exported) {
  assert(exported?.format === 'trackforge-race-replay', 'expected trackforge-race-replay')
  assert(exported.formatVersion === 1, 'unsupported race formatVersion (expected 1)')
  // V1 RaceSetup.handling was optional; its engine default was Arcade.
  const handling = exported.setup?.handling
  assert(handling === undefined || handling === 'arcade' || handling === 'simulation',
    'invalid legacy race handling')
  return handling ?? 'arcade'
}

/** Geometry + terrain identity, independent of track name and decoration. */
export function trackFingerprint(exported) {
  const track = exported?.track
  assert(track && Array.isArray(track.points), 'track.points is missing')
  const points = track.points.map((p) =>
    [p.x, p.y, p.surface, p.curve, p.tension, p.structure])
  const cells = (track.terrain?.cells ?? []).map((c) => [c.kind, c.row, c.column])
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2] - b[2])
  return createHash('sha256').update(JSON.stringify({
    points, cellSize: track.terrain?.cellSize ?? null, cells,
    routeKind: track.routeKind ?? 'circuit',
  })).digest('hex').slice(0, 16)
}

export function summarizeTrack(exported) {
  const track = exported?.track
  assert(track && Array.isArray(track.points) && track.points.length, 'missing road control points')
  assert(track.points.every((p) => finite(p.x) && finite(p.y)), 'non-finite road control point')
  const counts = (items) => items.reduce((acc, v) => {
    const key = String(v ?? 'unknown')
    acc[key] = (acc[key] ?? 0) + 1
    return acc
  }, {})
  const points = track.points
  return {
    name: track.name ?? 'Unnamed', version: track.version ?? null,
    fingerprint: trackFingerprint(exported), routeKind: track.routeKind ?? 'circuit',
    points: points.length, pointSurfaces: counts(points.map((p) => p.surface)),
    structures: counts(points.map((p) => p.structure)),
    terrainCells: counts((track.terrain?.cells ?? []).map((c) => c.kind)),
    checkpoints: track.recoveryCheckpoints?.length ?? 0,
    scenery: track.scenery?.length ?? 0,
    bounds: {
      minX: Math.min(...points.map((p) => p.x)),
      minY: Math.min(...points.map((p) => p.y)),
      maxX: Math.max(...points.map((p) => p.x)),
      maxY: Math.max(...points.map((p) => p.y)),
    },
  }
}

/** Independent of lap number: bucket exact-tick incident locations by road sample. */
export function groupHotspots(events, binSize = 50) {
  assert(Number.isInteger(binSize) && binSize > 0, 'hotspotBin must be positive')
  const groups = new Map()
  const interesting = new Set([
    'curb-hit', 'vehicle-recovered', 'surface-changed', 'collision', 'barrier-collision',
  ])
  for (const event of events) {
    if (!interesting.has(event.type)) continue
    const bin = Math.floor(event.pathIndex / binSize)
    const key = event.id + ':' + bin
    const group = groups.get(key) ?? {
      id: event.id, car: event.car, pathIndexFrom: bin * binSize,
      pathIndexTo: (bin + 1) * binSize - 1, counts: {}, times: [],
    }
    group.counts[event.type] = (group.counts[event.type] ?? 0) + 1
    group.times.push(event.time)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) =>
    10 * ((b.counts['vehicle-recovered'] ?? 0) - (a.counts['vehicle-recovered'] ?? 0)) +
    (b.counts['curb-hit'] ?? 0) - (a.counts['curb-hit'] ?? 0)).slice(0, 20)
}

function createVehicleStats(vehicle) {
  return {
    id: vehicle.id, car: vehicle.car, player: vehicle.player === true,
    seconds: 0, speedIntegral: 0, maxSpeed: 0, brake: 0, grass: 0,
    curb: 0, highSlip: 0, steeringSaturation: 0, steeringReversals: 0,
    lastStrongSteer: null, surfaces: {}, events: {}, recoveries: [], gates: [],
  }
}

function validateFrames(frames, statsById) {
  assert(Array.isArray(frames[0]?.vehicles), 'missing vehicles in frame 0')
  for (const vehicle of frames[0].vehicles) {
    assert(vehicle && typeof vehicle.id === 'string' && vehicle.id.length > 0 &&
      typeof vehicle.car === 'string' && vehicle.car.length > 0, 'invalid vehicle in frame 0')
    assert(!statsById.has(vehicle.id), 'duplicate vehicle ' + vehicle.id + ' in frame 0')
    statsById.set(vehicle.id, createVehicleStats(vehicle))
  }
  assert(statsById.size > 0, 'no vehicles')
  for (const [index, frame] of frames.entries()) validateFrame(frame, index, frames, statsById)
}

function validateFrame(frame, index, frames, statsById) {
  assert(frame && finite(frame.t), 'invalid timestamp at frame ' + index)
  if (index > 0) assert(frame.t >= frames[index - 1].t, 'nonmonotonic telemetry at frame ' + (index - 1))
  assert(Array.isArray(frame.vehicles), 'missing vehicles in frame ' + index)
  const seen = new Set()
  for (const vehicle of frame.vehicles) validateFrameVehicle(vehicle, index, seen, statsById)
  for (const id of statsById.keys()) assert(seen.has(id), 'missing vehicle ' + id + ' in frame ' + index)
}

function validateFrameVehicle(vehicle, index, seen, statsById) {
  assert(vehicle && typeof vehicle.id === 'string' && vehicle.id.length > 0,
    'invalid vehicle in frame ' + index)
  assert(!seen.has(vehicle.id), 'duplicate vehicle ' + vehicle.id + ' in frame ' + index)
  const initial = statsById.get(vehicle.id)
  assert(initial, 'unexpected vehicle ' + vehicle.id + ' in frame ' + index)
  assert(vehicle.car === initial.car && (vehicle.player === true) === initial.player,
    'changed vehicle identity ' + vehicle.id + ' in frame ' + index)
  assert(finite(vehicle.speed), 'invalid speed for vehicle ' + vehicle.id + ' in frame ' + index)
  assert(vehicle.finishedAt === null || (finite(vehicle.finishedAt) && vehicle.finishedAt >= 0),
    'invalid finish time for vehicle ' + vehicle.id + ' in frame ' + index)
  seen.add(vehicle.id)
}

function accumulateTelemetry(frames, end, statsById) {
  for (let index = 0; index < frames.length - 1; index++) {
    const frame = frames[index], next = frames[index + 1]
    const dt = Math.max(0, Math.min(next.t, end) - Math.min(frame.t, end))
    if (!dt) continue
    for (const vehicle of frame.vehicles) {
      const stats = statsById.get(vehicle.id)
      if (vehicle.finishedAt !== null && vehicle.finishedAt <= frame.t) continue
      accumulateVehicle(stats, vehicle, dt, frame.t)
    }
  }
}

function accumulateVehicle(stats, vehicle, dt, time) {
  stats.seconds += dt
  stats.speedIntegral += vehicle.speed * dt
  stats.maxSpeed = Math.max(stats.maxSpeed, vehicle.speed)
  if (vehicle.braking) stats.brake += dt
  if (vehicle.currentSurface === 'grass') stats.grass += dt
  if (vehicle.onCurb) stats.curb += dt
  if (finite(vehicle.slip) && Math.abs(vehicle.slip) > 0.12) stats.highSlip += dt
  const surface = vehicle.currentSurface ?? 'unknown'
  const part = stats.surfaces[surface] ?? { seconds: 0, speedIntegral: 0 }
  part.seconds += dt
  part.speedIntegral += vehicle.speed * dt
  stats.surfaces[surface] = part
  accumulateSteering(stats, vehicle.ai?.steer, time, dt)
}

function accumulateSteering(stats, steer, time, dt) {
  if (!finite(steer)) return
  if (Math.abs(steer) >= 0.9) stats.steeringSaturation += dt
  if (Math.abs(steer) < 0.7) return
  const prior = stats.lastStrongSteer
  if (prior && Math.sign(prior.value) !== Math.sign(steer) && time - prior.t <= 0.35) stats.steeringReversals++
  stats.lastStrongSteer = { t: time, value: steer }
}

function addEventStats(event, item, frames, frameIndex, statsById, locations) {
  if (!event || typeof event.type !== 'string') return
  const ids = event.type === 'collision' ? new Set([event.leftId, event.rightId]) : [event.vehicleId]
  for (const id of ids) {
    const stats = statsById.get(id)
    if (!stats) continue
    stats.events[event.type] = (stats.events[event.type] ?? 0) + 1
    if (event.type === 'vehicle-recovered') stats.recoveries.push({
      time: round(item.t), reason: event.reason ?? 'unknown', pathIndex: event.pathIndex ?? null,
    })
    if (event.type === 'gate-crossed') stats.gates.push({
      lap: event.lap, gate: event.gate, time: round(event.time ?? item.t),
    })
    const sample = frames[frameIndex]?.vehicles?.find(vehicle => vehicle.id === id)
    const pathIndex = event.pathIndex ?? sample?.pathIndex
    if (Number.isInteger(pathIndex)) locations.push({
      id: stats.id, car: stats.car, type: event.type, time: round(item.t), pathIndex,
    })
  }
}

function summarizeEvents(events, end, frames, statsById) {
  const locations = []
  let frameIndex = 0
  for (const item of [...events].sort((a, b) => a.t - b.t)) {
    if (!finite(item.t) || item.t > end + 0.0005) continue
    while (frameIndex + 1 < frames.length && frames[frameIndex + 1].t <= item.t) frameIndex++
    addEventStats(item.event, item, frames, frameIndex, statsById, locations)
  }
  return locations
}

function vehicleDiagnosticFields(vehicle) {
  const optional = ['braking', 'brakePressure', 'pathIndex', 'lap', 'grounded', 'x', 'y']
  return { ...Object.fromEntries(optional.map(key => [key, vehicle[key] ?? null])),
    angle: finite(vehicle.angle) ? vehicle.angle : null,
    yawRate: finite(vehicle.yawRate) ? vehicle.yawRate : null,
    slip: finite(vehicle.slip) ? vehicle.slip : null, surface: vehicle.currentSurface ?? null,
    cut: vehicle.cut === true,
  }
}

function diagnosticSamples(stats, frames, end, controls) {
  let controlIndex = 0
  return frames.filter(frame => frame.t <= end).map(frame => {
    const vehicle = frame.vehicles.find(candidate => candidate.id === stats.id)
    while (controlIndex + 1 < controls.length && controls[controlIndex + 1][0] <= frame.tick) controlIndex++
    const control = stats.player && controls[controlIndex]?.[0] <= frame.tick ? controls[controlIndex] : null
    return {
      time: frame.t, speed: vehicle.speed, ...vehicleDiagnosticFields(vehicle),
      steering: control?.[1] ?? vehicle.ai?.steer ?? (stats.player ? frame.input?.steering : null) ?? null,
      throttle: control?.[2] ?? (stats.player ? frame.input?.throttle : null) ?? null,
    }
  })
}

function summarizeDiagnostics(exported, frames, end, statsById, options) {
  const controls = Array.isArray(exported.playerControls) ? exported.playerControls : []
  const diagnostics = new Map()
  for (const stats of statsById.values()) {
    const samples = diagnosticSamples(stats, frames, end, controls)
    const events = exported.events.filter(item => item.t <= end + 0.0005 && item.event?.vehicleId === stats.id)
      .map(item => ({ time: item.t, ...item.event }))
    const gates = stats.gates.length ? stats.gates : stats.player && Array.isArray(exported.result?.splits)
      ? exported.result.splits.filter(gate => gate.time <= end) : []
    diagnostics.set(stats.id, diagnoseTimeline({ samples, events, gates }, options.level ?? 1))
  }
  return diagnostics
}

function summarizeVehicle(stats, stand, diagnostics) {
  return {
    id: stats.id, car: stats.car, player: stats.player,
    observedSeconds: round(stats.seconds),
    averageSpeed: round(stats.speedIntegral / Math.max(stats.seconds, 1e-9)),
    maxSpeed: round(stats.maxSpeed), brakingSeconds: round(stats.brake),
    grassSeconds: round(stats.grass), curbSeconds: round(stats.curb),
    highSlipSeconds: round(stats.highSlip), steeringSaturationSeconds: round(stats.steeringSaturation),
    steeringReversals: stats.steeringReversals,
    surfaces: Object.fromEntries(Object.entries(stats.surfaces).map(([name, part]) =>
      [name, { seconds: round(part.seconds), meanSpeed: round(part.speedIntegral / part.seconds) }])),
    events: stats.events, recoveries: stats.recoveries, gates: stats.gates, diagnostics: diagnostics.get(stats.id),
    completedLaps: stand?.lap ?? null, finishTime: stand?.finishTime ?? null,
  }
}

/**
 * Time-weighted telemetry stats, defaulting to the player's finish.
 * Never invent an AI finish time when the export ends before AI finishes.
 * Events use exact ticks; telemetry is sampled at the export's frame interval.
 */
export function summarizeRace(exported, options = {}) {
  const ruleset = replayRuleset(exported)
  assert(Array.isArray(exported.frames) && exported.frames.length > 0, 'missing frames')
  assert(Array.isArray(exported.events), 'missing events')
  const frames = exported.frames
  const last = frames.at(-1).t
  const end = options.full ? last : Math.min(last, exported.result?.playerTime ?? last)
  const unfinished = exported.result === null
  assert(finite(end) && (end > 0 || (unfinished && end === 0)), 'invalid observation end')
  const statsById = new Map()
  validateFrames(frames, statsById)
  accumulateTelemetry(frames, end, statsById)
  const locations = summarizeEvents(exported.events, end, frames, statsById)
  const diagnostics = summarizeDiagnostics(exported, frames, end, statsById, options)
  const standings = new Map((exported.result?.standings ?? []).map((vehicle) => [vehicle.id, vehicle]))
  const vehicles = [...statsById.values()].map(stats =>
    summarizeVehicle(stats, standings.get(stats.id), diagnostics))
  return {
    formatVersion: exported.formatVersion, ruleset,
    track: summarizeTrack(exported), setup: exported.setup,
    observationEnd: round(end),
    observationType: unfinished ? 'unfinished-race' : options.full ? 'full-recording' : 'player-finish',
    droppedEvents: exported.droppedEvents ?? 0, vehicles,
    hotspots: groupHotspots(locations, options.hotspotBin ?? 50),
  }
}

/** Match by role/color (not AI grid slot); flag invalid comparisons explicitly. */
export function compareRaces(before, after) {
  const a = summarizeRace(before), b = summarizeRace(after)
  const warnings = []
  if (a.observationType === 'unfinished-race' || b.observationType === 'unfinished-race') warnings.push('Unfinished race capture; observation lengths and finish times may differ')
  if (a.ruleset !== b.ruleset) warnings.push('Different handling rulesets (Arcade vs Simulation)')
  if (a.track.fingerprint !== b.track.fingerprint) warnings.push('Different track geometry/terrain')
  for (const key of ['difficulty', 'laps', 'mode', 'car']) {
    if (a.setup?.[key] !== b.setup?.[key]) warnings.push('Different ' + key)
  }
  if (JSON.stringify(a.setup?.gridPositions) !== JSON.stringify(b.setup?.gridPositions))
    warnings.push('Different physical starting grid')
  const previous = new Map(a.vehicles.map((v) => [identity(v), v]))
  const comparisons = b.vehicles.flatMap((v) => {
    const old = previous.get(identity(v))
    if (!old) return []
    return [{
      id: v.id, car: v.car, player: v.player,
      averageSpeedDelta: round(v.averageSpeed - old.averageSpeed),
      brakeSecondsDelta: round(v.brakingSeconds - old.brakingSeconds),
      grassSecondsDelta: round(v.grassSeconds - old.grassSeconds),
      recoveriesBefore: old.recoveries.length, recoveriesAfter: v.recoveries.length,
      finishTimeBefore: old.finishTime, finishTimeAfter: v.finishTime,
    }]
  })
  return {
    warnings, first: { track: a.track.name, observed: a.observationEnd, formatVersion: a.formatVersion, ruleset: a.ruleset },
    second: { track: b.track.name, observed: b.observationEnd, formatVersion: b.formatVersion, ruleset: b.ruleset }, comparisons,
  }
}
