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
1. Refresh the term list so it knows every company in the tracker, including rows the script added from emails
   since the last `/apply`: read `Applications!B2:E` with the Google Sheets connector and pipe the company, posting
   link and role of each row to `node hooks/refresh-terms.js` (as in `SKILL.md`, "Keep the private-terms list
   current"). Never print the list. If the connector isn't available, tell the user before committing.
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
- Work on a branch and open a PR; merge or deploy (`clasp push`) only when the user says so for that PR.
- **Keep the docs current in the same PR.** Every PR that changes behavior, setup, files or rules updates the docs
  it affects: `README.md` (what it does, layout, security, privacy), `tracker/SETUP.md` (install and use),
  `tracker/DESIGN.md` (why), and this file (rules). Check each one against the change before opening the PR, and say
  in the PR description which docs changed, or "Docs: none needed" and why. For a branch the audit workflow turns
  into a PR, that line goes in the commit message body, since the PR description is made from it.
- Tests: `cd tracker && npm test` and `npm run eval` (wrong must stay 0); `node --test "hooks/test/*.test.js"`.
