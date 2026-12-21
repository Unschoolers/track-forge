import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const stampFile = 'wheeligans-release.json'
const versionFormat = /^([1-9]\d{0,9})\.([1-9]\d{0,5})$/
const commitFormat = /^[a-f0-9]{40}$/
const httpOk = 200
const identityArgCount = 3
const directoryArgCount = identityArgCount + 1
const requestTimeoutMs = 5_000
const propagationAttempts = 6
const propagationWaitMs = 5_000

const { origin } = JSON.parse(readFileSync(new URL('../config/browser-game.json', import.meta.url), 'utf8'))
const { globalHeaders } = JSON.parse(readFileSync(new URL('../config/staticwebapp.config.json', import.meta.url), 'utf8'))
const requiredCsp = globalHeaders['Content-Security-Policy']

function releaseIdentity(value, source) {
  const version = typeof value?.version === 'string' && versionFormat.exec(value.version)
  if (!version || typeof value.commit !== 'string' || !commitFormat.test(value.commit)) {
    throw new Error(`Invalid ${source} release stamp.`)
  }
  return { version: value.version, commit: value.commit, run: Number(version[1]), attempt: Number(version[2]) }
}

function candidateIdentity(run, attempt, commit) {
  return releaseIdentity({ version: `${run}.${attempt}`, commit }, 'candidate browser')
}

async function fetchHosted(path, fetcher) {
  const base = new URL(origin)
  if (base.protocol !== 'https:' || base.origin !== origin) throw new Error('Expected a pinned HTTPS browser game origin.')
  const url = new URL(path, base)
  const response = await fetcher(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(requestTimeoutMs) })
  if (response.redirected || (response.url && response.url !== url.href)) throw new Error(`Unexpected browser release redirect for ${path}.`)
  if (response.status !== httpOk) throw new Error(`Browser release check for ${path} returned HTTP ${response.status}.`)
  return response
}

async function hostedIdentity(fetcher) {
  const response = await fetchHosted(`/${stampFile}`, fetcher)
  const value = await response.json().catch(cause => { throw new Error('Invalid hosted browser release stamp.', { cause }) })
  return releaseIdentity(value, 'hosted browser')
}

async function hostedIndex(fetcher) {
  const response = await fetchHosted('/', fetcher)
  if (!requiredCsp || response.headers.get('Content-Security-Policy') !== requiredCsp) {
    throw new Error('Hosted browser game has an unexpected Content-Security-Policy.')
  }
  if (response.headers.get('Content-Type')?.split(';')[0].trim() !== 'text/html') {
    throw new Error('Hosted browser game did not return an HTML index.')
  }
  return Buffer.from(await response.arrayBuffer())
}

function compareHostedRelease(hosted, candidate) {
  const order = hosted.run - candidate.run || hosted.attempt - candidate.attempt
  if (order === 0 && hosted.commit !== candidate.commit) {
    throw new Error(`Browser release ${candidate.version} already points to a different commit.`)
  }
  return order
}

export async function stageBrowserRelease(directory, run, attempt, commit, fetcher = fetch) {
  const candidate = candidateIdentity(run, attempt, commit)
  const hosted = await hostedIdentity(fetcher)
  const deploy = compareHostedRelease(hosted, candidate) < 0
  const stamp = JSON.stringify({ version: candidate.version, commit: candidate.commit })
  await writeFile(join(directory, stampFile), `${stamp}\n`)
  return deploy
}

async function verifyHostedRelease(candidate, localIndex, fetcher) {
  const [hosted, index] = await Promise.all([hostedIdentity(fetcher), hostedIndex(fetcher)])
  if (compareHostedRelease(hosted, candidate) !== 0) {
    throw new Error(`Expected browser release ${candidate.version}, but the site serves ${hosted.version}.`)
  }
  if (!localIndex.equals(index)) throw new Error('Hosted page does not match the local index.html.')
}

export async function verifyBrowserRelease(directory, run, attempt, commit, { fetcher = fetch, wait = delay } = {}) {
  const candidate = candidateIdentity(run, attempt, commit)
  const localIndex = await readFile(join(directory, 'index.html'))
  // The custom domain can briefly return the previous deployment after SWA reports success.
  for (let check = 1; check <= propagationAttempts; check += 1) {
    try {
      await verifyHostedRelease(candidate, localIndex, fetcher)
      return
    } catch (error) {
      if (check === propagationAttempts) throw error
      await wait(propagationWaitMs)
    }
  }
}

export async function verifyBrowserCompatibility(run, attempt, commit, fetcher = fetch) {
  const candidate = candidateIdentity(run, attempt, commit)
  const [hosted] = await Promise.all([hostedIdentity(fetcher), hostedIndex(fetcher)])
  if (compareHostedRelease(hosted, candidate) < 0) {
    throw new Error(`Hosted browser release ${hosted.version} is older than ${candidate.version}.`)
  }
}

async function runCommand([command, ...args]) {
  if (command === 'compatible' && args.length === identityArgCount) return verifyBrowserCompatibility(...args)
  if (command === 'verify' && args.length === directoryArgCount) return verifyBrowserRelease(...args)
  if (command === 'stage' && args.length === directoryArgCount) {
    console.log(`deploy=${await stageBrowserRelease(...args)}`)
    return
  }
  throw new Error('Usage: browser-release.mjs <stage|verify> <dist> <run> <attempt> <sha>, or compatible <run> <attempt> <sha>')
}

const [, scriptPath, ...commandArgs] = process.argv
if (scriptPath && import.meta.url === pathToFileURL(scriptPath).href) {
  await runCommand(commandArgs).catch(error => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
