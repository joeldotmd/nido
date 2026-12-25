# Identity

## Purpose

Stable Nido identity is independent from mutable display names and filesystem locations.

## Stable IDs

Use the repository's approved UUIDv7 capability for stable Nido object identity where the domain requires it.

Do not invent parallel ID generators.

## Paths and Names

These are not permanent identity:

- path
- filename
- folder slug
- display name
- repository checkout location

Moving/renaming a supported object must not accidentally create a new identity.

## Allocation

Allocate IDs at the domain boundary where the object meaningfully begins to exist, according to the
owning capability's lifecycle.

Do not generate durable identities for abandoned drafts without a product reason.

## Where item IDs are kept

Current State:

- A Page or Markdown file keeps its ID in its `nido:` frontmatter, unless it's inside a Git repository below the Nest top or its frontmatter can't be edited safely.
- Every other ID is kept in a record, one file per record: `.nido/content/<id>.json`, schema `nido.item-identity.v1`, with `id`, `kind` (`page`, `file`, `container`, `symlink`, `reference` or `unsupported`), `path` and `status` (`active` or `missing`).
- Until a Nest is migrated, `.nido/content/` can also hold older records: `nido.content.v1` file and folder records, and records in `.nido/content/items/`.
- A Nest's catalog refresh moves its older records into the new format, once. The old files are kept under `.nido/audit/migrations/<id>/`, with the audit file `.nido/audit/migrations/<id>.json` (`nido.migration-audit.v1`) beside it.
- The catalog refresh follows every record through moves and deletes, except `unsupported` ones, which aren't cataloged. Transfers carry file, folder, Page and reference records.

Rules:

- Read records only through Core's `loadIdentityRecords`, which reads older records in the new shape too. Don't parse `.nido/content/` or `.nido/content/items/` yourself; only the migration does.
- Write and remove records only through `saveItemIdentityRecord` and `removeItemIdentityRecord`, and only in the new format. Code that has to write a record file another way calls `markIdentityRecordsChanged` after it: readers may rely on `.nido/content/records-version` changing with every record written or removed.
- Give an item the ID of the one active record for its path and kind. A record of another kind at that path never gives the item its ID.
- `.nido/content/format` marks a Nest whose records are all in the new format. Only the migration writes it: don't create, edit or delete it manually.
- Keep `.nido/audit/migrations/`: it holds the only copy of the older record files.
- Findings never nag. When a record lost its item, settle it without a finding: follow the item's moves when they're clear, and otherwise mark the record missing, which keeps its ID. Report only what needs a person: several active records for one path, a record whose kind no longer matches its item and an ID clash in the migration.

## Identity continuity

Current State:

- An ID moves to a new path only on proof: the same Page ID there, a Nido operation that names where the item went (a move intent), or the same file system object after a move on one drive. A Page's own ID outranks the file system object. After a deletion was seen, the object must match by a strong key with its birth time, since file systems reuse inode numbers.
- Names, paths, content, size, times and event timing never prove identity. Nido never moves an ID because a move only looks likely.
- Finding or listing content never gives it an ID.
- A record whose item is gone becomes `missing`. It keeps its ID and history, but doesn't hold its old path. It becomes `active` again only when the same object comes back. Identifying something new at that path gives it a new ID.
- Moves and copies by Nido follow the safe-transfer rules in `cli-output.md` (`copy` and `move`).
- Known limit: an item whose ID is kept in a record, moved and then saved by writing a new file over it before any refresh sees the move, loses its ID. It looks like a delete plus a new file. A running background monitor narrows this to one batch of changes. A Page that keeps its ID in its frontmatter doesn't lose it.

Target Direction:

- When a move only looks likely, Nido records a hint. The ID moves only when a person or agent confirms it.

## Imported/Synced Objects

When importing or syncing objects, define whether identity is:

- preserved
- mapped
- re-created

Do not guess from matching names/paths.

## References

Persist stable object references when durability matters.

Human-readable paths may be stored/displayed as locations, but they must be replaceable.

## Collision/Validation

Validate ID format and ownership/scope at untrusted boundaries.

Do not trust caller-supplied UUIDs as proof of access.

## Principle

IDs answer "which object?" Paths answer "where is it now?"
