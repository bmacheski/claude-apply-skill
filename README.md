# claude-apply-skill

A [Claude Code](https://claude.com/claude-code) skill that fills out job applications in Chrome and keeps a Google
Sheet of every application up to date from your email.

## What it does

- **`/apply`** opens a job application in Chrome (through Claude in Chrome), finds and reads the job posting, and fills
  in every page from your profile: contact details, work history, resume upload, standard answers. It stops before
  submitting. Once you've submitted, it adds a row to the tracker Sheet with the company, role, posting link, location
  and salary.
- **The tracker** is a Google Sheet with an Apps Script (`tracker/Code.gs`). Hourly on weekdays it:
  - reads new job emails in Gmail and moves each application's status forward (Applied → Interview? → Rejected);
  - checks a few posting links and marks jobs that were taken down (Greenhouse, Lever, Ashby, SmartRecruiters,
    Workday);
  - saves emails it can't work out, with personal details removed, for a scheduled Claude task to finish. Claude never
    reads Gmail; the script checks every answer before applying it.

## Layout

```
SKILL.md              the /apply skill
profile.example.md    template for your profile (copy to profile.md, which is gitignored)
tracker/
  Code.gs             the Apps Script
  SETUP.md            install and use: script, Gmail filter, clasp, tests, eval
  DESIGN.md           why it's built this way
  test/               Node tests for Code.gs, with fake Sheets and Gmail
  eval/               labeled emails (made-up names) and a scorer for the email parser
hooks/                pre-commit check that blocks private details
```

## Setup

1. Put this folder at `~/.claude/skills/apply`.
2. Copy `profile.example.md` to `profile.md` and fill it in, including your tracker Sheet's IDs.
3. Install the tracker: see [tracker/SETUP.md](tracker/SETUP.md).
4. In Claude Code, run `/apply` with a job application open in Chrome, or `/apply <url>`.

Needs Claude Code with the Claude in Chrome extension and the Google Sheets connector.

## Tests

```
cd tracker
npm install
npm test        # unit and property tests
npm run eval    # parser accuracy on the labeled emails
```

## Privacy

Your profile, the Apps Script project ID and the private-terms list are gitignored. `hooks/pre-commit` blocks any commit
that adds your personal details or the name of a company you've applied to; turn it on once per clone with
`git config core.hooksPath hooks`. All companies, people and links in the tests and eval are made up.
