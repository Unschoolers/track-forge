import { describe, expect, it } from 'vitest'
import {
  decodePushCommand, defaultPushRule, gameNotificationJob, manualNotificationJob,
  notificationJobId, publicNotificationJob, type NotificationEvent,
} from '../../src/notifications/notificationModel.js'
import { FRIEND_REQUEST_MS } from '../../../../src/domain/progression/friends.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'

const now = Date.parse('2026-12-22T12:00:00Z')
const event: NotificationEvent = {
  id: 'cup:42:started', type: 'cup.started', occurredAt: now,
  variables: { name: 'Red Fury', startsAt: new Date(now).toISOString(), endsAt: '2026-12-29T12:00:00Z' },
}
const challengeVariables = { playerName: 'Racer', trackName: 'Harbor District' }
const enabled = { ...defaultPushRule('cup.started'), enabled: true }

describe('notification event model', () => {
  it('renders only supported variables, and starts with owner opt-in disabled', () => {
    expect(defaultPushRule('cup.started').enabled).toBe(false)
    const job = gameNotificationJob(event, enabled, now)
    expect(job).toMatchObject({ type: 'cup.started', status: 'pending', body: 'Red Fury has started. Ready to race?' })
    expect(gameNotificationJob(event, defaultPushRule('cup.started'), now).status).toBe('skipped')
    expect(publicNotificationJob(job)).not.toHaveProperty('cursor')
  })

  it('keeps one stable event ID and skips stale starts', () => {
    const job = gameNotificationJob(event, enabled, now)
    expect(job.id).toBe(notificationJobId('cup.started', event.id))
    expect(gameNotificationJob(event, enabled, now + 60 * 60 * 1000)).toMatchObject({ id: job.id, status: 'skipped' })
    expect(notificationJobId('cup.ending', event.id)).not.toBe(job.id)
  })

  it('never sends Cup ending alerts beyond the effective end time', () => {
    const endingEvent: NotificationEvent = {
      ...event, id: 'cup:42:ending', type: 'cup.ending', variables: { ...event.variables, endsAt: '2026-12-22T12:30:00Z' },
    }
    const rule = { ...defaultPushRule('cup.ending'), enabled: true }
    const job = gameNotificationJob(endingEvent, rule, now)
    expect(job.deadline).toBe(Date.parse(endingEvent.variables.endsAt))
    expect(gameNotificationJob(endingEvent, rule, job.deadline).status).toBe('skipped')
  })

  it('validates event rules, lengths, schedule window and stable manual identity', () => {
    expect(() => decodePushCommand({ action: 'save-rule', rule: { ...enabled, body: '{{unknown}}' } }, now)).toThrow('template')
    expect(() => decodePushCommand({ action: 'save-rule', rule: { ...enabled, title: 'x'.repeat(101) } }, now)).toThrow('title')
    expect(() => decodePushCommand({ action: 'schedule', id: 'broadcast-1', title: 'Title', body: 'Body', scheduledAt: now + 100 * 86_400_000 }, now)).toThrow('90 days')
    const command = { action: 'schedule' as const, id: 'broadcast-1', title: 'Hello', body: 'World', scheduledAt: now + 60_000 }
    expect(decodePushCommand(command, now)).toEqual(command)
    const job = manualNotificationJob(command, now)
    expect(manualNotificationJob(command, now + 1000).id).toBe(job.id)
    expect(job).toMatchObject({ status: 'pending', nextAttempt: command.scheduledAt, title: 'Hello', body: 'World' })
  })
})

it('requires a recipient for both social events and omits it from admin history', () => {
  for (const type of ['challenge.received', 'friend_request.received'] as const) {
    const social = { ...event, type, variables: type === 'challenge.received' ? challengeVariables : {} }
    const rule = defaultPushRule(type)
    expect(rule.enabled).toBe(true)
    expect(() => gameNotificationJob(social, rule, now)).toThrow('recipient')
    const job = gameNotificationJob({ ...social, recipientId: '123' }, rule, now)
    expect(job.recipientId).toBe('123')
    expect(job.id).toBe(notificationJobId(type, social.id, '123'))
    expect(job.id).not.toBe(notificationJobId(type, social.id, '456'))
    expect(publicNotificationJob(job)).not.toHaveProperty('recipientId')
  }
})

it('projects safe diagnostic codes without exposing recipient data or legacy empty fields', () => {
  const social = { ...event, type: 'challenge.received' as const, recipientId: '123', variables: challengeVariables }
  const job = { ...gameNotificationJob(social, defaultPushRule(social.type), now), cursor: 'private-device' }
  expect(publicNotificationJob(job)).not.toHaveProperty('failureCodes')
  expect(publicNotificationJob({ ...job, failureCodes: [] })).not.toHaveProperty('failureCodes')
  // Stored Cosmos rows are runtime data despite their static NotificationJob type.
  Reflect.set(job, 'failureCodes', [
    'INVALID_ARGUMENT', 'private-token', 'INVALID_ARGUMENT', 'UNREGISTERED', 'PERMISSION_DENIED',
    'UNAVAILABLE', 'INTERNAL', 'NOT_FOUND',
  ])
  const projected = publicNotificationJob(job)
  expect(projected.failureCodes).toEqual(['INVALID_ARGUMENT', 'UNREGISTERED', 'PERMISSION_DENIED', 'UNAVAILABLE', 'INTERNAL'])
  expect(projected).not.toHaveProperty('recipientId')
  expect(projected).not.toHaveProperty('cursor')
  expect(JSON.stringify(projected)).not.toContain('private-token')
})

it('keeps social notifications eligible through their corresponding inbox lifetimes', () => {
  const types = [
    ['challenge.received', INBOX_RETENTION_MS],
    ['friend_request.received', FRIEND_REQUEST_MS],
  ] as const
  for (const [type, lifetime] of types) {
    const social = { ...event, type, recipientId: '123', variables: type === 'challenge.received' ? challengeVariables : {} }
    const rule = defaultPushRule(type)
    const job = gameNotificationJob(social, rule, now)
    expect(job.deadline).toBe(now + lifetime)
    expect(gameNotificationJob(social, rule, job.deadline - 1).status).toBe('pending')
    expect(gameNotificationJob(social, rule, job.deadline).status).toBe('skipped')
  }
})


it('puts the player and track first for both default and saved custom challenge rules', () => {
  const social = { ...event, type: 'challenge.received' as const, recipientId: '123', variables: challengeVariables }
  const rule = defaultPushRule(social.type)
  expect(gameNotificationJob(social, rule, now)).toMatchObject({
    title: 'Racer: New challenge!', body: 'Track: Harbor District\nOpen Wheeligans to race.',
  })
  const custom = { ...rule, title: 'x'.repeat(100), body: 'y'.repeat(1000) }
  const longTrack = 'Z'.repeat(128)
  const job = gameNotificationJob({ ...social, variables: { ...challengeVariables, trackName: longTrack } }, custom, now)
  expect(job.title).toBe(`Racer: ${'x'.repeat(93)}`)
  expect(job.body).toBe(`Track: ${longTrack}\n${'y'.repeat(864)}`)
  expect(gameNotificationJob({ ...social, variables: { ...challengeVariables, trackName: 'Circuit {{name}}\nNight' } }, rule, now).body)
    .toBe('Track: Circuit {{name}} Night\nOpen Wheeligans to race.')
  expect(gameNotificationJob(social, { ...rule, enabled: false }, now).status).toBe('skipped')
  expect(() => gameNotificationJob({ ...social, variables: {} }, rule, now)).toThrow('player and track names')
})
