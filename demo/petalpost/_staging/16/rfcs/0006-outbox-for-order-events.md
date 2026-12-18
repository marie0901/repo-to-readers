# RFC 0006: Transactional outbox for order events

| | |
|---|---|
| Status | Accepted (14 April 2026) |
| Authors | Engineer, Orders |
| Created | 14 April 2026 |
| Requirements | none: platform work |
| Services | orders-service, notifications-service, event-contracts |

## Summary

Orders-service stops publishing to Kafka from the request path. It writes each event to an outbox table in the same database transaction as the order change. A separate relay reads the table and publishes to `orders.order-events.v1`. Consumers deduplicate by `event_id`. This replaces the "Publishing" part of RFC 0002: Order events in Kafka. Topic, key, schemas and event fields do not change.

## Motivation

On 8 March 2026, the busiest day of the year, a Kafka broker was restarted. About 0.4% of `OrderPaid` events were lost in that window. The orders were paid and stored correctly, but notifications-service never heard of them, so those customers received no confirmation e-mail and many wrote to support.

The cause is a gap in the design of RFC 0002: the database commit and the publish are two separate steps. If the process or the broker fails between them, the state is saved and the event is gone, and nothing remembers that it should be sent. Retrying in memory does not help when the process itself restarts.

## Design

### Outbox table

The table `order_outbox` has the columns `event_id` (UUID), `order_id`, `event_type`, `payload` (Avro bytes), `created_at` and `sent_at` (empty until published). The order change and the outbox row are written in one transaction, so either both exist or neither does.

### Relay

The relay is a small process in orders-service, one active instance at a time, chosen by a database lock. Every 200 ms it reads unsent rows in `created_at` order, publishes them with `acks=all`, and sets `sent_at` after the broker confirms. Rows for the same `order_id` are sent one after another, so the order of events inside a key is kept.

```mermaid
sequenceDiagram
    participant O as Orders
    participant D as Database
    participant R as Relay
    participant K as Kafka
    participant C as Consumer
    O->>D: Write order and outbox row
    R->>D: Read unsent rows
    R->>K: Publish event
    K-->>R: Acknowledge
    R->>D: Mark row as sent
    K->>C: Deliver event
```

### Delivery guarantee

If the relay crashes after publishing and before marking the row, it publishes that row again. Delivery is therefore at least once, and duplicates are possible. Every consumer must ignore an event whose `event_id` it has already processed. Notifications-service keeps processed ids for 7 days, the same as topic retention. A duplicate that arrives later than that cannot happen, because Kafka no longer holds the original.

### Cost

Each event adds one insert in the order transaction. The extra latency before a consumer sees the event is the relay interval, up to 200 ms. Sent rows are deleted after 3 days by a nightly job.

## Alternatives considered

- **Kafka transactions on the producer.** They protect the broker side, but do not join the database and the broker in one atomic step, so the gap stays.
- **Change data capture on the orders database.** It avoids our own relay, but needs new platform components and database permissions that the team does not have today. We may move to it later without changing the outbox table.
- **Retry the publish and reconcile once a day.** A reconciliation job would find missing events after hours. The customer still gets the confirmation e-mail late, which is the problem.

## Rollout

1. Create the table and ship the relay, with direct publishing still on. Both paths run, and consumers deduplicate the doubles.
2. Notifications-service ships the `event_id` deduplication first, before the dual run starts.
3. After one week without differences, the direct publish is removed.
4. Events lost on 8 March are not replayed, because the e-mails would be six weeks late.

## Open questions

- Should payments-service use the same outbox for the events of RFC 0005: Payment events in Kafka? Likely yes, to be proposed by the Payments team.
- Is a database lock enough to choose the relay instance, or do we want a lease with a timeout?
