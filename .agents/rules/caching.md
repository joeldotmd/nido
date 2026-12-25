# Caching and Derived State

## Purpose

A cache/index is not truth merely because it is fast.

## Required Contract

Every cache/derived store should define:

- authoritative source
- key identity
- stored shape/version
- freshness
- completeness
- stale-but-usable behavior
- invalidation/rebuild
- miss behavior
- partial/corrupt behavior
- observability

## Nido-Relevant Derived State

Examples may include:

- search indexes
- embeddings/vector indexes
- materialized planning views
- repository indexes
- connector sync caches
- UI/query caches

Do not assume these all share one freshness/invalidation model.

## Rebuildability

Derived state should be rebuildable from authoritative user/Nido data when practical.

If it cannot be rebuilt, it is probably not merely a cache and must be modeled accordingly.

## Stale Data

Do not collapse:

```text
present
fresh
complete
authorized
```

into one boolean.

A result can exist but be stale, incomplete, or no longer permitted.

## Invalidation

When authoritative state changes, update/invalidate all known dependent projections through the owning capability.

Do not fix one view while leaving another known dependent view stale.

## Failures

Cache failure must not silently change permission/security rules.

Stale fallback is allowed only where the owning capability explicitly permits it.

## Principle

Derived state accelerates or projects truth; it does not quietly replace it.
