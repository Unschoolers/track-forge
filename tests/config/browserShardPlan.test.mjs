import { describe, expect, it } from 'vitest'
import { planBrowserShard } from '../../qa/browser/shardPlan.mjs'

const suites = [
  {
    specs: [
      { file: 'qa/browser/a.spec.mjs', title: 'first' },
      { file: 'qa/browser/a.spec.mjs', title: 'second' },
    ],
    suites: [
      { title: 'nested', specs: [{ file: 'qa/browser/a.spec.mjs', title: 'third' }] },
    ],
  },
  { specs: [{ file: 'qa/browser/b.spec.mjs', title: 'fourth' }] },
]

describe('deterministic browser QA sharding', () => {
  it('assigns each nested spec to exactly one balanced shard without changing order', () => {
    const first = planBrowserShard(suites, 1, 2)
    const second = planBrowserShard(suites, 2, 2)
    expect(first.selected).toEqual([
      'qa/browser/a.spec.mjs › first',
      'qa/browser/a.spec.mjs › nested › third',
    ])
    expect(second.selected).toEqual([
      'qa/browser/a.spec.mjs › second',
      'qa/browser/b.spec.mjs › fourth',
    ])
    expect(first.total).toBe(4)
    expect(second.total).toBe(4)
    expect(new Set([...first.selected, ...second.selected]).size).toBe(4)
  })

  it('balances expensive tests by duration and includes unmeasured tests', () => {
    const durationsMs = {
      'qa/browser/a.spec.mjs › first': 40_000,
      'qa/browser/a.spec.mjs › nested › third': 40_000,
    }
    const first = planBrowserShard(suites, 1, 2, durationsMs)
    const second = planBrowserShard(suites, 2, 2, durationsMs)
    expect(first.selected).toEqual([
      'qa/browser/a.spec.mjs › first',
      'qa/browser/a.spec.mjs › second',
    ])
    expect(second.selected).toEqual([
      'qa/browser/a.spec.mjs › nested › third',
      'qa/browser/b.spec.mjs › fourth',
    ])
    expect(first.estimatedMs).toBe(52_000)
    expect(second.estimatedMs).toBe(52_000)
    expect(new Set([...first.selected, ...second.selected]).size).toBe(4)
    expect(planBrowserShard(suites, 1, 2, durationsMs)).toEqual(first)
  })

  it('matches repository-relative timings against real testDir-relative discovery paths', () => {
    const relative = [{ specs: [
      { file: 'a.spec.mjs', title: 'long' },
      { file: 'a.spec.mjs', title: 'short' },
      { file: 'b.spec.mjs', title: 'long' },
      { file: 'b.spec.mjs', title: 'new' },
    ] }]
    const timings = {
      'qa/browser/a.spec.mjs › long': 40_000,
      'qa/browser/a.spec.mjs › short': 2_000,
      'qa/browser/b.spec.mjs › long': 30_000,
    }
    const first = planBrowserShard(relative, 1, 2, timings)
    const second = planBrowserShard(relative, 2, 2, timings)
    expect(first.measuredCount).toBe(3)
    expect(first.selected).toEqual(['a.spec.mjs › long', 'a.spec.mjs › short'])
    expect(second.selected).toEqual(['b.spec.mjs › long', 'b.spec.mjs › new'])
    expect(first.estimatedMs).toBe(42_000)
    expect(second.estimatedMs).toBe(42_000)
  })

  it('rejects invalid measured durations', () => {
    expect(() => planBrowserShard(suites, 1, 2, {
      'qa/browser/a.spec.mjs › first': 0,
    })).toThrow('Invalid duration')
  })

  it('fails loudly for duplicated titles and unsupported test-list delimiters', () => {
    expect(() => planBrowserShard([{ specs: [
      { file: 'same.spec.mjs', title: 'repeat' },
      { file: 'same.spec.mjs', title: 'repeat' },
    ] }], 1, 2)).toThrow('unique')
    expect(() => planBrowserShard([{ specs: [
      { file: 'bad.spec.mjs', title: 'line\nbreak' },
    ] }], 1, 1)).toThrow('Unsupported')
  })

  it('rejects invalid and empty shard selections', () => {
    for (const [shard, total] of [[0, 2], [3, 2], [1, 0], [1.5, 2], [1, Number.NaN]]) {
      expect(() => planBrowserShard(suites, shard, total)).toThrow()
    }
    expect(() => planBrowserShard(suites, 4, 4)).not.toThrow()
    expect(() => planBrowserShard(suites.slice(0, 1), 4, 4)).toThrow('no tests')
  })
})
