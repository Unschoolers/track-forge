import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const requiredAssets = ['trackforge-debug.apk', 'trackforge-preview.apk', 'TrackForge.exe']

function buildIdentity(tag) {
  const match = /^android-build-([1-9][0-9]{0,9})-([1-9][0-9]{0,5})$/.exec(tag)
  if (!match) return null
  return { run: Number(match[1]), attempt: Number(match[2]) }
}

function isNewer(candidate, current) {
  return candidate.run > current.run || (candidate.run === current.run && candidate.attempt > current.attempt)
}

// GitHub's latest marker is a publication result, not an ordering authority.
export function canPromoteClientRelease(pages, tag) {
  const identity = buildIdentity(tag)
  if (!identity) throw new Error(`Invalid client release tag: ${tag}`)
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new Error('Invalid paginated release response')
  const releases = pages.flat().filter(release => release.draft === false && release.prerelease === false)
  const current = releases.find(release => release.tag_name === tag)
  if (!current) throw new Error(`Missing published client release: ${tag}`)
  const uploaded = new Set(current.assets.filter(asset => asset.state === 'uploaded').map(asset => asset.name))
  if (!requiredAssets.every(asset => uploaded.has(asset))) throw new Error(`Incomplete client release: ${tag}`)
  return !releases.some(release => {
    const candidate = buildIdentity(release.tag_name)
    return candidate !== null && isNewer(candidate, identity)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(canPromoteClientRelease(JSON.parse(readFileSync(process.argv[2], 'utf8')), process.argv[3]))
}
