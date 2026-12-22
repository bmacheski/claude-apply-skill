# Working in this repo

This repo is **public** on GitHub (claude-apply-skill). The user's job search must never show up in it:
not in code, tests, commit messages, PR titles or descriptions, comments, issues or branch names.

## Never publish
- The user's name, email, phone, address or profile links (see `profile.md`).
- Any company the user applied to, the names their job links use, or a job title from the tracker. That includes
  well-known companies mentioned for technical reasons: write "a CDN's bot-check script", not the vendor's name.
- Recruiters' names or distinctive sentences from real emails. Real emails become tests only with every name,
  title and sentence changed.
- `profile.md`, `private-terms.txt`, `tracker/.clasp.json`, the Sheet ID or the script ID.

Tests, eval cases and examples use made-up companies and people (Harborline, Fenwick Analytics, Quillmark...).

## Before committing
1. Refresh the term list so it knows every company in the tracker, including rows `/apply` and the script added
   since the last commit: read `Applications!B2:E` with the Google Sheets connector and pipe
   `[[company, posting link, role], ...]` for every row to `node hooks/refresh-terms.js` (it rewrites the whole
   tracker block, so give it all rows; it prints only a count). Never print the list. If the connector isn't available, tell the user before committing.
2. Make sure the checks are on: `git config core.hooksPath` must print `hooks`. If it doesn't, run
   `git config core.hooksPath hooks`.

## When a check blocks you
The git hooks (`hooks/pre-commit`, `hooks/commit-msg`, `hooks/pre-push` for branch names) and the Claude Code hook (`hooks/check-public-text.js`,
for `gh` commands and `git push`) stop anything that matches a private term.
- **Reword it.** Use a made-up name or general wording. This is almost always the answer.
- **Never** use `git commit --no-verify` or any other way around the checks.
- **Never** add `!term` to `private-terms.txt` or use `PRIVATE_OK="term"` on your own. Both are the user's call:
  show them the flagged lines and ask. `PRIVATE_OK` lets one term through one command; `!term` lets it through
  forever, so it's only for ordinary words that happen to be company names.

## Other rules
- Work on a branch and open a PR; merge only when the user says so for that PR.
- **Deploy right after the merge.** When a merged PR changed what the live script runs (`tracker/*.gs` or
  `tracker/appsscript.json`), deploy it straight away without asking again: from an up-to-date, clean `main`, run
  `clasp push --force` in `tracker`, then `clasp pull` into a temporary folder and check it matches. Never deploy an
  unmerged branch. The cloud audit still never merges or deploys: after merging one of its PRs, deploy from here.
- **Keep the docs current in the same PR.** Every PR that changes behavior, setup, files or rules updates the docs
  it affects: `README.md` (what it does, layout, security, privacy), `tracker/SETUP.md` (install and use),
  `tracker/DESIGN.md` (why), and this file (rules). Check each one against the change before opening the PR, and say
  in the PR description which docs changed, or "Docs: none needed" and why. For a branch the audit workflow turns
  into a PR, that line goes in the commit message body, since the PR description is made from it.
- Tests: `cd tracker && npm test` and `npm run eval` (wrong must stay 0); `node --test "hooks/test/*.test.js"`.
- **Claude eval when the Claude path changes.** `npm run eval` scores the code alone and counts a flagged email as
  safe, but in production flagged emails go to Claude. So a PR that changes the Claude prompt or schema
  (`CLAUDE_SYSTEM`, `CLAUDE_SCHEMA`, `askClaude`), the checks on its answers (`applyReview`, `applyAnswer`),
  the redaction or trimming of what's sent, which emails are saved for review, the default model, or adds eval cases,
  also runs `npm run eval:compare` **once**, when the change is final (not after every edit), and puts its result
  lines in the PR. By default it runs only the production row (code first, Claude review) on Haiku; that row must not
  get more wrong than on `main`. It costs the user's API credits: run `--all` or another model (`--model=`) only when
  the user asks for it, and never a second time on the same PR unless they ask. It needs the user's API key: start it in a
  terminal tab for them to paste the key into, never type a key yourself. Where that isn't possible (the cloud audit
  has no key), say so in the PR so the user runs it before merging. Never add an Anthropic key to GitHub Actions.
