import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { parseSync } from 'rolldown/utils'

const seasonal = /^(?:src\/domain\/progression\/(?:racerCards|vehicleSkins|outfits|seasonalFeature|seasonalQuest|rewardReveal|featureLab|weeklyPlacementReward|carPaint)\.ts$|src\/domain\/race\/(?:weeklyEvents|cupLeaderboard)\.ts$|src\/presentation\/racerArtwork\.ts$|src\/assets\/avatars\/s\d+-|src\/assets\/vehicles\/.*vintage|apps\/api\/src\/(?:seasonal|cupPodium)\.ts$)/
const coverage = /^(?:tests\/ui\/featureLab\.test\.ts|apps\/api\/src\/adminFeatureLabRoutes\.test\.ts|tests\/application\/featureLab[^/]*\.test\.ts)$/
export function requiresFeatureLabCoverage(changed) {
  return changed.some(path => seasonal.test(path)) && !changed.some(path => coverage.test(path))
}

// Existing verified grant owners and legacy receipt recovery are the only
// permissible direct consumers of the storage mutation primitives.
const verifiedGrantOwners = new Set([
  'apps/api/src/progress.ts', 'apps/api/src/repository.ts',
  'apps/api/src/seasonal.ts', 'apps/api/src/cupPodium.ts',
])
const grants = new Set(['grantVerifiedOutfit', 'grantCollectibleOutfit', 'grantRacerCard', 'grantVintageSkin', 'commitVerifiedOutfit'])

function importsUnverifiedGrant(node) {
  if (node.type !== 'ImportDeclaration') return false
  const source = node.source?.value
  if (typeof source !== 'string' || !/(?:progress|repository)\.js$/.test(source)) return false
  return node.specifiers.some(specifier => specifier.type === 'ImportNamespaceSpecifier' ||
    (specifier.type === 'ImportSpecifier' && grants.has(specifier.imported?.name ?? specifier.imported?.value)))
}

function createsPrivateReveal(node) {
  if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' ||
    !['element', 'createUiSurface'].includes(node.callee.name)) return false
  const name = node.arguments[1]?.value
  return typeof name === 'string' && /(?:^|\s)racer-reveal-(?:stage|card|front|back|foil)(?:\s|$)/.test(name)
}

export function inspectSeasonalBoundaries(path, source) {
  const api = path.startsWith('apps/api/src/') && !path.endsWith('.test.ts')
  const ui = path.startsWith('src/ui/') && path !== 'src/ui/components/racerReveal.ts'
  if (!api && !ui) return []
  const { program, errors } = parseSync(path, source, { lang: 'ts' })
  if (errors.length) throw new Error('Cannot parse seasonal boundary: ' + path)
  const failures = []
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (api && !verifiedGrantOwners.has(path) && importsUnverifiedGrant(node)) {
      failures.push(path + ': Use the verified seasonal reward owner; direct reward imports are forbidden.')
    }
    if (ui && createsPrivateReveal(node)) {
      failures.push(path + ': Use createRewardReveal; do not create a second reveal animation.')
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) for (const child of value) visit(child)
      else if (value && typeof value === 'object' && typeof value.type === 'string') visit(value)
    }
  }
  visit(program)
  return failures
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2] || 'HEAD'
  const changed = execFileSync('git', ['diff', '--name-only', base, 'HEAD'], { encoding: 'utf8' }).trim().split(/\r?\n/)
  const files = execFileSync('git', ['ls-files', 'apps/api/src', 'src/ui'], { encoding: 'utf8' }).trim().split(/\r?\n/)
  const failures = files.filter(path => path.endsWith('.ts')).flatMap(path => inspectSeasonalBoundaries(path, readFileSync(path, 'utf8')))
  if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1 }
  if (requiresFeatureLabCoverage(changed)) {
    console.error('Seasonal content changed without Feature Lab coverage. Add or update a meaningful preview test.')
    process.exitCode = 1
  }
}
