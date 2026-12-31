import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verifyPlayPromotion } from './verify-play-promotion.mjs'

const repo = 'Unschoolers/track-forge'
const sha = 'a'.repeat(40)
const run = { path: '.github/workflows/play-aab.yml', event: 'workflow_dispatch', head_branch: 'main',
  status: 'completed', conclusion: 'success', display_title: 'Play AAB 1234', head_repository: { full_name: repo }, head_sha: sha }

test('accepts only a successful main Play AAB run for the requested version', () => {
  assert.equal(verifyPlayPromotion(run, '1234', repo), sha)
  for (const change of [{ path: '.github/workflows/build.yml' }, { event: 'pull_request' },
    { head_branch: 'feature' }, { conclusion: 'failure' }, { status: 'in_progress' },
    { display_title: 'Play AAB 1235' }, { head_repository: { full_name: 'other/repo' } }, { head_sha: 'bad' }])
    assert.throws(() => verifyPlayPromotion({ ...run, ...change }, '1234', repo))
  assert.throws(() => verifyPlayPromotion(run, '0', repo))
})

test('accepts an automatic release only with a successful exact-version signing and upload job', () => {
  const release = { ...run, id: 42, path: '.github/workflows/build.yml', display_title: 'Frontend' }
  const version = '2561801'
  const job = { name: `Play AAB / Sign Play AAB ${version}`, run_id: 42, head_sha: sha,
    status: 'completed', conclusion: 'success',
    steps: [{ name: 'Upload the signed AAB without publishing a release', conclusion: 'success' }] }
  assert.equal(verifyPlayPromotion(release, version, repo, [job]), sha)
  assert.throws(() => verifyPlayPromotion(release, version, repo, []))
  assert.throws(() => verifyPlayPromotion(release, '2561802', repo, [job]))
  for (const change of [{ run_id: 43 }, { head_sha: 'b'.repeat(40) },
    { conclusion: 'skipped' }, { status: 'in_progress' }, { steps: [] },
    { steps: [{ ...job.steps[0], conclusion: 'skipped' }] }]) {
    assert.throws(() => verifyPlayPromotion(release, version, repo, [{ ...job, ...change }]))
  }
  for (const change of [{ event: 'pull_request' }, { head_branch: 'feature' }, { conclusion: 'failure' }]) {
    assert.throws(() => verifyPlayPromotion({ ...release, ...change }, version, repo, [job]))
  }
})
