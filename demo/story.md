# Petal Post: the sample product and its history

Everything here is invented for a product demo. Petal Post is not a real company. This file is the
single source of facts: every sample document must agree with it and must not add facts that
contradict it. Where it is silent, invent small plausible details, but no brand names of real
companies, products, banks, payment providers or people.

## The product

Petal Post delivers bouquets and plants in 12 cities. A customer picks a bouquet in the web shop,
chooses a delivery address and a two-hour delivery slot, pays by card, and a courier brings the
order from a partner florist. Orders for someone else (a gift) are the normal case: the person who
pays is often not the person who receives.

Teams: Storefront (web shop), Orders, Payments, Delivery, Platform (Kafka and shared contracts),
Customer Support (about 20 agents, they do not read Git), Product (three product managers).

## Systems and repositories

| Repository | What it is | Where its own specs live (never sent to Confluence) |
|---|---|---|
| `storefront-web` | web shop, TypeScript, server-rendered | `tasks/prd-*.md`, `tasks/tasks-*.md` |
| `orders-service` | orders and their states | `openspec/` |
| `payments-service` | card payments and refunds through "the payment provider" | `openspec/` |
| `delivery-service` | slots, courier assignment | `.kiro/specs/<feature>/` |
| `notifications-service` | e-mail and SMS, consumes Kafka | `docs/notes/` |
| `event-contracts` | Kafka topics and Avro schemas | none, only schemas and a README |
| `product-docs` | PRDs, RFCs and support guides: the only repository published to Confluence | |

Kafka topics (all keyed by `order_id`):

- `orders.order-events.v1`: `OrderPlaced`, `OrderPaid`, `OrderCancelled`, `OrderDelivered`
- `payments.payment-events.v1` (since Feb 2026): `PaymentAuthorised`, `PaymentCaptured`, `PaymentDeclined`, `RefundRequested`, `RefundCompleted`
- `delivery.delivery-events.v1` (since Aug 2026): `SlotReserved`, `CourierAssigned`, `OutForDelivery`, `Delivered`, `DeliveryFailed`

Order states (RFC 0001): `Created` -> `Paid` -> `Preparing` -> `Out for delivery` -> `Delivered`;
`Cancelled` is reachable from `Created`, `Paid` and `Preparing`. Since Feb 2026 also
`Refund requested` and `Refunded` (reachable from `Paid`, `Preparing`, `Delivered`, `Cancelled`).

## The `product-docs` repository

```
prd/NNNN-slug.md        product requirements documents
rfcs/NNNN-slug.md       design documents that concern more than one service, or Kafka
support/slug.md         guides for customer support, one per topic, long-lived
```

### Document formats

No relative links between files and no links at all to Git hosts: refer to another document by its
number and title in plain text, for example "RFC 0004: Refund flow". Plain `https://` links are not
needed either. No HTML. No images. No emoji. Tables and fenced code blocks are fine.

Mermaid: only `flowchart LR`, `flowchart TD` or `sequenceDiagram`, in a fenced block with the
language `mermaid`. Keep diagrams small: at most 8 nodes or 9 messages, short labels, no styling
directives, no subgraphs, no notes.

**PRD** (45 to 70 lines). First line `# PRD NNNN: Title`. Then a table:

```
| | |
|---|---|
| Status | Draft / Approved / Shipped (date) / Withdrawn (date) |
| Owner | a role, e.g. Product manager, Checkout |
| Created | date |
| Design | RFC numbers and titles, or "none" |
| Repositories | the repositories that implement it |
```

Sections, in this order: `## Overview`, `## Goals`, `## User stories`, `## Functional requirements`
(numbered FR-1 …), `## Non-goals`, `## Success metrics`, `## Open questions`. A shipped PRD also gets
`## Result` (two or three lines with measured numbers from this file). A withdrawn PRD gets
`## Why this was withdrawn`. No Mermaid in PRDs.

**RFC** (60 to 100 lines). First line `# RFC NNNN: Title`. Then a table with Status
(In review / Accepted (date) / Partly superseded by RFC NNNN (date)), Authors (roles), Created,
Requirements (PRD number and title, or "none: platform work"), Services. Sections: `## Summary`,
`## Motivation`, `## Design` (with one or two Mermaid diagrams and, where it fits, a table of
events or API fields), `## Alternatives considered`, `## Rollout`, `## Open questions`.

