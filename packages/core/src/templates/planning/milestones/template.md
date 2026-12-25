---
schema: nido.template.v2
id: 01a06d19-ab59-76eb-a0d7-16592a72497a
name: Milestones Planning
type: planning
subtype: milestones
version: 2
status: builtin
target:
  kind: container

structure:
  - path: items
    kind: directory
  - path: milestones.md
    kind: file

files:
  - path: milestones.md
    source: files/milestones.md
---

# Milestones Planning

## Description

Goal-driven planning tracker organized around delivery milestones and key checkpoints.

## Structure

```text
planning/
├── items/           # Milestone item specifications
└── milestones.md    # Active and completed milestone register
```

## Notes

- Useful for deadline-driven initiatives and phased deliveries.
