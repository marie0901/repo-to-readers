# RFC 0001: Order states

| | |
|---|---|
| Status | Accepted (4 September 2025) |
| Authors | Engineer, Orders |
| Created | 4 September 2025 |
| Requirements | PRD 0001: Guest checkout |
| Services | orders-service, storefront-web, payments-service |

## Summary

An order is always in exactly one of six states: `Created`, `Paid`, `Preparing`, `Out for delivery`, `Delivered` or `Cancelled`. Only orders-service changes the state. This RFC defines the legal moves, who may request each move, and how a repeated request is handled.

## Motivation

Guest checkout (PRD 0001: Guest checkout) removes the account from the order. Until now the account carried a lot of implicit state: a logged-in customer could see "my orders" and support could find the order by user id. A guest has only an e-mail and a phone number, so the order itself must say precisely where it is.

Today the state is a free-text column that three services write. We have already seen an order marked paid twice and an order cancelled after the courier left. A single state machine with one writer removes this class of bug.

## Design

### States and moves

```mermaid
flowchart LR
    A[Created] --> B[Paid]
    B --> C[Preparing]
    C --> D[Out for delivery]
    D --> E[Delivered]
    A --> F[Cancelled]
    B --> F
    C --> F
```

No other move is legal. `Delivered` and `Cancelled` are final. An order never goes backwards.

### Who may move an order

| Move | Requested by | Condition |
|---|---|---|
| `Created` to `Paid` | payments-service | the card charge succeeded |
| `Paid` to `Preparing` | partner florist, through the florist app | florist accepted and started the bouquet |
| `Preparing` to `Out for delivery` | courier, through the courier app | courier picked up the order |
| `Out for delivery` to `Delivered` | courier | handover confirmed |
| `Created`, `Paid` to `Cancelled` | customer or support | none |
| `Preparing` to `Cancelled` | support only | florist agrees, the bouquet is wasted |

The storefront never moves an order. It asks orders-service, which checks the table above and answers with the new state or an error.

### Idempotent transitions

Every move request carries a `transition_id`, a UUID created by the caller. Orders-service stores it with the move. If the same `transition_id` arrives again, the service returns the result of the first call and changes nothing. If a different request asks for a move that already happened (for example `Paid` when the order is `Paid`), the answer is success with no change. If the order is in a state from which the move is illegal, the answer is `409 Conflict` with the current state.

This matters because the payment provider retries its callbacks and couriers lose signal in lifts.

### Guest orders

A guest order is identified by `order_id` and by the contact pair (e-mail, phone). State changes do not depend on whether an account exists.

## Alternatives considered

- **Keep free-text status and validate in each service.** Cheapest now, but three copies of the rules drift. This is the situation we want to leave.
- **Event sourcing for orders.** It gives a full history, but the team has no experience with it and the order volume does not need it. A plain table with a `transition_id` log is enough.
- **Let payments-service own the state until `Paid`.** It would avoid one call, but splits the machine across two services and brings back the double-writer problem.

## Rollout

1. Add the `state` enum and the `order_transitions` table, backfill existing orders from the old status column.
2. Switch payments-service and the florist and courier apps to the transition endpoint, one by one.
3. Remove direct writes to the old column and drop it after two weeks without writes.

Each step is released behind a flag and can be reverted alone.

## Open questions

- Should support be able to move `Cancelled` back to `Paid` after a mistaken cancel? For now the answer is no: create a new order.
- How long do we keep `order_transitions` rows? Proposal: 2 years, same as orders.
