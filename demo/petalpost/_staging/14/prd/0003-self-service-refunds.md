# PRD 0003: Self-service refunds

| | |
|---|---|
| Status | Shipped (16 February 2026) |
| Owner | Product manager, Payments |
| Created | 20 January 2026 |
| Design | RFC 0004: Refund flow; RFC 0005: Payment events in Kafka |
| Repositories | storefront-web, payments-service, orders-service |

## Overview

A refund today starts with an e-mail or a call to support, then an agent asks the Payments on-call to
make the refund. Refund tickets reach 310 a week. This PRD lets the customer ask for a refund from the
order page in the shop. Clear cases are refunded automatically, and the rest go to a support review.

## Goals

- Reduce refund tickets from 310 a week to under 120.
- Refund automatically when the case is clear, with no agent involved.
- Keep a human review for refunds after delivery.

## User stories

- As a customer who cancelled an order, I want my money back without writing to support.
- As a customer whose flowers arrived damaged, I want to send a photo and get a decision.
- As a support agent, I want a queue of refund requests with the photo and order details.
- As a payer of a gift, I want the refund on my own card, even though someone else received the order.

## Functional requirements

FR-1: The order page in the shop shows "Request a refund" for orders that are Paid, Preparing, Delivered or Cancelled.
FR-2: When an order is cancelled before it reaches Preparing, the full amount is refunded automatically.
FR-3: For an order in state Delivered, the customer can request a refund for 48 hours after delivery.
FR-4: A refund request after delivery requires at least one photo and a reason chosen from a list.
FR-5: A refund request after delivery goes to a review queue that support agents see in the Order page.
FR-6: A support agent can approve or reject a request, and a rejection requires a written reason.
FR-7: The customer sees the status of the request in the shop: requested, approved, rejected or refunded.
FR-8: The refund goes to the card that paid for the order.
FR-9: The customer receives an e-mail when the request is received and when the money is returned.
FR-10: Requesting the same refund twice does not cause two refunds.

## Non-goals

- Partial refunds chosen by the customer.
- Refunds to a different card or a different payment method.
- Refunds more than 48 hours after delivery; these still go through support.

## Success metrics

- Refund tickets: 310 a week before, target under 120.
- Share of refund requests handled without an agent, tracked.
- No order is refunded twice.

## Open questions

- How many photos may a request include, and what is the maximum file size?
- Which reasons should the list for a refund after delivery contain?

## Result

In the first week after launch, refund tickets fell from 310 to 140 a week. The target of under 120 is not yet met.
