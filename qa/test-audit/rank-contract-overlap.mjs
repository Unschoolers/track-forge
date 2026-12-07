import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = 'qa/results/contract-overlap'
const scopes = [
  { id: 'race-results', sources: ['src/application/race/raceResultRecorder.ts', 'src/application/race/raceRecords.ts', 'src/application/race/raceFeedback.ts'] },
  { id: 'race-setup', sources: ['src/application/race/raceSetup.ts'] },
  { id: 'editor-session', sources: ['src/application/editor/editorSession.ts', 'src/application/editor/editorExitFlow.ts', 'src/application/editor/editorExitPolicy.ts'] },
  { id: 'track-library', sources: ['src/application/library/trackLibraryService.ts', 'src/application/library/trackImport.ts'] },
  { id: 'setup-ui', sources: ['src/ui/modals/raceSetupModal.ts'] },
  { id: 'results-ui', sources: ['src/ui/modals/resultsModal.ts', 'src/ui/components/scoreboard.ts', 'src/ui/components/finishMedal.ts'] },
  { id: 'library-ui', sources: ['src/ui/modals/trackLibraryModal.ts'] },
  { id: 'nearby-lobby', sources: ['src/application/multiplayer/nearbyLobby.ts', 'src/application/multiplayer/nearbyProgressSync.ts'] },
]
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const testKey = test => JSON.stringify([test.file, test.name, test.location ?? null])

// Conservative greedy elimination, not a minimum set-cover claim. Each
// independently executed test case is a vertex; every killed mutant is a
// constraint. Removing two overlapping tests must never lose their last kill.
export function rankCandidates(reports) {
  const tests = new Map()
  const mutants = new Map()
  const remaining = new Map()
  const unattributed = []
  const protectedTests = new Set()
  for (const report of reports) {
    for (const test of report.tests) {
      const key = testKey(test)
      if (!tests.has(key)) tests.set(key, { file: test.file, name: test.name, location: test.location, kills: new Set(), covered: 0 })
    }
    for (const mutant of report.mutants) {
      const id = JSON.stringify([mutant.file, mutant.location, mutant.mutator, mutant.replacement])
      if (mutants.has(id)) throw new Error('Duplicate mutant identity: ' + id)
      mutants.set(id, mutant)
      for (const key of new Set([...mutant.coveredBy, ...mutant.killedBy])) {
        const test = tests.get(key)
        if (!test) throw new Error('Unknown test attribution: ' + key)
        test.covered++
        if (mutant.status === 'Timeout') protectedTests.add(key)
      }
      if (mutant.status !== 'Killed') continue
      const killers = new Set(mutant.killedBy)
      if (!killers.size) { unattributed.push(id); continue }
      remaining.set(id, killers.size)
      for (const key of killers) tests.get(key).kills.add(id)
      if (killers.size === 1) protectedTests.add([...killers][0])
    }
  }
  // Keep tests with no observed kills: this limited scope cannot establish
  // their value. Also keep test cases associated with uncertain timeouts.
  const ordered = [...tests].filter(([key, test]) => test.kills.size && !protectedTests.has(key))
    .sort(([a, x], [b, y]) => x.kills.size - y.kills.size || a.localeCompare(b))
  const candidates = []
  for (const [key, test] of ordered) {
    if ([...test.kills].some(id => remaining.get(id) <= 1)) continue
    for (const id of test.kills) remaining.set(id, remaining.get(id) - 1)
    candidates.push({ key, file: test.file, name: test.name, location: test.location, observedKills: test.kills.size })
  }
  if ([...remaining.values()].some(count => count < 1)) throw new Error('Lost an attributed mutant')
  const byFile = new Map()
  for (const candidate of candidates) byFile.set(candidate.file, (byFile.get(candidate.file) ?? 0) + 1)
  return {
    observedCases: tests.size, observedMutants: mutants.size, attributedKilledMutants: remaining.size,
    unattributedKilledMutants: unattributed.length,
    timeoutMutants: [...mutants.values()].filter(mutant => mutant.status === 'Timeout').length,
    protectedCases: protectedTests.size, casesWithoutObservedKills: [...tests.values()].filter(test => !test.kills.size).length,
    candidateCount: candidates.length, candidates,
    files: [...byFile].map(([file, cases]) => ({ file, cases })).sort((a, b) => b.cases - a.cases || a.file.localeCompare(b.file)),
  }
}

function plan() {
  for (const scope of scopes) git('ls-files', '--error-unmatch', '--', ...scope.sources)
  mkdirSync(dir, { recursive: true })
  write(join(dir, 'manifest.json'), { revision: git('rev-parse', 'HEAD'), scopes })
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'matrix=' + JSON.stringify({ include: scopes }) + '\n')
}

function aggregate() {
  const manifest = read(join(dir, 'input', 'overlap-manifest', 'manifest.json'))
  if (manifest.revision !== git('rev-parse', 'HEAD')) throw new Error('Revision mismatch')
  const reports = []
  const missing = []
  const withoutMutants = []
  for (const scope of manifest.scopes) {
    const path = join(dir, 'input', 'overlap-' + scope.id, 'scope.json')
    if (!existsSync(path)) { missing.push(scope.id); continue }
    const report = read(path)
    if (report.suite !== 'frontend' || JSON.stringify(report.sources) !== JSON.stringify(scope.sources)) throw new Error('Scope mismatch: ' + scope.id)
    const observed = new Set(report.mutants.map(mutant => mutant.file))
    withoutMutants.push(...scope.sources.filter(source => !observed.has(source)))
    reports.push(report)
  }
  const counts = read(join(dir, 'input', 'overlap-counts', 'counts.json'))
  const result = { revision: manifest.revision, plannedScopes: manifest.scopes.length, completedScopes: reports.length,
    missing, withoutMutants, counts, ...rankCandidates(reports),
    disclaimer: 'Candidates only; incomplete production scope, non-mutatable behavior and shared failures require manual contract review and matched rerun before deletion.' }
  write(join(dir, 'ranked-candidates.json'), result)
  console.log('Executed frontend cases: ' + counts.executed + '; skipped: ' + counts.skipped)
  console.log('Completed scopes: ' + reports.length + '/' + manifest.scopes.length)
  console.log('Provisional overlapping cases: ' + result.candidateCount + '; attributed kills preserved in model: ' + result.attributedKilledMutants)
  for (const file of result.files.slice(0, 30)) console.log(file.cases + ' cases — ' + file.file)
  if (missing.length || withoutMutants.length || result.unattributedKilledMutants || result.timeoutMutants) throw new Error('Incomplete evidence; review artifact, do not approve deletion')
}

function count() {
  const reports = ['fast', 'ai'].map(name => read(join(dir, name + '.json')))
  if (reports.some(report => !report.success)) throw new Error('Baseline test failure')
  const executed = reports.reduce((sum, report) => sum + report.numPassedTests + report.numFailedTests, 0)
  const skipped = reports.reduce((sum, report) => sum + report.numTotalTests - report.numPassedTests - report.numFailedTests, 0)
  if (!Number.isSafeInteger(executed) || executed <= 0 || !Number.isSafeInteger(skipped) || skipped < 0) throw new Error('Invalid test counts')
  write(join(dir, 'counts.json'), { executed, skipped, target: Math.floor(executed / 2) })
  console.log('Executed frontend tests: ' + executed + '; target: ' + Math.floor(executed / 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2]
  if (command === 'plan') plan()
  else if (command === 'aggregate') aggregate()
  else if (command === 'count') count()
  else throw new Error('Expected plan, aggregate or count')
}
