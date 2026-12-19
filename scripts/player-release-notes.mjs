import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const GENERIC_NOTE = 'Additional game improvements and fixes.'
const MAX_NOTE_LENGTH = 240
const MAX_PR_FILES = 3000

const gamePath = /^(?:src\/|public\/|android\/app\/src\/main\/|src-tauri\/(?:src|icons|capabilities)\/|src-tauri\/tauri\.conf\.json$|index\.html$|trackforge\.html$)/
const operatorPath = /^(?:apps\/(?:api|admin)\/|src\/ui\/admin\/)/
const fileStatuses = new Set(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged'])
const testPath = /(?:^|\/)(?:tests?|__tests__|__fixtures__)(?:\/|$)|\.(?:test|spec|d)\.[cm]?[jt]sx?$/
const docsPath = /(?:^|\/)(?:docs?|documentation)\/|\.mdx?$|^public\/licenses\//i
const operatorContracts = new Set([
  // These shared modules are imported only by the API, Admin, or tests.
  'src/domain/progression/accountCreationRules.ts',
  'src/domain/progression/giftCatalog.ts',
  'src/domain/progression/paintEconomyAudit.ts',
  'src/domain/race/adminCupCalendar.ts',
  'src/domain/race/cupPublicationPolicy.ts',
])

function isOperatorPath(path) {
  return operatorPath.test(path) || operatorContracts.has(path)
}

function isNonProductPath(path) {
  return testPath.test(path) || docsPath.test(path)
}

function isGamePath(path) {
  return gamePath.test(path) && !isOperatorPath(path) && !isNonProductPath(path)
}

function isOperatorRuntimePath(path) {
  return isOperatorPath(path) && !isNonProductPath(path)
}

function validateRepo(repo) {
  if (typeof repo !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some(part => part === '.' || part === '..')) throw new Error('Invalid GitHub release repository.')
}

// GitHub supplies the candidate range, but never let its title/author/link text
// reach the public notes. Accept only a canonical PR URL on a generated bullet.
function candidateMatch(line) {
  const authorLink = /^\s*[-*]\s+.+\s+by\s+@[\w-]+\s+in\s+https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\s*$/i
  const markdownLink = /^\s*[-*]\s+\[.+\]\(https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\)\s*$/i
  return authorLink.exec(line) ?? markdownLink.exec(line)
}

export function candidatePullRequests(notes, repo) {
  validateRepo(repo)
  const numbers = new Set()
  for (const line of notes.split(/\r?\n/)) {
    // GitHub appends contributor attribution after the changelog categories.
    if (/^#{1,6}\s+new contributors\b/i.test(line)) break
    const match = candidateMatch(line)
    if (match?.[1].toLowerCase() === repo.toLowerCase() && Number.isSafeInteger(Number(match[2]))) numbers.add(Number(match[2]))
  }
  return [...numbers]
}

function validPath(path) {
  return typeof path === 'string' && path.length > 0 && !path.startsWith('/') && !path.includes('\\')
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

function filePaths(file) {
  if (!file || !validPath(file.filename) || !fileStatuses.has(file.status)) throw new Error('Invalid pull request file response.')
  if (file.status === 'renamed' && !validPath(file.previous_filename)) throw new Error('Renamed pull request file is missing its previous path.')
  if (file.previous_filename !== undefined) {
    if (!validPath(file.previous_filename)) throw new Error('Invalid previous pull request file path.')
    return [file.filename, file.previous_filename]
  }
  return [file.filename]
}

function readPullRequest(metadata, number) {
  if (!metadata || metadata.number !== number || metadata.merged !== true ||
      typeof metadata.title !== 'string' || !metadata.title.trim() || (metadata.body !== null && typeof metadata.body !== 'string')) {
    throw new Error(`Invalid merged pull request metadata for #${number}.`)
  }
  const count = metadata.changed_files
  if (!Number.isSafeInteger(count) || count < 0 || count > MAX_PR_FILES) throw new Error(`Invalid or unsupported file count for #${number}.`)
  return count
}

function readPullRequestPaths(pages, expectedCount, number) {
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new Error(`Invalid paginated pull request files for #${number}.`)
  const files = pages.flat()
  if (files.length !== expectedCount || new Set(files.map(file => file?.filename)).size !== files.length)
    throw new Error(`Incomplete pull request file list for #${number}.`)
  return files.flatMap(filePaths)
}

// Public notes are one plain-text line, not remote Markdown, hyperlinks,
// mentions, issue references, or arbitrary formatted PR content.
function safeNote(value) {
  const note = value?.trim()
  if (!note || note.length > MAX_NOTE_LENGTH) return undefined
  if (/[\r\n\p{Cc}\p{Cf}]/u.test(note) || /[<>[\]`*\\~_]/.test(note)) return undefined
  if (/(?:[a-z]+:\/\/|mailto:|www\.|github\.com|@[\w-]+|#\d+)|^[-+#]/i.test(note)) return undefined
  return note
}

function explicitNotes(body) {
  let fenced = false
  const notes = []
  for (const line of (body ?? '').split(/\r?\n/)) {
    if (/^ {0,3}(?:`{3,}|~{3,})/.test(line)) fenced = !fenced
    else if (!fenced && /^Player release note:/i.test(line)) notes.push(line)
  }
  return notes
}

function publicNote(metadata, mixed) {
  const explicit = explicitNotes(metadata.body)
  if (explicit.length) {
    const note = explicit.length === 1 ? safeNote(explicit[0].replace(/^Player release note:[ \t]*/i, '')) : undefined
    return note ?? GENERIC_NOTE
  }
  return mixed ? GENERIC_NOTE : safeNote(metadata.title) ?? GENERIC_NOTE
}

function githubApi(path, paginated = false) {
  const options = paginated ? ['--paginate', '--slurp'] : []
  return JSON.parse(execFileSync('gh', ['api', path, ...options], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
}

export function generatePlayerReleaseNotes(notes, repo, request = githubApi) {
  const changes = new Set()
  for (const number of candidatePullRequests(notes, repo)) {
    const endpoint = `repos/${repo}/pulls/${number}`
    const metadata = request(endpoint)
    const count = readPullRequest(metadata, number)
    const paths = readPullRequestPaths(request(`${endpoint}/files?per_page=100`, true), count, number)
    if (!paths.some(isGamePath)) continue
    changes.add(publicNote(metadata, paths.some(isOperatorRuntimePath)))
  }
  const lines = [...changes].map(change => `* ${change}`)
  return `## What's Changed\n\n${lines.length ? lines.join('\n') : 'No player-facing changes in this build.'}\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , filename, repo] = process.argv
  process.stdout.write(generatePlayerReleaseNotes(readFileSync(filename, 'utf8'), repo))
}
