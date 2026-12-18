# RFC 0004: Refund flow

| | |
|---|---|
| Status | Accepted (27 January 2026) |
| Authors | Engineer, Payments |
| Created | 27 January 2026 |
| Requirements | PRD 0003: Self-service refunds |
| Services | orders-service, payments-service, storefront-web |

## Summary

A customer asks for a refund on the order page of the shop. Orders-service decides: approve at once, send to a manual review queue for support, or reject. Approved refunds are executed by payments-service through the payment provider. Two new order states, `Refund requested` and `Refunded`, show where the refund is.

## Motivation

Refunds today go through a support ticket and an agent who asks the Payments on-call to act. PRD 0003: Self-service refunds sets the target: refund tickets from 310 a week to under 120. That is only possible if the clear cases need no human, and the unclear ones reach the right person with everything they need.

## Design

### Decision rule

```mermaid
flowchart TD
    A[Refund requested] --> B{Before Preparing?}
    B -->|yes| C[Approve automatically]
    B -->|no| D{Delivered under 48 hours with photo?}
    D -->|yes| E[Support review]
    D -->|no| F[Reject]
    C --> G[Call payment provider]
    E -->|approved| G
```

The refund is always the full order amount and always goes back to the card of the payer, which for a gift is not the recipient. Partial refunds are out of scope. A rejected request is shown to the customer with the reason and the support contact.

### New order states

`Refund requested` and `Refunded` extend the state machine of RFC 0001: Order states. Both are reachable from `Paid`, `Preparing`, `Delivered` and `Cancelled`. `Refund requested` moves to `Refunded` when the provider confirms the money is on its way, and back to the previous state if support rejects the request. Moves stay idempotent by `transition_id`.

### Review queue

Requests that need a human are stored with the photo reference and appear in a queue on the Order page, oldest first. A support agent opens the request, sees the order and the photo, and approves or rejects it with a comment. The target is a decision within one working day.

### Call to the payment provider

```mermaid
sequenceDiagram
    participant S as Storefront
    participant O as Orders
    participant P as Payments
    participant V as Provider
    S->>O: Request refund
    O->>P: Create refund
    P->>V: Refund with idempotency key
    V-->>P: Refund accepted
    P-->>O: Refund done
    O-->>S: Refund status
```

Payments-service creates one `refund_id` per approved refund and sends it to the provider as the idempotency key. A retry after a timeout therefore cannot refund twice. Payments-service also keeps one refund per order: a second request for an order with a refund in progress returns the existing one.

### API

`POST /refunds` is exposed by orders-service to the storefront.

| Field | Direction | Type | Meaning |
|---|---|---|---|
| `order_id` | request | string | the order to refund |
| `reason` | request | string | one of `cancelled`, `damaged`, `wrong_item`, `late`, `other` |
| `photo_id` | request | string | uploaded photo, required after delivery |
| `refund_id` | response | string | identifier, also the provider idempotency key |
| `status` | response | string | `approved`, `in_review` or `rejected` |
| `rejection_reason` | response | string | present only when rejected |

## Alternatives considered

- **Everything through manual review.** Safest, but it keeps the ticket load we want to remove.
- **Automatic approval for every request in 48 hours.** Simple for the customer, but photos are the only evidence of damage, and we would pay for changed minds.
- **Payments-service owns the decision.** It would keep the provider logic in one place, but the rule depends on the order state, which belongs to orders-service.

## Rollout

1. Orders-service and payments-service ship behind a flag, the review queue first, so support can try it with test orders.
2. Automatic approval is switched on for orders cancelled before `Preparing`.
3. The shop shows the refund button to all customers.

## Open questions

- How long do we keep the refund photos? Proposal: 90 days after the decision.
- Should the result reach orders-service as a Kafka event instead of a direct call? This depends on a future payment events topic.
