---
schema: nido.template.v2
id: 01a06d19-ab58-786d-bd85-8ef00580d2ee
name: Personal + Work Nest (Grouped Layout)
type: nest
subtype: personal-work-grouped
version: 2
status: builtin
target:
  kind: container

requiredModules:
  - inbox
  - archive

defaultModules:
  - personal
  - work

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
  - path: personal
    kind: directory
  - path: personal/projects
    kind: directory
  - path: personal/areas
    kind: directory
  - path: personal/resources
    kind: directory
  - path: personal/archive
    kind: directory
  - path: work
    kind: directory
  - path: work/projects
    kind: directory
  - path: work/areas
    kind: directory
  - path: work/resources
    kind: directory
  - path: work/archive
    kind: directory
  - path: journal
    kind: directory

files: []
---

# Personal + Work Nest (Grouped Layout)

## Description

Dual-branch template partitioning personal and work contexts into distinct top-level directories (`personal/` and `work/`). Each branch maintains its own dedicated projects, areas, resources, and archive collections while sharing top-level system intake and context indexes.

## Structure

```text
<nest>/
├── personal/        # Dedicated personal branch
│   ├── projects/
│   ├── areas/
│   ├── resources/
│   └── archive/
├── work/            # Dedicated work branch
│   ├── projects/
│   ├── areas/
│   ├── resources/
│   └── archive/
├── journal/         # Optional top-level journal
├── inbox/           # Unified mandatory intake queue
├── archive/         # Unified top-level fallback archive
└── .nido/           # Mandatory system namespace
    └── brain/       # Central context indexes and agent state
```

## Notes

- Ideal for users who require strict physical separation between employer/client data and personal life.
- Both branches maintain independent lifecycle management for projects and archives.
- System namespace `.nido/brain/` and `inbox/` remain at the nest root for unified agent access.
