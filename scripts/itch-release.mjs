import { spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const project = 'unschoolers/wheeligans'
const channel = 'html5'
const target = `${project}:${channel}`
const polls = 36
const intervalMs = 5_000
const maxOutputBytes = 8_388_608
const attemptsPerRun = 100

// Keep Butler's raw output out of Actions logs. Only its typed result is needed.
export function parseButlerResult(output) {
  let rows
  try {
    rows = output.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
  } catch {
    throw new Error('Invalid Butler JSON output.')
  }
  const results = rows.filter(row => row?.type === 'result')
  if (results.length !== 1 || !results[0].value) throw new Error('Expected one Butler result.')
  return results[0].value
}

function runButler(args) {
  const result = spawnSync(process.env.BUTLER_PATH || 'butler', ['--json', ...args], {
    encoding: 'utf8', timeout: 240_000, maxBuffer: maxOutputBytes,
  })
  if (result.status !== 0) throw new Error(`Butler ${args[0]} failed. Check the deployment key, project access and itch.io availability.`)
  return parseButlerResult(result.stdout)
}

function versionNumber(value) {
  const parts = typeof value === 'string' && /^2\.0\.([1-9]\d{0,9})\.([1-9]\d?)$/.exec(value)
  if (!parts) throw new Error('Invalid itch.io version. Expected the production Android version name.')
  // The release policy limits each run to 99 attempts.
  return Number(parts[1]) * attemptsPerRun + Number(parts[2])
}

function readChannel(status) {
  const entry = status?.channels?.[0]
  if (status?.target !== project || !Array.isArray(status.channels) || status.channels.length !== 1 ||
      entry?.name !== channel || !Number.isSafeInteger(entry.head?.id) || entry.head.id <= 0 ||
      entry.head.state !== 'completed') throw new Error('Cannot verify the existing Wheeligans HTML5 release.')
  return entry
}

// A cancelled runner can leave itch.io processing an earlier upload. Hold
// the workflow's channel lock until that work settles before comparing versions.
async function waitForHead(run, wait, expectedId) {
  for (let poll = 0; poll < polls; poll++) {
    if (poll > 0) await wait(intervalMs)
    const { head, pending } = readChannel(run(['status', target]))
    if (expectedId !== undefined && pending?.id === expectedId && pending.state === 'failed') {
      throw new Error('itch.io rejected the uploaded build.')
    }
    if (pending && pending.state !== 'failed') continue
    if (!expectedId || head.id === expectedId) return head
  }
  throw new Error('Timed out waiting for the itch.io build. Check the HTML5 channel before retrying.')
}

export async function publishItch(directory, version, { run = runButler, wait = delay } = {}) {
  const candidate = versionNumber(version)
  const before = await waitForHead(run, wait)
  if (versionNumber(before.userVersion) >= candidate) return `Skipped ${version}. The HTML5 channel already serves ${before.userVersion}.`
  const result = run(['push', directory, target, '--userversion', version])
  if (result.channel !== channel || result.dryRun !== false || result.skipped !== false ||
      !Number.isSafeInteger(result.buildId) || result.buildId <= 0) throw new Error('Butler did not confirm a new HTML5 upload.')
  const after = await waitForHead(run, wait, result.buildId)
  if (after.userVersion !== version) throw new Error('itch.io reported a different version for the uploaded build.')
  return `Published ${target} ${version} (build ${after.id}).`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , directory, version] = process.argv
  if (!process.env.BUTLER_API_KEY || !directory || !version) throw new Error('Expected BUTLER_API_KEY, game directory and version.')
  console.log(await publishItch(directory, version))
}
