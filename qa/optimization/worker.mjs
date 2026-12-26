import { parentPort, workerData, threadId } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { projectTrial } from './records.mjs'
import { createPlayerPhysicsResolver } from './playerPhysics.mjs'
import { trackFingerprint } from '../race-analysis/summary.mjs'
import { createTrialSectorCapture } from './trialSectors.mjs'

if (!parentPort) throw new Error('AI lab worker must be started by a parent')
const port = parentPort
const root = fileURLToPath(new URL('../../', import.meta.url))

const server = await createServer({
  root, configFile: resolve(root, 'vite.config.ts'),
  // Vite SSR loaders in separate threads otherwise contend for its default
  // HMR WebSocket port, even with a headless middleware host.
  server: { middlewareMode: true, hmr: { port: 26000 + threadId }, watch: null },
  appType: 'custom', logLevel: 'error',
})
try {
  // Vite SSR respects the project's TypeScript path aliases. The game engine
  // runs unchanged inside the worker; no separate approximate physics model.
  const { createLaneScenarios, decodeTrackInput, prepareLanePath } =
    await server.ssrLoadModule('/qa/lanes/scenarios.ts')
  const { runLaneCheck, labHardProfiles } =
    await server.ssrLoadModule('/qa/lanes/simulation.ts')
  const { OFFICIAL_CIRCUITS } =
    await server.ssrLoadModule('/src/domain/track/officialCircuits.ts')
  const { CAR_DRIVING_PROFILES } =
    await server.ssrLoadModule('/src/domain/race/ai/aiCarDrivingProfiles.ts')
  const { CAR_PASSING_POLICIES } =
    await server.ssrLoadModule('/src/domain/race/ai/aiCarPassingPolicies.ts')

  const tracks = new Map()
  for (const scenario of workerData.scenarios) {
    let track
    if (scenario.track) {
      track = decodeTrackInput(scenario.track)[0]
    } else if (scenario.laneScenarioId) {
      track = createLaneScenarios().find(x => x.id === scenario.laneScenarioId)
    } else if (scenario.file) {
      const decoded = decodeTrackInput(JSON.parse(
        readFileSync(resolve(root, scenario.file), 'utf8'),
      ))
      track = decoded[0]
    } else {
      track = OFFICIAL_CIRCUITS.find(x => x.track.name === scenario.officialName)?.track
    }
    if (!track) throw new Error(`Missing scenario geometry: ${scenario.id}`)
    tracks.set(scenario.id, {
      path: prepareLanePath(track),
      trackName: track.name,
      fingerprint: trackFingerprint({ track }),
    })
  }
  const { perturbPlayerPhysics } = await server.ssrLoadModule('/qa/lanes/playerStatSensitivity.ts')
  const resolvePlayerPhysics = createPlayerPhysicsResolver(
    path => server.ssrLoadModule(path), perturbPlayerPhysics,
  )
  const playerProbes = workerData.playerProbes
    ? (await server.ssrLoadModule('/qa/lanes/balancePlayerProbes.ts')).runPlayerBalanceMatrix()
    : null
  const playerSensitivity = workerData.playerProbes
    ? (await server.ssrLoadModule('/qa/lanes/playerStatSensitivity.ts')).runPlayerSensitivityMatrix()
    : null
  port.postMessage({ type: 'ready', baselineProfiles: labHardProfiles,
    passingProfiles: CAR_PASSING_POLICIES, playerProbes, playerSensitivity })

  function exportTrial(run, task, scenario, entry, trialGrid) {
    const exported = projectTrial(run, {
      candidateId: task.candidateId, scenarioId: scenario.id,
      driverCar: task.playerCar ?? task.car, tunedCar: task.car,
      focusRole: task.focusRole ?? 'player',
      gridPositions: trialGrid?.join(',') ?? null,
      opponentCar: task.opponentCar ?? null,
      duelOpponentSpeedLimit: task.duelOpponentSpeedLimit ?? null,
      policyKind: task.policyKind ?? 'driving',
      seed: task.seed, difficulty: task.difficulty,
      mode: task.mode, startRatio: scenario.startRatio,
      trackFingerprint: entry.fingerprint,
      physicsRevision: workerData.physicsRevision,
    }, { telemetry: task.telemetry === true })
    return exported
  }

  function trialPolicy(task) {
    const drivingProfiles = task.difficulty === 'hard' ? labHardProfiles : CAR_DRIVING_PROFILES
    const passingStudy = task.policyKind === 'passing'
    if (task.policyKind !== undefined && task.policyKind !== 'passing' &&
        task.policyKind !== 'driving') throw new Error('Unknown policy kind')
    const baseline = (passingStudy ? CAR_PASSING_POLICIES : drivingProfiles)[task.car]
    if (!baseline) throw new Error(`Unknown car ${task.car}`)
    const policy = { ...baseline, ...task.changes }
    const drivingOverrides = task.profileOverrides ? Object.fromEntries(Object.entries(task.profileOverrides).map(([car, changes]) => {
      if (!drivingProfiles[car]) throw new Error(`Unknown override car ${car}`)
      return [car, { ...drivingProfiles[car], ...changes }]
    })) : { [task.car]: policy }
    if (passingStudy && task.profileOverrides) throw new Error('Combined overrides are driving-only')
    return { passingStudy, policy, drivingOverrides }
  }

  function duelOptions(task) {
    if (task.mode !== 'duel') return {}
    return { duelOpponentCar: task.opponentCar,
      ...(task.duelOpponentSpeedLimit !== undefined ? { duelOpponentSpeedLimit: task.duelOpponentSpeedLimit } : {}) }
  }

  function focusVehicle(run, task) {
    const focus = task.focusRole === 'rival'
      ? run.vehicles.find(vehicle => vehicle.car === task.car &&
          vehicle.vehicleId !== run.vehicles[0]?.vehicleId)
      : run.vehicles[0]
    if (!focus || focus.car !== task.car)
      throw new Error(`Tuned ${task.car} ${task.focusRole ?? 'player'} absent from simulation`)
    return focus
  }

  function capturePlayerSectors(task) {
    const mode = task.mode
    if (task.captureSectors !== true || task.focusRole === 'rival' ||
        (mode !== 'solo' && mode !== 'traffic')) return undefined
    return createTrialSectorCapture('player')
  }

  async function evaluateTrial(task) {
    const entry = tracks.get(task.scenarioId)
    const scenario = workerData.scenarios.find(x => x.id === task.scenarioId)
    if (!entry || !scenario) throw new Error(`Unknown scenario ${task.scenarioId}`)
    const { passingStudy, policy, drivingOverrides } = trialPolicy(task)
    const trialGrid = task.mode === 'duel' ? [2, 0, 1, 3] : scenario.gridPositions
    const playerPhysics = await resolvePlayerPhysics(task)
    const sectorCapture = capturePlayerSectors(task)
    const run = runLaneCheck({
      path: entry.path, trackName: entry.trackName,
      seed: task.seed, car: task.playerCar ?? task.car, difficulty: task.difficulty,
      reversed: scenario.reverse,
      // Passing policy trials use AI-controlled rivals as reproducible
      // stand-ins for a human obstacle. Production AI↔AI traffic remains
      // compact; this legacy mode is confined to these offline studies.
      ...(passingStudy ? { aiAiTrafficMode: 'legacy' } : {}),
      captureAiDecisions: task.aiDecisionTelemetry === true,
      ...(sectorCapture ? { observeStep: sectorCapture.observeStep } : {}),
      mode: task.mode, startRatio: scenario.startRatio,
      ...(trialGrid ? { gridPositions: trialGrid } : {}),
      ...duelOptions(task),
      laps: scenario.laps, seconds: scenario.seconds,
      ...(playerPhysics ? { playerPhysics } : {}),
      ...(passingStudy
        ? { aiPassingPolicyOverrides: { [task.car]: policy } }
        : { aiProfileOverrides: drivingOverrides }),
    })
    return { run, scenario, entry, trialGrid, sectorCapture }
  }

  async function handleTrial({ id, task }) {
    const started = performance.now()
    try {
      const context = await evaluateTrial(task)
      const { run, entry, scenario, trialGrid, sectorCapture } = context
      const exported = exportTrial(run, task, scenario, entry, trialGrid)
      const focus = focusVehicle(run, task)
      port.postMessage({
        type: 'result', id,
        result: {
          focusVehicleId: focus.vehicleId,
          ...exported,
          driverVehicleId: run.vehicles[0]?.vehicleId ?? null,
          secondsSimulated: run.simulatedSeconds,
          elapsedMs: Math.round(performance.now() - started),
          ...(sectorCapture ? { sectors: sectorCapture.sectors } : {}),
        },
      })
    } catch (error) {
      port.postMessage({
        type: 'error', id,
        error: error instanceof Error ? error.stack ?? error.message : String(error),
      })
    }
  }

  port.on('message', message => {
    if (message.type === 'trial') void handleTrial(message)
  })
} catch (error) {
  port.postMessage({
    type: 'fatal',
    error: error instanceof Error ? error.stack ?? error.message : String(error),
  })
  await server.close()
  process.exitCode = 1
}
