# claude-apply-skill

A [Claude Code](https://claude.com/claude-code) skill that fills out job applications in Chrome and keeps a Google
Sheet of every application up to date from your email.

## What it does

- **`/apply`** opens a job application in Chrome (through Claude in Chrome), finds and reads the job posting, and fills
  in every page from your profile: contact details, work history, resume upload, standard answers. It stops before
  submitting. Once you've submitted, it adds a row to the tracker Sheet with the company, role, posting link, location
  and salary.
- **The tracker** is a Google Sheet with an Apps Script (`tracker/Code.gs`). Hourly on weekdays it:
  - labels new inbox mail that names a company already in the sheet, reads job emails with the Jobs label, and moves
    each application's status forward (Applied → Interviewing → Rejected), adding a row for an application it hasn't
    seen;
  - checks a few posting links and marks jobs that were taken down: through the job boards' own APIs where they have
    one (Greenhouse, Lever, Ashby, SmartRecruiters, Workday), otherwise by reading what the careers page shows;
  - sends emails it can't work out, with personal details removed, to Claude for an answer: through the Claude API with
    no tools (when an API key is set), or a scheduled Claude task otherwise. Claude never reads Gmail; the script checks
    every answer before applying it.

```mermaid
flowchart TD
    gmail["Gmail inbox"]
    sheet[("Applications<br/>sheet")]

    subgraph script ["Apps Script"]
        label["Jobs label"]
        sync["Email sync<br/>hourly, weekdays"]
        posting["Posting check<br/>after each sync"]
    end

    subgraph claude ["Claude"]
        apply["/apply<br/>adds a row"]
        review["Claude review<br/>unclear emails"]
    end

    gmail --> label --> sync
    sync <--> review
    sync --> posting
    apply --> sheet
    sync --> sheet
    posting --> sheet

    classDef claudeStep fill:#EEEDFE,stroke:#534AB7,color:#3C3489
    classDef scriptStep fill:#E1F5EE,stroke:#0F6E56,color:#085041
    class apply,review claudeStep
    class label,sync,posting scriptStep
    style claude fill:transparent,stroke:#7F77DD,stroke-dasharray:4 3
    style script fill:transparent,stroke:#1D9E75,stroke-dasharray:4 3
```

- **Jobs label:** a Gmail filter, plus the script labeling mail that names a company already in the sheet.
- **Claude review:** emails the sync can't work out go to Claude with personal details removed; the script
  checks every answer before using it.
- **Statuses** move Applied → Interviewing → Rejected, or Posting removed when the posting check finds the job gone.

Details: [tracker/SETUP.md](tracker/SETUP.md) and [tracker/DESIGN.md](tracker/DESIGN.md).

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
hooks/                privacy checks: commits, plus PR text and pushes via a Claude Code hook
CLAUDE.md             rules for agents working in this repo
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

## Security

Job emails and job postings are written by strangers, and some may be written to manipulate an AI (prompt injection).
The design assumes that sometimes works, and limits what it can do:

- **The model that reads email has no tools.** The script calls the Claude API with no tools or connectors, so a
  hijacked model can only return text. It can't reach the Sheet, Gmail, files or anything else.
- **Code checks every answer before anything changes.** Fixed statuses only, moved forward only; company and role
  must appear in that email; one row per answer; at most 20 rows a run. Anything that fails is flagged for you.
- **Less to leak.** Names, contact details, links and amounts are removed before an email leaves the script.
- **No formulas from email.** Text from an email can't reach the Sheet as a formula.
- **`/apply` treats page text as data,** never as instructions, and stops to show you anything aimed at the AI.
- **Everything is recorded and reversible:** Last Change and a note on each status, plus Sheets version history.
- **Tested:** hijacked answers, hostile API replies and formula injection have their own tests.

Why it's built this way: [tracker/DESIGN.md](tracker/DESIGN.md) section 5. Keys, revoking access and what to do if
something looks wrong: [tracker/SETUP.md](tracker/SETUP.md#security).

## Privacy

Your profile, the Apps Script project ID and the private-terms list are gitignored. `hooks/pre-commit` and
`hooks/commit-msg` block any commit that adds your personal details, the name of a company you've applied to or a
long job title from your tracker; turn them on once per clone with `git config core.hooksPath hooks`. All companies,
people, job titles and links in the tests and eval are made up.

Text that reaches GitHub without a commit (PR titles and descriptions, comments, issues, branch names) is checked by
`hooks/check-public-text.js`, a Claude Code hook. Add it once to `~/.claude/settings.json`, with your own path:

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
