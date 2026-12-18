# PRD 0004: Substitutions for flowers that ran out

| | |
|---|---|
| Status | Withdrawn (28 April 2026) |
| Owner | Product manager, Orders |
| Created | 31 March 2026 |
| Design | none |
| Repositories | storefront-web, orders-service |

## Overview

Sometimes a partner florist finds that a flower in a bouquet is out of stock after the order is paid.
Today the florist often cancels the order, which means a lost sale and an unhappy customer. This PRD
lets the florist propose a replacement, and the customer accepts or declines it in the shop within 30
minutes.

## Goals

- Reduce cancellations by florists from 4% of orders to 2%.
- Let the customer decide about the replacement instead of the florist deciding alone.
- Keep the delivery slot unchanged when a replacement is accepted.

## User stories

- As a florist, I want to propose a similar flower when one is missing, so that I do not have to cancel.
- As a customer, I want to see the replacement with a photo, so that I can accept or decline it.
- As a customer, I want a refund if I decline, so that I am not charged for a bouquet I did not choose.
- As a support agent, I want to see the proposal and the answer on the order.

## Functional requirements

FR-1: A florist can propose one replacement for each missing flower while the order is in state Preparing.
FR-2: A proposal contains the replacement name, a photo and the price difference, if any.
FR-3: The customer is notified by e-mail and SMS with a link to the shop page for the proposal.
FR-4: The customer can accept or decline the proposal on that page without logging in.
FR-5: A proposal that is not answered within 30 minutes expires.
FR-6: If the customer accepts, the order continues with the replacement and the same slot.
FR-7: If the customer declines or the proposal expires, the order is cancelled and refunded in full.
FR-8: A price difference is charged or refunded when the customer accepts.
FR-9: The Order page shows each proposal, its time and the customer answer.

## Non-goals

- Replacing a whole bouquet with a different one.
- Automatic replacements chosen without the florist.
- Substitutions for plants.

## Success metrics

- Cancellations by florists: 4% before, target 2%.
- Share of proposals accepted by the customer within 30 minutes.
- Customer contacts about substitutions per 1,000 orders.

## Open questions

- Is 30 minutes the right time, given that a florist has a fixed preparation window?
- Do florists accept sending proposals through the shop instead of calling the customer?

## Why this was withdrawn

In interviews, 14 of 18 partner florists said they already phone the customer and want to keep doing so.
A test in two cities showed that 62% of customers did not answer in the shop within 30 minutes.
No RFC was written.
