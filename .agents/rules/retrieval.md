# Retrieval and Context

## Purpose

Retrieve the smallest authorized evidence set that answers the request, with provenance.

## Source Authority

User-owned files/objects remain authoritative.

Indexes, embeddings, summaries, and context bundles are retrieval aids/derived artifacts unless explicitly modeled otherwise.

## Scope Before Ranking

Apply resource/permission scope before semantic ranking or context expansion.

Do not retrieve broad private content and attempt to redact it afterward.

## Progressive Retrieval

Prefer progressive retrieval:

```text
known exact object/path/ID
→ exact read/find

unknown location/topic
→ search/index

semantic expansion
→ only when it adds value
```

Do not use expensive semantic retrieval when an exact lookup already answers the request.

## Provenance

Returned context should retain enough provenance to identify its source object/file and relevant version/location.

Summaries must not erase source traceability.

## Semantic Retrieval

Embedding/model providers are implementation choices behind a retrieval boundary.

Do not make one embedding model/provider a permanent product requirement unless explicitly decided.

A semantic index must define:

- source scope
- model/version
- update/rebuild behavior
- stale behavior
- privacy/provider boundary
- fallback when embeddings are unavailable

## Context Bundles

Bundles are composed views, not independent truth.

They should identify source references, decisions, pending questions, and freshness/version where needed.

## Mutations

Retrieval is read behavior.

Do not let search/indexing helpers quietly mutate canonical content as a side effect.

## Tests

Protect:

- permission scope
- exact vs semantic behavior
- provenance
- stale/rebuild behavior
- missing/corrupt index fallback
- deterministic ranking contracts where promised

## Principle

Authorized evidence first, progressive retrieval second, provenance always.
