# Wheeligans purchases

The public server catalog ships empty. Existing seasons and Shop exchange keep their current behavior. The owner can explicitly configure the Stripe sandbox trial below. No real-money product or provider credential is provisioned in the repository.

## Reuse and implementation plan

The reference is Calcul8 at `0f7343b9f113b7936493e87e74153834641747c3`. Its permanent Pro entitlement has a different lifetime from both Wheeligans products.

1. Adapt its Stripe Checkout and signature checks from `apps/api/src/lib/stripe.ts` and the billing handlers. Keep the server in charge of prices, player identity and webhook verification.
2. Adapt the Android bridge from `apps/android/app/src/main/java/io/whatfees/billing/`, the platform split from `src/app-core/platform/play-billing` and purchase verification from `apps/api/src/lib/googlePlay.ts`. Use Wheeligans' existing Google auth client, Capacitor host, installed release channel and cloud account.
3. Verify both providers into a single fulfillment operation. Store a receipt with the wallet or season change, then finish the Play transaction.
4. Present coin packs under the Shop wallet **+** and Premium on the active Season Pass. Verify eligibility, failed purchases, concurrent delivery, delayed fulfillment and account switching before connecting stores.

## Product rules

Only registered players with a live inventory can purchase. A linked guest can retain a guest-prefixed ID. Authorization follows the verified identity. Rehearsal inventory is isolated. Purchase controls are absent for guests, and the server rejects guest credentials.

- Coins are consumable. Each distinct paid transaction adds the catalog quantity to the Shop balance. The wallet audit counts purchased coins separately from spare paint sales.
- Premium is one non-consumable product per published season. Configure it **before that season starts**. Existing advanced passes remain valid. Winter Legends keeps its existing entitlement. The owner retains existing access.
- Regular players can preview the Premium lane. The server grants the free lane and welcome reward normally. Upgrading preserves days, Cup completions and prior spins. It grants already earned Premium items and spin rights, then uses normal advancement for future levels. It never adds levels.
- The purchase has no gifting or transfer path. Existing rewards retain their own eligibility and gifting rules.

## Provider setup for a later release

Use the immutable mapping in `apps/api/src/billing/catalog.ts`. Each entry needs a unique internal `id`, `stripePriceId` and `playProductId`. Coin packs have `kind: 'coins'` and a positive integer `coins`. Premium uses `kind: 'premium'` and the published `seasonId` with an advanced lane. Never recycle identifiers or change a past payout. Keep historical mappings for redelivery. Configure one-time prices and single-quantity products with each provider.

| Client | Server configuration | Delivery |
| --- | --- | --- |
| HTTPS web or PWA | Secret settings `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and fixed HTTPS `STRIPE_SUCCESS_URL`, `STRIPE_CANCEL_URL` | Hosted Checkout displays the price before payment. Return URLs confer no rewards. |
| Installed Play channel | `GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY` with Publisher access to `io.trackforge.app` | Play supplies localized prices. Other native channels have no payment fallback. Ship a new Play build for the native plugin. |

## Owner-only Stripe trial on the normal account

Use the web game or HTTPS PWA. Installed Google Play builds continue to use the Play billing channel, which is disabled for this trial. The owner has Premium access already, so the trial exercises Shop coin purchases and leaves Season Pass behavior unchanged.

In your Stripe sandbox, create a single-quantity, one-time price for **100 test coins** (for example CAD 1.00). Keep the price ID stable while testing. In the existing API Function App, configure:

| Setting | Value |
| --- | --- |
| `TRACKFORGE_BILLING_MODE` | `owner-test` |
| `TRACKFORGE_COSMOS_DATABASE_ID` | Keep `trackforge-prod` |
| `STRIPE_OWNER_TEST_PRICE_ID` | Sandbox price ID beginning with `price_` |
| `STRIPE_SECRET_KEY` | Your sandbox secret beginning with `sk_test_` |
| `STRIPE_WEBHOOK_SECRET` | Sandbox endpoint signing secret beginning with `whsec_` |
| `STRIPE_SUCCESS_URL`, `STRIPE_CANCEL_URL` | HTTPS return URLs for the deployed web game |
| `TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID`, `TRACKFORGE_ADMIN_GOOGLE_SUB` | Keep the existing admin identity settings |

Use the sandbox webhook destination at `https://trackforge-api-prod-b4hnfbdydqc7buf4.canadacentral-01.azurewebsites.net/api/trackforge/billing/webhook` with the events listed below. Enter secrets directly in Azure, never in the repository or chat. Restart the API to load the price mapping. Sign in as the configured owner, synchronize your profile and open **Shop → wallet +**.

The server checks owner identity on the catalog and all player payment requests, signed provider notifications and final credit. Production inventory is intentionally used only for this explicit owner trial. Exactly 100 coins are credited to the owner's normal wallet after a verified sandbox payment. The receipt's reserved product ID `owner-test-coins-100` isolates trial orders, retries and gross revenue from live sales. Sandbox totals appear under Analytics → Payments. Actual spending of those credited coins uses the normal owner wallet and may appear in existing economy telemetry. No other player's wallet receives test credit.

Drain or cancel open trial Checkout sessions and finish recovery before changing mode, the price ID or credentials. To stop the trial, clear the price setting and restore the normal live billing mode with the public catalog empty. Trial wallet credits already granted remain in the owner's account. No live sales are enabled by the trial.

## Store setup and isolation

