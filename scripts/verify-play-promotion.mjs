import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

function isSuccessfulMainRun(run, repository) {
  return run?.event === 'workflow_dispatch' &&
    run.head_branch === 'main' && run.status === 'completed' &&
    run.conclusion === 'success' && run.head_repository?.full_name === repository &&
    /^[a-f0-9]{40}$/.test(run.head_sha ?? '')
}

function isSignedReleaseJob(job, run, version) {
  return job.name === `Play AAB / Sign Play AAB ${version}` &&
    job.run_id === run.id && job.head_sha === run.head_sha &&
    job.status === 'completed' && job.conclusion === 'success' &&
    job.steps?.some(step => step.name === 'Upload the signed AAB without publishing a release' &&
      step.conclusion === 'success')
}

function hasSignedBundle(run, version, jobs) {
  if (run.path === '.github/workflows/play-aab.yml')
    return run.display_title === `Play AAB ${version}`
  return run.path === '.github/workflows/build.yml' &&
    jobs.some(job => isSignedReleaseJob(job, run, version))
}

export function verifyPlayPromotion(run, version, repository, jobs = []) {
  if (!/^[1-9]\d{0,9}$/.test(version) || Number(version) > 2100000000)
    throw new Error('Invalid Play version code.')
  if (!isSuccessfulMainRun(run, repository) || !hasSignedBundle(run, version, jobs))
    throw new Error('Expected successful signed Play AAB run from main for the exact version.')
  return run.head_sha
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, version, repository, jobsFile] = process.argv.slice(2)
  const jobs = jobsFile ? JSON.parse(readFileSync(jobsFile, 'utf8')).flatMap(page => page.jobs) : []
  console.log(verifyPlayPromotion(JSON.parse(readFileSync(file, 'utf8')), version, repository, jobs))
}
