import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

async function prepareCourse(file, directory, { parseSharedTrackImport, buildRoadPath, validateTrack }) {
  const source = await readFile(resolve(file), 'utf8')
  const imported = await parseSharedTrackImport(source)
  if (!imported.ok) throw new Error(file + ': ' + imported.message)
  const track = { ...imported.track }
  for (const key of ['id', 'origin', 'signedSource', 'signedChallengeSource', 'creatorChallenge', 'raceRevision', 'createdAt', 'updatedAt']) delete track[key]
  const path = buildRoadPath(track.points, track.terrain, undefined, track.routeKind)
  const validation = validateTrack(track, path.totalLength, path)
  if (!validation.ready) throw new Error(file + ': ' + validation.message)
  const hash = createHash('sha256').update(JSON.stringify(track)).digest('hex').slice(0, 12)
  const slug = track.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'course'
  const id = 'official-event-' + slug + '-' + hash
  const frozen = { ...track, id, origin: 'seeded', raceRevision: Number.parseInt(hash, 16), createdAt: 0, updatedAt: 0 }
  // Compact JSON avoids enormous multi-line terrain cell diffs.
  return { id, file: resolve(directory, id + '.json'), content: JSON.stringify(frozen) + '\n', name: track.name }
}

async function writeCourse(course) {
  try {
    await writeFile(course.file, course.content, { flag: 'wx' })
  } catch (error) {
    if (error?.code !== 'EEXIST' || await readFile(course.file, 'utf8') !== course.content) throw error
  }
  console.log(course.name + ': ' + course.id)
}

const files = process.argv.slice(2)
if (files.length !== 3 || files.includes('--help')) {
  console.log('Usage: npm run cup:import -- <round1.trackforge> <round2.trackforge> <round3.trackforge>')
  process.exitCode = files.includes('--help') ? 0 : 1
} else {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const directory = resolve(root, 'src/domain/track/courses')
  const server = await createServer({
    root, configFile: resolve(root, 'vite.config.ts'),
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom', logLevel: 'error',
  })
  try {
    const { parseSharedTrackImport } = await server.ssrLoadModule('/src/application/library/trackImport.ts')
    const { buildRoadPath } = await server.ssrLoadModule('/src/domain/track/pathBuilder.ts')
    const { validateTrack } = await server.ssrLoadModule('/src/domain/track/trackValidation.ts')
    // Validate every round before writing anything. Source ghosts are deliberately
    // not part of the immutable course: Weekly uses the published leader replay.
    const prepared = []
    for (const file of files) {
      prepared.push(await prepareCourse(file, directory, { parseSharedTrackImport, buildRoadPath, validateTrack }))
    }
    if (new Set(prepared.map(course => course.id)).size !== prepared.length) throw new Error('A Cup needs three distinct courses.')
    await mkdir(directory, { recursive: true })
    for (const course of prepared) {
      await writeCourse(course)
    }
    console.log('\nPaste into src/domain/race/weeklyEvents.ts:\ntrackIds: ' + JSON.stringify(prepared.map(course => course.id)) + ',')
  } finally {
    await server.close()
  }
}
