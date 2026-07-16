# PeerTute — Monetization & Payments

*Draft v1 — July 2026 · Companion to Product Spec v2*
*Decisions: single paid tier, monthly billing, collected via mobile money. Students free.*

## 1. Model in one line

Tutors pay a single flat **monthly subscription** to stay listed and discoverable. Students are free. PeerTute takes **no commission** on tutor earnings — session payment still happens directly between student and tutor, off-platform (Spec v2 §6.1). The only money PeerTute collects is the subscription, and it collects it via **mobile money**.

Why this stays consistent with the "no commission" decision: the subscription is a **platform → tutor** charge for access. It's a different money flow from the **student → tutor** session payment, which PeerTute never touches. Integrating mobile money here does not turn PeerTute into a payment processor for sessions.

## 2. The single tier

| | Trial | Paid (Standard) |
|---|---|---|
| **Price** | Free | Flat monthly fee in ZMW *(exact figure TBD)* |
| **Starts** | At first confirmed booking (Spec v2 §6.3) | When the trial ends |
| **Length** | 30 days | Rolling monthly |
| **Access** | Fully listed & discoverable | Fully listed & discoverable |
| **After lapse** | — | Profile hidden from search until renewed |

No Standard/Pro split and no free-after-trial tier for now — one plan keeps pricing and the build simple. (A Pro upsell or a free-but-hidden tier remain easy future additions: the schema stores a `plan` field, so adding tiers later is data, not rework.)

## 3. Mobile money billing — the important constraint

Mobile money generally **cannot silently auto-charge** the way a saved card can. Each collection typically requires the tutor to approve a prompt (USSD or app push) on the number they registered. So "auto-renew" is really:

1. On the renewal date, PeerTute sends a **collection request** to the tutor's chosen mobile-money number.
2. The tutor approves the prompt → payment succeeds → subscription extends one month.
3. If not approved, the subscription enters a **grace** window (a few days) with reminders.
4. If grace expires unpaid, status → `expired` and the profile drops out of search (not banned; past students can still re-book from history).

This shapes the subscription state machine:

```
trial → active → (renewal due) → active            [approved]
                              ↘ grace → active      [approved within grace]
                              ↘ grace → expired     [grace lapses]
active/grace → cancelled                            [tutor cancels]
```

## 4. Provider approach

Zambia's networks — **MTN Mobile Money, Airtel Money, Zamtel** — each have collection APIs, but integrating three telcos separately is a lot of surface. **Recommendation: use one aggregator** that covers all three behind a single API. Candidates to evaluate: **Flutterwave**, **Klasha**, **MoneyUnify** (Zambia-focused, multi-provider), or **EBANX**. Selection criteria: MTN + Airtel + Zamtel coverage, collection (pull) support, a reliable webhook/callback for async confirmation, ZMW settlement, and sane fees.

Design notes:
- The tutor **registers the number(s)** to be charged and picks their provider; PeerTute stores a **reference/token**, not sensitive secrets (`payer_number_ref`).
- Mobile money is **asynchronous** — the API returns "pending," and a **webhook/callback** later confirms success or failure. Never mark a subscription paid on the request alone; wait for the confirmation.
- Every attempt is recorded in a **`payment_transaction`** ledger (provider, amount, status, external ref) for receipts, reconciliation, and support.

## 5. Data hooks

- **`subscription`** gains: `provider`, `payer_number_ref`, `amount`, `currency` (default ZMW), `billing_cycle` (`monthly`), `grace_until`, `auto_renew`.
- **`subscription_status`** enum gains **`grace`**.
- **`payment_transaction`** (new): append-only record of each collection attempt — `tutor_id`, `provider`, `payer_number_ref`, `amount`, `currency`, `status` (pending/successful/failed/cancelled), `external_ref`, `purpose`, timestamps.

See migration `db/migrations/0004_payments.sql`.

## 6. Open items

1. The actual monthly price in ZMW (validate against what campus tutors will pay).
2. Grace-window length (e.g. 3–5 days) and reminder cadence.
3. Chosen aggregator + whether to also offer a discounted semester plan later.
4. Refund/dispute policy for a failed or double charge.
