---
title: "PR titles follow Nido's commit subject conventions"
scope: "pull-request"
path: ["**/*"]
severity_min: "medium"
buckets: ["style-conventions"]
enabled: true
---

## Instructions

Check the pull request title. The title must follow the commit subject rules in `.agents/rules/commits-and-prs.md`:

- The format is Conventional Commits: `type(scope): subject`. The type is one commitlint accepts: `feat`, `fix`, `refactor`, `style`, `test`, `docs`, `ci`, `chore`, `build`, `perf` or `revert`.
- If there's a scope, it's one word naming the package, feature or area the diff is about: a package (`core`, `cli`, `api`, `mcp`, `web`, `daemon`, `agents`, `tooling`) or a feature that spans packages (`history`, `settings`, `search`, `catalog`). Flag a scope that lists several packages, or names something the diff doesn't touch. Repo-wide changes may leave it out.
- The subject leads with an active verb and names the exact thing that changed: a function, component, file, setting or message.
- Plain words only. Flag idioms, vague or formal phrasing, and lists of nouns without a verb.
- It describes the change itself. Flag review item IDs (like "T-14") and process notes (like "per review").
- It describes what the change does. Flag a title that mentions or compares with other products, except for technical facts such as file formats, libraries, or platforms. Naming a method or standard, such as PARA or Markdown, is fine.
- Aim for 72 characters or fewer.

If the title breaks one of these points, say which point, and suggest a rewrite that matches the diff.

## Examples

### Bad example

`refactor(web): keep UiIconSource in step with Core's icon source type`: an idiom ("in step with") instead of a clear action.

### Good example

`refactor(web): check that Web and Core icon types match`
