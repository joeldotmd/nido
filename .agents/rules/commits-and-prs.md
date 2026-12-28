# Commits and Pull Requests

## Purpose

Own commit messages, PR titles, and PR descriptions.

`change-discipline.md` decides how to split a change into commits. `git-safety.md` covers staging, pushing, and rewriting history.

## Commit Messages

Use Conventional Commits, `type(scope): subject`. Commitlint enforces the format.

- `feat`: a new user or agent capability
- `fix`: a bug fix
- `refactor`: a code change that neither fixes a bug nor adds a feature
- `style`: visual styling, design tokens, or formatting, with no behavior change
- `test`: adding or correcting tests
- `docs`: documentation or rule updates
- `ci`: CI workflows and gates
- `chore`: tooling, build, or dependency maintenance

Commitlint also accepts `build`, `perf`, and `revert`. Use them when they fit better than the list above.

Add one scope that best names the feature or area the change is about. It can be a package (`core`, `cli`, `api`, `mcp`, `web`, `daemon`, `agents`, `tooling`) or a feature that spans packages (`history`, `settings`, `search`, `catalog`). Don't list packages in the scope just because a change spans them. Repo-wide commits may leave it out. The scope helps readers find related work; it doesn't decide package ownership, release versions, or changelog entries.

**Plan commit subjects early.** Draft subjects before implementation, following the commit split in `change-discipline.md` ("Planning Commits and PRs"). Name the behavior each commit delivers, not just the package it changes.

Before committing, check that the subject matches the actual diff. Change the grouping or subject if the implementation changed.

| Avoid: subjects that name layers    | Prefer: a subject that names the behavior      |
| ----------------------------------- | ---------------------------------------------- |
| `feat(core): add version restore`   |                                                |
| `feat(api): expose version restore` | `feat(history): restore earlier page versions` |
| `feat(web): add restore button`     |                                                |

`change-discipline.md` says when a split like this is still right.

### Commit subjects and PR titles

Write one line. Commits have no body or footers. Leave out review IDs and process notes.

- Start with an imperative verb. Write a headline that names one main result for the person or caller. Leave other results and implementation details for the description. Name a function, type, or file only when the change is about it.
- Read it aloud. Use everyday words. Avoid idioms and vague nouns. Drop articles wherever the title reads naturally without them. Avoid possessives and apostrophes.
- Cut trailing explanations. Keep a condition if dropping it would change the meaning.
- Use the same words for similar changes. Follow “Interface Text” in `.agents/rules/writing-style.md` for capitalization and menu names.
- Count the whole line, including the prefix. Stay within 72 characters, usually under 60.

| Avoid                                                                   | Prefer                                                                |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `feat(web): add callouts and remove them without losing the text`       | `feat(web): add callouts to block menu`                               |
| `feat(chats): show what the agent is doing and for how long`            | `feat(chats): show agent steps and duration`                          |
| `fix(core): keep a paragraph above a list when adding a new first item` | `fix(core): keep paragraphs above lists when adding a new first item` |
| `feat(core): read a page's fields and a Collection's fields and views`  | `feat(core): read page fields and Collection fields and views`        |

## Pull Requests

**Open the PR as a draft; the human takes it from there.** Once the local checks pass, push the branch and open the PR as a draft. The human reviews the description and the change, marks it ready, and merges it. Don't mark a draft ready or merge it. Resolve an automated reviewer's thread yourself once it confirms, as "Replying to automated reviewers" says; leave a human reviewer's threads to them.

**Plan PRs before coding**, as "Planning Commits and PRs" in `change-discipline.md` says. Before opening one, compare its final diff with the plan, and write the description from the actual diff and checks. Don't present planned work as finished.

