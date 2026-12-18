# Design Document

## Architecture

```mermaid
sequenceDiagram
  Web->>API: POST /pay
  API->>PSP: charge
```
