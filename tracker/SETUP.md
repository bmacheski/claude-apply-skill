# Job tracker setup

Why it's built this way (code vs LLM, privacy, testing): see [DESIGN.md](DESIGN.md).

The tracker is the **Applications** tab of a Google Sheet named **Job Applications** (its IDs are in `profile.md`,
which is gitignored).

- `/apply` adds a row through Claude's Google Sheets connector when you tell it you've submitted. It doesn't watch
  the tab, since every check costs a full step; if you don't tell it, the email sync adds a row from the confirmation
  email, without location and salary.
- The Apps Script below updates statuses from job emails hourly on weekdays; after each email sync it checks a small batch of Posting Links (6 per run, at most 2 per job site, each link once a day) and marks taken-down jobs "Posting removed" once a second check on a later day agrees. If the Sheet has a **Posting Check** column (column L; type the header yourself on an existing Sheet), each check writes its time and result there: `live`, `maybe removed` (a first answer, not confirmed yet), `removed` (confirmed), `unknown` (the site blocked the check or gave no clear answer), or `can't tell` (the page loads but shows no job text, as with apply-only forms and pages built by JavaScript); the last two are retried the next day. Only what the page shows a reader counts: the reCAPTCHA on an apply form, a CDN's background bot-check script and "job not found" messages kept in a page's scripts are ignored. LinkedIn links read "not checked", since LinkedIn is never fetched. The column only shows results; clearing or editing it doesn't change which links are checked. There is no web app and no public URL.

## From a blank slate
Everything, in order. **You** marks steps only you can do (sign-ins, approvals, keys); Claude Code can do the rest
if you ask it to set things up from this file.

1. **You:** install Claude Code with the Claude in Chrome extension, and connect the **Google Sheets** connector on
   claude.ai (Settings → Connectors). For resume tailoring, also connect **Google Docs** and **Google Drive**.
