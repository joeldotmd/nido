# Agent Permissions and Capability Grants

## Purpose

Agents get explicit capabilities, not ambient access to the entire Nido Home.

## Capability Model

Agent access should be expressible in terms of:

```text
principal/connection
resource scope
allowed actions
constraints
expiry/revocation when applicable
```

Examples of resource scope may include:

- specific Nest
- specific Project
- repository reference
- retrieval-only context
- capture permission
- mutation capability

## Least Privilege

Grant the minimum capability needed for the workflow.

Read access does not imply write access.

Write access does not imply delete/export/permission-management access.

## Human and Agent Parity

Agents should be able to perform supported user workflows through the same domain capability when
authorized.

Parity does not mean agents automatically receive the same permissions as a local human owner.

## Confirmation

A capability may still require explicit human confirmation for consequential actions.

Do not encode confirmation only in skill prose; Core/service policy must enforce it.

## Connection Boundaries

An external assistant/connector must not gain broader access because another connection has it.

Permissions belong to the specific principal/connection or explicitly shared authority model.

## Revocation

Permission revocation should take effect at the authoritative boundary.

Long-running/background actions should not retain indefinite authority from a stale session when the
operation can safely re-check.

## Audit

Permission grants, revocations, denials, and consequential agent actions should be attributable.

See `audit-recovery.md`.

## Principle

Every agent action should be explainable as: this principal had this capability over this scope at this time.
