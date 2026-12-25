---
schema: nido.template.v2
id: 01a06d19-ab59-7746-83d5-5ec5220766c7
name: Todo Planning
type: planning
subtype: todo
version: 2
status: builtin
target:
  kind: container

structure:
  - path: items
    kind: directory
  - path: todo.md
    kind: file

files:
  - path: todo.md
    source: files/todo.md
---

# Todo Planning

## Description

Lightweight task tracker providing an actionable task list backed by durable item records.

## Structure

```text
planning/
├── items/           # Durable task objects
└── todo.md          # Consolidated todo checklist
```

## Notes

- Simple checklist-style workflow for rapid task tracking.
