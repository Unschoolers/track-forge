import { GAME_NAME } from '../../../../src/domain/gameBrand.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest } from '@azure/functions'
import { HttpError } from '../http/httpError.js'

type Build = readonly [number, number]
const positive = (n: number) => Number.isSafeInteger(n) && n > 0

function githubBuild(value: string | undefined): Build | undefined {
  const match = /^([1-9]\d{0,9})\.([1-9]\d{0,5})$/.exec(value ?? '')
  if (!match) return undefined
  const run = Number(match[1]), attempt = Number(match[2])
  return positive(run) && positive(attempt) ? [run, attempt] : undefined
}

function playBuild(value: string | undefined): number | undefined {
  const code = Number(value)
  return /^[1-9]\d{0,9}$/.test(value ?? '') && positive(code) && code <= 2_100_000_000 ? code : undefined
}

export interface VersionMinimums { readonly github?: string | undefined; readonly play?: string | undefined; readonly steam?: string | undefined }

/** Called only after at least one release floor is configured. */
function playClientVersion(value: string, minimum: number | undefined) {
  const installed = playBuild(value)
  if (!installed) return { required: true }
  if (minimum === undefined) return { required: true, unreleased: true }
  return { required: installed < minimum, minimum: String(minimum) }
}

function nativeGitHubStyleVersion(value: string, minimum: Build | undefined, label: string | undefined) {
  const installed = githubBuild(value)
  if (!installed) return { required: true }
  if (!minimum) return { required: true, unreleased: true }
  return { required: installed[0] < minimum[0] || (installed[0] === minimum[0] && installed[1] < minimum[1]), minimum: label }
}

function parsedMinimums(minimums: VersionMinimums) {
  const github = githubBuild(minimums.github), play = playBuild(minimums.play), steam = githubBuild(minimums.steam)
  if ((minimums.github && !github) || (minimums.play && !play) || (minimums.steam && !steam))
    throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Invalid release policy.')
  return { github, play, steam }
}

export function clientVersion(header: string | null, minimums: VersionMinimums) {
  const { github, play, steam } = parsedMinimums(minimums)
  if (header?.startsWith('steam/')) return nativeGitHubStyleVersion(header.slice(6), steam, minimums.steam)
  if (!github && !play && !steam) return { required: false }
  if (header?.startsWith('play/')) return playClientVersion(header.slice(5), play)
  const installed = header?.startsWith('github/') ? githubBuild(header.slice(7)) : undefined
  if (!installed) return { required: true }
  return { required: !!github && (installed[0] < github[0] || (installed[0] === github[0] && installed[1] < github[1])),
    ...(github ? { minimum: minimums.github } : {}) }
}

export function currentClientVersion(request: HttpRequest) {
  return clientVersion(request.headers.get('x-trackforge-client'), {
    github: process.env.TRACKFORGE_MIN_GITHUB_BUILD, play: process.env.TRACKFORGE_MIN_PLAY_VERSION_CODE,
    steam: process.env.TRACKFORGE_MIN_STEAM_BUILD,
  })
}

/** This is compatibility enforcement, not client attestation. Authentication
 * and authorization still apply, and deletion/logout remain available. */
export function requireCurrentClient(request: HttpRequest): void {
  const policy = currentClientVersion(request)
  if ('unreleased' in policy && policy.unreleased) {
    const store = request.headers.get('x-trackforge-client')?.startsWith('steam/') ? 'Steam' : 'Google Play'
    throw new HttpError(HTTP_STATUS.serviceUnavailable, `${store} online services are not released yet.`)
  }
  if (policy.required) throw new HttpError(HTTP_STATUS.upgradeRequired, `Update ${GAME_NAME} to the latest version.`)
}
