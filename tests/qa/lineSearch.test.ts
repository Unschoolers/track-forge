// @vitest-environment node
import { expect, it } from 'vitest'
import { chooseLineOption, editedSteering, MAX_LINE_ATTEMPTS, searchDrivingLines, type LineEdit } from '@/application/calibration/lineSearch'

interface Trace {
  readonly name: string
  readonly ticks: number
  readonly score: number | null
}

type Problem = Parameters<typeof searchDrivingLines<Trace>>[0]

const trace = (name: string, ticks = 100, score: number | null = null): Trace => ({ name, ticks, score })
const initial = trace('start', 0)

function problem(overrides: Partial<Problem> = {}): Problem {
  return {
    initial,
    seedCount: 0, nextTurn: () => undefined, retryAfter: MAX_LINE_ATTEMPTS, retry: () => undefined,
    allowPowerEdit: false,
    seed: index => trace(`seed-${index}`),
    ticks: candidate => candidate.ticks,
    finished: candidate => candidate.score !== null,
    value: candidate => candidate.score,
    better: (candidate, best) => (candidate.score ?? -Infinity) > (best.score ?? -Infinity),
    frontier: (previous, candidate) => candidate.ticks > previous.ticks ? candidate : previous,
    vary: base => trace('variation', base.ticks + 1),
    ...overrides,
  }
}

it('extends the incomplete frontier without inventing a winning line or a seed reference', () => {
  const bases: string[] = []
  const result = searchDrivingLines(problem({
    seedCount: 1,
    seed: () => trace('seed', 20),
    vary(base) {
      bases.push(base.name)
      return trace(`variation-${bases.length}`, base.ticks + 1)
    },
  }), 4)
  expect(result).toEqual({ attempts: 4, best: null, seedBest: null, convergence: [null, null, null, null] })
  expect(bases).toEqual(['seed', 'variation-1', 'variation-2'])
})

function rankedProblem(prefer: 'min' | 'max'): Problem {
  const seeds = [trace('seed-a', 100, 20), trace('seed-b', 100, 10)]
  const variations = [trace('variation-1', 90, 15), trace('variation-2', 90, 5), trace('variation-3', 90, 30)]
  let next = 0
  return problem({
    seedCount: seeds.length,
    seed(index) {
      const candidate = seeds[index]
      if (!candidate) throw new Error('Unrequested seed')
      return candidate
    },
    vary() {
      const candidate = variations[next++]
      if (!candidate) throw new Error('Unrequested variation')
      return candidate
    },
    better: (candidate, best) => prefer === 'min'
      ? (candidate.score ?? Infinity) < (best.score ?? Infinity)
      : (candidate.score ?? -Infinity) > (best.score ?? -Infinity),
  })
}

it('retains the minimum elapsed value with an immutable seed archive and convergence history', () => {
  const result = searchDrivingLines(rankedProblem('min'), 5)
  expect(result).toEqual({
    attempts: 5, seedBest: trace('seed-b', 100, 10), best: trace('variation-2', 90, 5),
    convergence: [20, 10, 10, 5, 5],
  })
})

it('retains the maximum score with an immutable seed archive and convergence history', () => {
  const result = searchDrivingLines(rankedProblem('max'), 5)
  expect(result).toEqual({
    attempts: 5, seedBest: trace('seed-a', 100, 20), best: trace('variation-3', 90, 30),
    convergence: [20, 20, 20, 20, 30],
  })
})

function deterministicRun(budget: number, allowPowerEdit = false) {
  const edits: Array<{ base: string; edit: LineEdit; ticks: number }> = []
  const result = searchDrivingLines(problem({
    allowPowerEdit, seedCount: 1,
    seed: () => trace('seed', 720, 10),
    vary(base, edit, random) {
      edits.push({ base: base.name, edit, ticks: base.ticks })
      const value = Math.floor(random.next() * 100)
      return trace(`candidate-${edits.length}`, base.ticks + 1, value)
    },
  }), budget)
  return { edits, result }
}

