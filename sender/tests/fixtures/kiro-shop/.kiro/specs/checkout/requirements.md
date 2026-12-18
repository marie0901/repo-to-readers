# Requirements Document

## Introduction

Shoppers can pay for a basket with a saved card in one step.

## Flow

```mermaid
flowchart LR
  Basket --> Review --> Pay
  Pay -->|declined| Review
  Pay -->|accepted| Receipt
```

## Requirements

### Requirement 1

**User Story:** As a returning shopper, I want to pay with my saved card, so that checkout takes one step.

#### Acceptance Criteria

1. WHEN the shopper has a saved card THEN the system SHALL offer one-step payment.
2. IF the payment is declined THEN the system SHALL return the shopper to the review step.
