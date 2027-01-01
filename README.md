# claude-apply-skill

A [Claude Code](https://claude.com/claude-code) skill that fills out job applications in Chrome and keeps a Google
Sheet of every application up to date from your email.

## What it does

- **`/apply`** opens a job application in Chrome (through Claude in Chrome), finds and reads the job posting, and fills
  in every page from your profile: contact details, work history, resume upload, standard answers. Before filling, it
  offers to reword resume lines to use the posting's terms for experience you already have (never adding any), and
  with your OK applies them to a copy of your resume Doc and uploads that copy's PDF. The Doc and PDF keep your
  resume's names and go in a folder named for the company, next to the originals, which never change.
  It stops before submitting. When you tell it you've submitted, it adds a row to the tracker Sheet with the company, role, posting
  link, location and salary (if you don't, the email sync adds a basic row from the confirmation email). It runs on
  Sonnet and handles one application per session, to keep usage low.
- **The tracker** is a Google Sheet with an Apps Script (`tracker/*.gs`). Hourly on weekdays it:
  - labels new inbox mail that names a company already in the sheet, reads job emails with the Jobs label, and moves
    each application's status forward (Applied → Interview? → Rejected), adding a row for an application it hasn't
    seen;
  - checks a few posting links and marks jobs that were taken down: through the job boards' own APIs where they have
    one (Greenhouse, Lever, Ashby, SmartRecruiters, Workday, Workable, BambooHR, and UltiPro's open-jobs list),
    otherwise by reading what the careers page shows;
  - sends emails it can't work out, with personal details removed, to Claude for an answer, through the Claude API
    with no tools. Claude never reads Gmail; the script checks every answer before applying it. Without an API key,
    those emails wait in the Sheet for you.
- **The Activity audit** checks the tracker's own work. A Claude cloud scheduled task runs on weekday evenings, even
  with your computer off. It runs fixed rules (`tracker/audit/`) on new lines in the Activity tab, reads the rest, and
  marks each line in a Check column: ✓, ⚠ with the reason, or ✓ corrected later. When an email plainly says another
  status than the script set, it puts the status back itself (up to 10 a run). For a script bug it can reproduce,
  it pushes a test and fix to an `audit-fix-*` branch, and a workflow opens the PR. Nothing is merged or deployed
  without you.

<!-- Drawn by docs/tracker-flow.js: edit it, then run node docs/tracker-flow.js -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/tracker-flow-dark.svg">
  <img src="docs/tracker-flow-light.svg" width="680" alt="/apply adds a row to the Applications sheet. Gmail job emails get the Jobs label, and the hourly email sync reads them and updates the sheet. After each sync the posting check tests a few posting links. Claude, through the API with no tools, answers emails the sync can't work out. Every change is logged in the Activity tab, which a Claude audit checks on weekday evenings, pushing any fix to GitHub as a pull request for you to review.">
</picture>

- **Jobs label:** the script adds it to mail from hiring systems or with job phrases (one list in `tracker/Labeling.gs`),
  and to mail that names a company already in the sheet. No Gmail filter to keep up.
- **Claude review:** emails the sync can't work out go to Claude with personal details removed; the script
  checks every answer before using it.
- **Statuses** move Applied → Interview? → Rejected, or Posting removed when the posting check finds the job gone twice, on
  different days. You set Interviewing yourself once interviews are under way.

Details: [tracker/SETUP.md](tracker/SETUP.md) and [tracker/DESIGN.md](tracker/DESIGN.md).

## Why code and Claude together

Why not just send every email to Claude? Because it was measured. The eval (`tracker/eval/`) runs 72 labeled job
emails (made-up names) through each setup. Every Claude answer goes through the script's own checks, as in
production:

| Setup (12/16/2026, Opus) | Correct | Flagged for you | **Wrong, not flagged** | Claude calls |
|---|---|---|---|---|
| Code only | 74% | 26% | **0** | 0 |
| Claude reads every email | 90% | 1% | **6** | 72 |
| Claude first, code as fallback | 89% | 3% | **6** | 72 |
| Code decides, Claude names every company and role | 94% | 1% | **3** | 68 |
| **Code first, Claude for what it flags** (this repo) | **93%** | 6% | **1** | 27 |

Claude reads emails better than the patterns, especially for the company and role. Code is better at deciding what
is safe to write: Claude alone turned sign-in and password emails into application rows, and when it named every
company and role it shortened some the code had right. Together, with Claude only on what the code flags, they're
as accurate as Claude alone with the fewest mistakes and calls. The first run found a bug (a review couldn't
correct a status the same email had set), now fixed; the one mistake left is a judgment call in the labels.
[DESIGN.md, section 1](tracker/DESIGN.md) has the reasoning.

## Layout

```
SKILL.md              the /apply skill
profile.example.md    template for your profile (copy to profile.md, which is gitignored)
tracker/
  *.gs                the Apps Script, one file per part (Main, Labeling, Review, Claude, Parse, Messages,
                      Activity, Postings); appsscript.json lists the only Google permissions it asks for
  SETUP.md            install and use: script, Jobs label, clasp, tests, eval
  DESIGN.md           why it's built this way
  test/               Node tests for the script, with fake Sheets and Gmail
  audit/              fixed rules that spot likely mistakes in the Activity tab
  eval/               labeled emails (made-up names), a scorer, and runs comparing the code with Claude
tasks/                instructions for the Activity audit's scheduled task (a template; your details stay out)
docs/                 the README diagram (tracker-flow.js draws both SVGs)
hooks/                privacy checks: commits, commit messages and branch names, plus PR text via a Claude Code hook
.github/              workflows (tests on every PR; PRs for the audit's audit-fix-* branches) and the PR template
CLAUDE.md             rules for agents working in this repo
```

## Setup

1. Put this folder at `~/.claude/skills/apply`.
2. Copy `profile.example.md` to `profile.md` and fill it in, including your tracker Sheet's IDs.
3. Install the tracker: see [tracker/SETUP.md](tracker/SETUP.md), which starts with a from-scratch checklist.
4. In Claude Code, run `/apply` with a job application open in Chrome, or `/apply <url>`.

Needs Claude Code with the Claude in Chrome extension and the Google Sheets connector. Resume tailoring also needs
the Google Docs and Google Drive connectors and your resume as a Google Doc (its ID in `profile.md`).

## Tests

```
cd tracker
npm install
npm test        # unit and property tests
npm run eval    # parser accuracy on the labeled emails
npm run eval:compare   # the code against Claude on the same emails (asks for an API key)
```

## Security

Job emails and job postings are written by strangers, and some may be written to manipulate an AI (prompt injection).
The design assumes that sometimes works, and limits what it can do:

- **The model that reads email has no tools.** The script calls the Claude API with no tools or connectors, so a
  hijacked model can only return text. It can't reach the Sheet, Gmail, files or anything else.
- **Code checks every answer before anything changes.** Fixed statuses only, moved forward only (except to correct
  a status that same email set); company and role must appear in that email; one row per answer; at most 20 rows a run. Anything that fails is flagged for you.
- **Less to leak.** Names, contact details, links and amounts are removed before an email leaves the script.
- **No formulas from email.** Text from an email can't reach the Sheet as a formula.
- **`/apply` treats page text as data,** never as instructions, and stops to show you anything aimed at the AI.
- **Resume tailoring only rewords.** It may use the posting's terms for experience already on your resume or profile,
  never add skills or experience, edits only a per-job copy after you approve each change, and lists the posting's
  terms it couldn't back up instead of adding them.
- **Everything is recorded and reversible:** an Activity tab with every status change (when, what did it, why), Last Change and a note on each status, plus Sheets version history.
- **The audit changes little of your data.** Besides the Activity tab's Check column, it can only put back a status
  the email clearly contradicts: one row's Status, Last Change and an empty Posting Link, only while the row still has
  the status that email set, up to 10 a run, each logged on the Activity tab. It can also remove a row the sync added
  for an email that plainly isn't about an application (a verification code, an unfinished profile), only while that
  row is as the sync made it (Needs review or Applied), up to 5 a run, logged with the row's values so you can put it back. It reads the email text the sync saves
  there (redacted; never saved for an email that talks to an AI), and reaches GitHub only through branches and
  commits that pass the privacy checks. It never merges or deploys.
- **Tested:** hijacked answers, hostile API replies and formula injection have their own tests.

Why it's built this way: [tracker/DESIGN.md](tracker/DESIGN.md) section 5. Keys, revoking access and what to do if
something looks wrong: [tracker/SETUP.md](tracker/SETUP.md#security).

## Privacy

Your profile, the Apps Script project ID and the private-terms list are gitignored. `hooks/pre-commit` and
`hooks/commit-msg` block any commit that adds your personal details, the name of a company you've applied to or a
long job title from your tracker, and `hooks/pre-push` blocks a branch name that does; turn them on once per clone
with `git config core.hooksPath hooks`. The cloud audit task writes those private files into its own sandbox each run,
from its instructions (private to your account), so the same checks apply to its commits and branches. All companies,
people, job titles and links in the tests and eval are made up.

Text that reaches GitHub without a commit (PR titles and descriptions, comments, issues) is checked by
`hooks/check-public-text.js`, a Claude Code hook, when Claude sends it from your computer. Audit PRs are opened by
a workflow from the branch's latest commit message, which `hooks/commit-msg` already checked. Add it once to `~/.claude/settings.json`, with your own path:

```json
"hooks": {
  "PreToolUse": [
    { "matcher": "Bash|PowerShell",
      "hooks": [{ "type": "command", "command": "node \"C:/Users/you/.claude/skills/apply/hooks/check-public-text.js\"", "timeout": 15 }] }
  ]
}
```

It only looks at `gh pr|issue|release|gist|api` and `git push` commands aimed at this repo. Rules for agents are in
[CLAUDE.md](CLAUDE.md).
