# RFC 0002: Order events in Kafka

| | |
|---|---|
| Status | Partly superseded by RFC 0006 (14 April 2026) |
| Authors | Engineer, Orders |
| Created | 9 September 2025 |
| Requirements | PRD 0001: Guest checkout |
| Services | orders-service, notifications-service, storefront-web, event-contracts |

## Summary

Orders-service publishes one Kafka event for each important change of an order, to the topic `orders.order-events.v1`. The first consumer is notifications-service, which sends the confirmation e-mail and SMS. The contracts are Avro schemas kept in event-contracts.

## Motivation

A guest has no account page where an order status could be looked up, so the customer must be told by e-mail and SMS. Notifications-service must learn about order changes without orders-service calling it. A direct HTTP call couples the two services: when notifications is down, orders either fails or loses the message.

A topic also lets later consumers (analytics, delivery, tracking) read the same facts without new work in orders-service.

## Design

### Topic

| Property | Value |
|---|---|
| Name | `orders.order-events.v1` |
| Key | `order_id` |
| Partitions | 6 |
| Retention | 7 days |
| Format | Avro, schemas in event-contracts |
| Compatibility | backward, checked in CI of event-contracts |

Keying by `order_id` keeps all events of one order in one partition, so a consumer sees them in the order they happened. Six partitions give room for six parallel consumers, enough for the expected volume with headroom.

### Events

Every event has the envelope fields `event_id`, `order_id`, `event_type` and `occurred_at`. The table lists the fields added by each event.

| Event | Sent when | Extra fields |
|---|---|---|
| `OrderPlaced` | order reaches `Created` | `contact_email` (string), `contact_phone` (string), `slot_start` (timestamp), `total_amount` (decimal), `currency` (string) |
| `OrderPaid` | order reaches `Paid` | `payment_id` (string), `paid_amount` (decimal) |
| `OrderCancelled` | order reaches `Cancelled` | `cancelled_from_state` (string), `cancelled_by` (string, customer or support) |
| `OrderDelivered` | order reaches `Delivered` | `delivered_at` (timestamp) |

Events never contain card data. `event_id` is a UUID, unique per event.

### Publishing

Since 14 April 2026 the direct publish described in this section is replaced by the outbox of RFC 0006: Transactional outbox for order events. The rest of this RFC still applies.

The service writes the state change to its database in a transaction. After the commit, the same code path publishes the event to Kafka directly, with the Kafka producer set to `acks=all`.

```mermaid
sequenceDiagram
    participant S as Storefront
    participant O as Orders
    participant K as Kafka
    participant N as Notifications
    S->>O: Place order
    O-->>S: Order created
    O->>K: Publish OrderPlaced
    K->>N: Deliver OrderPlaced
    S->>O: Payment confirmed
    O->>K: Publish OrderPaid
    K->>N: Deliver OrderPaid
```

If publishing fails after the commit, the producer retries for a short time and then logs the failure. We accept this small window because it keeps the code simple.

### Schema evolution

New fields are added with a default value, so old consumers keep working. A field is never removed or retyped inside `v1`. A breaking change means a new topic `v2` and a period when both run.

## Alternatives considered

- **Orders-service calls notifications-service over HTTP.** Simple, but a notifications outage blocks or loses messages, and every new consumer needs a new call.
- **Consumers poll an orders API.** No new infrastructure, but polling adds load and latency, and a consumer can miss a short-lived state.
- **One topic per event type.** Cleaner schemas, but ordering between `OrderPaid` and `OrderCancelled` of the same order would be lost.

## Rollout

1. Platform creates the topic with the settings above and the schemas are merged into event-contracts.
2. Orders-service starts publishing in shadow mode: events are written, nobody reads them.
3. Notifications-service switches its confirmation e-mail from the HTTP call to the topic, in one city first, then all 12 cities.

## Open questions

- Do we need a dead-letter topic for events a consumer cannot parse? Platform will decide after the first month.
- Should `OrderPlaced` carry the delivery address, or should consumers ask for it? The address is personal data, so for now consumers ask.
