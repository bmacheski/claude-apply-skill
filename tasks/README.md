# Scheduled task instructions

The template for the Claude scheduled task the tracker uses. The file is the task's whole prompt, with
`{{PLACEHOLDERS}}` where your private details go. Fill them in only in the task you create (its instructions are
private to your Claude account), never in this repo.

| File | Task | Where it runs | When |
|---|---|---|---|
| `audit-activity.md` | **Job tracker: audit the Activity log.** Checks the Activity tab for mistakes and pushes fixes to `audit-fix-*` branches. | Claude cloud scheduled task (runs with your computer off) | Weekdays 7:09 PM |

## Placeholders

| Placeholder | Fill with |
|---|---|
| `{{FIRST_NAME}}` | Your first name |
| `{{SPREADSHEET_ID}}` | The tracker Sheet's ID (from its URL, also in `profile.md`) |
| `{{GITHUB_REPO}}` | Your copy of this repo, as `owner/name` |
| `{{PROFILE_CONTACT_LINES}}` | The contact lines of your `profile.md`, exactly as written: `- Name: …`, `- First name: …`, `- Last name: …`, `- Email: …`, `- Phone: …`, `- Street: …`, `- LinkedIn: …`, `- GitHub: …` (whichever you have) |
| `{{HAND_ADDED_PRIVATE_TERMS}}` | The lines of your `private-terms.txt` above its tracker block (the terms you added by hand, such as the Apps Script ID or a recruiter's name). The tracker block is rebuilt from the Sheet each run. |

The audit's PRIVATE block is what lets the privacy check work in the cloud: each run writes it to the gitignored
`profile.md` and `private-terms.txt` in its own sandbox. When you add a term to `private-terms.txt` by hand, add it to
the task's instructions too.

Emails the script can't work out are answered by the Claude API from the script itself (`ANTHROPIC_API_KEY`), so
they need no scheduled task. (An earlier version had one; see DESIGN.md, section 2.)

## Creating the task

Ask Claude Code to do it, for example: *"Create the scheduled task from tasks/ in this repo, filling the placeholders
from my profile.md and private-terms.txt."* It should:

- **Audit task:** create a cloud scheduled task (the `/schedule` skill) with the filled-in `audit-activity.md`:
  - schedule `CRON_TZ=<your time zone> 9 19 * * 1-5`;
  - your copy of this repo as the only source;
  - **only** the Google Sheets connector (`mcp_connections`), so it can't reach Gmail or anything else;
  - tools `Bash, Read, Write, Edit, Glob, Grep`.
- Never print the filled-in private block in chat, and delete any temporary file that held it.

To run the audit on your computer instead, create it as a local scheduled task with the same prompt. To skip a run the
computer missed rather than catch it up, add a first line: *"If it's not Mon–Fri between 7:00 PM and 11:59 PM local
time, reply 'Skipped: late run' and stop."*
