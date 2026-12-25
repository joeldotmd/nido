# External Integrations and Connectors

## Purpose

Use one owned integration boundary per provider/capability. Keep credentials, rate limits, validation, and
failure behavior out of random callers.

## Current State

Nido's connector ecosystem is still expanding.

Do not claim a provider/SDK/path is canonical until it exists.

## Provider Owner

An integration owner should handle applicable:

- authentication/credentials
- base endpoint/client
- runtime response validation
- normalization to Nido-owned types
- timeouts
- retries/backoff
- rate/request budgets
- pagination
- observability
- degraded/fallback behavior

## Raw Provider Data

Do not spread raw provider response shapes through Core/UI.

Use:

```text
raw response
→ runtime validation
→ normalization
→ Nido-owned contract
```

## Credentials

Keep secrets out of browser/public output, logs, docs, and skill files.

Use the Nido credential/secret boundary once implemented.

## Retries

Retries are bounded and only used when safe.

Each retry consumes real provider capacity.

Do not retry non-idempotent writes blindly.

## Rate Limits/Budgets

Provider budgets belong to the provider owner and apply to interactive/background/script callers.

Do not create a direct script/client that bypasses the same real external quota.

## Degraded States

Keep meaningful states separate:

```text
not found
permission denied
rate limited
provider unavailable
timeout
invalid response
valid empty result
stale cache fallback
```

Do not silently turn provider failure into "no data."

## Principle

One provider owner, validated data, bounded requests, explicit failure semantics.