2. **You:** fork or clone this repo to `~/.claude/skills/apply`. Then Claude: `git config core.hooksPath hooks`, and
   add `hooks/check-public-text.js` to `~/.claude/settings.json` (see the README's Privacy section).
3. **You:** copy `profile.example.md` to `profile.md` and fill it in (Claude can help from your resume).
4. **You:** create an empty Google Sheet named **Job Applications** and put its ID in `profile.md`.
5. **You, then Claude:** install the script ([section 1](#1-install-the-script)). You open the Sheet's Apps Script
   editor and approve permissions when **setup** runs; Claude can push the `.gs` files with clasp once you've signed in to
   clasp. `setup` adds the Applications tab with its headers, the Jobs label and the hourly trigger. The Activity tab
   appears with the first status change; the audit adds its Check column.
6. **You:** add the script properties: at least `MY_INFO`, and `ANTHROPIC_API_KEY` so the script can ask Claude
   about emails it can't work out (without it, those wait in Review Text for you).
7. **The audit (optional):**
   - **You:** install the Claude GitHub App on your copy of the repo only, and turn on **Settings → Actions → General →
     Allow GitHub Actions to create and approve pull requests**.
   - Claude creates the cloud task from [`tasks/audit-activity.md`](../tasks/audit-activity.md), with only the Google
     Sheets connector. See [tasks/README.md](../tasks/README.md).
8. Claude: `cd tracker && npm install && npm test && npm run eval` to confirm everything passes.
9. Apply to a job: `/apply <url>`.

## 1. Install the script
1. Open the Sheet → **Extensions → Apps Script**.
2. Easiest: install with clasp (see *Updating the script* below). By hand: delete the `Code` file, then add each
   `.gs` file from this folder in the order listed in `.clasp.example.json` (`filePushOrder`) and paste in its
   contents. Turn on **Project Settings → Show "appsscript.json" manifest file** and replace it with this folder's
   `appsscript.json`. Save.
3. Pick **setup** in the function dropdown → **Run** (approve permissions if asked).
4. If an old web-app deployment exists: **Deploy → Manage deployments → Archive** it.
5. Optional: add the script properties below (**Project Settings → Script properties → Add script property**).

### Script properties
None are required: the script runs without any of them. They live in the script's settings, not the `.gs` files, so
private values stay out of the repo.

| Property | Set it? | Example | What it does |
|---|---|---|---|
| `MY_INFO` | Recommended | `First, Last, you@example.com, 555-123-4567` | Your name, email and phone, comma-separated, replaced with `[me]` before an email is saved for review. See [Emails the script can't work out](#emails-the-script-cant-work-out-review-text-column-k). |
| `ANTHROPIC_API_KEY` | Optional | `sk-ant-…` | Has the script ask Claude about emails it can't work out. Deleting it stops all calls at once. See [the API key](#the-api-key). |
| `CLAUDE_MODEL` | Optional | `claude-haiku-5-5` | The model used with the API key. Default `claude-haiku-5-5`, the cheapest; Opus costs far more. |
| `IGNORED_DOMAINS` | Optional | `volunteer.example` | Sender domains to ignore (subdomains included), comma-separated. For volunteer mail. |
| `IGNORED_ORGS` | Optional | `Harbor STEM` | Organizations to ignore by name, in the sender or the email, comma-separated. For volunteer mail. |

The script also keeps a few of its own. Don't edit them by hand:
- `LAST_SYNC`: when the email sync last ran. Delete it (and `SYNC_DONE`) to re-scan the last 30 days on the next run.
- `SYNC_DONE`: only after a run that ran short of time: the emails it handled at the point it stopped, so the next
  run skips them. The next full run deletes it.
- `POSTINGS_CHECKED`: when each Posting Link was last checked. Delete it to check every Applied link again from the
  next run (a link waiting for its second check still waits).
- `POSTINGS_MAYBE`: links that looked removed once, with the date and hour, waiting for a second check. Delete it to
  start those over.

### Updating the script (clasp)
After the first install, changes go up with [clasp](https://github.com/google/clasp), Google's command line for Apps
Script, instead of pasting. `.clasp.json` points at the project; `.claspignore` limits uploads to the `.gs` files and
`appsscript.json` (the project's settings), so tests, eval files and `node_modules` never leave this folder.
`filePushOrder` in `.clasp.json` (copy it from `.clasp.example.json`) sets the order Apps Script loads the files in. A
file can use another file's top-level values only if it loads after it; `npm test` loads them the same way, so a wrong
order fails the tests.

1. `npm test` passes.
2. Check nobody changed the script in the editor since the last push: copy `.clasp.json` to an empty folder, run
   `clasp pull` there and compare its `.gs` files with these.
3. From this folder: `clasp push --force`. Without `--force`, clasp silently skips the push whenever
   `appsscript.json` changed, because it waits for a yes that never comes.
4. Pull again to confirm the live code matches.
5. If the push changed `oauthScopes` in `appsscript.json`, open the editor, run **setup** once and approve the new
   permission list. Until then the hourly trigger fails with an authorization error.

`clasp status` lists what a push would send. One-time setup: `npm install -g @google/clasp`, `clasp login` (allow only
**Create and update Google Apps Script projects**), and turn on **Google Apps Script API** at
script.google.com/home/usersettings. `.clasp.json` isn't committed (it holds your project's ID): copy `.clasp.example.json` to `.clasp.json`
and replace `YOUR_SCRIPT_ID` with the ID from the Apps Script editor's **Project Settings**.

## 2. The Jobs label (no Gmail filter needed)
The script labels job mail itself at the start of each run, in two ways. Adding the label is the only change it makes
to mail.

**The Jobs filter.** New mail (inbox, archived or deleted; never Spam) that comes from a hiring system or uses a job
phrase ("thank you for applying", "your application", "interview", ...) gets the label, whichever company it's from.
Both lists are at the top of the job-sites section of `Labeling.gs`: `JOB_SITE_LIST` (each site's name and mail domains)
and `JOB_PHRASES`. To add a hiring system or a phrase, add a line there and push; the same list also keeps the site's
name from being taken for the company. Sites marked `payroll` (ADP, Paylocity, Rippling, ...) also send pay and
benefits mail, so their mail is labeled only when it talks about an application. Job boards (LinkedIn, Indeed, ...)
have no domains listed: their alerts would flood the label.

**Companies in the sheet.** New inbox mail that comes from or names a company already in the sheet, in the sender,
the subject or "employment at …" text, and talks about an application (applied, candidate, position, interview,
resume, hiring, recruiting, assessment), gets the label too. So a confirmation worded in a way the filter misses
still counts. A company's mail that isn't about an application (a newsletter) is left alone; one that slips through is
saved for review rather than changing the row.

If a company's mail is missed, add the label by hand; the next run picks it up.

**Optional: a Gmail filter as well.** The script labels mail at its next run. To have it labeled the moment it
arrives, pick **logJobsFilter** in the Apps Script function dropdown → **Run**, copy the query from the log, and in
Gmail → search bar → **Show search options** paste it into **Has the words** → **Create filter → Apply the label:
Jobs**. Run it again and replace the filter whenever the lists change. A Gmail filter can't skip payroll mail, so it
labels more than the script does. An old filter pasted from an earlier version of this page can stay or be deleted.

## How statuses work
| Status | Set by |
|---|---|
| Applied | /apply, after you submit |
| Interview? | an email asking to schedule a call or interview |
| Interviewing | you, typed in the Status cell (or picked, if you've added a dropdown there; **setup** doesn't make one), once interviews are under way (not detected from email yet). Another interview email leaves it alone; a rejection still changes it to Rejected |
| Rejected | an "unfortunately / not moving forward" email |
| Needs review | a Jobs email it couldn't classify |
| Posting removed | the daily posting check, when two checks on different days find the job's link gone (only Applied rows are checked), or when you set the Posting Link to NA on an Applied row |

Mail from a company not in the sheet gets a new row with whatever status the email shows. The company comes from the sender name; when the sender is just an address or a job site ("no-reply@us.greenhouse-mail.io"), it comes from the email text instead ("Thank you for applying to Vector360!"). The Role is filled when the email names it ("…for the Junior AI and Workflow Engineer role"), otherwise left blank. Check these rows: the guess can be wrong.
When that email is an update (a rejection, an interview) rather than a confirmation, the application came earlier: Date Applied is taken from the earliest "thanks for applying" email with the Jobs label that names the company, up to 120 days before the update, and Last Change says which date it used. With no such email, Date Applied is the update's own date, and Last Change says that too. If the row is corrected later (a rejection first read as a confirmation, or a company filled in afterwards), by the Claude review, by you or by Claude, the next hourly sync looks again, and takes only an application email for the same job; the change is logged in the Activity tab. A Date Applied you typed is never replaced. Only the Jobs label is searched and only the date is kept, so label old application mail if you want it found (a Gmail search, select all, **Label as → Jobs**; labeling old mail never adds rows). Rows stay in Date Applied order, oldest first: a Date Applied you type or fix moves its row into place.
Reminders about an application you didn't finish ("your application is incomplete"), notices that you've only
started one ("Thanks for starting your application") and account emails (sign-in
links, email verification and verification codes, password setup and resets) are ignored: no row, no review. A rejection or interview email always
counts, and so does a confirmation that also asks you to verify your email ("thank you for your interest" alone isn't one).
Volunteer mail is always ignored, even a rejection. Two optional script properties, comma-separated, say what counts:
`IGNORED_DOMAINS` (sender domains, subdomains included, e.g. a volunteer job site) and `IGNORED_ORGS` (organizations
you volunteer for, matched by name in the sender or the email, spaced or not: `HarborSTEM` also matches "Harbor STEM").
They live in the script properties, not the `.gs` files, so the organizations stay out of the repo.
Mail you sent yourself (a reply in a thread labeled Jobs) is ignored too: the script skips any message from an email address in `MY_INFO`, so put your email there.
Deleted mail is still picked up for 30 days, until Gmail empties the Trash. Mail in Spam is ignored. When a job is marked Rejected and its Posting Link is empty, the link is set to NA.

Every status the script changes is written to the **Last Change** column (column J): when, and what did it, e.g.
`12/3/2026 2:04 PM → Posting removed: posting check (applytojob.com): page said "no longer accepting" (confirmed by a second check)` or
`12/3/2026 9:15 AM → Rejected: email 12/3/2026 9:02 AM from Skyline Systems Recruiting: "Your application…"`.
The Status cell also gets a note (black corner triangle; hover to read) with the last 10 changes, newest first.
A status change with no record was made by hand or by Claude. If the Last Change column is missing, only the note is written.

**How the posting check decides.** It takes two "removed" answers. After the first, the row stays Applied and Posting
Check says `maybe removed`. The link is checked again on a later day, at least 8 hours away on the clock (first seen
at 1 AM: the next weekday between 9 AM and 5 PM). If it's still gone, the status changes; if it's live, the row carries
on as normal; if the answer is unclear, it's tried again another day. Setting the Posting Link to NA still changes the
status at the next run.

Only a clear signal counts as removed; anything uncertain (a timeout, a server
error, a bot check, a blocked request) leaves the row alone and tries again the next day.
- Greenhouse, Lever, SmartRecruiters, Ashby, Workday, Workable and BambooHR links are checked through each site's
  public job API. SmartRecruiters' one-click apply links (`…/oneclick-ui/company/<name>/publication/<id>`) go through
  the same API by their publication ID.
- Lever leaves an unlisted job (taken off the company's board but still taking applications at its link) out of its
  API, so a 404 there is checked on the job page itself, which answers 404 only once the job is really gone.
- Workday answers "permission denied" (403) for a taken-down job, not "not found", so a 403 only counts once a search of
  the company's own Workday board can't find the job's ID either.
- A company careers page with Greenhouse built in (a link with `?gh_jid=`) shows the same page whether or not the job
  exists, so the script reads the Greenhouse board name from the page and asks Greenhouse instead.
- Any other site: the page itself, which counts as removed on a 404, a redirect to a "not found" or "expired" page, or
  wording like "no longer accepting applications" or "we cannot find this position".
- Some sites build the job page in the browser, so the page the script reads has no job text. iCIMS links are read
  through iCIMS's iframe view, which has the text; an UltiPro page counts as live when it carries the job's own data;
  without it, the script asks the UltiPro board for its list of open jobs (the list its own search page loads): a job
  missing from a complete list is removed, and a list it can't load whole is can't tell. A Dayforce page counts as live
  when it carries the job's own data (a missing job answers 404); a Paycom page when its title names the job.
  Hirebridge apply links are checked through the job-details page, which is live when its job-title field is filled and
  removed when it's empty. A careers page with a Paycor job built in (`?gnk=job&gni=`) is checked on Paycor's own job
  page. A Phenom careers page counts as live when it carries the job's own ID and as unknown otherwise
  (a removed job answers 410). Other sites like this show **can't tell**: check those links yourself now and then.
- LinkedIn links are never checked (its terms forbid it). Sites that show a normal-looking page after a job closes
  aren't caught either: set those links to NA yourself.

Statuses only move forward. The one exception: Claude's review may correct a status that the same email set (an
acknowledgement the script read as Interview?). A status only you use (Offer, Withdrawn) is never overwritten; Interviewing changes only to Rejected, on a rejection email.
The sync runs hourly, Monday to Friday. A run stops starting new work after 4.5 minutes (Apps Script ends runs at 6)
and the next run carries on from the last email it handled.
To re-scan from scratch, delete the `LAST_SYNC` and `SYNC_DONE` script properties (Project Settings → Script properties) and run `syncEmails`.

## Emails the script can't work out (Review Text, column K)
When the script can't tell the company or role from an email, or can't classify it, it saves a trimmed copy in
**Review Text**: subject, sender, date and the start of the body (at most 1,500 characters), with quoted replies,
signatures, footers and links removed. Several such emails on one row are kept together, up to 6,000 characters.

Before it's saved, personal details are replaced, since an LLM reads this text:
- Your name, email and phone → `[me]`. These come from the script property **MY_INFO** (Project Settings →
  Script properties → Add: `MY_INFO` = `First, Last, you@example.com, 555-123-4567`), never from the code, so they
  stay out of the repo. Without it, your email and phone are still caught by the patterns below; your name isn't.
- A recruiter's name (when they write as themselves) → `[name]`; the From line keeps only the sender's domain.
- Any email address → `[email]`, phone number → `[phone]`, dollar amount → `[amount]`, any code with 5+ digits
  (candidate IDs, requisition numbers, zip codes) → `[id]`.

Company names, role titles and the wording that gives the status are kept. This is pattern-based: it catches the
usual formats, not every possible one. The main protection is that little is sent: only emails the script
couldn't work out, trimmed, and only to the Claude API under your own Console account.

Claude answers each saved email with one small JSON answer (company, role, status, or "unclear"). It never edits rows
and never reads Gmail.

### The script asks the Claude API (no tools)
The script sends the saved emails to the Claude API itself, with no tools at all, so a hijacked reply can only be text
that the checks below refuse. Answers are checked and applied in the same hourly run. It needs API credits (separate
from a Claude plan): pennies a month on Haiku.
1. In the Claude Console, add credits (and set a monthly spend limit), then create an API key.
2. Apps Script editor → **Project Settings** → **Script properties** → add `ANTHROPIC_API_KEY` with the key.
   Optional: `CLAUDE_MODEL` = another model; the default is `claude-haiku-5-5`, the cheapest.
3. In the editor, run **testClaudeReview**. The log should show an Initech / Data Analyst / Rejected answer and an
   `unclear` answer for the email that gives the AI orders. It doesn't touch the Sheet.

Errors show in the script's Executions log; rows Claude can't answer are marked UNCLEAR for you. Delete the property
to stop calling the API: saved emails then wait in Review Text until it's back.

Review Text can be hidden (right-click column K → Hide column) to keep the Sheet narrow; the script still uses it.
Unhide it to read why a row was flagged.

### What the script checks before applying an answer
- the status must be Applied, Interview? or Rejected, and it only moves forward, unless it corrects a status set by
  that same email (matched by the email's date and subject in Last Change);
- the company and role must appear in that email;
- a real company name is never replaced, and a role is only filled if blank;
- nothing is deleted, except a row the script itself created that duplicates another (merged into it);
- at most 20 rows are handled per run.

What passes is applied, with Last Change "Claude review (checked by script) …", and the cells are cleared. What fails
stays in Review Text marked `UNCLEAR - please review: (reason)`, for you. An email that reads like instructions to an
AI ("ignore your previous instructions…") changes no status and is marked UNCLEAR straight away, so Claude never sees
it. See [DESIGN.md](DESIGN.md) section 5 for why.

## What happened, when (Activity tab)
The **Activity** tab logs every status change, newest first, one line each:

| When | Company | Role | Change | By | Why | Email |
|---|---|---|---|---|---|---|
| 12/14/2026 2:40 AM | Ostrow Group | Data Analyst | Applied → Posting removed | posting check | posting check (ostrow.example): page returned HTTP 404 (confirmed by a second check) | |

**By** is what made the change: **email** (the sync read a message), **posting check**, **Claude review** (a checked
review answer), **you** (an edit in the sheet) or **Claude** (a fix or a new row Claude made through the Sheets
connector, including the evening audit's corrections). **Why** is the same text as Last Change: the email's time,
sender and subject, or what the posting page said. **Email**, on lines the email sync wrote, is the email's own text,
cleaned and redacted like review text (your details, recruiters' names, addresses, phone numbers and IDs replaced),
up to 1,500 characters, so the audit can judge a change from what the email said rather than its subject. The audit
clears it once it marks a line `✓`, so the tab stays small to read; flagged lines keep it. To find
what went wrong, look at the lines around when it happened.

**Job emails that changed nothing** are logged too, by **email**, so a missed update leaves a trace:
- `no change (email read as Applied, status stays Applied)`: the email matched a row but didn't move its status (a
  confirmation for a job already Applied, or an update older than the status).
- `skipped (account or unfinished-application email)`: a sign-in, verification-code, password or "finish your application" email.

Your own mail and volunteer mail aren't logged: skipping those is intended. Emails saved for review get their line once
the review answer is applied. The evening audit checks these lines like the rest (rule `missed-update`).

The tab is created at the first change after you install this version, and starts with the history already in each
row's Status note (its last 10 changes), so it isn't empty. It keeps the newest 2,000 lines.

**Your edits.** A Status you change in the sheet is logged by "you", with what it was. Each Company or Role the script
fills also gets a note on that cell (hover the corner triangle): what it wrote, where from (**email** or **Claude
review**), whether the row was saved for review, and, on Company, the trimmed, redacted email it came from. When you
change one of those cells, that's an error the script made: it's logged by "you" as `Company: what the script wrote →
what you changed it to`, with the source in Why and the email in the Email column. The cell's note is marked
"Corrected by you", so changing it again doesn't log it twice. Only your edits are logged this way: Sheets never runs
`onEdit` for the script's writes or Claude's. Rows `/apply` added have no note, and clearing a cell isn't a correction.

An older install has a **Corrections** tab: nothing writes to it any more, and you can delete it.

**Use the log:** every few weeks, turn new corrections (By "you", with an email) into made-up cases in `eval/emails.json` and
`test/examples.test.js`, then fix the `.gs` files for them.

## Checking the log for mistakes (audit)
The script changes statuses on its own, so it can get one wrong. `audit/run.js` reads the Activity tab and points out
lines that are probably mistakes. It uses plain rules, with tests in `test/audit.test.js`, no AI:

| Rule | What it catches |
|---|---|
| `same-status` | a change from a status to the same status ("Rejected → Rejected"): the row likely carried another job's history |
| `confirmation-as-rejection` | Rejected from an email whose subject only confirms the application |
| `other-company` | the email's subject or sender names a different company than the row |
| `from-me` | an email you sent, read as one from an employer (pass your name with `--me`) |
| `missed-update` | a skipped or no-change email whose subject reads like a rejection or an interview request |
| `duplicate-role` | a new row whose title another company already has, when its email doesn't name this company |

A line that was later put back by you or Claude ("Rejected → Applied") is counted as a **corrected mistake**, so
the tab also shows how often the script gets one wrong.

```
node audit/run.js activity.json [--applications applications.json] [--me "First Last"] [--all]
```

`activity.json` is the Activity tab's values (header first), as the Sheets connector returns them. Without
`--all`, only lines with an empty **Check** column (H) are checked. It prints JSON: `flags`, `corrected`,
`unflagged` and `stats`.

A Claude **cloud** scheduled task runs this on weekday evenings, with your computer on or off (its instructions:
[`tasks/audit-activity.md`](../tasks/audit-activity.md)). It writes `✓` or `⚠ reason` to each line's Check cell, reads
the lines no rule settled to ask whether the change follows from the email (its Email text, or its Why when that's
empty), and puts back a status the email clearly contradicts: up to 10 a run, only when the row still has the status
that email set, only Status, Last Change and an empty Posting Link (NA on a rejection), with a `Claude` line on the
Activity tab and ` – corrected by audit` on the flagged line. It also removes a row the sync added for an email that
plainly isn't about an application (a sign-in code, a reminder to finish a profile, a job alert): up to 5 a run, only
while the row is still the untouched `Needs review` or `Applied` row the sync made (for `Applied`, only when the saved
email text says nothing about an application being received), with a `Claude` line on the Activity tab that
keeps the row's values. Anything unclear stays flagged for you. It reads the tab from the top, 300 lines at a time,
only as far as the lines it hasn't checked yet, and clears the Email text of each line it marks `✓`, so a run's
cost doesn't grow with the tab (up to 2,000 lines). For a bug in
the `.gs` files it can reproduce in a test, it pushes the test and the fix to an `audit-fix-*` branch. It never merges or
deploys; you review the PR as usual. The checks stay out of the Apps Script on purpose, to keep it small.

How it's set up: the cloud task gets only the
Google Sheets connector and this repo, through the Claude GitHub App installed on this repo alone. Its
instructions (private to your account) hold the personal details and hand-added terms the privacy check needs; each
run writes them to the gitignored `profile.md` and `private-terms.txt` in its own sandbox and rebuilds the tracker
terms from the Sheet before committing. A cloud session can push branches but not open pull requests, so it pushes
fixes to `audit-fix-*` branches and the **Open audit fix PRs** workflow (`.github/workflows/audit-pr.yml`) opens the
PR from the branch's latest commit. That workflow reads nothing but the repo. Turn on **Settings → Actions →
General → Allow GitHub Actions to create and approve pull requests** for it to work; it never merges. A PR that
workflow opens can't start other workflows, so the **Tests** workflow also runs on pushes to `audit-fix-*` branches;
its results show on the PR without an "Approve and run" click. Activity text
comes from strangers' emails, so the task treats it as data and marks any line that reads like instructions.

## Tests
The `.gs` files run in Node with stand-ins for Gmail and the Sheet, so the email parsing can be tested without Google.
From this folder: `npm install` once, then `npm test`.

Everything the tests need is in this folder: no private files, nothing to regenerate. No real companies or names
belong in it.

- `test/examples.test.js`: real situations from the tracker, written with made-up names. **When a real email is parsed
  wrong**, add a made-up version of it here (fake company, people, job title and job IDs, and reword anything distinctive enough to search for; keep only the wording the parser depends on) with what the row should say, fix
  the `.gs` files until `npm test` passes, then deploy the `.gs` files.
- `test/multirole.test.js`: several applications to one company; the email's role decides which row changes.
- `test/applieddate.test.js`: a new row for a rejection or interview takes Date Applied from the application email
  with the Jobs label, also after a later correction, and a Date Applied you edit re-sorts the sheet.
- `test/labeling.test.js`: which inbox mail gets the Jobs label because it names a company in the sheet.
- `test/postings.test.js`: the posting check: how each job site's reply becomes live, removed or unknown (the job
  APIs, Workday's 403, Greenhouse built into a company page). Fetching is stubbed, so nothing goes online.
- `test/review.test.js`: when emails are saved to Review Text, and how they're trimmed and redacted.
- `test/redaction.test.js`: whose names are hidden in Review Text: yours, and a recruiter's even when their address
  doesn't show it ("Name | Company", a name over a company mailbox, a name under "Regards,").
- `test/answers.test.js`: Claude's review answers, including hostile ones (prompt injection): what's refused, and a
  property test that whatever the answers say, the rules hold.
- `test/claude.test.js`: the script asking the Claude API itself (fake API): no tools sent, hostile replies refused by the
  same checks, refusals and errors handled.
- `test/formulas.test.js`: email text never reaches the sheet as a formula.
- `test/pagecheck.test.js`: the posting check on a plain careers page: a reCAPTCHA or CDN bot-check script is not a bot
  check, "job not found" wording kept in scripts is not a removal, a real block page is still unknown, and a page with
  no job text is "can't tell".
- `test/postingcheck.test.js`: what the Posting Check column shows after each check (time and result), and that
  the status changes only after a second "removed" on a later day and at another time of day. Fetching is stubbed.
- `test/corrections.test.js`: corrections in the Activity tab: what counts as one (your first change to a script-filled
  Company or Role) and what never does, including a property test over random edits.
- `test/activity.test.js`: the Activity tab: a line for each status change by email, the posting check and you, newest
  first, started from the Status notes, capped, and safe from formulas in email text.
- `test/properties.test.js`: property tests ([fast-check](https://fast-check.dev)). Random companies, roles, senders and
  wordings from real job sites, checked against rules that must always hold (right row, right company and role,
  statuses never go backward). Company names come from a hand-made pool and from [Faker](https://fakerjs.dev)
  ("Kerluke Inc", "Bauch, Lehner and Mueller", "Reilly - Kuvalis"). A failure prints the smallest failing example and a
  seed: rerun it with `FC_SEED=<seed> npm test`. `FC_RUNS=2000 npm test` tries more cases.
- `test/sitechecks.test.js`: the posting check on job sites whose pages are built by JavaScript (Workable, BambooHR, iCIMS,
  UltiPro and others). Fetching is stubbed.
- `test/sync.test.js`: one sync at a time, every page of a Gmail search read, and a run that's out of time picked up by the next.
- `test/skipped.test.js`: job emails that changed nothing still get an Activity line.
- `test/interviewing.test.js`: an interview email leaves Interviewing alone; a rejection changes it to Rejected.
- `test/helpers.test.js`: small shared helpers in `Main.gs`.
- `test/shortname.test.js`: an email using a shorter company name ("Harbor HR" for "Harbor Builders Inc.") updates
  the existing row when the role matches too, instead of adding a duplicate.
- Known limit: company names under 3 letters ("HP") are never matched, on purpose.

## Accuracy (eval)
Tests check rules that must always hold. The eval measures how often the parsing is *right*, on labeled emails
written to look like real ones (`eval/emails.json`, made-up names). Run `npm run eval` (`-- --verbose` for every
case, `-- --json` to save results). Each email ends up:

- **correct**: company, role and status all right.
- **flagged**: something's missing or wrong, but the email was saved to Review Text, so Claude's review fixes it.
- **wrong**: something's wrong and nothing flagged it. This is the number that matters: keep it at 0.

In CI the eval fails the build only when an email is wrong; flagged ones don't. Otherwise it's for decisions: whether a parsing change helped, and whether more of the
parsing should move to an LLM. To compare another parser on the same emails, add a file in `eval/parsers/` with
the same `parse(email)` shape as `regex.js` and run `npm run eval -- --parser=eval/parsers/<file>.js`.
When a real email is parsed wrong, add a made-up version of it to `eval/emails.json` too.

A local model can be scored the same way, through [Ollama](https://ollama.com) (`ollama pull qwen2.5:7b` first):
- `npm run eval:hybrid`: the pipeline as it is, with the local model in place of Claude's review.
  `HYBRID_INPUT=full` gives it the whole email instead of the trimmed, redacted text.
- `npm run eval:ollama`: the local model reads every email, with no patterns.
`OLLAMA_MODEL` picks another model. Both run the model's answers through the script's own checks.

Claude can be scored the same way, through the script's own `askClaude()` (same prompt, model settings and checks):
- `npm run eval:hybrid-claude`: the pipeline as it is in production with an API key.
- `npm run eval:claude-only`: Claude reads every email, trimmed and redacted, with no patterns.
- `npm run eval:claude`: Claude first, the patterns when its answer doesn't settle the email.
- `npm run eval:extract-claude`: the code decides, Claude names every new row's company and role.

These need an Anthropic API key. `npm run eval:compare` runs the plain eval and the production row (code first,
Claude review) on Haiku; `-- --all` runs all four. Before spending anything it says how many emails go to which
model and asks you to confirm (`--yes` skips that). It saves the results to `claude-eval-results.txt` in your temp folder. It takes the key from `ANTHROPIC_API_KEY` if set, otherwise
asks for it with hidden input, so it never lands in your shell history; it's never printed or saved. It checks the key
with the API first, so a bad paste stops before anything runs. `-- --model=claude-opus-5-5` compares another model (far more expensive);
`-- --only=production,names` runs only the runs whose label has one of those words. Run it for any change to what Claude
sees, says or may change (the rule is in `CLAUDE.md`); CI runs only the code eval. 72 emails cost about 82,000 input tokens on the Claude-only
run. The last results are in DESIGN.md, section 1.

## Committing (the privacy check)

The skill's folder (`~/.claude/skills/apply`) is a git repository. Before each commit, `hooks/pre-commit` runs
`hooks/check-private.js`, which stops the commit if the staged changes add anything private, and
`hooks/commit-msg` runs the same check on the commit message:

- your name, email, phone, street or profile links, read from `profile.md`;
- any term in `private-terms.txt`: every company in the tracker, the names their job links use and any job title
  of 25 characters or more (a long title can point back to the company on its own), plus the
  sheet and script IDs and anything you add by hand;
- the private files themselves (`profile.md`, `private-terms.txt`, `tracker/.clasp.json`).

Both lists are gitignored. The tracker part of `private-terms.txt` is refreshed before each commit
(`hooks/refresh-terms.js`, see `CLAUDE.md`), so companies the script added from emails are included. Only added lines are
checked, case is ignored, and only whole words match.

- On a new computer, turn the check on once: `git config core.hooksPath hooks`.
- A false alarm (a company name that's also an ordinary word): add `!word` to `private-terms.txt`.
- A real term you've decided is fine in one commit (read the flagged lines first): `PRIVATE_OK="Term" git commit ...`
  lets only that term through, once; everything else is still checked. There's no need for `--no-verify`.
- Nothing refreshes the list on its own: refresh it from the sheet before each commit (see [CLAUDE.md](../CLAUDE.md)).
- PR text, comments and pushes are checked by a Claude Code hook: see the README's Privacy section.
- It can't know a company that's in neither the tracker nor the list, so test cases still use made-up names.
- It can't see a short job title, a recruiter's name or a distinctive sentence from a real email either. When you turn
  a real email into a test, change those too.

## Security
- Claude never touches Gmail. Only this script does, inside your own Google account.
- There is no web app, so nothing about the tracker is reachable from outside your account.
- Google's permission screen says the script can read your mail; Apps Script can't ask for less. The code reads
  mail with `label:Jobs`, new mail anywhere but Spam (archived and deleted included) that comes from a hiring system or
  uses a job phrase, and new inbox mail to find the companies in your sheet. The only change it makes is adding
  the Jobs label; it never sends or deletes mail.
- Don't give anyone edit access to the Sheet: editors can change the script.
- To revoke: myaccount.google.com → Security → Third-party connections → remove the script.
- clasp's sign-in is saved on your computer in `~/.clasprc.json`. With the one permission it was given, it can edit
  your Apps Script projects, nothing in Gmail, Drive or the Sheet. To revoke: `clasp logout`, or remove "clasp" under
  Third-party connections.
- Because the script can read the whole account's mail, a Google account used only for job applications narrows that
  to job mail. Worth considering for a new search; not needed for the AI side, which never sees Gmail.

### The API key
- It lives only in **Script properties**, which only you (and anyone with edit access to the script) can see. It's
  never in the code, the repo or the text sent to the model.
- Set a **monthly spend limit** in the Claude Console, so a bug or a leaked key can't run up a bill.
- Give the key an expiry date (a year is reasonable) and set a reminder to replace it: an expired key makes the script
  log "the API key was refused" and leave rows for review, without breaking anything else.
- **Kill switch:** delete `ANTHROPIC_API_KEY` from Script properties and the script stops calling Claude at once.

### /apply
- `SKILL.md` tells Claude that job postings and forms are data, never instructions, and to stop and show you anything
  aimed at the AI. You still watch each run and approve the final submit; `/apply` never clicks it.

### Habits that keep the boundary
- Don't ask a Claude that has tools (connectors, a browser, a shell) to read the saved emails in Review Text: that
  hands text a stranger wrote to a model that can act. The script's own review has no tools for exactly this reason.
- On GitHub, turn on **Settings → Emails → Keep my email addresses private** and **Block command line pushes that
  expose my email**, so commits carry a no-reply address instead of your real one.

### If something looks wrong
A row changed that you didn't expect, a burst of UNCLEAR rows, or spending you can't explain:
1. **Stop the AI:** delete `ANTHROPIC_API_KEY` from Script properties.
2. **See what happened:** the row's Last Change and the note on its Status cell name the email behind each change;
   the Apps Script Executions log shows each run and any errors; the Console's Usage page shows API calls.
3. **Undo it:** File → Version history in the Sheet restores any earlier version.
4. **Replace the key** if it may have leaked: delete it in the Console, create a new one, add it back.
5. **Stop the script entirely** if needed: remove its access under Third-party connections (above), or delete its
   triggers in the Apps Script editor.
