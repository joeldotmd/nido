---
schema: nido.template.v2
id: 01a06d19-ab59-77cc-8483-d74019a33ba5
name: General Project
type: project
subtype: general
version: 2
status: builtin
target:
  kind: page
role: project

structure:
  - path: page.md
    kind: file
  - path: planning
    kind: directory
  - path: planning/kanban.md
    kind: file
  - path: planning/tasks.md
    kind: file
  - path: planning/timeline.md
    kind: file
  - path: notes
    kind: directory
  - path: research
    kind: directory
  - path: reference
    kind: directory
  - path: archive
    kind: directory

files:
  - path: page.md
    source: files/page.md
  - path: planning/kanban.md
    source: files/planning/kanban.md
  - path: planning/tasks.md
    source: files/planning/tasks.md
  - path: planning/timeline.md
    source: files/planning/timeline.md
---

# General Project

## Description

Balanced, flexible template suitable for non-software initiatives, operational endeavors, events, creative projects, or general goal-oriented deliverables.

## Structure

```text
my-project/
├── page.md          # Canonical Nido Project page
├── planning/        # Action plans, timelines, and checklists
│   ├── kanban.md    # Visual workflow board
│   ├── tasks.md     # Action item checklist
│   └── timeline.md  # Chronological phase sequence
├── notes/           # Meeting notes, discussions, and running logs
├── research/        # Background findings, market studies, and explorations
├── reference/       # Guides, templates, vendor info, and contracts
└── archive/         # Completed artifacts and obsolete materials
```

## Notes

- Excludes project-local `resources/` by design; the Nest-wide `resources/` directory is the primary reusable knowledge repository.
- Can be upgraded to more specialized or structured layouts as project complexity grows.
