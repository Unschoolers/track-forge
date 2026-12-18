import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))

export function standardsChecks(base) {
  return [
    { name: 'Frontend types', args: ['run', 'typecheck'] },
    { name: 'API types', args: ['--prefix', 'apps/api', 'run', 'typecheck'] },
    { name: 'Biome lint', args: ['run', 'lint'] },
    { name: 'Cyclomatic complexity and structure', args: ['run', 'verify:complexity'] },
    { name: 'Cognitive complexity', args: ['run', 'verify:cognitive'] },
    { name: 'UI material', args: ['run', 'verify:ui', '--', base] },
    { name: 'Seasonal reward boundaries', args: ['run', 'verify:seasonal-boundaries'] },
  ]
}

/** Keep the existing check implementations authoritative and collect every failure. */
export function failedStandards(checks, run) {
  const failures = []
  for (const check of checks) {
    if (!run(check)) failures.push(check.name)
  }
  return failures
}

function main() {
  const npm = process.env.npm_execpath
  if (!npm) throw new Error('Run via npm run verify:standards -- <base-ref>.')
  const base = process.argv[2] ?? 'origin/main'
  const failures = failedStandards(standardsChecks(base), check => {
    console.log(`\n=== ${check.name} ===`)
    const result = spawnSync(process.execPath, [npm, ...check.args], { cwd: root, stdio: 'inherit' })
    if (result.error) console.error(result.error.message)
    return result.status === 0 && !result.error
  })
  if (failures.length) {
    console.error(`\nStandards preflight failed: ${failures.join(', ')}`)
    process.exitCode = 1
  } else console.log('\nAll standards preflight checks passed.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
