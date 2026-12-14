import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function verifyPlayPromotion(run, version, repository) {
  if (!/^[1-9]\d{0,9}$/.test(version) || Number(version) > 2100000000)
    throw new Error('Invalid Play version code.')
  if (run?.path !== '.github/workflows/play-aab.yml' || run.event !== 'workflow_dispatch' ||
      run.head_branch !== 'main' || run.status !== 'completed' || run.conclusion !== 'success' ||
      run.display_title !== 'Play AAB ' + version || run.head_repository?.full_name !== repository ||
      !/^[a-f0-9]{40}$/.test(run.head_sha ?? ''))
    throw new Error('Expected successful signed Play AAB run from main for the exact version.')
  return run.head_sha
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, version, repository] = process.argv.slice(2)
  console.log(verifyPlayPromotion(JSON.parse(readFileSync(file, 'utf8')), version, repository))
}
