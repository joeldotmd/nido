---
schema: nido.template.v2
id: 01a06d19-ab59-7e04-883c-63d7b2d155f0
name: Agenda Planning
type: planning
subtype: agenda
version: 2
status: builtin
target:
  kind: container

structure:
  - path: items
    kind: directory
  - path: agenda.md
    kind: file

files:
  - path: agenda.md
    source: files/agenda.md
---

# Agenda Planning

## Description

Meeting, sync, and cadence planning tracker for organizing upcoming discussions, reviews, and decisions.

## Structure

```text
planning/
├── items/           # Agenda item files and topic proposals
└── agenda.md        # Active meeting agenda and sync schedule
```

## Notes

- Keeps track of recurring or scheduled syncs, attendee action items, and discussion outcomes.
