# Scheduled task instructions

Templates for the two Claude scheduled tasks the tracker uses. Each file is the task's whole prompt, with
`{{PLACEHOLDERS}}` where your private details go. Fill them in only in the task you create (its instructions are
private to your Claude account), never in this repo.

| File | Task | Where it runs | When |
|---|---|---|---|
| `review-emails.md` | **Job tracker: review saved emails.** Answers emails the script can't work out. Only needed without an `ANTHROPIC_API_KEY`. | Claude desktop app, local scheduled task, permission mode **Manual** | Weekdays ~6:10 PM |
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

## Creating the tasks

Ask Claude Code to do it, for example: *"Create the scheduled tasks from tasks/ in this repo, filling the placeholders
from my profile.md and private-terms.txt."* It should:

- **Review task:** create a local scheduled task with the filled-in `review-emails.md`, weekdays at 6:10 PM, and tell
  you to set its permission mode to **Manual**.
- **Audit task:** create a cloud scheduled task (the `/schedule` skill) with the filled-in `audit-activity.md`:
  - schedule `CRON_TZ=<your time zone> 9 19 * * 1-5`;
  - your copy of this repo as the only source;
  - **only** the Google Sheets connector (`mcp_connections`), so it can't reach Gmail or anything else;
  - tools `Bash, Read, Write, Edit, Glob, Grep`.
- Never print the filled-in private block in chat, and delete any temporary file that held it.

To run the audit on your computer instead, create it as a local scheduled task with the same prompt. To skip a run the
computer missed rather than catch it up, add a first line: *"If it's not Mon–Fri between 7:00 PM and 11:59 PM local
time, reply 'Skipped: late run' and stop."*
