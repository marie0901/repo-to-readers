# RFC 0005: Payment events in Kafka

| | |
|---|---|
| Status | Accepted (3 February 2026) |
| Authors | Engineer, Payments |
| Created | 3 February 2026 |
| Requirements | PRD 0003: Self-service refunds |
| Services | payments-service, orders-service, notifications-service, event-contracts |

## Summary

Payments-service publishes its results as events to the topic `payments.payment-events.v1`. There are five events: `PaymentAuthorised`, `PaymentCaptured`, `PaymentDeclined`, `RefundRequested` and `RefundCompleted`. Orders-service and notifications-service consume them. No card data appears in any event.

## Motivation

RFC 0004: Refund flow ends with a direct call from payments-service to orders-service. The same pattern exists for charges. Each new reader of payment results, such as the e-mail "your refund is on its way", needs a new call. Orders and payments already agree on Kafka for order facts (RFC 0002: Order events in Kafka), so payments should publish its facts the same way.

## Design

### Topic

| Property | Value |
|---|---|
| Name | `payments.payment-events.v1` |
| Key | `order_id` |
| Partitions | 6 |
| Retention | 7 days |
| Format | Avro, schemas in event-contracts, backward compatible |

### Events

The envelope is the same as in RFC 0002: `event_id`, `order_id`, `event_type`, `occurred_at`. Extra fields:

| Event | Sent when | Extra fields |
|---|---|---|
| `PaymentAuthorised` | provider authorised the card | `payment_id` (string), `amount` (decimal), `currency` (string), `card_last4` (string), `card_brand` (string) |
| `PaymentCaptured` | money is captured | `payment_id` (string), `amount` (decimal), `currency` (string) |
| `PaymentDeclined` | provider or bank declined | `payment_id` (string), `decline_reason` (string, for example `insufficient_funds`, `confirmation_timeout`, `card_blocked`) |
| `RefundRequested` | refund sent to provider | `refund_id` (string), `payment_id` (string), `amount` (decimal) |
| `RefundCompleted` | provider confirmed the refund | `refund_id` (string), `amount` (decimal), `card_last4` (string), `card_brand` (string) |

Only `card_last4` and `card_brand` are allowed. The card number, the expiry and the security code are never sent to Kafka and never stored by Petal Post. Free-text provider messages are not copied into events either, because they sometimes contain card fragments.

### Flow and consumers

```mermaid
sequenceDiagram
    participant V as Provider
    participant P as Payments
    participant K as Kafka
    participant O as Orders
    participant N as Notifications
    V-->>P: Charge result
    P->>K: Publish PaymentCaptured
    K->>O: Deliver PaymentCaptured
    P->>K: Publish RefundCompleted
    K->>O: Deliver RefundCompleted
    K->>N: Deliver RefundCompleted
```

Orders-service reads `PaymentCaptured` to move an order to `Paid` and `RefundCompleted` to move it to `Refunded`. Notifications-service reads `RefundCompleted` and `PaymentDeclined` to send the customer a message. Both consumers apply their changes idempotently, as in RFC 0001: Order states.

Payments-service publishes after its database commit, with the same approach as RFC 0002. The direct call from RFC 0004 stays for one release as a fallback and is then removed.

## Alternatives considered

- **Keep direct calls.** No new topic, but each consumer adds coupling and a new failure path.
- **Put payment events on the order topic.** One topic to watch, but payments and orders would share a schema and a release cycle, and the data would be mixed with order facts.
- **Send the full card description for convenience.** Support would see more, but any copy of card data widens the scope of the payment provider requirements. Last four digits and brand are enough for a message.

## Rollout

1. Platform creates the topic, schemas are merged into event-contracts.
2. Payments-service publishes in shadow mode for one week and the team compares events with provider reports.
3. Orders-service and notifications-service switch to the topic, one consumer at a time. The direct call is removed after two clean weeks.

## Open questions

- Is `PaymentAuthorised` needed by anyone besides analytics? It stays in the first version because adding an event later is cheap, but removing it is not.
- Do we need the provider reference in events for reconciliation? It would be an internal id, not card data.
