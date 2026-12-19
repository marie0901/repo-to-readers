---
jira: PETAL-27
---
# PRD 0006: One-step checkout with saved cards

| | |
|---|---|
| Status | Approved |
| Owner | Product manager, Checkout |
| Created | 17 November 2026 |
| Design | RFC 0008: One-step checkout with saved cards |
| Repositories | storefront-web, payments-service, orders-service |

## Overview

Returning customers still go through several screens: address, slot, card details and payment. This PRD
lets a returning customer pay on one screen with a saved card. The card is offered for saving after a
successful payment, saving needs an account, and the customer can remove cards in the account.

## Goals

- Raise checkout completion from 61% to 70%.
- Cut the median time from cart to paid order from 1 min 50 s to 45 s.
- Let the customer stay in control of saved cards.

## User stories

- As a returning customer, I want to pay with a saved card on one screen, so that ordering takes seconds.
- As a customer who has just paid, I want to be asked if I want to save the card, so that I choose.
- As a customer, I want to remove a saved card in my account, so that it is not used again.
- As a guest, I want to understand that saving a card needs an account.

## Functional requirements

FR-1: After a successful payment the confirmation page offers "Save this card for next time".
FR-2: Saving a card is available only to a logged-in customer, and a guest is offered to create an account first.
FR-3: A saved card is shown on the checkout screen as the card brand and the last four digits.
FR-4: A returning customer with a saved card, an address and a slot can complete the order with one action.
FR-5: The customer can change the address, the slot or the card on the same screen before paying.
FR-6: The account page lists saved cards and lets the customer remove each one.
FR-7: A removed card is not offered at checkout and is not charged again.
FR-8: If the bank asks for confirmation, the customer is shown the bank's step and the payment continues after it.
FR-9: If a saved card is declined, the customer can enter another card without losing the chosen slot.
FR-10: Support can see in the Order page that an order was paid with a saved card.

## Non-goals

- Payment methods other than cards.
- Saving a card for a guest without an account.
- Storing full card numbers at Petal Post.

## Success metrics

- Checkout completion: 61% before, target 70%.
- Median time from cart to paid order: 1 min 50 s before, target 45 s.
- Share of declined saved-card payments completed with another card or a retry.

## Decisions

- One account may keep up to five saved cards. Saving a sixth asks the customer to remove one first.

## Open questions

- Should an expired saved card be removed automatically or shown as expired?
