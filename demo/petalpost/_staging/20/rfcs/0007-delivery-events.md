# RFC 0007: Delivery events for tracking and notifications

| | |
|---|---|
| Status | Accepted (28 July 2026) |
| Authors | Engineer, Delivery |
| Created | 28 July 2026 |
| Requirements | PRD 0005: Order tracking page |
| Services | delivery-service, orders-service, notifications-service, storefront-web, event-contracts |

## Summary

Delivery-service publishes five events to the new topic `delivery.delivery-events.v1`. A tracking projection combines them with the order events of RFC 0002: Order events in Kafka and serves the public tracking page. The page is opened by a link with a random 128-bit token that expires 7 days after delivery.

## Motivation

PRD 0005: Order tracking page promises a page, without login, that shows the order state, the slot and, when the courier is on the way, an arrival window of 20 minutes. Today nothing outside delivery-service knows where the courier is. Asking delivery-service for each page view would tie the page to its availability, and the page will be opened in bursts, right after an SMS goes out.

Notifications-service also needs a trigger for the message "your courier is on the way".

## Design

### Topic and events

Topic `delivery.delivery-events.v1`, key `order_id`, 6 partitions, 7 days retention, Avro schemas in event-contracts, backward compatible. The envelope is `event_id`, `order_id`, `event_type`, `occurred_at`, as in RFC 0002. Events are written through the outbox of RFC 0006: Transactional outbox for order events.

| Event | Sent when | Extra fields |
|---|---|---|
| `SlotReserved` | a slot is confirmed for the order | `zone_id` (string), `slot_start` (timestamp), `slot_end` (timestamp) |
| `CourierAssigned` | a courier is chosen | `courier_id` (string), `courier_first_name` (string) |
| `OutForDelivery` | courier left with the order | `eta_from` (timestamp), `eta_to` (timestamp), 20 minutes apart |
| `Delivered` | handover confirmed | `delivered_at` (timestamp) |
| `DeliveryFailed` | nobody received the order | `failure_reason` (string, for example `nobody_home`, `address_not_found`), `next_step` (string) |

`eta_from` and `eta_to` are recalculated from the courier route and are sent again as a new `OutForDelivery` event when the window moves by more than 10 minutes.

### Projection

The tracking projection is a table owned by delivery-service, one row per order, built from order and delivery events. It holds the state, the slot, the courier first name, the arrival window and the token. The page in storefront-web reads only this table, through a read-only endpoint.

```mermaid
flowchart LR
    A[Orders] --> C[Order events topic]
    B[Delivery] --> D[Delivery events topic]
    C --> E[Projection]
    D --> E
    E --> F[Tracking page]
    D --> G[Notifications]
```

### Courier on the way

```mermaid
sequenceDiagram
    participant C as Courier
    participant D as Delivery
    participant K as Kafka
    participant P as Projection
    participant N as Notifications
    participant U as Customer
    participant W as Page
    C->>D: Start route
    D->>K: Publish OutForDelivery
    K->>P: Deliver event
    K->>N: Deliver event
    N->>U: Send link by SMS
    U->>W: Open link
    W->>P: Read by token
    P-->>W: State and window
```

### Tracking link

The token is 128 random bits from a secure generator, shown as 22 URL-safe characters, created when the order is placed. It is stored hashed. Both the payer and the recipient can receive the link: the payer by e-mail, the recipient by SMS if the order has a recipient phone. The page shows no address, no price and no names beyond the courier first name. A wrong token and an expired token give the same answer, so nobody can probe for orders. The token expires 7 days after `Delivered`.

## Alternatives considered

- **Page calls delivery-service directly.** Less to build, but the page then depends on live delivery-service and exposes order data through an internal API.
- **Sequential order number in the link.** Easy to read out on the phone, but guessable. A leaked number would show another customer's courier.
- **Push courier GPS points to the topic.** Gives a live map, but is far more traffic and the PRD only needs a 20 minute window.

## Rollout

1. Platform creates the topic, delivery-service publishes in shadow mode for a week.
2. The projection is built and backfilled from open orders, the page is released to 10 percent of links.
3. Notifications-service adds the tracking link to the e-mail and SMS for all 12 cities.

## Open questions

- Should the recipient be able to ask for a new link from the page itself? Today only support can resend it.
- How should the window behave when `DeliveryFailed` follows `OutForDelivery`? Proposal: show the failure and the next step, hide the window.
