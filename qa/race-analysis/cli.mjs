#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { compareRaces, replayRuleset, summarizeRace, summarizeTrack } from './summary.mjs'

function usage() {
  console.error('Usage:\n' +
    '  npm run qa:race -- track <track.json> [--json]\n' +
    '  npm run qa:race -- stats <race.json> [--full] [--json]\n' +
    '  npm run qa:race -- compare <old-race.json> <new-race.json> [--json]\n' +
    '  npm run qa:race -- balance <race.json> [more-races.json ...] [--seed 1] [--json]\n' +
    '  npm run qa:race -- difficulty <scenario> [--car red] [--mode solo|traffic] [--seed 1] [--normal-bonus 0.1] [--normal-reserve 0.2] [--json] [--trace]\n' +
    '  npm run qa:race -- rivals <race.json> [--seed 1]\n' +
    '  npm run qa:race -- simulate <track.json> [--car red|green|blue|yellow|all]' +
    ' [--mode solo|traffic] [--difficulty hard|normal|easy]' +
    ' [--level 1|2|3] [--seed 1] [--laps 2] [--start 0.5] [--grid 2,1,0,3] [--seconds 110]\n' +
    'stats defaults to the player finish time; AI rivals may not finish within the export.')
  process.exitCode = 2
}
const JSON_INDENT = 2
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const [command, ...args] = process.argv.slice(2)
const flags = new Set(args.filter((v) => v.startsWith('--')))
function flagValue(name) {
  const index = args.indexOf(`--${name}`)
  return index < 0 ? undefined : args[index + 1]
}

function simulationOptions() {
  return {
    level: Number(flagValue('level') ?? 1),
    cars: flagValue('car'),
    mode: flagValue('mode'),
    difficulty: flagValue('difficulty'),
    seed: Number(flagValue('seed') ?? 1),
    laps: flagValue('laps') ? Number(flagValue('laps')) : undefined,
    seconds: Number(flagValue('seconds') ?? 110),
    ...(flagValue('start') !== undefined ? { startRatio: Number(flagValue('start')) } : {}),
    ...(flagValue('grid') ? { gridPositions: flagValue('grid').split(',').map(Number) } : {}),
  }
}

function simulateRace() {
  const file = args[0]
  if (!file || file.startsWith('--')) {
    usage()
    return
  }

  // Simulation is a fresh run of the current engine, never a reenactment
  // of the historical ruleset. Surface that distinction for old exports.
  let inputError
  try {
    const input = readJson(file)
    if (input?.format === 'trackforge-race-replay') {
      const ruleset = replayRuleset(input)
      if (ruleset === 'simulation') {
        console.warn('WARNING: legacy Simulation replay; simulate uses the current Arcade ruleset, not the original physics.')
      }
    }
  } catch (error) {
    inputError = error instanceof Error ? error.message : String(error)
  }
  if (inputError) {
    console.error(inputError)
    process.exit(1)
  }
  runDiagnostic('raceAnalysisSimulation', {
    TRACKFORGE_ANALYSIS_TRACK: resolve(file),
    TRACKFORGE_ANALYSIS_OPTIONS: JSON.stringify(simulationOptions()),
  })
}

function replayRivals() {
  const [file, flag, seed = '1'] = args
  const hasSeed = args.length === 3 && flag === '--seed' && /^\d+$/.test(seed)
  if (!file || file.startsWith('--') || (args.length !== 1 && !hasSeed)) return usage()
  runDiagnostic('replayRivals', {
    TRACKFORGE_RIVAL_REPLAY: resolve(file),
    TRACKFORGE_RIVAL_SEED: seed,
  })
}

function runDiagnostic(suite, environment) {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const result = spawnSync(process.execPath, [
    resolve(root, 'node_modules/vitest/vitest.mjs'), 'run',
    `tests/qa/${suite}.test.ts`, '--reporter=verbose',
  ], {
    cwd: root, stdio: 'inherit',
    env: { ...process.env, ...environment },
  })
  if (result.error) {
    console.error(result.error)
    process.exitCode = 1
  } else {
    process.exitCode = result.status ?? 1
  }
}

