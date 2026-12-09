import { appendFile } from 'node:fs/promises'
import { CosmosClient } from '@azure/cosmos'
import { AzureCliCredential } from '@azure/identity'
import { applyInboxMigration, planDigest, planInboxMigration } from '../dist/apps/api/src/migrations/inboxChallengeOperatorV1.js'

const mode = process.argv[2]
if (process.argv.length !== 3 || !['--plan', '--apply'].includes(mode)) throw new Error('Use --plan or --apply.')
const accounts = JSON.parse(process.env.MIGRATION_ACCOUNT_IDS ?? '[]')
if (!Array.isArray(accounts) || accounts.length < 1 || accounts.length > 10 ||
    accounts.some(owner => typeof owner !== 'string' || !/^\d{1,128}$/.test(owner))) {
  throw new Error('Configure MIGRATION_ACCOUNT_IDS as a JSON array of 1–10 account subjects.')
}
const client = new CosmosClient({ endpoint: 'https://calcul8te.documents.azure.com:443/', aadCredentials: new AzureCliCredential() })
try {
  const db = client.database('trackforge-prod')
  const tracks = db.container('tracks')
  const players = db.container('players')
  const plan = await planInboxMigration(tracks, players, accounts)
  const digest = planDigest(plan)
  const summary = { version: plan.version, accounts: plan.accounts.length, retirements: plan.retirements.length,
    historicalDuplicates: plan.history.length + plan.retirements.filter(row => row.history).length,
    deferredGroups: plan.deferredGroups, retainedHistoricalRows: plan.retainedHistoricalRows, digest }
  console.log(JSON.stringify({ mode, ...summary }))
  if (mode === '--plan' && process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'digest=' + digest + '\n')
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, '### Inbox challenge migration (' + mode + ')\n\n' +
      Object.entries(summary).map(([key, value]) => '- **' + key + '**: ' + value).join('\n') + '\n')
  }
  if (mode === '--apply') console.log(JSON.stringify(await applyInboxMigration(tracks, players, plan, process.env.APPROVED_PLAN_DIGEST ?? '')))
} catch (error) {
  // SDK exceptions can include private document addresses. Do not print them.
  console.error('Migration stopped without completing:', error instanceof Error ? error.name : 'Unknown error')
  process.exitCode = 1
} finally { client.dispose() }
