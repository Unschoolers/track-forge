/** A pure, deterministic contract for the browser QA runner's --test-list. */
export function planBrowserShard(suites, shard, total, durationsMs = {}) {
  if (!Number.isInteger(shard) || !Number.isInteger(total) ||
      shard < 1 || shard > total) {
    throw new Error('Invalid browser QA shard index or count')
  }

  const tests = []
  function collect(suite, titles = []) {
    for (const spec of suite.specs ?? []) {
      const parts = [spec.file, ...titles, spec.title]
      if (parts.some(part => /[>›\n\r]/.test(part))) {
        throw new Error(`Unsupported test-list name: ${parts.join(' / ')}`)
      }
      tests.push(parts.join(' › '))
    }
    for (const child of suite.suites ?? []) collect(child, [...titles, child.title])
  }
  for (const suite of suites) collect(suite)

  if (new Set(tests).size !== tests.length) {
    throw new Error('Test titles must be unique within each file')
  }
  // Largest estimated jobs first, then assign to the least-loaded shard.
  // Unknown/new tests receive a typical browser-test duration, never a skip.
  let measuredCount = 0
  const weighted = tests.map((name, index) => {
    // JSON reporter file names are relative to Playwright's testDir, while
    // the checked-in timing snapshot uses repository-relative file names.
    // Keep discovery names unchanged for --test-list; normalize only the lookup.
    const normalized = name.replaceAll('\\', '/').replace(/^\.\//, '')
    const key = normalized.startsWith('qa/browser/') ? normalized : `qa/browser/${normalized}`
    const measured = durationsMs[name] ?? durationsMs[key]
    if (measured !== undefined) measuredCount++
    const duration = measured ?? 12_000
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error(`Invalid duration for browser test: ${name}`)
    }
    return { name, index, duration }
  }).sort((a, b) => b.duration - a.duration || a.index - b.index)
  const loads = Array(total).fill(0)
  const assignments = new Map()
  for (const { name, duration } of weighted) {
    const target = loads.indexOf(Math.min(...loads))
    assignments.set(name, target)
    loads[target] += duration
  }
  // Keep discovery order within each shard and select every test exactly once.
  const selected = tests.filter(name => assignments.get(name) === shard - 1)
  if (!selected.length) throw new Error(`Shard ${shard}/${total} has no tests`)
  return { selected, total: tests.length, estimatedMs: loads[shard - 1], measuredCount }
}
