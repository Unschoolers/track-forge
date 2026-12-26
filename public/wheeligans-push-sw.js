// Classic Firebase worker preserves browser support without loading the SDK
// in the game bundle. This worker deliberately has no fetch handler.
const sw = globalThis
const CACHE = 'wheeligans-push-consent-v1'
const CONSENT_URL = '/__wheeligans-push-consent-v1'
const TAG_PREFIX = 'wheeligans-push:'
const EVENT_ID = /^push-event:[a-f0-9]{64}$/
const TAP_ID = /^[a-zA-Z0-9:_-]{1,256}$/
const TAP_TYPES = new Set(['manual', 'cup.started', 'cup.ending', 'season.started', 'challenge.received', 'friend_request.received'])
const TITLE_LIMIT = 100
const BODY_LIMIT = 1000
const OWNER_LIMIT = 256
const TOKEN_LIMIT = 4096
let queue = Promise.resolve()

function serialize(operation) {
  const next = queue.then(operation, operation)
  queue = next
  return next
}

function consentAddress() { return new URL(CONSENT_URL, sw.location.origin).href }
function validConsent(value) {
  return typeof value?.owner === 'string' && value.owner.length > 0 && value.owner.length <= OWNER_LIMIT && value.owner.trim() === value.owner &&
    typeof value.token === 'string' && value.token.length > 0 && value.token.length <= TOKEN_LIMIT && value.token.trim() === value.token
}

async function readPushState() {
  const cache = await sw.caches.open(CACHE)
  const response = await cache.match(consentAddress())
  if (!response) return {}
  const registration = await response.json()
  if (!validConsent(registration)) throw new Error('Invalid push consent.')
  return registration
}

async function readConsent() {
  const { owner, token } = await readPushState()
  return owner === undefined ? {} : { owner, token }
}

async function writePushState({ owner, token }, pendingTap) {
  const cache = await sw.caches.open(CACHE)
  await cache.put(consentAddress(), new Response(JSON.stringify({ owner, token, pendingTap })))
}

async function activateConsent(registration) {
  if (!validConsent(registration)) throw new Error('Invalid push consent.')
  let previous = {}
  try { previous = await readPushState() }
  catch { sw.console.warn('Stored browser push consent could not be read and will be replaced.') }
  const sameOwner = previous.owner === registration.owner
  await writePushState(registration, sameOwner ? tapContext(previous.pendingTap, registration.owner) : undefined)
  if (previous.owner && !sameOwner) await dismissPushNotifications()
  return {}
}

async function closePushNotifications(tag) {
  const notifications = await sw.registration.getNotifications(tag ? { tag } : undefined)
  for (const notification of notifications) if (notification.tag.startsWith(TAG_PREFIX)) notification.close()
}

async function dismissPushNotifications() {
  try { await closePushNotifications() }
  catch { sw.console.warn('Existing browser notifications could not be dismissed.') }
}

async function unsubscribePush() {
  try {
    const subscription = await sw.registration.pushManager.getSubscription()
    if (subscription && !await subscription.unsubscribe()) sw.console.warn('Browser push subscription could not be removed.')
  } catch { sw.console.warn('Browser push subscription could not be removed.') }
}

async function revokeConsent() {
  let previous = {}
  try { previous = await readConsent() }
  catch { sw.console.warn('Stored browser push consent could not be read and will be cleared.') }
  // Local display must be revoked even with unreadable prior consent, or while
  // the push service is offline. Return the previous valid identity for API cleanup.
  await sw.caches.delete(CACHE)
  await dismissPushNotifications()
  await unsubscribePush()
  return previous
}

function isTapId(value) { return typeof value === 'string' && TAP_ID.test(value) }

function tapContext(data, owner) {
  const { type, targetId, recipientId } = data ?? {}
  if (!TAP_TYPES.has(type)) return undefined
  if (recipientId !== undefined && (!isTapId(recipientId) || recipientId !== owner)) return undefined
  return { type, ...(type !== 'manual' && isTapId(targetId) ? { targetId } : {}), ...(recipientId === undefined ? {} : { recipientId }) }
}

