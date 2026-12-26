// The race QA CLI suite discovers *.check.mjs. Keep its two sets of balance
// unit tests in one process with a shared module cache.
import './tests/balance-recordings.test.mjs'
import './tests/balance-report.test.mjs'
