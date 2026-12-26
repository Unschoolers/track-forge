import { availableParallelism } from 'node:os'
import { DEFAULT_CARS } from '../optimization/candidates.mjs'
import { SimulationPool } from '../optimization/pool.mjs'
import { sourceRevision } from '../optimization/sourceRevision.mjs'
import { readBalanceRecordings } from './balance-recordings.mjs'
import { balanceGroups, buildKey, compareGroup, repeatedIssues, setupEffects, trialSummary } from './balance-report.mjs'

const MAX_WORKERS = 4
const MAX_TRIAL_SECONDS = 600
const MAX_SEED = 0xffff_ffff
const TIME_BUDGET_MULTIPLIER = 2
const GRID = DEFAULT_CARS.map((_, index) => index)

export function balanceArgs(args) {
  const files = []
  let seed = 1
  for (let index = 0; index < args.length; index++) {
    const token = args[index]
    if (token === '--json') continue
    if (token === '--seed') {
      const raw = args[++index]
      if (!/^\d+$/.test(raw) || Number(raw) > MAX_SEED) throw new Error('Invalid balance seed')
      seed = Number(raw)
    } else if (token.startsWith('-')) throw new Error(`Unknown balance option ${token}`)
    else files.push(token)
  }
  if (!files.length) throw new Error('Provide one or more race exports for balance')
  return { files, seed }
}

export function raceScenario({ fingerprint, track, laps, recordings }) {
  // One generous budget across the matrix. Avoid spending ten simulated minutes
  // on a stranded vehicle when the recorded lap was only a few seconds long.
  const slowest = Math.max(...recordings.map(row => row.seconds))
  return {
    id: fingerprint, track, laps, startRatio: track.start?.ratio ?? 0, reverse: track.start?.reversed ?? false,
    gridPositions: GRID, seconds: Math.min(MAX_TRIAL_SECONDS, Math.ceil(TIME_BUDGET_MULTIPLIER * slowest)),
  }
}

async function measureGroup(pool, group, settings, reference) {
  const runs = await Promise.all(DEFAULT_CARS.map(async car => {
    const task = {
      ...settings, car, candidateId: group.id, mode: 'solo', captureSectors: true, ...group.options,
    }
    const result = await pool.submit(task)
    return trialSummary(result, task, reference)
  }))
  return { ...compareGroup(group.id, runs), playerTuning: group.options.playerTuning ?? null }
}

export async function runRaceBalance(exports, seed) {
  const input = readBalanceRecordings(exports)
  const scenario = raceScenario(input)
  const revision = await sourceRevision()
  const settings = { scenarioId: scenario.id, difficulty: input.difficulty, seed }
  const workers = Math.min(availableParallelism(), MAX_WORKERS)
  const pool = new SimulationPool({ workers, scenarios: [scenario], physicsRevision: revision })
  try {
    await pool.start()
    const groups = await Promise.all(balanceGroups(input.recordings).map(group =>
      measureGroup(pool, group, settings, input.recordings[0].sectors)))
    const { track, recordings, ...metadata } = input
    return {
      schemaVersion: 1, ...metadata, name: track.name, start: { ratio: scenario.startRatio, reversed: scenario.reverse },
      simulation: { revision, seed, gridPositions: GRID, secondsLimit: scenario.seconds },
      recorded: compareGroup('recorded', recordings.map(row => ({
        ...row, build: row.playerTuning ? buildKey(row.playerTuning) : 'factory',
      }))),
      groups, setupEffects: setupEffects(groups), repeatedIssues: repeatedIssues(groups),
    }
  } finally {
    await pool.close()
  }
}
