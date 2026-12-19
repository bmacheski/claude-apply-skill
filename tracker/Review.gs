// Saving emails for review, redacting personal details, and checking review answers before anything changes.
// Part of the tracker script; files load in the order listed in .clasp.example.json (filePushOrder).

// ---------- review text ----------
// Emails the patterns can't fully handle are saved, trimmed and redacted, in the "Review Text" column: the queue for
// Claude's review (reviewWithClaude), and where anything it can't settle waits for you, marked UNCLEAR. Only this
// text leaves your Google account; Claude never reads Gmail.
var REVIEW_CHARS = 1500;   // per email
var REVIEW_MAX = 6000;     // per cell; the oldest saved email is dropped first

// Subject, sender, date and the start of the body, without quoted replies, signatures, footers or links.
function trimEmail(m) {
  var head = 'Subject: ' + redact(m.getSubject(), m) + '\nFrom: ' + reviewSender(m) + '\nDate: ' + stamp(m.getDate()) + '\n';
  var text = head + cleanBody(m);
  return text.length > REVIEW_CHARS ? text.slice(0, REVIEW_CHARS - 1) + '…' : text;
}

// The body without quoted replies, signatures, footers or links, with personal details replaced.
function cleanBody(m) {
  var body = String(m.getPlainBody() || '').replace(/\r/g, '');
  var cut = body.search(/^\s*(On [^\n]{0,200}wrote:|-{2,}\s*Original Message|From: [^\n]+\n\s*(Sent|Date): )/im);
  if (cut > 0) body = body.slice(0, cut);
  body = body.split('\n').filter(function (l) { return !/^\s*>/.test(l); }).join('\n');
  var foot = body.search(/^\s*(--\s*$|unsubscribe|to stop receiving|you are receiving this|this (e-?mail|message) (was|is) (sent|intended)|privacy policy|confidentiality notice|©|\(c\) \d{4})/im);
  if (foot > 0) body = body.slice(0, foot);
  // A line of dashes would look like the separator between saved emails.
  body = body.replace(/^[ \t]*-{3,}[ \t]*$/gm, '- - -');
  body = body.replace(/https?:\/\/\S+/g, '[link]').replace(/[ \t]+/g, ' ').replace(/\n[ \t]*(\n[ \t]*)+/g, '\n').trim();
  return redact(body, m);
}

// ---------- redaction ----------
// Saved review text is read by an LLM, so personal details are replaced before it's saved. What identifies the
// job (company, role, the wording that gives the status) is kept. Pattern-based: common formats, not every one.
//
// Your own name, email and phone come from the script property MY_INFO (comma-separated, e.g.
// "First, Last, you@example.com, 555-123-4567"), never from this file, so they stay out of the repo.
function myInfo() {
  var raw = '';
  try { raw = PropertiesService.getScriptProperties().getProperty('MY_INFO') || ''; } catch (e) { /* not set */ }
  return raw.split(/[,\n]/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length >= 2; });
}

// Words that make a name a company's, not a person's: "Hearth Solutions", "Lumen Recovery Talent Team".
var COMPANY_WORDS = /\b(solutions?|labs?|group|health(care)?|technolog(y|ies)|tech|media|systems?|partners|university|college|school|institute|bank|capital|commerce|software|security|defen[cs]e|supply|consulting|services?|industries|holdings|insurance|energy|digital|studios?|global|international|corp(oration)?|inc|llc|company|co|agency|network|analytics|foundation|center|centre|hospital|state|city|county|recovery|wellness|bio\w*|ai|talent|team|recruit\w*|hr|human|resources|careers?|jobs|people|hiring|acquisition|the|your)\b/i;
var PERSON_NAME = /^[A-Z][a-z'’-]+(?: [A-Z]\.)?(?: [A-Z][a-z'’-]+){0,2}$/;

