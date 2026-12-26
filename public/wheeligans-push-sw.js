// Classic Firebase worker preserves browser support without loading the SDK
// in the game bundle. This worker deliberately has no fetch handler.
const sw = globalThis
const CACHE = 'wheeligans-push-consent-v1'
const CONSENT_URL = '/__wheeligans-push-consent-v1'
const TAG_PREFIX = 'wheeligans-push:'
const EVENT_ID = /^push-event:[a-f0-9]{64}$/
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

async function readConsent() {
  const cache = await sw.caches.open(CACHE)
  const response = await cache.match(consentAddress())
  if (!response) return {}
  const registration = await response.json()
  if (!validConsent(registration)) throw new Error('Invalid push consent.')
  return { owner: registration.owner, token: registration.token }
}

async function writeConsent(registration) {
  if (!validConsent(registration)) throw new Error('Invalid push consent.')
  const cache = await sw.caches.open(CACHE)
  await cache.put(consentAddress(), new Response(JSON.stringify({ owner: registration.owner, token: registration.token })))
  return {}
}

async function closePushNotifications(tag) {
  const notifications = await sw.registration.getNotifications(tag ? { tag } : undefined)
  for (const notification of notifications) if (notification.tag.startsWith(TAG_PREFIX)) notification.close()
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
  try { await closePushNotifications() }
  catch { sw.console.warn('Existing browser notifications could not be dismissed.') }
  await unsubscribePush()
  return previous
}

function notificationCopy(data) {
  if (!data || typeof data.title !== 'string' || typeof data.body !== 'string' ||
      typeof data.eventId !== 'string' || !EVENT_ID.test(data.eventId)) return undefined
  const title = data.title.trim().slice(0, TITLE_LIMIT)
  const body = data.body.trim().slice(0, BODY_LIMIT)
  const recipientId = typeof data.recipientId === 'string' && data.recipientId.length <= OWNER_LIMIT
    ? data.recipientId : undefined
  return title && body ? { title, body, recipientId, tag: `${TAG_PREFIX}${data.eventId}` } : undefined
}

async function display(data) {
  const copy = notificationCopy(data)
  const consent = await readConsent()
  if (!copy || !validConsent(consent)) return {}
  if (copy.recipientId && consent.owner !== copy.recipientId) return {}
  await sw.registration.showNotification(copy.title, { body: copy.body, tag: copy.tag,
    icon: '/icons/icon-192.png', data: { wheeligans: true }, renotify: false })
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

function execute(command) {
  switch (command?.action) {
    case 'state': return readConsent()
    case 'activate': return writeConsent(command.registration)
    case 'deactivate': return revokeConsent()
    case 'display': return display(command.data)
    default: throw new Error('Invalid push command.')
  }
}

async function respond(event) {
  const port = event.ports[0]
  if (!port || !event.source?.url || new URL(event.source.url).origin !== sw.location.origin) return
  try { port.postMessage({ ok: true, ...await serialize(() => execute(event.data)) }) }
  catch { port.postMessage({ ok: false }) }
}

async function openGame() {
  const clients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const game = clients.find(client => new URL(client.url).origin === sw.location.origin)
  if (game) await game.focus()
  else await sw.clients.openWindow('/')
}

sw.addEventListener('install', event => event.waitUntil(sw.skipWaiting()))
sw.addEventListener('activate', event => event.waitUntil(sw.clients.claim()))
sw.addEventListener('message', event => event.waitUntil(respond(event)))
sw.addEventListener('notificationclick', event => {
  if (!event.notification.data?.wheeligans) return
  event.notification.close()
  event.waitUntil(openGame())
})

// Config in the worker URL is a whitelist of public Firebase app identifiers.
// Registering from any other host is prevented by the browser game adapter.
const config = JSON.parse(new URL(sw.location.href).searchParams.get('config') ?? 'null')
if (!config) throw new Error('Browser push configuration unavailable.')
sw.importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js')
sw.firebase.initializeApp(config)
sw.firebase.messaging().onBackgroundMessage(payload => serialize(() => display(payload.data)))
