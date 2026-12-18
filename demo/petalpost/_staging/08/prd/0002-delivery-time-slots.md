# PRD 0002: Delivery time slots

| | |
|---|---|
| Status | Shipped (24 November 2025) |
| Owner | Product manager, Delivery |
| Created | 4 November 2025 |
| Design | RFC 0003: Slot reservation |
| Repositories | storefront-web, delivery-service, orders-service |

## Overview

Petal Post promises a delivery day, but not a time. Recipients are often not at home, and 9% of
deliveries are missed. This PRD adds two-hour delivery slots that the customer chooses at checkout, so
that the recipient can plan to be there and the florist and courier can plan their work.

## Goals

- Reduce missed deliveries from 9% to 5%.
- Give every order a slot chosen by the customer at checkout.
- Keep couriers from being overbooked in any part of a city.

## User stories

- As a customer sending a gift, I want to pick a two-hour slot, so that I can tell the recipient when
  to expect the bouquet.
- As a recipient, I want to know the time window, so that I can be at home.
- As a delivery planner, I want a limit on orders per slot and zone, so that couriers are not overbooked.
- As a support agent, I want to see the slot on the order, so that I can answer "when will it arrive".

## Functional requirements

FR-1: Slots are two hours long and run from 08:00 to 22:00, so the first is 08:00 to 10:00 and the last is 20:00 to 22:00.
FR-2: The customer must choose a delivery date and a slot at checkout before paying.
FR-3: Each slot has a capacity per city zone, and a full slot is shown as unavailable.
FR-4: A slot cannot be chosen once less than 3 hours remain before it starts.
FR-5: The chosen slot is stored on the order and shown in the confirmation e-mail.
FR-6: The slot is held while the customer pays, and is released if payment does not complete.
FR-7: The delivery zone is determined from the delivery address, and only slots for that zone are shown.
FR-8: The courier app shows the order with its slot, and orders are sorted by slot start.
FR-9: Capacity per zone and slot can be changed by the Delivery team without a release.

## Non-goals

- Same-day delivery within one hour.
- Letting the recipient choose the slot.
- Changing a slot after the order is placed; this is a later request.

## Success metrics

- Missed deliveries: 9% before, target 5%.
- Share of slots that are full on the busiest day of a week, reviewed monthly.
- Checkout completion does not fall after the slot step is added.

## Open questions

- What is the starting capacity per zone and slot in each of the 12 cities?
- Should the recipient receive an SMS on the morning of delivery with the slot?

## Result

Missed deliveries fell from 9% to 5.5% in four weeks, close to the 5% target.
