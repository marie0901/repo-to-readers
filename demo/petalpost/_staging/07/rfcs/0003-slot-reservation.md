# RFC 0003: Slot reservation

| | |
|---|---|
| Status | Accepted (11 November 2025) |
| Authors | Engineer, Delivery |
| Created | 11 November 2025 |
| Requirements | PRD 0002: Delivery time slots |
| Services | delivery-service, orders-service, payments-service, storefront-web |

## Summary

A customer picks a two-hour slot at checkout. Delivery-service holds the slot for 10 minutes while the customer pays, then the slot is either confirmed or released. Capacity is counted per city zone and per slot, and a slot is never sold beyond its capacity.

## Motivation

PRD 0002: Delivery time slots introduces slots from 08:00 to 22:00, in two-hour steps, with a capacity per city zone and an order cut-off 3 hours before the slot starts. Without a hold, two customers can pay for the last place in the same slot, and we find out when one of them is already charged. Without a time limit on the hold, an abandoned cart blocks the place for everybody.

## Design

### Capacity counter

For each pair (`zone_id`, `slot_start`) delivery-service keeps `capacity`, `held` and `confirmed`. A hold succeeds only if `held + confirmed` is less than `capacity`. The check and the increment are one atomic database update, so two parallel requests cannot both take the last place.

### Hold, confirm, release

A hold lives 10 minutes. A confirmed slot is final. A released slot returns its place to the counter at once. A background job releases holds that passed `expires_at`, every 30 seconds.

```mermaid
sequenceDiagram
    participant S as Storefront
    participant D as Delivery
    participant O as Orders
    participant P as Payments
    S->>D: Hold slot
    D-->>S: Hold id and expiry
    S->>O: Create order
    O->>P: Charge card
    P-->>O: Payment result
    O->>D: Confirm or release slot
    O-->>S: Order result
```

### API of delivery-service

| Call | Request fields | Response fields |
|---|---|---|
| `POST /slots/hold` | `zone_id` (string), `slot_start` (timestamp), `idempotency_key` (string) | `hold_id` (string), `expires_at` (timestamp) |
| `POST /slots/confirm` | `hold_id` (string), `order_id` (string) | `slot_start` (timestamp), `status` (string, `confirmed`) |
| `POST /slots/release` | `hold_id` (string), `reason` (string) | `status` (string, `released`) |

A hold request for a slot that is full, or that starts in less than 3 hours, returns `409` with `reason` set to `full` or `cut_off`. Confirm and release are idempotent by `hold_id`.

### When payment fails

Orders-service calls confirm only after the payment succeeded. If the payment fails, the hold is not released at once: the customer may try another card, and the same hold is still valid until `expires_at`. After 10 minutes the job releases it, and the customer who comes back sees the message that the slot is no longer available and must choose again. If the customer abandons the order or support cancels it, orders-service calls release with `reason` set to `payment_failed` or `cancelled`.

If confirm arrives after the hold has expired, delivery-service tries to take the place again. When there is capacity, the call succeeds. If not, it returns `409` and orders-service moves the order to `Cancelled` and starts a refund.

## Alternatives considered

- **Reserve only after payment.** No holds to expire, but customers pay for a slot they may not get. Failed deliveries by promise are worse than a short lock.
- **Hold for 30 minutes.** Fewer lost carts, but at peak days the last slots would be blocked by people who left the page. Ten minutes covers a normal payment, including a bank confirmation.
- **Optimistic check at checkout and overbooking.** Easy, but a courier cannot deliver more orders than the zone capacity, so the overflow becomes missed deliveries, the very metric this work should reduce.

## Rollout

1. Delivery-service ships the three endpoints and the counter, with capacities loaded for 3 pilot zones.
2. Storefront shows slots behind a flag for 10 percent of customers.
3. Capacities for all 12 cities are loaded, the flag goes to 100 percent.

Capacity values are changed by Delivery through a config table, not through code.

## Open questions

- Should the capacity of a slot drop automatically when a courier reports sick? For now Delivery changes it by hand.
- Do we need a per-customer limit on parallel holds to stop bots? To be decided after the pilot.
