---
schema: nido.template.v2
id: 01a06d19-ab59-7bc5-817e-b613c0bb11b8
name: Standard Planning
type: planning
subtype: standard
version: 2
status: builtin
target:
  kind: container

structure:
  - path: items
    kind: directory
  - path: roadmap.md
    kind: file
  - path: kanban.md
    kind: file
  - path: milestones.md
    kind: file
  - path: timeline.md
    kind: file
  - path: agenda.md
    kind: file

files:
  - path: roadmap.md
    source: files/roadmap.md
  - path: kanban.md
    source: files/kanban.md
  - path: milestones.md
    source: files/milestones.md
  - path: timeline.md
    source: files/timeline.md
  - path: agenda.md
    source: files/agenda.md
---

# Standard Planning

## Description

Comprehensive planning tracker module implementing the full agreed Nido planning layout. Provides durable frontmatter-backed planning items under `items/` synchronized bidirectionally with materialized markdown views (`roadmap.md`, `kanban.md`, `milestones.md`, `timeline.md`, and `agenda.md`).

## Structure

```text
planning/
├── items/           # Durable planning item objects (tasks, features, initiatives)
├── roadmap.md       # High-level initiative and milestone progression
├── kanban.md        # Visual task workflow board (Backlog -> Ready -> Doing -> Done)
├── milestones.md    # Target delivery checkpoints and acceptance criteria
├── timeline.md      # Chronological phase schedule and temporal sequencing
└── agenda.md        # Near-term priorities, upcoming reviews, and sync schedules
```

## Notes

- `items/` stores canonical Markdown files with YAML frontmatter containing unique item IDs, types, statuses, and links.
- The materialized views (`roadmap.md`, `kanban.md`, etc.) are real files on disk that reflect active state.
