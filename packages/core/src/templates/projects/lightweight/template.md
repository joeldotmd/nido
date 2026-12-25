---
schema: nido.template.v2
id: 01a06d19-ab59-7dbf-8ee4-41b57caa5863
name: Lightweight Project
type: project
subtype: lightweight
version: 2
status: builtin
target:
  kind: page
role: project

structure:
  - path: page.md
    kind: file
  - path: notes
    kind: directory
  - path: tasks.md
    kind: file

files:
  - path: page.md
    source: files/page.md
  - path: tasks.md
    source: files/tasks.md
---

# Lightweight Project

## Description

Minimalist project template designed for quick initiatives, personal experiments, or small tasks that do not need extensive folder hierarchies. Can be seamlessly upgraded to Structured or Advanced project templates later.

## Structure

```text
my-project/
├── page.md          # Canonical Nido Project page
├── notes/           # Running scratchpad and working notes
└── tasks.md         # Simple checklist of immediate action items
```

## Notes

- Low friction entry point for rapid idea incubation.
- Easily upgradeable to General or Software project templates as the initiative expands.
