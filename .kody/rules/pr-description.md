---
title: "PR descriptions follow the PR template, in plain words"
scope: "pull-request"
path: ["**/*"]
severity_min: "low"
buckets: ["style-conventions"]
enabled: true
---

## Instructions

Review the description against `.github/pull_request_template.md`, `.agents/rules/commits-and-prs.md` and `.agents/rules/writing-style.md`. Ignore the template's HTML comments (`<!-- ... -->`) when reading the author's answers.

Flag each missing or empty section and any answer that says only "None". If a section doesn't apply, check that the author gives a specific, truthful reason in one short sentence.

Read Problem and Solution as if you hadn't seen the code. Each section should make sense in one or two natural sentences. Does Problem explain what someone runs into? Does Solution say what they'll see or be able to do now? For a change users won't see, check that the two sections explain what could go wrong and how the change addresses it.

Verify each claim that a check ran or passed, including claims about CI. Flag unsupported claims, missing results, omitted failures and important gaps the author hasn't mentioned.

For speed or resource savings, check the benchmark table against “Show the improvement” in `.agents/rules/commits-and-prs.md`. Flag missing comparisons, measurement details or uncertainty.

Try to follow the review steps using only the repository. Flag personal names, private notes, paths outside the repository, internal plan labels and comparisons with other products.

Links may point only to related GitHub issues, PRs, commits or public docs. Check that the author linked any public docs they relied on. Accept "No related links." only if none of these apply.

For visible changes in the Web app, including wording changes, look for before and after screenshots in both light and dark mode. If command-line output changed, check that the author pasted the output in the Screenshots section. If neither applies, look for one short sentence explaining why there's no visible change.

If "I reviewed every change myself" is unchecked, remind the author to review every change and then check the box.

Use "Before you finish writing" in `writing-style.md` to judge the wording. Look for introductions that delay the point, vague or exaggerated claims, sales language, endings that repeat the point and lists that would read better as a sentence. When the wording gets in the way, quote the sentence and suggest a plainer version.

## Examples

### Bad example

**Problem**

This PR aims to facilitate seamless error handling across the chat pipeline.

**Solution**

Refactors `startTurn` and `ChatView` to surface errors.

**Verification**

All tests pass.

The author ran no tests, and neither Problem nor Solution tells the reader what happens when a reply fails.

### Good example

**Problem**

If a reply doesn't start, you would only see the message you sent, without any explanation of what's going on.

**Solution**

Chats will now display the reason or error below the message from the user.

**Verification**

I sent a message, then disconnected the agent before it could reply. The connection error appeared below my message.
