import { registerHttp } from './infrastructure/monitoredFunctions.js'
import { verifierServiceHandler } from './verification/verifierService.js'

// This entrypoint is not imported by the main API. Authentication is enforced
// by the Azure Functions host; use a function-specific key, never a host key.
registerHttp('trackForgeVerifyReplay', { methods: ['POST'], authLevel: 'function',
  route: 'internal/replay/verify', handler: verifierServiceHandler() })