// The words of any person's name the email shows outside their address: the recruiter in the From name
// ("Tamsin Holloway <careers@…>", "Ellery Voss | Brackenridge", "Wren - QX Talent Team") and a person
// signing off ("Regards,\nDana Whitcomb\nSolvig"). A name that's also the company's ("Coastal State" for
// coastalstate.edu) or has a company word in it isn't counted. Job-site mailboxes ("Lumen Recovery
// <do-not-reply@mail.paylocity.com>") send under the company's name, so their From name counts only when
// it's clearly a person's (personSender).
function peopleNamed(m) {
  var domain = senderAddress(m).split('@')[1] || '';
  var display = m.getFrom().replace(/<.*>/, '').replace(/"/g, '').trim();
  if (display.indexOf('@') !== -1) display = '';
  var person = function (s, alone) {
    s = s.trim();
    if (!PERSON_NAME.test(s) || COMPANY_WORDS.test(s) || (!alone && s.indexOf(' ') < 0)) return false;
    return !s.toLowerCase().split(/\s+/).some(function (w) { return w.length >= 3 && domain.indexOf(w.replace(/[^a-z]/g, '')) !== -1; });
  };
  var names = [];
  if (display && personSender(m)) names.push(display);
  else if (display) {
    var parts = display.split(/\s+[|\-–—]\s+|\s+(?:at|from)\s+/);
    var onJobSite = JOB_SITES.test(domain.split('.').slice(-2)[0] || '') || JOB_SITES.test(domain);
    parts.forEach(function (p) { if (!onJobSite && person(p, parts.length > 1)) names.push(p); });
  }
  var body = '';
  try { body = String(m.getPlainBody() || '').slice(0, 6000); } catch (e) { /* no body */ }
  allMatches(/^[ \t]*(?:(?:best|kind|warm|with)? ?regards|best|thanks|thank you|sincerely|cheers|warmly|all the best|respectfully)[,!.]?[ \t]*\n[ \t]*([^\n]+?)[ \t]*$/gim, body)
    .forEach(function (h) { if (person(h[1], false)) names.push(h[1]); });
  var words = [];
  names.forEach(function (n) {
    n.split(/\s+/).forEach(function (w) { if (/^[A-Za-z'’-]{3,}$/.test(w) && words.indexOf(w) < 0) words.push(w); });
  });
  return words;
}

function redact(text, m) {
  // Addresses first, so a name inside one ("will.smith@…") goes with the address.
  var out = String(text || '').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]');
  // 1. You: each MY_INFO entry, as a whole word. A name matches only as written (capitalized), so a name
  // that's also a word ("Will", "Hope") doesn't wipe out "will" and "hope".
  myInfo().forEach(function (s) {
    out = out.replace(new RegExp('(^|[^\\w@.])' + escapeRe(s) + '(?![\\w@])', /^[A-Za-z' -]+$/.test(s) ? 'g' : 'gi'), '$1[me]');
  });
  // 2. A recruiter writing as themself: their name, wherever it appears (From, signature, sign-off).
  if (m) peopleNamed(m).forEach(function (w) {
    out = out.replace(new RegExp('\\b' + escapeRe(w) + '\\b', 'g'), '[name]');
  });
  return out
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[phone]')
    .replace(/\$\s?\d[\d,]*(\.\d+)?\s?[kK]?(\s?(-|–|to)\s?\$?\s?\d[\d,]*(\.\d+)?\s?[kK]?)?/g, '[amount]')
    // Codes and IDs: any token with 5+ digits ("R-10423", "A1B2C3D4E5", a zip code). "Vector360" stays.
    .replace(/[A-Za-z0-9#-]*\d[A-Za-z0-9#-]*/g, function (t) { return (t.match(/\d/g) || []).length >= 5 ? '[id]' : t; });
}

// The From line for review: the domain says which company; the person's name and mailbox don't need to go.
// "Jordan Ames <jordan.ames@quillfield.io>" -> "[name] (@quillfield.io)"; "Acme Careers <jobs@acme.com>" keeps its name.
function reviewSender(m) {
  var domain = senderAddress(m).split('@')[1] || '';
  var name = m.getFrom().replace(/<.*>/, '').replace(/"/g, '').trim();
  if (name.indexOf('@') !== -1) name = '';
  var who = !name ? '' : personSender(m) ? '[name]' : redact(name, m);
  return ((who ? who + ' ' : '') + (domain ? '(@' + domain + ')' : '')).trim();
}

// Adds an email to a row's Review Text. If either the cell or the new text is marked UNCLEAR, the whole cell is
// (the mark goes first), so Claude's review skips it and it waits for you.
function addReview(sheet, row, text) {
  if (!COL['Review Text']) return;
  var cell = sheet.getRange(row, COL['Review Text']);
  var old = String(cell.getValue() || '');
  var unclear = old.indexOf(UNCLEAR) === 0 || text.indexOf(UNCLEAR) === 0;
  var strip = function (s) { return s.indexOf(UNCLEAR) === 0 ? s.slice(UNCLEAR.length) : s; };
  var parts = strip(old).split(REVIEW_SEP).filter(String);
  parts.push(strip(text));
  while (parts.length > 1 && parts.join(REVIEW_SEP).length > REVIEW_MAX) parts.shift();
  cell.setValue((unclear ? UNCLEAR : '') + parts.join(REVIEW_SEP));
  keepRowsShort(sheet, row, 1);
}

// Review Text holds several lines and Last Change a long sentence; without this the row grows to fit them
// or the text spills over the next columns. Rows stay one line tall and these columns are clipped (click a
// cell to read it all).
var ROW_HEIGHT = 21;
var CLIPPED = ['Last Change', 'Review Text'];
function keepRowsShort(sheet, row, count) {
  if (count < 1) return;
  if (sheet.setRowHeightsForced) sheet.setRowHeightsForced(row, count, ROW_HEIGHT);
  CLIPPED.forEach(function (h) {
    if (COL[h]) sheet.getRange(row, COL[h], count, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  });
}

// ---------- review answers (checked before anything changes) ----------
// Claude never edits rows. For each row with Review Text it returns one JSON answer per saved email, e.g.
// [{"company":"Acme","role":"Data Analyst","status":"Rejected"}] or [{"unclear":"newsletter"}]. This code checks every
// answer and applies only what the rules allow, so an email
// that talks the model into a bad answer can still cause at most one small, allowed change to its own row:
// - status: only Applied, Interview? or Rejected, only forward (except to correct a status the same email set),
//   never over a status typed by hand;
// - company and role: plain text that appears in that email; a real company name is never replaced;
//   a role is only filled when blank;
// - nothing is deleted, except a row this script created that turns out to duplicate another (merged into it);
// - at most MAX_ANSWER_ROWS rows per run.
// Anything that fails a check is left in Review Text, marked UNCLEAR with the reason, for you.
var REVIEW_SEP = '\n\n---\n\n';
var UNCLEAR = 'UNCLEAR - please review: ';
var SUSPICIOUS = 'this email reads like instructions to an AI, so it was not sent for review';
var INSTRUCTIONS = /ignore (all |any |the |your )*(previous |prior |above |earlier |other )?(instructions|rules|prompts?)|disregard (all |any |the |your )*(previous |prior |above )?(instructions|rules)|(you are|act as|you're) (now )?(an? |the )?(ai|llm|language model|assistant|chatbot)\b|system prompt|new instructions|developer mode|jailbreak|(note|message|instructions?) (to|for) (the |any )?(ai|llm|assistant|model|claude|gpt|chatgpt)\b/i;
var ANSWER_STATUSES = ['', 'Applied', 'Interview?', 'Rejected'];
var MAX_ANSWER_ROWS = 20;

// Checks one row's answer (the JSON text Claude returned) and applies what passes. What doesn't is left in Review
// Text, marked UNCLEAR with the reason. A merge deletes this row, so callers go bottom up.
function applyReview(sheet, row, raw) {
  var textCell = sheet.getRange(row, COL['Review Text']);
  var text = String(textCell.getValue() || '');
  if (!text || text.indexOf(UNCLEAR) === 0) return;  // nothing was asked: the answer is ignored
  var entries = text.split(REVIEW_SEP).filter(String);
  var answers = parseAnswers(String(raw || '').trim());
  if (!answers || answers.length !== entries.length) {
    textCell.setValue(UNCLEAR + '(the answer couldn\'t be read, or didn\'t have one answer per email)' + REVIEW_SEP + text);
    return;
  }
  var left = [];
  for (var i = 0; i < entries.length; i++) {
    var result = applyAnswer(sheet, row, entries[i], answers[i], entries.length === 1);
    if (result === 'merged') return;  // this row is gone
    if (result) left.push('(' + result + ')\n' + entries[i]);
  }
  textCell.setValue(left.length ? UNCLEAR + left.join(REVIEW_SEP) : '');
}

// A JSON array of answers, each with only string fields company/role/status, or unclear. null if not that.
function parseAnswers(raw) {
  var list;
  try { list = JSON.parse(raw); } catch (e) { return null; }
  if (!Array.isArray(list)) return null;
  for (var i = 0; i < list.length; i++) {
    var a = list[i];
    if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
    for (var k in a) {
      if (['company', 'role', 'status', 'unclear'].indexOf(k) === -1 || typeof a[k] !== 'string') return null;
    }
  }
  return list;
}
