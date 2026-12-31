# Data Access and Persistence

## Purpose

Persistence belongs to the capability that owns the data. Adapters do not write durable Nido state directly.

## Current State

Nido is local-first and currently centers heavily on filesystem/Markdown state plus Nido-managed metadata.

The Chats index and the word indexes for Nests and repositories are stored in SQLite. All are derived from files.

Do not claim a database is authoritative until the product/implementation says it is.

## Source of Truth

Every persisted concept must declare its authoritative source:

```text
human-readable file
Nido metadata
database/store
external provider
derived index/cache
```

Do not let two writable stores silently become competing authorities.

## Core Boundary

CLI/API/MCP/Web call Core/application capabilities for durable changes.

Do not let transport/UI code write internal metadata/database/files directly merely because it can access them.

Only the background monitor may import `@nido/core/versioning-write` to save versions. All other callers must use `@nido/core/versioning` for read-only access.

## Reads

Read the minimum data required.

Avoid unbounded scans of growing Nests/repos when indexes or bounded queries are appropriate.

## Writes

Important writes should define:

- actor/permission
- validated input
- exact target
- current revision/precondition when relevant
- audit/recovery behavior
- derived-state invalidation/reconciliation

## Transactions

Use a transaction/atomic boundary when several persisted changes form one invariant.

Do not assume a filesystem write and external provider call can be made atomically together.

Persist recovery intent/checkpoint when durable coupling is required.

## Schema/Migrations

Persisted schema changes need explicit versioning and migration/recovery behavior.

Do not silently reinterpret old persisted data as the new shape.

## Derived Stores

Search indexes, embeddings, caches, projections, and materialized views are derived unless explicitly declared otherwise.

They must be rebuildable/reconcilable from authoritative state.

## Principle

One authoritative persisted owner per concept, explicit writes, and rebuildable derived state.
