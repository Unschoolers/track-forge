import { createServer } from 'vite'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
if (args.length !== 0 && (args.length !== 2 || args[0] !== '--out' || !args[1]))
  throw new Error('Usage: npm run qa:garage -- [--out directory]')
const out = resolve(args[1] ?? 'qa/results/garage-physics')
const started = performance.now()
const server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom', logLevel: 'error' })
try {
  const { runGaragePhysicsMatrix } = await server.ssrLoadModule('/qa/lanes/garagePhysicsMatrix.ts')
  const ready = performance.now()
  const report = runGaragePhysicsMatrix()
  const finished = performance.now()
  const runtime = { startupMs: ready - started, executionMs: finished - ready,
    totalMs: finished - started, experiments: report.rows.length * report.experimentsPerRow }
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  await mkdir(out, { recursive: true })
  await writeFile(resolve(out, 'summary.json'), JSON.stringify({ revision, ...report, runtime }, null, 2) + '\n')
  console.log('GARAGE_PHYSICS_RESULT ' + JSON.stringify({ revision, tuningRevision: report.tuningRevision,
    rows: report.rows.length, pointDeltas: report.pointDeltas.length, ...runtime, out }))
} finally {
  await server.close()
}
