# RFC 0008: One-step checkout with saved cards

| | |
|---|---|
| Status | Accepted (1 December 2026) |
| Authors | Engineer, Payments |
| Created | 24 November 2026 |
| Requirements | PRD 0006: One-step checkout with saved cards |
| Services | storefront-web, orders-service, delivery-service, payments-service |

## Summary

A returning customer with a saved card pays on one screen. The storefront makes a single call, `POST /checkout`, which holds the slot, creates the order and charges the saved card. The card itself is stored by the payment provider. Petal Post keeps only a token, `card_last4`, `card_brand` and the expiry month.

## Motivation

PRD 0006: One-step checkout with saved cards aims to raise checkout completion from 61% to 70% and cut the median time from cart to paid order from 1 min 50 s to 45 s. Today checkout is several calls: hold the slot (RFC 0003: Slot reservation), create the order, charge the card. The storefront drives them one by one, and every step is another place for the customer to drop out and for a half-finished state to remain.

## Design

### Saved card data

The customer enters a card on a form served by the payment provider. After a successful payment the shop offers to save the card, and this needs an account. If the customer agrees, payments-service asks the provider for a reusable token.

Petal Post stores `card_token` (the provider token, useless outside our provider account), `card_last4`, `card_brand` and `card_expiry_month`, all for display and expiry warnings.

The card number and the security code never reach Petal Post. Removing a card in the account deletes the token at the provider and our row.

### One call

```mermaid
sequenceDiagram
    participant S as Storefront
    participant O as Orders
    participant D as Delivery
    participant P as Payments
    participant V as Provider
    S->>O: Checkout request
    O->>D: Hold slot
    D-->>O: Hold id
    O->>P: Charge saved card
    P->>V: Charge token
    V-->>P: Result
    P-->>O: Payment result
    O->>D: Confirm slot
    O-->>S: Order paid
```

Orders-service owns the call. It uses the hold and confirm calls of RFC 0003 internally, creates the order in `Created`, and moves it to `Paid` when the charge succeeds, as in RFC 0001: Order states. The customer sees one button and one result.

### API

| Field | Direction | Type | Meaning |
|---|---|---|---|
| `cart_id` | request | string | the cart to buy |
| `slot_start` | request | timestamp | chosen slot |
| `address_id` | request | string | saved delivery address |
| `card_id` | request | string | saved card, not the provider token |
| `idempotency_key` | request | string | the same key returns the same result |
| `confirmation_ref` | request | string | present only on the retry after a bank challenge |
| `status` | response | string | `paid`, `requires_confirmation` or `declined` |
| `order_id` | response | string | present when the order exists |
| `challenge_data` | response | string | what the storefront shows to start the bank challenge |
| `decline_reason` | response | string | present when `declined` |

### Bank confirmation

When the bank asks the customer to confirm the payment, the call returns `requires_confirmation` and the slot stays held. The storefront shows the bank challenge, and when it finishes it repeats the call with the same `idempotency_key` and the `confirmation_ref`. No second order is created. A challenge that times out ends as `declined`.

### When a saved card is declined

```mermaid
flowchart TD
    A[Charge declined] --> B{Bank wants confirmation?}
    B -->|yes| C[Show bank challenge]
    C --> D[Retry the charge]
    D -->|declined again| E[Ask for a new card]
    B -->|no| E
    E --> F[Pay with entered card]
    A --> G[Slot stays held 10 minutes]
```

If the retry also fails, or the card is refused, the storefront opens the card form and the customer pays with a card entered by hand, through the same `POST /checkout`. The order stays in `Created` meanwhile, and `decline_reason` tells the storefront which message to show. The slot keeps its original 10 minute hold, which a decline does not extend. When it expires, the storefront asks for a slot again and shows only free slots.

## Alternatives considered

- **Keep separate calls and make the storefront smarter.** No new endpoint, but the retry and rollback logic would live in the browser-facing code, where it is hardest to test.
- **Charge first, then take the slot.** It makes the call shorter, but the customer may pay for a slot that is full. The slot hold is cheap and comes first.
- **Store the card ourselves, encrypted.** It would bring full card data rules to our systems for no gain, since the provider token does the same job.

## Rollout

1. Payments-service adds token storage and orders-service adds `POST /checkout` behind a flag, tested with internal accounts.
2. The storefront shows the one-screen checkout to 10 percent of returning customers with a saved card, then to all in 12 cities.

## Open questions

- Should we warn the customer by e-mail when a saved card expires next month?
