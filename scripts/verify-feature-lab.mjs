import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const seasonal = /^(?:src\/domain\/progression\/(?:racerCards|vehicleSkins|outfits)\.ts$|src\/domain\/race\/(?:weeklyEvents|cupLeaderboard)\.ts$|src\/presentation\/racerArtwork\.ts$|src\/assets\/avatars\/s\d+-|src\/assets\/vehicles\/.*vintage|apps\/api\/src\/(?:seasonal|cupPodium)\.ts$)/
const coverage = /^(?:tests\/ui\/featureLab\.test\.ts|apps\/api\/src\/adminFeatureLabRoutes\.test\.ts|tests\/application\/featureLab[^/]*\.test\.ts)$/
export function requiresFeatureLabCoverage(changed) {
  return changed.some(path => seasonal.test(path)) && !changed.some(path => coverage.test(path))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2] || 'HEAD'
  const changed = execFileSync('git', ['diff', '--name-only', base, 'HEAD'], { encoding: 'utf8' }).trim().split(/\r?\n/)
  if (requiresFeatureLabCoverage(changed)) {
    console.error('Seasonal content changed without Feature Lab coverage. Add or update a meaningful preview test.')
    process.exitCode = 1
  }
}
