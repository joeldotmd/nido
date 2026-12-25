---
schema: nido.template.v2
id: 01a06d19-ab58-7652-91cf-6f2b561fefc3
name: Work Nest
type: nest
subtype: work
version: 2
status: builtin
target:
  kind: container

requiredModules:
  - inbox
  - archive

defaultModules:
  - projects
  - areas
  - resources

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
  - path: projects
    kind: directory
  - path: areas
    kind: directory
  - path: resources
    kind: directory
  - path: journal
    kind: directory

files: []
---

# Work Nest

## Description

Standard template for a professional / work Nest workspace. It structures professional responsibilities, cross-functional projects, standard operating procedures, meeting records, and reusable reference libraries.

## Structure

```text
<work-nest>/
├── projects/        # Active initiatives, client deliverables, and professional tasks
├── areas/           # Ongoing professional responsibilities and departments
├── resources/       # Reusable documentation, tooling guides, and research
├── journal/         # Optional daily work log, meeting notes, and summaries
├── inbox/           # Mandatory intake point for raw inputs and incoming requests
├── archive/         # Mandatory resting place for completed or inactive projects
└── .nido/           # Mandatory Nido system namespace
    └── brain/       # Context indexes, embeddings, and agent state
```

## Notes

- `inbox/`, `archive/`, and `.nido/brain/` are mandatory system-managed structures and cannot be deselected.
- `projects/`, `areas/`, and `resources/` are enabled by default.
- `journal/` is an optional human-facing module that can be toggled during nest creation.
- Suggested Work Areas include: `operations`, `meetings`, `professional-development`, `admin`.
- Extensible for domain-specific profiles such as `developer`, `sales`, `manager`, `accounting`, and `medical-professional`.
