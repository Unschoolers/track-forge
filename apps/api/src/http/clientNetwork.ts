import { isIP } from 'node:net'

const IPV4_VERSION = 4
const IPV6_VERSION = 6
const IPV6_GROUPS = 8
const IPV6_MAPPED_PREFIX_GROUPS = 6
const IPV6_NETWORK_GROUPS = 4
const IPV6_MAPPED_BYTE_MASK = 255
const IPV6_MAPPED_BYTE_SHIFT = 8

function ipv6Network(address: string): string {
  const normalized = new URL(`http://[${address}]/`).hostname.slice(1, -1)
  const [left = '', right] = normalized.split('::')
  const prefix = left ? left.split(':') : []
  const suffix = right ? right.split(':') : []
  const groups = right === undefined ? prefix : [...prefix, ...Array<string>(IPV6_GROUPS - prefix.length - suffix.length).fill('0'), ...suffix]
  if (groups.slice(0, IPV6_MAPPED_PREFIX_GROUPS).join(':') === '0:0:0:0:0:ffff') {
    return ['ipv4', ...groups.slice(IPV6_MAPPED_PREFIX_GROUPS).flatMap(group => [
      Number.parseInt(group, 16) >>> IPV6_MAPPED_BYTE_SHIFT, Number.parseInt(group, 16) & IPV6_MAPPED_BYTE_MASK,
    ])].join(':')
  }
  return `ipv6:${groups.slice(0, IPV6_NETWORK_GROUPS).join(':')}`
}

/** Direct Azure App Service ingress overwrites Client-IP. Never trust the
 * caller-controlled X-Forwarded-For chain. Unknown addresses share a quota. */
export function clientNetwork(headers: Pick<Headers, 'get'>): string {
  const raw = headers.get('client-ip')
  if (!raw || raw.includes(',') || raw.includes('%')) return 'unknown'
  const address = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(raw)?.[1] ??
    /^(\d+\.\d+\.\d+\.\d+):\d{1,5}$/.exec(raw)?.[1] ?? raw
  if (isIP(address) === IPV4_VERSION) return `ipv4:${address.split('.').join(':')}`
  if (isIP(address) === IPV6_VERSION) return ipv6Network(address)
  return 'unknown'
}
