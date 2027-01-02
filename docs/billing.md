# Wheeligans purchases

The server catalog is empty until a provider price ID is configured. No Stripe credential, price ID or webhook destination is provisioned by the repository. Existing seasons and Shop exchange keep their current behavior. Live coin packs use Stripe on HTTPS web/PWA and Google Play Billing on installed Play-channel builds when their respective provider mappings and credentials are configured. Windows/Tauri, including any future Steam build, does not use Stripe.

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

## Provider setup

Use the immutable mapping in `apps/api/src/billing/catalog.ts`. Each entry needs a unique internal `id` and at least one provider mapping: a unique `stripePriceId` for Stripe and/or a unique `playProductId` for Google Play. Coin packs have `kind: 'coins'` and a positive integer `coins`. Premium uses `kind: 'premium'` and the published `seasonId` with an advanced lane. Never recycle identifiers or change a past payout. Keep historical mappings for redelivery. Configure one-time prices and single-quantity products with each provider.

| Client | Server configuration | Delivery |
| --- | --- | --- |
| HTTPS web or PWA | Secret settings `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and fixed HTTPS `STRIPE_SUCCESS_URL`, `STRIPE_CANCEL_URL` | Hosted Checkout displays the price before payment. Return URLs confer no rewards. |
| Installed Play channel | `GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY` with Publisher access to `io.trackforge.app` | Play supplies localized prices. Other native channels have no payment fallback. Ship a new Play build for the native plugin. |

## Activate the public Stripe coin packs

In the live [Stripe Product catalog](https://dashboard.stripe.com/products), create one Wheeligans Coins product and four fixed, one-time CAD prices (quantity one). Add the other prices on the product detail page. Suggested launch prices are shown below; verify the configured amounts with Stripe before accepting money. Only the server's fixed grant is authoritative.

In the production API Function App (`trackforge-api-prod`), open Settings → Environment variables → App settings:

| Setting | Value |
| --- | --- |
| `TRACKFORGE_BILLING_MODE` | `live` |
| `TRACKFORGE_COSMOS_DATABASE_ID` | Keep `trackforge-prod` |
| `STRIPE_SECRET_KEY` | Live secret beginning with `sk_live_` |
| `STRIPE_WEBHOOK_SECRET` | Live webhook signing secret beginning with `whsec_` |
| `STRIPE_SUCCESS_URL` | `https://wheeligans.whatfees.ca/` |
| `STRIPE_CANCEL_URL` | `https://wheeligans.whatfees.ca/` |
| `STRIPE_PRICE_COINS_100` | Price ID for 100 coins (CAD 1.99) |
| `STRIPE_PRICE_COINS_550` | Price ID for 550 coins (CAD 9.99) |
| `STRIPE_PRICE_COINS_1200` | Price ID for 1,200 coins (CAD 19.99) |
| `STRIPE_PRICE_COINS_3250` | Price ID for 3,250 coins (CAD 49.99) |

