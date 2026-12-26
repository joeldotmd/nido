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
- Start with an imperative verb. Write a headline that names one main result for the person or caller. Leave other results and implementation details for the description. Name a function, type, or file only when the change is about it.
- Read it aloud. Use everyday words. Avoid idioms and vague nouns. Drop articles wherever the title reads naturally without them. Avoid possessives and apostrophes.
- Cut trailing explanations. Keep a condition if dropping it would change the meaning.
- Use the same words for similar changes. Follow “Interface Text” in `.agents/rules/writing-style.md` for capitalization and menu names.
- Count the whole line, including the prefix. Stay within 72 characters, usually under 60.
- Flag review IDs and process notes. Flag mentions of or comparisons with other products, except for technical facts such as file formats, libraries, or platforms. Naming a method or standard, such as PARA or Markdown, is fine.

If the title breaks a rule, explain which one and suggest a title that matches the diff.

| Avoid                                                                   | Prefer                                                                |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `feat(web): add callouts and remove them without losing the text`       | `feat(web): add callouts to block menu`                               |
| `feat(chats): show what the agent is doing and for how long`            | `feat(chats): show agent steps and duration`                          |
| `fix(core): keep a paragraph above a list when adding a new first item` | `fix(core): keep paragraphs above lists when adding a new first item` |
| `feat(core): read a page's fields and a Collection's fields and views`  | `feat(core): read page fields and Collection fields and views`        |