function printReport(command, files) {
  const data = command === 'track' ? summarizeTrack(readJson(files[0])) :
    command === 'stats' ? summarizeRace(readJson(files[0]), { full: flags.has('--full'), level: Number(flagValue('level') ?? 1) }) :
      compareRaces(readJson(files[0]), readJson(files[1]))
  if (flags.has('--json') || command === 'track') {
    console.log(JSON.stringify(data, null, JSON_INDENT))
  } else if (command === 'stats') {
    console.log(data.track.name + ' · ' + data.setup.difficulty + ' · ' +
      data.ruleset + ' · ' + data.observationType + ' ' +
      data.observationEnd + 's')
    console.log(`Geometry fingerprint: ${data.track.fingerprint}`)
    console.table(data.vehicles.map((v) => ({
      car: v.car, id: v.id, avg: v.averageSpeed, max: v.maxSpeed,
      braking: v.brakingSeconds, grass: v.grassSeconds,
      curbs: v.events['curb-hit'] ?? 0, recoveries: v.recoveries.length,
      ...(data.ruleset === 'simulation' ? { collisions: v.events.collision ?? 0, barriers: v.events['barrier-collision'] ?? 0 } : {}),
      lap: v.completedLaps,
      finish: v.finishTime === null ? 'not finished in export' : `${v.finishTime.toFixed(3)}s`,
    })))
    for (const v of data.vehicles) {
      console.log(`DIAGNOSTICS ${JSON.stringify({ id: v.id, car: v.car, ...v.diagnostics })}`)
    }
    console.table(data.hotspots.slice(0, 12).map((h) => ({
      car: h.car, id: h.id, from: h.pathIndexFrom, to: h.pathIndexTo,
      recoveries: h.counts['vehicle-recovered'] ?? 0,
      curbs: h.counts['curb-hit'] ?? 0,
      times: h.times.slice(0, 8).join(', '),
    })))
    if (data.droppedEvents) console.warn(`Replay dropped events: ${data.droppedEvents}`)
  } else {
    if (data.warnings.length) console.warn('WARNING:', data.warnings.join('; '))
    console.table(data.comparisons)
  }
}

if (command === 'balance') {
  try {
    const { balanceArgs, runRaceBalance } = await import('./balance-runner.mjs')
    const { files, seed } = balanceArgs(args)
    const report = await runRaceBalance(files.map(readJson), seed)
    if (flags.has('--json')) console.log(JSON.stringify(report, null, JSON_INDENT))
    else {
      const { printBalance } = await import('./balance-print.mjs')
      printBalance(report)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
} else if (command === 'difficulty') {
  try {
    const { runDifficultyComparison } = await import('./difficulty-runner.mjs')
    const result = await runDifficultyComparison(args)
    if (flags.has('--json')) console.log(JSON.stringify(result, null, JSON_INDENT))
    else {
      console.log(`DIFFICULTY_COMPARISON ${JSON.stringify({ ...result, sections: undefined })}`)
      console.table(result.sections.slice(0, 12).map(section => ({
        from: section.pathIndexFrom, to: section.pathIndexTo, delta: section.secondsDelta,
        normalSpeed: section.normal.meanSpeed, hardSpeed: section.hard.meanSpeed,
        normalBrake: section.normal.brakingSeconds, hardBrake: section.hard.brakingSeconds,
        normalOffRoad: section.normal.offRoadSeconds, hardOffRoad: section.hard.offRoadSeconds,
        normalSteer: section.normal.steeringSaturatedSeconds, hardSteer: section.hard.steeringSaturatedSeconds,
        normalHeading: section.normal.ai?.meanAbsoluteHeadingErrorDegrees,
        hardHeading: section.hard.ai?.meanAbsoluteHeadingErrorDegrees,
        normalDemand: section.normal.ai?.steeringDemandSaturatedSeconds,
        hardDemand: section.hard.ai?.steeringDemandSaturatedSeconds,
        normalTarget: section.normal.ai?.meanTargetSpeed,
        hardTarget: section.hard.ai?.meanTargetSpeed,
        normalCornerBrake: section.normal.ai?.cornerBrakingSeconds,
        hardCornerBrake: section.hard.ai?.cornerBrakingSeconds,
      })))
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
} else if (command === 'simulate') {
  simulateRace()
} else if (command === 'rivals') {
  replayRivals()
} else {
  const files = args.filter((value, index) => !value.startsWith('--') && args[index - 1] !== '--level')
  if (!['track', 'stats', 'compare'].includes(command) ||
      (command === 'compare' ? files.length !== 2 : files.length !== 1)) {
    usage()
  } else {
    try {
      printReport(command, files)
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
}
