// Reading the company, role and sender out of an email, and finding the rows it could be about.
// Part of the tracker script; files load in the order listed in .clasp.example.json (filePushOrder).

// Every match of a global regex, in order.
function allMatches(re, text) {
  var out = [], hit;
  re.lastIndex = 0;
  while ((hit = re.exec(text))) { out.push(hit); if (hit[0] === '') re.lastIndex++; }
  return out;
}

// A legal suffix right after a captured name: "Acme" + ", P.A." / " Inc." / ", LLC".
var LEGAL_SUFFIX = /^,? (?:Inc|LLC|L\.L\.C|P\.A|P\.C|Corp|Co|Ltd|PLLC)\b\.?/;

function companyFromText(subject, body) {
  var NAME = '([^!.\\n,|:]+)';
  var pats = [
    '(?:applying|application|applied) (?:to|at|with) ' + NAME,
    '(?:interest in|thanks from|welcome to) ' + NAME,
    '(?:position|role|opportunity|opening|career|job) (?:at|with) ' + NAME,
    'application for [^.!\\n]+? at ' + NAME,
    '(?:next steps|interview|chat|call|conversation|update) (?:with|from|at) ' + NAME
  ];
  var texts = [subject, String(body || '').slice(0, 2000)];
  for (var t = 0; t < texts.length; t++) {
    for (var p = 0; p < pats.length; p++) {
      var hits = allMatches(new RegExp(pats[p], 'gi'), texts[t]);
      for (var h = 0; h < hits.length; h++) {
        var name = cleanName(hits[h][1].replace(/\s+(team|careers|recruiting)$/i, ''), 5);
        if (!name) continue;
        var after = texts[t].slice(hits[h].index + hits[h][0].length);
        // A name that continues past a comma: "Bauch" + ", Lehner and Mueller".
        var more = after.match(LISTED_NAMES);
        if (more) { name += more[0]; after = after.slice(more[0].length); }
        var suffix = after.match(LEGAL_SUFFIX);
        return suffix ? name + suffix[0] : name;
      }
    }
  }
  // Last resort, the subject's lead: "Acme: interview for ...", "Acme | Engineer", "Acme - Application Received".
  // A colon or bar wins over a dash; with dashes only, the last " - " splits, so "Reilly - Kuvalis - Update" keeps the name.
  var lead = subject.match(/^\s*([^:|]+?)\s*:\s/) || subject.match(/^\s*([^|]+?)\s+\|\s/) || subject.match(/^\s*(.+)\s+[-–]\s/);
  // A sentence about the application is not a name: "Update on your Acme Application", "Your application status".
  var leadName = lead && !/^(re|fwd?|reminder|update|action required)$/i.test(lead[1].trim()) &&
    !/\b(your|our|my|application|applying|update on|regarding|thank)\b/i.test(lead[1]) && cleanName(lead[1], 6);
  return leadName || '';
}

// Firm names listed with commas and a final "and": ", Lehner and Mueller", ", Abshire-Fritsch and Donnelly".
// Case-sensitive on purpose: each part must be capitalized, so "Acme, and we'll be in touch" stays "Acme".
var LISTED_NAMES = /^(?:, [A-Z][\w'&-]*(?: [A-Z][\w'&-]*)*)+,? and [A-Z][\w'&-]*(?: [A-Z][\w'&-]*)*/;

// One character of a role title: anything but . ! or newline, except the dot in "Jr." / "Sr.",
// and never the start of " for " (so "your application for the X role" doesn't swallow "application for").
// A parenthesized part ("(Full Stack, Back End or Front End)") is taken whole, so a comma inside it doesn't end the role.
var ROLE_TEXT = '((?:\\([^()\\n]*\\)|\\b(?:Jr|Sr|Mgr)\\.(?= )|(?! for )[^.!\\n(])+?)';