**Support guide** (40 to 80 lines in its last version). First line `# Topic` exactly as given below.
Written for a support agent who is talking to a customer right now: short sentences, no code, no
service or repository names, no Kafka. Sections: `## What the customer sees`, `## Common questions`
(each question a `###` heading in the customer's words, answer below), `## What to check in the
order page` (the internal admin screen called "Order page"), `## When to escalate` (to "the
Payments on-call" or "the Delivery on-call" by the internal channel), `## Recent changes` (a list,
newest first, `- YYYY-MM-DD: what changed`, one line added by every update). A guide is updated in
place: a later version is the earlier one with the changes named in the history, never a rewrite.

## History of `product-docs`

Each numbered line is one commit: date, author, commit subject, and what it contains.
Authors: Nadia Brooks (product manager), Tomas Ferrer (engineer, Orders), Ilse Verhoeven
(engineer, Payments), Kofi Mensah (engineer, Delivery), Rania Haddad (support lead).

01. 2025-09-02, Nadia Brooks, "Add PRD 0001: guest checkout".
    `prd/0001-guest-checkout.md`, Status Approved. Buy without an account: e-mail and phone only.
    Goal: checkout completion from 48% to 58%. Repositories: storefront-web, orders-service, payments-service.
02. 2025-09-04, Tomas Ferrer, "Add RFC 0001: order states".
    `rfcs/0001-order-states.md`, Accepted 2025-09-04. The state machine above (without the refund
    states), who may move an order between states, idempotent transitions. Diagram: flowchart of states.
03. 2025-09-09, Tomas Ferrer, "Add RFC 0002: order events in Kafka".
    `rfcs/0002-order-events-in-kafka.md`, Accepted 2025-09-09. Topic `orders.order-events.v1`,
    the four events with their fields in a table, key `order_id`, 6 partitions, 7 days retention,
    Avro schemas in event-contracts with backward compatibility. Section "Publishing": the service
    writes to the database and then publishes to Kafka directly. Diagram: sequence
    storefront -> orders -> Kafka -> notifications.
04. 2025-09-23, Rania Haddad, "Add support guides for launch: orders and payments".
    `support/orders-and-statuses.md` (H1 `# Orders and statuses`): the five states in customer
    words, how to find an order by e-mail or phone, cancel is possible until the florist starts
    (state Preparing), changing the address is possible until Out for delivery.
    `support/payments.md` (H1 `# Payments`): cards only, the charge appears when the order is
    placed, double charge is usually a held authorisation that drops in 3 to 5 working days,
    refunds are made by an agent through the Payments on-call (5 working days).
05. 2025-09-30, Nadia Brooks, "PRD 0001: shipped".
    Status Shipped (2025-09-29). Result: completion 48% -> 57% in the first two weeks; 71% of
    orders are placed without an account.
06. 2025-11-04, Nadia Brooks, "Add PRD 0002: delivery time slots".
    `prd/0002-delivery-time-slots.md`, Approved. Two-hour slots from 08:00 to 22:00, chosen at
    checkout, each slot has a capacity per city zone, order cut-off 3 hours before the slot starts.
    Goal: missed deliveries from 9% to 5%. Repositories: storefront-web, delivery-service, orders-service.
07. 2025-11-11, Kofi Mensah, "Add RFC 0003: slot reservation".
    `rfcs/0003-slot-reservation.md`, Accepted 2025-11-11. A slot is held for 10 minutes while the
    customer pays, then confirmed or released; capacity counter per zone and slot; what happens
    when payment fails. Diagram: sequence storefront -> delivery -> orders -> payments.
    API table: `POST /slots/hold`, `POST /slots/confirm`, `POST /slots/release`.
