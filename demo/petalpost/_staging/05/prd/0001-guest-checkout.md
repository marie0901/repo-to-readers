# PRD 0001: Guest checkout

| | |
|---|---|
| Status | Shipped (29 September 2025) |
| Owner | Product manager, Checkout |
| Created | 2 September 2025 |
| Design | RFC 0001: Order states; RFC 0002: Order events in Kafka |
| Repositories | storefront-web, orders-service, payments-service |

## Overview

Today a customer must create an account before paying. Many orders at Petal Post are gifts, and the
person who pays often will not order again soon. They leave at the account form. This PRD lets a
customer buy a bouquet or plant without an account, giving only an e-mail address and a phone number.

## Goals

- Raise checkout completion from 48% to 58%.
- Keep the data needed to confirm the order and reach the customer: e-mail and phone.
- Do not weaken payment checks: guest orders are paid by card like any other order.

## User stories

- As a person sending flowers to a friend, I want to pay without making an account, so that I can
  finish in one visit.
- As a guest, I want an order confirmation by e-mail, so that I have proof of the order.
- As a courier coordinator, I want a phone number on every order, so that we can reach the payer.
- As a support agent, I want to find a guest order by e-mail or phone, so that I can help quickly.

## Functional requirements

FR-1: The checkout page offers "Continue as guest" next to "Log in", and guest is the default.
FR-2: A guest must enter an e-mail address and a phone number before the payment step.
FR-3: The shop rejects an e-mail address without a valid format and a phone number with fewer than 8 digits.
FR-4: A guest order is created in state Created and follows the same state rules as any other order.
FR-5: The order confirmation e-mail is sent to the address entered by the guest.
FR-6: The order stores the e-mail and phone so that support can search for the order by either one.
FR-7: A guest can pay by card using the same payment form as a logged-in customer.
FR-8: After payment the confirmation page offers to create an account with the same e-mail, and does not require it.
FR-9: If a guest uses an e-mail that already has an account, the shop offers to log in and still allows the guest purchase.

## Non-goals

- Saving cards or addresses for guests.
- Order history for guests.
- Changing the payment methods; cards remain the only method.

## Success metrics

- Checkout completion: 48% before, target 58%.
- Share of orders placed without an account: tracked, no target.
- Payment decline rate for guest orders does not exceed the rate for logged-in orders.

## Open questions

- Should the phone number be verified by an SMS code, or is entering it once enough?
- How long do we keep the contact data of a guest after the order is delivered?

## Result

Checkout completion rose from 48% to 57% in the first two weeks, just under the 58% target.
71% of orders are placed without an account.
