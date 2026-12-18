# PRD 0005: Order tracking page

| | |
|---|---|
| Status | Shipped (24 August 2026) |
| Owner | Product manager, Delivery |
| Created | 21 July 2026 |
| Design | RFC 0007: Delivery events for tracking and notifications |
| Repositories | storefront-web, delivery-service, notifications-service |

## Overview

Customers and recipients ask "where is my order" through support. These questions make up 26% of all
support contacts. This PRD adds a tracking page, opened from a link in the e-mail and SMS, without a
login. It shows the order state, the delivery slot and, when the courier is on the way, an estimated
arrival window of 20 minutes.

## Goals

- Reduce "where is my order" contacts from 26% of all support contacts to 15%.
- Let both the payer and the recipient follow the order without an account.
- Show a time window that is honest: 20 minutes, not an exact minute.

## User stories

- As a recipient, I want a link that shows when the courier will arrive, so that I can be home.
- As a payer of a gift, I want to follow the order, so that I know the gift arrived.
- As a customer, I want the page to open without a password, so that I can check from my phone.
- As a support agent, I want to resend the link to the customer, so that I do not explain statuses by phone.

## Functional requirements

FR-1: The e-mail confirmation and the SMS sent after payment contain a link to the tracking page.
FR-2: The page opens without login and does not show the payment details or the full address of the customer.
FR-3: The page shows the order state in plain words: Paid, Preparing, Out for delivery, Delivered.
FR-4: The page shows the chosen delivery date and slot.
FR-5: When the order is Out for delivery, the page shows an estimated arrival window of 20 minutes.
FR-6: The page shows a clear message when a delivery attempt fails.
FR-7: The payer can enter the phone number of the recipient to send the link to them by SMS.
FR-8: The page updates by itself, so the customer does not have to reload it.
FR-9: A link that is unknown or has expired shows a message and the support contact.

## Non-goals

- A live map with the position of the courier.
- Changing the address or the slot from the tracking page.
- Notifications other than the e-mail and SMS already sent.

## Success metrics

- Share of support contacts about "where is my order": 26% before, target 15%.
- Share of delivered orders where the tracking page was opened at least once.
- Share of courier arrivals inside the shown 20-minute window.

## Open questions

- Should the recipient also get a link when the payer did not enter their phone number?
- How long after delivery should the link keep working?

## Result

"Where is my order" contacts fell from 26% to 17% of all support contacts in three weeks. The target is 15%.
