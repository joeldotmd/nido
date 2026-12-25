---
schema: nido.template.v2
id: 01a06d19-ab58-7e54-a877-10efa3f8a410
name: Personal + Work Nest (Shared Layout)
type: nest
subtype: personal-work-shared
version: 2
status: builtin
target:
  kind: container

requiredModules:
  - inbox
  - archive

defaultModules:
  - projects
  - areas
  - resources

optionalModules:
  - journal

structure:
  - path: inbox
    kind: directory
  - path: archive
    kind: directory
  - path: .nido
    kind: directory
  - path: .nido/brain
    kind: directory
  - path: projects
    kind: directory
  - path: areas
    kind: directory
  - path: resources
    kind: directory
  - path: journal
    kind: directory

files: []
---

# Personal + Work Nest (Shared Layout)

## Description

Unified template housing both personal and work domains within a single shared modular structure. Personal and work entities coexist in unified root folders (`projects/`, `areas/`, `resources/`) and are differentiated using metadata, tags, naming, and associations.

## Structure

```text
<nest>/
├── projects/        # Unified project registry across personal and work scopes
├── areas/           # Personal life areas alongside work functions
├── resources/       # Shared knowledge base and reference materials
├── journal/         # Optional consolidated personal and professional journal
├── inbox/           # Unified intake queue
├── archive/         # Unified archive
└── .nido/           # Mandatory system namespace
    └── brain/       # Unified context indexes and agent state
```

## Notes

- Provides seamless cross-pollination between work and personal notes with minimal navigation friction.
- Differentiates domain ownership via metadata tags (e.g., `domain: personal` vs `domain: work`).
- Mandatory modules: `inbox/`, `archive/`, and `.nido/brain/`.
- Optional module: `journal/`.