function notificationCopy(data) {
  if (!data || typeof data.title !== 'string' || typeof data.body !== 'string' ||
      typeof data.eventId !== 'string' || !EVENT_ID.test(data.eventId)) return undefined
  const title = data.title.trim().slice(0, TITLE_LIMIT)
  const body = data.body.trim().slice(0, BODY_LIMIT)
  return title && body ? { title, body, tag: `${TAG_PREFIX}${data.eventId}` } : undefined
}

async function display(data) {
  const copy = notificationCopy(data)
  const consent = await readConsent()
  if (!copy || !validConsent(consent)) return {}
  const { type = 'manual', targetId, recipientId } = data
  const tap = tapContext({ type, targetId, recipientId }, consent.owner)
  if (!tap) return {}
  await sw.registration.showNotification(copy.title, { body: copy.body, tag: copy.tag,
    icon: '/icons/icon-192.png', data: { wheeligans: true, owner: consent.owner, tap }, renotify: false })
  // If opt-out or an account switch raced delivery, retract the local alert.
  let current
  try { current = await readConsent() }
  catch (error) {
    await closePushNotifications(copy.tag)
    throw error
  }
  if (current.owner !== consent.owner || current.token !== consent.token) await closePushNotifications(copy.tag)
  return {}
}

async function consumeTap() {
  const state = await readPushState()
  if (state.pendingTap === undefined) return {}
  await writePushState(state, undefined)
  return { tap: tapContext(state.pendingTap, state.owner) }
}

function execute(command) {
  switch (command?.action) {
    case 'state': return readConsent()
    case 'activate': return activateConsent(command.registration)
    case 'deactivate': return revokeConsent()
    case 'display': return display(command.data)
    case 'consume-tap': return consumeTap()
    default: throw new Error('Invalid push command.')
  }
}

function isGameClient(client) {
  if (client.frameType !== 'top-level' && client.frameType !== 'auxiliary') return false
  const url = new URL(client.url)
  return url.origin === sw.location.origin && (url.pathname === '/' || url.pathname === '/index.html')
}

async function respond(event) {
  const port = event.ports[0]
  if (!port || !event.source?.url || new URL(event.source.url).origin !== sw.location.origin) return
  if (event.data?.action === 'consume-tap' && !isGameClient(event.source)) return
  try { port.postMessage({ ok: true, ...await serialize(() => execute(event.data)) }) }
  catch { port.postMessage({ ok: false }) }
}

async function queueTap(data) {
  const state = await readPushState()
  if (!validConsent(state)) return false
  const { owner, tap } = data
  // Older visible alerts have no target or owner and can only open the inbox.
  const context = owner === undefined && tap === undefined ? { type: 'manual' } :
    owner === state.owner && tapContext(tap, state.owner)
  if (!context) return false
  await writePushState(state, context)
  return true
}

async function openGame() {
  const clients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const game = clients.find(isGameClient)
  if (!game) { await sw.clients.openWindow('/'); return }
  await game.focus()
  game.postMessage('wheeligans-push-tap')
}

async function handleNotificationClick(data) {
  if (await serialize(() => queueTap(data))) await openGame()
}

sw.addEventListener('install', event => event.waitUntil(sw.skipWaiting()))
sw.addEventListener('activate', event => event.waitUntil(sw.clients.claim()))
sw.addEventListener('message', event => event.waitUntil(respond(event)))
sw.addEventListener('notificationclick', event => {
  const { data, tag } = event.notification
  if (data?.wheeligans !== true || !tag.startsWith(TAG_PREFIX) || !EVENT_ID.test(tag.slice(TAG_PREFIX.length))) return
  event.notification.close()
  event.waitUntil(handleNotificationClick(data))
})

// Config in the worker URL is a whitelist of public Firebase app identifiers.
// Registering from any other host is prevented by the browser game adapter.
const config = JSON.parse(new URL(sw.location.href).searchParams.get('config') ?? 'null')
if (!config) throw new Error('Browser push configuration unavailable.')
sw.importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js')
sw.firebase.initializeApp(config)
sw.firebase.messaging().onBackgroundMessage(payload => serialize(() => display(payload.data)))
