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
