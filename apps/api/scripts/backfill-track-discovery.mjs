import { getConfig } from '../dist/apps/api/src/infrastructure/config.js'
import { cosmosContainer } from '../dist/apps/api/src/infrastructure/cloudCosmos.js'
import { backfillPublicTrackDiscovery } from '../dist/apps/api/src/marketplace/trackMarketplace.js'

const args = new Set(process.argv.slice(2))
const limitArg = process.argv.slice(2).find(value => value.startsWith('--limit='))
const cursorArg = process.argv.slice(2).find(value => value.startsWith('--cursor='))
const limit = limitArg ? Number(limitArg.slice('--limit='.length)) : 100
const cursor = cursorArg?.slice('--cursor='.length)
if ([...args].some(value => value !== '--apply' && !value.startsWith('--limit=') && !value.startsWith('--cursor='))) {
  throw new Error('Usage: npm run backfill:track-discovery [--apply] [--limit=500] [--cursor=<continuation-token>]')
}

const apply = args.has('--apply')
const config = getConfig()
const result = await backfillPublicTrackDiscovery(cosmosContainer(config, 'tracks'), limit, apply, cursor)
process.stdout.write(`${JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...result })}\n`)