Create the webhook in [Stripe Workbench → Webhooks](https://dashboard.stripe.com/webhooks) in live mode. Choose events from your account, Snapshot payloads, and a Webhook endpoint. Use the following production destination:

`https://trackforge-api-prod-b4hnfbdydqc7buf4.canadacentral-01.azurewebsites.net/api/trackforge/billing/webhook`

Subscribe to the six events listed in Store setup below, then reveal the signing secret and enter it directly in Azure. Never put provider credentials in GitHub or chat. Save/restart the Function App to load the catalog. Registered players can access coin offers through Shop → wallet + on web/PWA after syncing their account.

Empty settings omit only their associated pack. A malformed ID or duplicated ID disables the affected packs and logs only the setting names. Google Play product mappings and errors are independent of Stripe. The same setting names may hold sandbox price IDs on a separate test deployment with the test database and test keys.

Do not replace or clear a configured Price ID after accepting an order: settlement and retry require the immutable mapping, including delayed deliveries. To stop accepting new sales, stop them at Stripe while retaining the mappings, credentials and recovery workers. A future price change requires a new immutable mapping alongside the retired one. Validate cancellations, delayed settlement, duplicate callbacks, refund/dispute review and reconciliation in the isolated sandbox before production activation. Premium and existing season entitlement behavior are unchanged.

## Activate the Google Play coin packs

In [Google Play Console](https://play.google.com/console/), select Wheeligans (`io.trackforge.app`) → Monetize with Play → Products → One-time products. Create and activate four consumable one-time products with one buy purchase option each and no multi-quantity purchases. Use these suggested immutable product IDs and the same initial CAD prices as Stripe (configure localized prices in Play):

| Azure app setting | Suggested Play product ID | Quantity | CAD price |
| --- | --- | ---: | ---: |
| `GOOGLE_PLAY_PRODUCT_COINS_100` | `wheeligans_coins_100` | 100 | 1.99 |
| `GOOGLE_PLAY_PRODUCT_COINS_550` | `wheeligans_coins_550` | 550 | 9.99 |
| `GOOGLE_PLAY_PRODUCT_COINS_1200` | `wheeligans_coins_1200` | 1200 | 19.99 |
| `GOOGLE_PLAY_PRODUCT_COINS_3250` | `wheeligans_coins_3250` | 3250 | 49.99 |

Enter the exact product IDs (not purchase option IDs) in production Function App `trackforge-api-prod` → Settings → Environment variables → App settings. Also configure the Publisher credentials, retry key, and authenticated RTDN settings described below. Never share the private key or retry key. A missing or invalid identifier omits only that pack from Play. Duplicate Play identifiers disable both affected mappings without affecting Stripe. Preserve mappings after orders have been accepted.

Use a Play-distributed internal test AAB and a separate test API/database for license-test purchases before enabling live sales. Only installed Play-channel clients can open Google Play Billing; sideloaded APKs and standalone Windows builds do not fall back to Stripe. Sandbox settings must use the test database and test purchase verification. Keep production mappings empty until verification is complete.

## Store setup and isolation

Keep game API settings and the product catalog in the same deployment. Use separate provider credentials, push subscriptions, webhook secrets, player inventory and analytics for each environment. Leave the four price settings empty until rollout. The API also requires `TRACKFORGE_ENABLED=true`.

| Deployment | Billing mode | Cosmos database | Payments accepted |
| --- | --- | --- | --- |
| Isolated sandbox | `TRACKFORGE_BILLING_MODE=test` | `TRACKFORGE_COSMOS_DATABASE_ID=trackforge-billing-test` | Stripe test keys and sessions, Play test purchases |
| Production | `TRACKFORGE_BILLING_MODE=live` or unset | `TRACKFORGE_COSMOS_DATABASE_ID=trackforge-prod` | Live only |

The database setting applies to the entire API instance. Provision the sandbox separately. A mismatched billing mode and database cannot process payments.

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

Open **Analytics → Payments**. The UTC view uses immutable grants and deduplication markers, grouped by grant date, provider, product and currency. Gross amounts exclude subsequent adjustments from the calculation and must not be used for net settlement. Unknown amounts stay separate. The hourly billing projection at minute 40 UTC includes purchased coins and Premium counts alongside the existing economy feed. Its bounded cursor and receipt deduplication are unchanged; monitor lag if the hourly processing budget is exceeded. The existing five-minute `trackForgeBillingReport` function still checks overdue delivery and emits the same warning; `trackForgeProjectBillingDaily` runs the reporting projection separately. Payment retries remain every two minutes. Hourly conversion counts distinct buyers among current enrolled players for each configured Premium season. A scan exceeding 40 pages of 250 rows keeps the previous snapshot. Check freshness before relying on the figures.

The current queue shows up to 50 recent unresolved orders across dates. Search by player ID or the 12-character support reference. Verify the full order and player before retrying. The server records the owner digest and order version guard before processing, then records the result. If an attempt has no confirmed outcome, refresh the order and check its receipt before further action.

Before activating sales, run a separate sandbox deployment and a Play internal test build. Exercise cancellation and resume, delayed settlement, app termination, account switches, duplicate callbacks, inventory conflicts, a season boundary, refunds, disputes, failed finalization, alert delivery and reconciliation against provider records. Stop new sales at the providers while preserving mappings, credentials and recovery workers for outstanding orders.