it('consumes exactly the budget, seeds first, and extends the same deterministic search prefix', () => {
  const long = deterministicRun(64)
  expect(deterministicRun(64)).toEqual(long)
  for (const budget of [1, 2, 8, 32, 64]) {
    const run = deterministicRun(budget)
    expect(run.result.attempts).toBe(budget)
    expect(run.result.seedBest).toEqual(trace('seed', 720, 10))
    expect(run.edits).toEqual(long.edits.slice(0, budget - 1))
    expect(run.result.convergence).toEqual(long.result.convergence.slice(0, budget))
  }
})

it('uses bounded local edits, coarse and fine windows, and power edits only when allowed', () => {
  const automatic = deterministicRun(128)
  const manual = deterministicRun(128, true)
  for (const { edits } of [automatic, manual]) {
    for (const [index, { edit, ticks }] of edits.entries()) {
      const attempt = index + 1
      expect(edit.start).toBeGreaterThanOrEqual(0)
      expect(edit.start).toBeLessThan(ticks)
      expect(Number.isInteger(edit.start)).toBe(true)
      expect(attempt % 2 ? [2, 4, 8] : [12, 24, 48]).toContain(edit.end - edit.start)
      expect(Math.abs(edit.delta)).toBe(attempt % 2 ? 0.12 : 0.35)
      expect(edit.branch).toBe(attempt % 3 === 0)
    }
  }
  expect(automatic.edits.some(({ edit }) => edit.channel === 'power')).toBe(false)
  expect(manual.edits.some(({ edit }) => edit.channel === 'power')).toBe(true)
  const fromEmpty = searchDrivingLines(problem({ vary: (base, edit) => {
    expect(base.ticks).toBe(0)
    expect(edit).toMatchObject({ start: 0, branch: true })
    return trace('no finish', 1)
  } }), 1)
  expect(fromEmpty.best).toBeNull()
})

it('supports maximum budget, rejects invalid bounds before attempting any run, and clamps edited steering', () => {
  const max = searchDrivingLines(problem(), MAX_LINE_ATTEMPTS)
  expect(max.attempts).toBe(MAX_LINE_ATTEMPTS)
  expect(max.convergence).toHaveLength(MAX_LINE_ATTEMPTS)
  const neverRun = problem({ vary: () => { throw new Error('Unexpected search attempt') } })
  for (const budget of [0, -1, 1.5, NaN, Infinity, MAX_LINE_ATTEMPTS + 1]) {
    expect(() => searchDrivingLines(neverRun, budget)).toThrow(RangeError)
  }
  const edit: LineEdit = { start: 0, end: 12, branch: true, channel: 'steering', delta: 0.35 }
  expect(editedSteering(0.9, edit)).toBe(1)
  expect(editedSteering(-0.9, { ...edit, delta: -0.35 })).toBe(-1)
  expect(chooseLineOption({ next: () => 0.5 }, ['left', 'right'])).toBe('right')
  expect(() => chooseLineOption({ next: () => 0 }, [])).toThrow('Empty line search portfolio')
})
it('can retry the next sector from a losing prefix, but only a completed line can win', () => {
  const winner = trace('winner', 100, 10)
  const lost = trace('lead at first gate', 70)
  const result = searchDrivingLines(problem({
    seedCount: 1, seed: () => winner, retryAfter: 1,
    retry: candidate => candidate === lost ? { start: 40, end: 55, gain: 4 } : undefined,
    vary(base, edit) {
      if (base === winner) return lost
      expect(base).toBe(lost)
      expect(edit.start).toBeGreaterThanOrEqual(40)
      expect(edit.start).toBeLessThan(55)
      return trace('better exit', 90, 15)
    },
  }), 6)
  expect(result.convergence).toEqual([10, 10, 10, 10, 10, 15])
})
