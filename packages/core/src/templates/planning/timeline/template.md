---
schema: nido.template.v2
id: 01a06d19-ab59-7e4c-a554-e3dc77beabee
name: Timeline Planning
type: planning
subtype: timeline
version: 2
status: builtin
target:
  kind: container

structure:
  - path: items
    kind: directory
  - path: timeline.md
    kind: file

files:
  - path: timeline.md
    source: files/timeline.md
---

# Timeline Planning

## Description

Time-sequenced tracker representing chronological phases, windows, and critical paths.

## Structure

```text
planning/
├── items/           # Sequenced phase items
└── timeline.md      # Chronological timeline table
```

## Notes

- Provides visibility into sequencing, durations, and dependencies across project phases.
