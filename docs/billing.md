# Wheeligans purchases

The server catalog ships empty. No product, price, credential or webhook endpoint is provisioned by this change. With that catalog, existing seasons and Shop exchange keep their current behavior. The client does no billing requests and never opens Play Billing.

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

Use the existing game API host. Register Stripe events `checkout.session.completed` and `checkout.session.async_payment_succeeded` at `POST /api/trackforge/billing/webhook`. Keep the original request body for signature validation. The handler retrieves the paid session and checks the account, product, line item, quantity, price ID and mode. Stripe eligibility uses session creation time so delayed callbacks can settle after the season ends.

Under `/api/trackforge/billing/`, the authenticated client reads `GET catalog?provider=stripe` or `GET catalog?provider=play`. It posts an offer ID and request ID to `checkout`, or a purchase token to `play`. The Play API verifies the configured package, obfuscated account binding, completion time, product and quantity. Pending purchases grant nothing. Once the inventory commits, the server consumes coin packs or acknowledges Premium. A home sync retries unfinished Play deliveries once per signed-in session. Reopening the wallet or locked pass retries as well.

## Operations and release checks

A receipt is keyed by provider and a digest of the Checkout session ID or purchase token. The player partition contains the receipt, reward records and conditional inventory replacement in one Cosmos batch. A replay finds the receipt. A stale version retries against fresh progress. Treat receipts as part of the inventory during backup and restoration. Never log provider tokens, raw webhook bodies or credentials.

Before activating sales, test an isolated environment end to end, including checkout cancellation, pending completion, a killed app, account switching, concurrent callbacks, inventory conflicts and a season boundary. This build accepts live Stripe keys and rejects Play test purchases. Automated fixtures exercise provider contracts. An isolated sandbox configuration and real device verification remain release work.

Monitor failed webhook deliveries and Play finalization. Keep settlement available while stopping new sales at the providers. Review stale or deleted accounts, mismatched seasons and independently paid duplicate Premium orders manually. Receipt deduplication prevents repeat fulfillment of one payment. It cannot prevent two separate payments in simultaneous checkouts. Refunds, chargebacks, Play real-time notifications and automated revocation are outside this change.
