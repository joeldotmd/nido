---
schema: nido.template.v2
id: 01a06d19-ab59-76ee-89f4-87eca6e76ead
name: Kanban Planning
type: planning
subtype: kanban
version: 2
status: builtin
target:
  kind: container

structure:
  - path: items
    kind: directory
  - path: kanban.md
    kind: file

files:
  - path: kanban.md
    source: files/kanban.md
---

# Kanban Planning

## Description

Focused workflow tracker module centered around a visual kanban board and individual task item files.

## Structure

```text
planning/
├── items/           # Durable task item files
└── kanban.md        # Kanban board view
```

## Notes

- Suitable for continuous flow task management without heavy milestone ceremonies.