08. 2025-11-25, Rania Haddad, "Add support guide: delivery and slots; PRD 0002 shipped".
    `support/delivery-and-slots.md` (H1 `# Delivery and slots`): slots and cut-off, the customer
    can move the slot once for free until 3 hours before it starts, what to do when nobody is at
    home (courier waits 10 minutes, calls, then one free redelivery next day), late courier
    (over 30 minutes after the slot ends: apologise and escalate to the Delivery on-call).
    `prd/0002-delivery-time-slots.md`: Status Shipped (2025-11-24); Result: missed deliveries
    9% -> 5.5% in four weeks.
09. 2025-12-09, Rania Haddad, "Support: holiday delivery hours".
    `support/delivery-and-slots.md`: new question about 24, 25, 31 December and 1 January
    (24 and 31 Dec: last slot 16:00 to 18:00; 25 Dec and 1 Jan: no deliveries; orders for those
    days move to the next free slot at the customer's choice). No PRD behind this change.
10. 2026-01-20, Nadia Brooks, "Add PRD 0003: self-service refunds".
    `prd/0003-self-service-refunds.md`, Approved. The customer asks for a refund from the order
    page of the shop without writing to support: full refund automatically when the order is
    cancelled before Preparing; after delivery within 48 hours with a photo, reviewed by support.
    Goal: refund tickets from 310 a week to under 120. Repositories: storefront-web, payments-service, orders-service.
11. 2026-01-27, Ilse Verhoeven, "Add RFC 0004: refund flow".
    `rfcs/0004-refund-flow.md`, Accepted 2026-01-27. Refund request, automatic approval rule,
    manual review queue for support, call to the payment provider, the two new order states,
    idempotency key per refund. Diagrams: flowchart of the decision; sequence
    storefront -> orders -> payments -> provider. API table for `POST /refunds`.
12. 2026-02-03, Ilse Verhoeven, "Add RFC 0005: payment events in Kafka".
    `rfcs/0005-payment-events-in-kafka.md`, Accepted 2026-02-03. Topic `payments.payment-events.v1`,
    the five events with fields, no card data in events (only `card_last4` and `card_brand`),
    consumers: orders-service and notifications-service. Diagram: sequence.
13. 2026-02-05, Rania Haddad, "Support: Valentine's Day cut-off".
    `support/delivery-and-slots.md`: new question: for 14 February orders close at 20:00 on
    13 February; slot changes on the day are not possible. No PRD behind this change.
14. 2026-02-17, Rania Haddad, "Add support guide: refunds; new order statuses; PRD 0003 shipped".
    `support/refunds.md` (H1 `# Refunds`): customers can now ask in the shop; automatic and
    reviewed cases; the review queue in the Order page; money back in 5 working days; what to say
    when the photo does not show a problem; gifts: the refund always goes to the payer's card.
    `support/orders-and-statuses.md`: the two new statuses and what they mean.
    `support/payments.md`: the refunds paragraph now points to the guide "Refunds" (plain text).
    `prd/0003-self-service-refunds.md`: Status Shipped (2026-02-16); Result filled in two weeks
    later is not known yet, so Result says the first week: refund tickets 310 -> 140.
15. 2026-03-31, Nadia Brooks, "Add PRD 0004: substitutions for flowers that ran out".
    `prd/0004-flower-substitutions.md`, Status Draft. When a flower is out of stock the florist
    proposes a replacement and the customer accepts in the shop within 30 minutes.
    Goal: cancellations by florists from 4% to 2%.
16. 2026-04-14, Tomas Ferrer, "Add RFC 0006: transactional outbox for order events".
    `rfcs/0006-outbox-for-order-events.md`, Accepted 2026-04-14. Reason: on 2026-03-08 (the
    busiest day of the year) about 0.4% of `OrderPaid` events were lost when a broker was
    restarted, and those customers got no confirmation e-mail. Design: events are written to an
    outbox table in the same transaction as the order, a relay publishes them, consumers
    deduplicate by `event_id`. Diagram: sequence orders -> database -> relay -> Kafka -> consumer.
    The same commit edits `rfcs/0002-order-events-in-kafka.md`: Status "Partly superseded by
    RFC 0006 (2026-04-14)" and one sentence at the top of its "Publishing" section.
17. 2026-04-28, Nadia Brooks, "PRD 0004: withdrawn".
    Status Withdrawn (2026-04-28). Why: in interviews 14 of 18 partner florists said they already
    phone the customer and want to keep doing so; a test in two cities showed 62% of customers
    did not answer in the shop within 30 minutes. No RFC was written.
18. 2026-05-12, Rania Haddad, "Support: refunds now take 3 working days".
    `support/refunds.md` and `support/payments.md`: 5 working days becomes 3 (the payment provider
    changed its schedule). No PRD behind this change.
19. 2026-07-21, Nadia Brooks, "Add PRD 0005: order tracking page".
    `prd/0005-order-tracking-page.md`, Approved. A page, opened from a link in e-mail and SMS,
    without login, shows the state, the slot and, when the courier is on the way, an estimated
    arrival window of 20 minutes. Both the payer and the recipient can get the link.
    Goal: "where is my order" contacts from 26% of all support contacts to 15%.
    Repositories: storefront-web, delivery-service, notifications-service.
20. 2026-07-28, Kofi Mensah, "Add RFC 0007: delivery events for tracking and notifications".
    `rfcs/0007-delivery-events.md`, Accepted 2026-07-28. Topic `delivery.delivery-events.v1`,
    five events with fields, the tracking page reads a projection built from order and delivery
    events, the tracking link is a random 128-bit token that expires 7 days after delivery.
    Diagrams: flowchart services -> topics -> projection -> page; sequence for "courier is on the way".
21. 2026-08-25, Rania Haddad, "Support: tracking link; PRD 0005 shipped".
    `support/delivery-and-slots.md`: the tracking link, who gets it, how to resend it from the
    Order page, what the arrival window means. `support/orders-and-statuses.md`: customers can
    see the status themselves; `Delivery failed` and what happens next.
    `prd/0005-order-tracking-page.md`: Status Shipped (2026-08-24); Result: "where is my order"
    contacts 26% -> 17% in three weeks.
22. 2026-09-15, Rania Haddad, "Support: what to say when a bank declines a card".
    `support/payments.md`: new question; the Order page shows the decline reason in words
    (not enough funds, bank asked for confirmation and it timed out, card blocked); never ask for
    the card number. No PRD behind this change.
23. 2026-11-17, Nadia Brooks, "Add PRD 0006: one-step checkout with saved cards".
    `prd/0006-one-step-checkout.md`, Approved. Returning customers pay on one screen with a saved
    card; saving a card is offered after a successful payment and needs an account; cards can be
    removed in the account. Goals: checkout completion from 61% to 70%; median time from cart to
    paid order from 1 min 50 s to 45 s. Repositories: storefront-web, payments-service, orders-service.
24. 2026-11-24, Ilse Verhoeven, "Add RFC 0008: one-step checkout with saved cards".
    `rfcs/0008-one-step-checkout-saved-cards.md`, Status In review. The card is stored by the
    payment provider; Petal Post keeps only a token, `card_last4`, `card_brand`, expiry month.
    Single call `POST /checkout` that holds the slot, creates the order and charges the token;
    when the bank asks for confirmation the storefront shows the bank's challenge and retries.
    Diagram: sequence storefront -> orders -> delivery -> payments -> provider. API field table.
25. 2026-12-01, Ilse Verhoeven, "RFC 0008: accepted; add decline handling".
    Status Accepted (2026-12-01); a new subsection "When a saved card is declined" with a
    flowchart (retry with confirmation, fall back to entering a card, slot stays held 10 minutes);
    one open question closed.
26. 2026-12-07, Rania Haddad, "Support: saved cards and one-step checkout".
    `support/payments.md`: new questions "How do I remove a saved card?", "I was charged without
    entering my card", "Is my card number stored by you?" (no: by the payment provider; agents see
    only the last four digits); the Order page now shows "Paid with saved card".
    `support/refunds.md`: one line: a refund for an order paid with a saved card goes to that
    card even if the customer removed it from the account afterwards.
    This is the newest commit: the demo shows it arriving in Confluence.

Guides: 4 created (commits 04, 04, 08, 14) and 11 later updates across 7 commits without a new
page. Commits 09, 13, 18, 22 have no PRD behind them.
