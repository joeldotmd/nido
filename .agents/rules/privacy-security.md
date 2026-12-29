# Privacy and Security

## Purpose

Nido is a user-owned context system. Collect less, expose less, and never treat access to one surface as
permission to expose all user context.

## Sensitive Data

Treat as private/sensitive unless the user explicitly makes it public:

- Nido Home/Nest/Project content
- captured conversations
- private Markdown/files
- connector data
- email/calendar/account content
- API tokens and OAuth credentials
- pairing/session credentials
- encryption keys
- audit records containing user context
- embeddings/search indexes that can reveal source content
- repository content when the repo is private
- machine/user paths when unnecessary to expose

An object ID is not always secret, but do not expose internal identifiers without a reason.

## Keep the User's Details Out of the Repository

The repository holds no details about the user you're working with. This covers code, tests, fixtures, sample data, stories, comments, docs, agent rules, commit messages and PR text.

- Don't write the user's name, username, email or any other personal detail.
- Don't use paths from the user's own machines, such as their real Home, Nests or folders. Use made-up paths, such as `/home/user/nido`.
- Don't point to the user's own notes or planning: no paths to them, no decision numbers from them, no links to them. When a rule depends on a decision, state the rule itself.
- Use made-up names in tests and sample data, such as `sample` or `sample-nest`.
- Don't credit wording to anyone. When wording is deliberate, say "deliberate wording".

The repository's own address and package addresses are fine, such as a link to this repository's pull requests or a dependency's download URL.

## Secrets

Never commit, log, echo into diagnostics/docs, or return to a caller that lacks explicit read authority:

- API keys
- tokens
- passwords
- refresh tokens
- private keys
- connector secrets
- encryption keys
- raw authorization headers

Report secret **presence/state**, not value.

### Owner-local filesystem reads

An explicit local-owner filesystem read is different from exporting or logging a secret. When the user opens
their own file through an owner-local Nido filesystem surface, return the requested file contents faithfully,
including files such as .env.

This does not grant ambient secret access to other users, devices, agents, connectors, logs, or remote/shared
surfaces. Those callers must be scoped by the applicable permission/sharing model before content is read or
returned.

## Least Exposure

Return only the fields/content the caller needs.

Retrieval and context bundles must respect permission scope before ranking/summarizing content.

Do not retrieve broad private context and merely hide it after generation.

A version history can hold files that other system accounts can't open in the Nest. Keep `nests/` and `home/` in `.nido/versioning/` closed to them (`0700`) unless the person lets them read saved versions. Never let another account write anywhere in a history, because Git runs programs named in its `config`. Pass the mode when creating a file or folder there: an inherited access list can give others write access until a later `chmod`.

## Input Validation

Validate all external/untrusted boundaries:

- HTTP/MCP/CLI input
- connector/provider responses
- imported Markdown/frontmatter
- filesystem metadata
- sync manifests
- persisted JSON/schema versions
- URLs
- archive/import payloads

TypeScript is not runtime validation.

## Logs and Evidence

Debugging/verification output must not become a data-exfiltration path.

Prefer:

- opaque correlation ID
- safe object ID
- counts
- status/outcome
- redacted path when full path is unnecessary

Do not dump full user files/provider payloads by default.

## External Providers

A connector/provider gets only the minimum data/capability needed for its function.

Do not send user content to a cloud model/provider merely because an integration exists.

Provider-specific data-sharing behavior must be explicit.

## Local/Remote Boundaries

Local execution does not automatically make an operation safe.

Remote execution does not automatically make it disallowed.

What matters is:

- data scope
- user authorization
- provider contract
- permission
- encryption/transport security
- auditability

## Fail Closed

When Nido cannot verify a security-sensitive permission, identity, destructive scope, or secret boundary, deny/defer.

Do not copy fail-open behavior from caches or presentation into security controls.

## Dependencies

Review security-sensitive dependencies proportionally for maintenance, install scripts, privileges,
client/server exposure, and transitive risk.

## Principle

Private by default, scoped by capability, and explicit about every boundary where user context leaves its owner.
