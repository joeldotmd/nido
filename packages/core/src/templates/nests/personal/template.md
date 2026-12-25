---
schema: nido.template.v2
id: 01a06d19-ab57-7740-824c-bcab159c24ff
name: Personal Nest
type: nest
subtype: personal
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

# Personal Nest

## Description

Standard template for a personal Nest knowledge workspace. It provides the core PARA-inspired modular hierarchy (Projects, Areas, Resources, and Archive) along with mandatory system directories and an optional Journal module for daily reflections, logs, and personal tracking.

## Structure

```text
<personal-nest>/
├── projects/        # Active projects with concrete outcomes
├── areas/           # Long-term spheres of responsibility and interest
├── resources/       # Reusable topic libraries, references, and materials
├── journal/         # Optional daily/weekly journal logs
├── inbox/           # Mandatory intake point for unorganized items
├── archive/         # Mandatory resting place for inactive items
└── .nido/           # Mandatory Nido system namespace
    └── brain/       # Context indexes, embeddings, and agent state
```

## Notes

- `inbox/`, `archive/`, and `.nido/brain/` are mandatory system-managed structures and cannot be deselected.
- `projects/`, `areas/`, and `resources/` are enabled by default.
- `journal/` is an optional human-facing module that can be toggled during nest creation.
- Suggested Personal Areas include: `home`, `career`, `learning`, `finances`, `health`, `fitness`, `health-and-fitness`.
- Suggested Resource topics include: `gardening`, `calisthenics`, `bodybuilding`, `cooking-recipes`, `developer-documentation`, `career-opportunities`.
