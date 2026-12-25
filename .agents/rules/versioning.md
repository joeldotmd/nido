# Versioning

## Purpose

Nido's first-party apps share a single product version and move in lockstep. Keep releases simple and coordinated.

## Product Version

All first-party apps must carry the same Semantic Version in their `package.json`:

- `apps/cli`
- `apps/api`
- `apps/mcp`
- `apps/web`

Never bump one app without bumping the other three.

`packages/core` is an internal package. It does not carry the product version and should always be referenced via workspace protocol (`"@nido/core": "workspace:*"`).

## Semantic Versioning

Follow standard SemVer (`MAJOR.MINOR.PATCH`):

- **Pre-1.0**: `MINOR` for notable milestones and capabilities; `PATCH` for bug fixes and polish.
- **1.0+**: `MAJOR` for breaking changes; `MINOR` for backward-compatible features; `PATCH` for backward-compatible fixes.

Do not bump versions automatically based solely on commit message types.

## Version Domains

Product releases are decoupled from protocol and metadata schema versions:

| Domain                         | Example | Cadence                        |
| ------------------------------ | ------- | ------------------------------ |
| Product version                | `0.4.0` | Shared across all apps         |
| HTTP API / MCP contract        | `v1`    | Bumps only on interface break  |
| Home / Nest / Project metadata | `1`     | Bumps only on schema migration |

Never change an API, protocol, or schema version just because the Nido product version changed, and never force schemas to track product releases.

Future Nido capabilities may introduce additional independently versioned contracts such as template schemas,
sync protocols, connector payloads, or index formats. Give them their own version domain only when a real
compatibility/migration boundary exists.

## Release Tooling

Use the repository version scripts:

```bash
bun run version:check
bun run version:bump <patch|minor|major>
```

Do not add heavy release frameworks (such as Changesets, semantic-release, or release-please) without an approved architecture decision. Prefer the simplest Bun-native scripts to keep app versions in sync.

A version bump does not imply git commits, tags, publishing, or GitHub releases; those require their own explicit workflow.

## Completion Checklist

When changing versions:

1. Confirm `apps/cli`, `apps/api`, `apps/mcp`, and `apps/web` all match the exact same version.
2. Ensure `packages/core` remains unversioned and workspace dependencies remain intact.
3. Verify no schema or protocol versions were bumped unintentionally.
4. Run `bun run version:check` to verify all apps are synchronized.