// End of a role that runs on into the sentence: "... at Brennick", "... and are reviewing", "..., and we're".
var ROLE_END = ' at | and (?:are|is|will|we|our)\\b|, and '
function roleFromText(text, company) {
  // Plain-text email wraps long lines with a trailing space ("Software Developer II \n- ENT"): join those.
  text = String(text || '').replace(/[ \t]+\n(?=[^\n])/g, ' ');
  var pats = [
    'for (?:the|our|your) ' + ROLE_TEXT + ' (?:role|position|opening|opportunity)\\b',
    '(?:role|position) of ' + ROLE_TEXT + '(?=' + ROLE_END + '|[.!\\n,]|$)',
    'application for (?:the )?' + ROLE_TEXT + '(?: role| position|' + ROLE_END + '|[.!\\n]|$)',
    'applying (?:for|to) (?:the )?' + ROLE_TEXT + ' (?:role|position|opening|at)\\b',
    'interview for (?:the )?' + ROLE_TEXT + '(?: role| position| at |[.!\\n]|$)',
    '\\b(?:the|our) ' + ROLE_TEXT + ' (?:role|position|opening)\\b',
    // "your interest in the Software Engineer III in the Digital Services division" (not "in the position")
    'interest in (?:the|our) (?!(?:role|position|opening|opportunity|company|team)\\b)' + ROLE_TEXT +
      '(?= in the | at |[.!\\n,]|$)'
  ];
  for (var p = 0; p < pats.length; p++) {
    var hits = allMatches(new RegExp(pats[p], 'gi'), text);
    for (var h = 0; h < hits.length; h++) {
      var role = cleanName(tidyRole(hits[h][1]), 10);
      // A title has a capitalized word ("iOS Engineer"); "time you took to review our" is a sentence.
      if (!role || !/(^|[\s(\/-])[A-Z]/.test(role)) continue;
      // "your application for Verdant": that's the company, not a role.
      if (company && normalize(role) === normalize(company)) continue;
      return role;
    }
  }
  return '';
}

// What follows a role title in a sentence and isn't part of it: a requisition ID ("(R-10423)", "(Req 4411)")
// and the rest of the sentence ("… has been received", "… and will be in touch"). "(React Native)" stays.
function tidyRole(s) {
  return String(s || '')
    // A lead-in caught with the title: "recent application to the X", "position X", "post of *X*".
    .replace(/^(?:.*\s)?(?:application|applying)\s+(?:to|for)\s+(?:the|our|a|an)\s+/i, '')
    .replace(/^(?:position|role|job|post)\s+(?:of\s+)?(?=[*_]*[A-Z])/, '')
    .replace(/^[\s*_`]+|[\s*_`]+$/g, '')  // bold/italic markers: "*Systems Integrator*"
    .replace(/\s+(?:has been|have been|was|is|will|and will|and we|and our|and are|and I)\b.*$/i, '')
    .replace(/\s*\((?:[a-z]{0,4}[-#: ]{0,3})?\d[\w-]*\)\s*$/i, '')
    .replace(/\s+[-–]\s*\d{3,}$/, '')       // a requisition number: "Front End Developer II (Remote) - 88412"
    .replace(/\s+\d{4,}$/, '')               // "Software Developer II - ENT 51207"
    .replace(/\s+(?:at|with|for|in)$/i, ''); // "Frontend Engineer at" (the company was on the next line)
}

// "Site Reliability Engineer - Orrin Systems" -> "Site Reliability Engineer" when the tail is the company.
function dropCompany(role, company) {
  var hit = String(role || '').match(/^(.+?)\s+[-–|@]\s+(.+)$/);
  if (!hit || !company) return role;
  var tail = normalize(hit[2]), name = normalize(company);
  return tail && name && (tail === name || containsWord(name, tail) || containsWord(tail, name)) ? hit[1] : role;
}

// The sender's display name without "Hiring Team" etc.: "Zentro Hiring Team" -> "Zentro".
function senderName(m) {
  var name = m.getFrom().replace(/<.*>/, '').replace(/"/g, '').trim();
  return name.replace(/\s*(hiring|recruiting|recruitment|talent acquisition|talent|careers|jobs|people|hr|human resources)(\s+team)?\s*$/i, '')
    .trim() || name;  // a sender that's only "Hiring Team" keeps its name
}

// The sender's address and its domain's main label: "Jordan Ames <jordan.ames@quillfield.io>" -> "quillfield".
function senderAddress(m) {
  var a = m.getFrom().match(/<([^>]+)>/);
  return (a ? a[1] : m.getFrom()).trim().toLowerCase();
}
var MAIL_HOSTS = /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|me|aol|proton|protonmail)$/;
function domainLabel(m) {
  var parts = senderAddress(m).split('@')[1];
  if (!parts) return '';
  parts = parts.split('.');
  var label = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  return JOB_SITES.test(label) || MAIL_HOSTS.test(label) ? '' : label;
}
// A job site's mailbox named for the company: "larkspur@myworkday.com" -> "larkspur". Not a shared box
// (no-reply, notifications, jobs, careers...) and not on a mail host such as gmail, where it's a person.
var SHARED_BOX = /^(no-?reply|do-?not-?reply|notifications?|alerts?|jobs|careers|recruit(ing|ment)?|talent|hr|hiring|support|info|mail(er)?|team|apply|applications?|candidates?)$/;
function mailboxLabel(m) {
  var parts = senderAddress(m).split('@');
  var host = (parts[1] || '').split('.');
  var hostLabel = host.length >= 2 ? host[host.length - 2] : host[0];
  if (!JOB_SITES.test(hostLabel)) return '';
  var first = parts[0].split(/[.+]/)[0];
  var local = (first.length >= 3 ? first : parts[0]).replace(/[^a-z0-9]/g, '');
  return local.length >= 3 && !SHARED_BOX.test(parts[0]) && !JOB_SITES.test(local) ? local : '';
}

// A person writing from their work address ("Jordan Ames <jordan.ames@quillfield.io>",
// "Devin Castellano <dcastellano@…>"): their first or last name is in the address, and their name isn't the
// domain. Their name is not the company.
function personSender(m) {
  var name = m.getFrom().replace(/<.*>/, '').replace(/"/g, '').trim();
  var local = senderAddress(m).split('@')[0];
  var compact = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  var domain = senderAddress(m).split('@')[1] || '';
  if (!compact || domain.indexOf(compact) !== -1) return false;
  // "Stonebridge Utilities <stonebridge@myworkday.com>": a job site's mailbox named for the company.
  var box = mailboxLabel(m);
  if (box && compact.indexOf(box) === 0) return false;
  // "Priya Nandakumar <corvex@myworkday.com>": a company's job-site mailbox sent under a person's name.
  if (box && name.indexOf('@') < 0 && /^[A-Z][a-z'-]+(?: [A-Z][a-z'-]+){1,2}$/.test(name) &&
      !JOB_SITES.test(name) && !DEPARTMENT_ONLY.test(senderName(m))) return true;
  var words = name.toLowerCase().split(/\s+/);
  // "Zentro Careers <zentro@zentro.com>": a word of the name is the domain, so it's the company talking.
  if (words.length > 3 || words.some(function (w) { return w.length >= 3 && domain.indexOf(w) !== -1; })) return false;
  return words.some(function (w, i) {
    return /^[a-z]+$/.test(w) && w.length >= (i === 0 ? 2 : 3) && local.indexOf(w) !== -1;
  });
}

// The company named in the email whose letters spell the sender's domain: "Ostrow Group" for ostrowgroup.com,
// "Heron Point" for heronpoint.co. Strong evidence, since it agrees with where the email came from.
// Also the job-site mailbox named for the company ("Larkspur" for larkspur@myworkday.com).
function domainCompany(m, subject, body) {
  var label = domainLabel(m) || mailboxLabel(m);
  if (label.length < 3) return '';
  var text = subject + '\n' + String(body || '').slice(0, 4000);
  var words = allMatches(/[A-Z][\w'&-]*|&/g, text);
  for (var i = 0; i < words.length; i++) {
    var name = '', compact = '';
    for (var k = i; k < Math.min(i + 4, words.length); k++) {
      // Only words next to each other on one line make up a name.
      if (k > i && !/^ +$/.test(text.slice(words[k - 1].index + words[k - 1][0].length, words[k].index))) break;
      name += (k > i ? ' ' : '') + words[k][0];
      compact += words[k][0].toLowerCase().replace(/[^a-z0-9]/g, '');
      if (compact === label) return longerName(name, body);
      // An abbreviated domain: "northvalebio" for "Northvale Biosource" (a whole word, then 2+ letters of the next).
      if (k > i && compact.indexOf(label) === 0 && label.length - (compact.length - words[k][0].length) >= 2)
        return longerName(name, body);
      if (label.indexOf(compact) !== 0) break;
    }
  }
  return '';
}

// The company's full name when the email signs off with it: "Tollway" -> "Tollway Commerce" from
// "Tollway Commerce Talent Team". Only a name that starts with the one already found.
var SIGNOFF = /^[ \t]*([A-Z][\w'&-]*(?: [A-Z][\w'&-]*){0,4}?)(?: Global)? (?:Talent Acquisition|Talent Team|Recruiting(?: Team)?|Hiring Team|HR|Human Resources)[ \t]*$/gm;
function longerName(name, body) {
  var hits = allMatches(SIGNOFF, String(body || '').slice(0, 4000));
  for (var i = hits.length - 1; i >= 0; i--) {
    var full = hits[i][1];
    if (full.length > name.length && full.indexOf(name + ' ') === 0) return full;
  }
  return name;
}

// The company the email is about: the sender's name, or (for a no-reply, job-site or person sender) the name
// in the email that matches the sender's domain, else the name the text gives ("Thank you for applying to Acme").
function namedCompany(m, subject, body) {
  var sender = senderName(m);
  var bare = sender === sender.toLowerCase() && sender.replace(/[^a-z0-9]/g, '') === mailboxLabel(m);
  if (usableSender(sender) && !personSender(m) && !bare) return sender;
  var fromDomain = domainCompany(m, subject, body), fromText = companyFromText(subject, body);
  // The text may give the fuller name: "Harlow" from harlow+autoreply@…, "position at Harlow University".
  if (fromDomain && fromText.indexOf(fromDomain + ' ') === 0 && fromText.split(' ').length <= 4) return fromText;
  return fromDomain || fromText;
}

// The rows for the company the email is about ([] if none). The company the email names ("applying to Acme")
// wins over a word that merely appears somewhere ("Software Engineer" vs a company called "Software");
// then the sender and subject; then the body; last, a shortened name (see shortNameRows).
function findRows(sheet, m, subject, body) {
  var named = namedCompany(m, subject, body);
  var rows = named ? matchCompany(sheet, normalize(named)) : [];
  if (!rows.length) rows = matchCompany(sheet, normalize(m.getFrom() + ' ' + subject));
  if (!rows.length) rows = matchCompany(sheet, normalize(subject + '\n' + body));
  if (!rows.length) rows = shortNameRows(sheet, normalize((named || '') + ' ' + m.getFrom() + ' ' + subject), subject + '\n' + body);
  return rows;
}

// Emails often use a shorter name than the posting: "Harbor HR" writes about a row saved as "Harbor Builders".
// When no full name matched, a row counts if the first word of its company name is in the sender or subject
// AND its role is in the email. Both are needed: the first word alone is too weak ("Sterling" could be two
// different companies), and the role check keeps an unrelated email from landing on the wrong row.
// Without this, the email added a duplicate row with no link.
var SHORT_NAME_SKIP = ['the', 'new', 'first', 'united', 'american', 'national', 'global', 'general', 'north', 'south',
  'east', 'west', 'central', 'great', 'all', 'one', 'our', 'your', 'team', 'jobs', 'careers', 'talent', 'hiring'];
function shortNameRows(sheet, haystack, text) {
  if (!COL['Role']) return [];
  var names = companyNameRows(sheet);
  var hay = normalize(text);
  var rows = [];
  names.forEach(function (list, i) {
    var first = (list[0] || '').split(' ')[0];
    if (first.length < 3 || first === list[0] || SHORT_NAME_SKIP.indexOf(first) !== -1) return;
    if (!containsWord(haystack, first)) return;
    var role = normalize(String(sheet.getRange(i + 2, COL['Role']).getValue() || ''));
    if (role.length >= 3 && containsWord(hay, role)) rows.push(i + 2);
  });
  return rows;
}

// True when you sent the message yourself (a reply in a thread labeled Jobs): it is not mail from an employer.
// Your address is any MY_INFO entry that looks like an email. (Not Session.getEffectiveUser(): that needs a new
// permission, and the hourly trigger would stop until it was approved.)
function sentByMe(m) {
  var from = senderAddress(m);
  return myInfo().some(function (s) { return s.indexOf('@') > 0 && s.toLowerCase() === from; });
}
