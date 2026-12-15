import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'

const output = 'qa/results/test-baseline'
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
const files = tracked.filter(path => /^(src\/|apps\/api\/src\/|apps\/admin\/src\/).*\.ts$/.test(path) &&
  !/\.(d|test|spec)\.ts$/.test(path) && !path.startsWith('src/vendor/')).sort()
const pilot = [
  'src/ui/components/finishMedal.ts',
  'src/application/library/uniqueTrackName.ts',
  'src/phaser/rendering/graphicsQuality.ts',
  'src/domain/race/ai/catchUp.ts',
  'src/infrastructure/storage/trackLibraryRecovery.ts',
  'apps/api/src/infrastructure/compressedContent.ts',
]
const entries = files.map(path => ({ path, bytes: statSync(path).size,
  suite: path.startsWith('apps/api/') ? 'api' : 'frontend' }))
const shards = pilot.map(path => {
  const entry = entries.find(file => file.path === path)
  if (!entry) throw new Error(`Missing baseline pilot: ${path}`)
  return { suite: entry.suite, sources: [path] }
})
// Larger modules get their own shard. Subsequent waves reuse the same inventory.
for (const suite of ['frontend', 'api']) {
  let sources = []
  let bytes = 0
  for (const entry of entries.filter(file => file.suite === suite && !pilot.includes(file.path))) {
    if (sources.length && (bytes + entry.bytes > 12000 || sources.length >= 5)) {
      shards.push({ suite, sources })
      sources = []
      bytes = 0
    }
    sources.push(entry.path)
    bytes += entry.bytes
  }
  if (sources.length) shards.push({ suite, sources })
}
const indexed = shards.map((shard, index) => ({ ...shard, id: `scope-${String(index).padStart(3, '0')}` }))
const rawWave = process.env.BASELINE_WAVE ?? '0'
if (!/^\d+$/.test(rawWave)) throw new Error('Baseline wave must be a nonnegative integer')
const wave = Number(rawWave)
const selected = indexed.slice(wave * 6, wave * 6 + 6)
if (!selected.length) throw new Error(`No scopes for baseline wave ${wave}`)
const manifest = { revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  wave, totalWaves: Math.ceil(indexed.length / 6), productionFiles: entries, shards: indexed, selected }
mkdirSync(output, { recursive: true })
writeFileSync(`${output}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`Wave ${wave}: ${selected.length} scopes; ${entries.length} production TypeScript files in ${manifest.totalWaves} waves.`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${JSON.stringify({ include: selected })}\n`)
