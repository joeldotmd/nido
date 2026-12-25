---
schema: nido.template.v2
id: 01a06d19-ab59-735c-b6a1-ec0b7eeb2d85
name: Roadmap Planning
type: planning
subtype: roadmap
version: 2
status: builtin
target:
  kind: container

structure:
  - path: items
    kind: directory
  - path: roadmap.md
    kind: file

files:
  - path: roadmap.md
    source: files/roadmap.md
---

# Roadmap Planning

## Description

Strategic planning tracker module mapping long-term initiatives and strategic milestones.

## Structure

```text
planning/
├── items/           # Initiative and milestone item records
└── roadmap.md       # High-level roadmap document
```

## Notes

- Focuses on high-level direction, horizon planning, and initiative sequencing.
