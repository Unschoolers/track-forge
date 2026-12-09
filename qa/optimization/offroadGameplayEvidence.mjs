// Matched player-facing resistance evidence using the existing physics probe.
// Copy this harness to the reference worktree; never copy candidate physics.
import { createServer } from 'vite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const [beforePath, afterPath] = process.argv.slice(2)
if (beforePath && afterPath) {
  const before = JSON.parse(readFileSync(beforePath, 'utf8'))
  const after = JSON.parse(readFileSync(afterPath, 'utf8'))
  assert.equal(before.length, 8)
  assert.equal(after.length, before.length)
  for (const old of before) {
    const current = after.find(row => row.car === old.car && row.surface === old.surface)
    assert.ok(current, 'Missing matched player probe')
    if (old.surface === 'street') assert.deepEqual(current, old)
    else assert.ok(current.acceleration.speedAt20s < old.acceleration.speedAt20s,
      old.car + ': grass speed must decrease')
    console.log('OFFROAD_GAMEPLAY_EVIDENCE ' + JSON.stringify({
      car: old.car, surface: old.surface,
      beforeSpeed: old.acceleration.speedAt20s, afterSpeed: current.acceleration.speedAt20s,
      beforeCornerSpeed: old.cornering.finalSpeed, afterCornerSpeed: current.cornering.finalSpeed,
    }))
  }
} else {
  const server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom', logLevel: 'error' })
  try {
    const { runPlayerBalanceProbe } = await server.ssrLoadModule('/qa/lanes/balancePlayerProbes.ts')
    console.log(JSON.stringify(['red', 'blue', 'green', 'yellow'].flatMap(car =>
      ['street', 'grass'].map(surface => runPlayerBalanceProbe(car, surface)))))
  } finally {
    await server.close()
  }
}