Keep game API settings and the product catalog in the same deployment. Use separate provider credentials, push subscriptions, webhook secrets, player inventory and analytics for each environment. Leave the catalog empty until rollout. The API also requires `TRACKFORGE_ENABLED=true`.

| Deployment | Billing mode | Cosmos database | Payments accepted |
| --- | --- | --- | --- |
| Isolated sandbox | `TRACKFORGE_BILLING_MODE=test` | `TRACKFORGE_COSMOS_DATABASE_ID=trackforge-billing-test` | Stripe test keys and sessions, Play test purchases |
| Production | `TRACKFORGE_BILLING_MODE=live` or unset | `TRACKFORGE_COSMOS_DATABASE_ID=trackforge-prod` | Live only |
| Owner trial | `TRACKFORGE_BILLING_MODE=owner-test` | `TRACKFORGE_COSMOS_DATABASE_ID=trackforge-prod` | Stripe test only, verified owner only |

The database setting applies to the entire API instance. Provision the full sandbox separately. The owner trial is the only specified test exception for the production database. A mismatched billing mode and database cannot process payments.

- Register `POST /api/trackforge/billing/webhook` for Stripe `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `checkout.session.async_payment_failed`, `charge.refunded` and `charge.dispute.created`. Keep the raw request body for signature validation. Use single-quantity, fixed one-time prices without discounts or added tax that changes the total. The server retrieves the [Checkout session](https://docs.stripe.com/api/checkout/sessions/create) to verify identity, mode, price, quantity, total and payment state. Session creation time determines season eligibility for delayed Stripe settlement.
- Set `TRACKFORGE_BILLING_RETRY_KEY` to a stable secret containing 32 random bytes encoded as standard Base64. Play retries need it to decrypt the purchase token bound to each order. Keep the key with protected backups. Drain outstanding deliveries before rotation.
- Configure Play [real-time developer notifications](https://developer.android.com/google/play/billing/rtdn-reference) for one-time products and voids using [authenticated Pub/Sub push](https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions) at `POST /api/trackforge/billing/notifications/play`. Match `GOOGLE_PLAY_RTDN_AUDIENCE` and `GOOGLE_PLAY_RTDN_EMAIL` to the exact push audience and service account. Restrict topic publishers. The API validates Google credentials, package and purchase ownership. [Orders API](https://developers.google.com/android-publisher/api-ref/rest/v3/orders) totals are optional. An unavailable amount stays unknown and does not prevent a verified grant.

## Delivery and recovery

Registered players read `GET /api/trackforge/billing/catalog?provider=stripe` or `?provider=play`. Under that prefix, POST to `checkout` starts or resumes a verified open Stripe session. Play uses `reserve` for Premium, `cancel` for an abandoned reservation and `play` for purchase verification. A player can check status after returning to the game. A Stripe return URL never grants inventory.

Premium reserves a player and season across both providers. Stripe sessions for Premium last 31 minutes with a 35-minute reservation. Play starts with a 30-minute reservation, extendable for pending settlement. Independently paid duplicates go to review. Never credit an unpaid or pending purchase.

A receipt is keyed by provider and a digest of the Checkout session ID or purchase token. The player partition commits the receipt, reward records, order update and conditional inventory replacement together. A replay finds the receipt. A stale version retries against fresh progress. Play consumes coins or acknowledges Premium only after credit. A finalization failure retries without repeating the grant. Restore orders and receipts with inventory. Never log purchase tokens, checkout URLs, raw notifications or credentials.

| State | Action |
| --- | --- |
| Pending | Let the provider settle or resume the existing open Checkout. |
| Retryable | The server retries verification or delivery. Check the provider before suggesting any new purchase. |
| Credited, awaiting finalization | Inventory is already available. Retry Play finalization only. |
| Delivered or cancelled | No retry. |
| Review | Check the player, payment and receipt manually. Refunds, disputes, conflicting payments and exhausted retries cannot be forced through the dashboard. No automatic clawback. |

The retry timer checks up to eight due orders every two minutes with a lease and exponential backoff. Twelve consecutive failures or a pending order older than seven days trigger review. Monitor `Billing retries failed` and `Billing delivery overdue` in Azure. The latter reports verified purchases still missing credit after 15 minutes, checked every five minutes. Configure alert routing separately.

## Owner reporting and launch checks

Open **Analytics → Payments**. The UTC view uses immutable grants and deduplication markers, grouped by grant date, provider, product and currency. Gross amounts exclude subsequent adjustments from the calculation and must not be used for net settlement. Unknown amounts stay separate. The five-minute projection includes purchased coins and Premium counts alongside the existing economy feed. Hourly conversion counts distinct buyers among current enrolled players for each configured Premium season. A scan exceeding 40 pages of 250 rows keeps the previous snapshot. Check freshness before relying on the figures.

The current queue shows up to 50 recent unresolved orders across dates. Search by player ID or the 12-character support reference. Verify the full order and player before retrying. The server records the owner digest and order version guard before processing, then records the result. If an attempt has no confirmed outcome, refresh the order and check its receipt before further action.

Before activating sales, run a separate sandbox deployment and a Play internal test build. Exercise cancellation and resume, delayed settlement, app termination, account switches, duplicate callbacks, inventory conflicts, a season boundary, refunds, disputes, failed finalization, alert delivery and reconciliation against provider records. Stop new sales at the providers while preserving mappings, credentials and recovery workers for outstanding orders.
