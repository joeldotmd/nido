---
schema: nido.template.v2
id: 01a06d19-ab59-7e4e-9e10-63b4241fc5e5
name: Research Project
type: project
subtype: research
version: 2
status: builtin
target:
  kind: page
role: project

structure:
  - path: page.md
    kind: file
  - path: questions
    kind: directory
  - path: sources
    kind: directory
  - path: notes
    kind: directory
  - path: findings
    kind: directory
  - path: decisions
    kind: directory
  - path: archive
    kind: directory

files:
  - path: page.md
    source: files/page.md
---

# Research Project

## Description

Investigation-oriented project template tailored for academic, scientific, market, or architectural research. Organizes the entire research lifecycle from framing hypothesis questions to collecting sources, taking raw notes, synthesizing findings, and recording definitive decisions.

## Structure

```text
my-research/
├── page.md          # Canonical Nido Project page
├── questions/       # Core questions, hypotheses, and problem statements
├── sources/         # Papers, articles, interview transcripts, and data links
├── notes/           # Literature reviews, reading summaries, and observation notes
├── findings/        # Synthesized findings, analysis, and data reports
├── decisions/       # Conclusions, recommendations, and resulting decisions
└── archive/         # Superseded drafts and preliminary notes
```

## Notes

- Emphasizes evidentiary traceability from raw sources through synthesis to decisions.
- Synthesized conclusions and reference summaries can be promoted to Nest-level `resources/` upon completion.