1. Run the local checks in `verification.md` ("Local and GitHub Verification") in the branch's worktree, and report their real results. The full `bun run ci` runs on GitHub once the PR is open.
2. Write a description a teammate can read in a minute. Check your claims against the diff, the commits, the commands you ran and the conversation. Follow the Problem and Solution example in `writing-style.md`. Explain each point once. Leave out file lists, function names and commit-by-commit summaries. Include any risks, limits or decisions the reviewer needs to consider.
3. Remove the template's `<!-- -->` hints and open the PR as a draft: `gh pr create --draft --title "<title>" --body-file -`. In bash, pass the description with a quoted heredoc (`<<'EOF'`) so backticks and `$` stay as written. Pass PR and comment text to `gh` the same way, or from a file in the worktree's `.scratch/`. Never create a file anywhere else just to pass it to `gh` (`change-discipline.md`, "Temporary Work"). Leave "I reviewed every change myself" unticked: that box is for the human.
4. Give the human the PR's link. In the same message, ask only what you can't tell from the diff, the commits, the commands and the conversation: why the change matters, what was deliberately left out, risks and follow-ups, and manual checks they did. Skip what's already answered. Update the description with their answers.
5. Tell the human how to review it:
   - Go through **Files changed**. Comment on any line you want changed, or say it in the chat.
   - Check the commits too: for example, a message that breaks the commit rules, or a commit that does two things.
   - If anything needs fixing, the agent fixes it, pushes, and you look again. Rewording or splitting commits rewrites history and needs a force-push, so the agent asks first (see `git-safety.md`).
   - Once you're happy with the changes and all CI jobs that ran have passed, tick "I reviewed every change myself". For visible changes in the Web app, add before and after screenshots in both light and dark mode. For changes to command-line output, paste the output in the Screenshots section. Then mark the PR ready for review and merge it (`verification.md`, "Local and GitHub Verification").
6. When a review arrives, go through its comments with the human. Fix only the ones the human agrees with, and reply on GitHub to the rest, saying why not. When replying to an automated reviewer, follow "Replying to automated reviewers" below.

**PR standards**

- **Title**: the same format and wording rules as a commit subject (`type(scope): subject`).
- **Description**: fill in `.github/pull_request_template.md`. The template says what goes in each section.
- **Voice**: write the title and description in the tone, style, and guidelines described in `writing-style.md`. Casual and direct, like you're explaining the change to a teammate: plain words, short sentences, and active verbs. Use exact technical names in descriptions. No filler intros, marketing words, or formal phrasing.
- **Write for someone who only has the repository**: reviewers and review tools see the code, the commits and the PR, nothing else. Leave out internal plan names (milestones, run labels, review-finding IDs), private notes and paths outside the repository, names of unmerged branches, and roadmap items. Describe the change in terms of the code.
- **Describe each feature by what it does**: Don't mention or compare with other products, except in cited sources and technical facts such as file formats, libraries, or platforms. Naming a method or standard, such as PARA or Markdown, is fine. The same rule covers commit subjects and code comments.
  - Avoid: "Show headings in a side panel, like most editors." Prefer: "Show headings in a side panel, so you can jump around a long page."
- **Report what you verified**. Group related checks and give the results you saw, including failures. Mention any important gaps. Never claim a check ran or passed without evidence, even in CI.
- **Show the improvement**. If the change saves time or resources, put a table after Solution showing before and after measurements, units, and the change per row. Describe the workload, machine, load, run count, how you summarized the results, and any uncertainty.
- **Test steps work from the repository alone**: write the steps out; don't point to private checklists.
- **Notes hold only what a reviewer or user needs**: real risks, and gaps they'll notice, such as a placeholder. Internal follow-ups stay out.
- **Link only to related GitHub issues, PRs, commits or public docs.** Include any public docs you relied on. Use "No related links." only if none of these apply.
- **Replying to automated reviewers**: when you reply to an automated reviewer or review bot (such as Kody), point to the current code by file path and line numbers, say what changed there, and ask it outright to read those lines ("Please read `apps/api/src/catalog-routes.ts` lines 40–60 and check"). Don't point only to a commit SHA: these reviewers often can't open a commit. Kody reads files through a sandbox that doesn't always start, so if it says it couldn't see the code, paste the relevant lines into the reply as a code block. Don't write `@file:` markers in comments: Kody only reads them in its rules and settings, and GitHub turns `@file` into a mention of a real user. Kody answers in its own review threads without being mentioned. Once the reviewer explicitly says a thread can be resolved and the fix is legitimate, resolve the thread yourself (GraphQL `resolveReviewThread`); you don't need the human's OK. This doesn't apply to human reviewers.
  - **Kody answers only inline review comments.** Never ask it anything in a top-level PR comment.
  - **Kody Rules findings** are posted as top-level PR comments. Reply to each one, quoting the changed code. Then post an inline review comment on the changed lines that starts with `@kody`, links the finding and your reply, quotes the code, and asks whether it resolves the finding. Keep tagging `@kody` on that inline thread until it answers.
  - Treat a finding as closed only when Kody says so explicitly.
- **Keep PRs focused**: `change-discipline.md` covers how to split work into PRs and commits.
- **Merge curated feature branches with a merge commit**: their commits stay as written. Don't squash them.

## Principle

Write history a reader can scan: one clear line per commit, and PRs that say what changed and how to check it.
