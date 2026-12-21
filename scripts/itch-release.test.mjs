import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseButlerResult, publishItch } from './itch-release.mjs'

const target = 'unschoolers/wheeligans:html5'
const version = '2.0.5000.10'
const pushed = { channel: 'html5', buildId: 12, dryRun: false, skipped: false }
const previous = { id: 11, state: 'completed', userVersion: '2.0.5000.9' }
const current = { id: 12, state: 'completed', userVersion: version }
const channel = (head, pending) => ({ target: 'unschoolers/wheeligans', channels: [{ name: 'html5', head, pending }] })

function fixture(...responses) {
  const commands = []
  const publish = (candidate = version) => publishItch('dist', candidate, {
    run(args) {
      commands.push(args)
      assert.ok(responses.length, 'unexpected Butler call')
      return responses.length === 1 ? responses[0] : responses.shift()
    },
    wait: async () => {},
  })
  return { commands, publish }
}

test('parses exactly one Butler JSON result without including raw output in errors', () => {
  const line = JSON.stringify({ type: 'result', value: pushed })
  assert.deepEqual(parseButlerResult(`{"type":"log","message":"progress"}\n${line}\n`), pushed)
  for (const invalid of ['secret-value', '{"type":"log"}', `${line}\n${line}`]) {
    assert.throws(() => parseButlerResult(invalid), error => !error.message.includes('secret-value'))
  }
})

test('publishes a numerically newer attempt and waits for the matching completed build', async () => {
  const { commands, publish } = fixture(channel(previous), pushed, channel(previous),
    channel(previous, { id: 12, state: 'processing' }), channel(current))
  await publish()
  assert.deepEqual(commands, [['status', target], ['push', 'dist', target, '--userversion', version],
    ['status', target], ['status', target], ['status', target]])
})

test('waits for an earlier upload to finish and skips duplicate or superseded jobs', async () => {
  for (const userVersion of [version, '2.0.5001.1', '2.0.10000.1']) {
    const { commands, publish } = fixture(channel(previous, { id: 12, state: 'queued' }), channel({ ...current, userVersion }))
    await publish()
    assert.deepEqual(commands, [['status', target], ['status', target]])
  }
})

test('refuses malformed versions, unrecognized channels and missing release history before upload', async () => {
  for (const data of [{}, { ...channel(previous), target: 'other/game' }, { ...channel(previous), channels: [] },
    { ...channel(previous), channels: [{ name: 'windows', head: previous }] }, channel(null),
    channel({ ...previous, userVersion: 'unknown' }), channel({ ...previous, state: 'failed' })]) {
    const { commands, publish } = fixture(data)
    await assert.rejects(publish())
    assert.deepEqual(commands, [['status', target]])
  }
  const { commands, publish } = fixture(channel(previous))
  for (const invalid of ['2.0.001.1', '2.0.5001.0', '5001.1', '2.0.5001.1-beta']) await assert.rejects(publish(invalid))
  assert.deepEqual(commands, [])
})

test('can retry after a failed upload but stops immediately when its own build fails', async () => {
  const failed = channel(previous, { id: 12, state: 'failed' })
  const retry = fixture(failed, { ...pushed, buildId: 13 }, channel({ ...current, id: 13 }))
  await retry.publish()
  assert.equal(retry.commands.length, 3)
  const failure = fixture(channel(previous), pushed, failed)
  await assert.rejects(failure.publish(), /rejected the uploaded build/)
  assert.equal(failure.commands.length, 3)
})

test('never accepts a skipped push, wrong ID, wrong version or processing timeout', async () => {
  for (const result of [{ ...pushed, skipped: true }, { ...pushed, dryRun: true }, { ...pushed, buildId: 0 },
    { ...pushed, channel: 'other' }]) {
    const { commands, publish } = fixture(channel(previous), result)
    await assert.rejects(publish())
    assert.equal(commands.length, 2)
  }
  for (const after of [channel({ ...current, id: 13 }),
    channel({ ...current, userVersion: '2.0.5000.11' }), channel(previous, { id: 12, state: 'processing' })]) {
    const { commands, publish } = fixture(channel(previous), pushed, after)
    await assert.rejects(publish())
    assert.equal(commands.filter(([name]) => name === 'push').length, 1)
    assert.ok(commands.length < 100)
  }
})
