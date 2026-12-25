---
schema: nido.template.v2
id: 01a06d19-ab58-76bf-a2b4-a71896ef04eb
name: Software Project
type: project
subtype: software
version: 2
status: builtin
target:
  kind: page
role: project
capabilities:
  - planning
  - repositories

structure:
  - path: page.md
    kind: file
  - path: product
    kind: directory
  - path: product/vision.md
    kind: file
  - path: product/architecture.md
    kind: file
  - path: product/decisions
    kind: directory
  - path: planning
    kind: directory
  - path: planning/roadmap.md
    kind: file
  - path: planning/kanban.md
    kind: file
  - path: planning/features
    kind: directory
  - path: research
    kind: directory
  - path: reference
    kind: directory
  - path: archive
    kind: directory
  - path: repos
    kind: directory

files:
  - path: page.md
    source: files/page.md
  - path: product/vision.md
    source: files/product/vision.md
  - path: product/architecture.md
    source: files/product/architecture.md
  - path: planning/roadmap.md
    source: files/planning/roadmap.md
  - path: planning/kanban.md
    source: files/planning/kanban.md
---

# Software Project

## Description

Template for software engineering and technical product development projects. Provides structured spaces for product requirements, system architecture, decision records (ADRs), execution planning, technical research, external code repository references, and project-specific reference materials.

## Structure

```text
my-project/
├── page.md                # Canonical Nido Project page
├── product/               # Product definition, vision, and architectural decisions
│   ├── vision.md          # Core purpose, target users, and success criteria
│   ├── architecture.md    # System architecture and technical topology
│   └── decisions/         # Architecture Decision Records (ADRs)
├── planning/              # Execution roadmap, kanban, and feature specs
│   ├── roadmap.md         # Release milestones and phase timeline
│   ├── kanban.md          # Task board and active work item status
│   └── features/          # Feature specifications and implementation plans
├── research/              # Spikes, technical evaluations, and benchmarks
├── reference/             # Diagrams, API specs, schemas, and notes
├── repos/                 # Local links/views to associated source repositories
└── archive/               # Superseded planning docs and historical notes
```

## Notes

- `repos/` provides a project-local view or symbolic links for associated git repositories; source repositories do not need to be physically located within the Nest.
- Materialized planning files (`roadmap.md`, `kanban.md`) synchronize with structured planning item objects.
