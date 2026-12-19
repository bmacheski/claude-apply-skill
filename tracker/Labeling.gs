// Adding the Jobs label: mail from hiring systems or with job phrases, and inbox mail from companies already in the sheet.
// Part of the tracker script; files load in the order listed in .clasp.example.json (filePushOrder).

// ---------- job sites and job phrases: the Jobs filter ----------
// The one list of hiring systems (applicant tracking and HR systems) and job boards that send mail for employers.
// Everything else is built from it: JOB_SITES and NOT_EMPLOYER, which stop a site's name being taken for the
// company, and the Gmail query labelJobSiteMail() searches each run. To add a site, add a line here.
//   name     pattern for the site's name in a sender or mail host ("greenhouse" in us.greenhouse-mail.io)
//   domains  where its mail comes from, for the query. Job boards have none: their alerts and ads would flood the label
//   payroll  it also sends payroll and benefits mail, so its mail is labeled only when it talks about an application
var JOB_SITE_LIST = [
  { name: 'greenhouse(?:-?mail)?', domains: ['greenhouse.io', 'greenhouse-mail.io'] },
  { name: 'myworkday(?:jobs)?|workday', domains: ['myworkday.com'] },
  { name: 'lever', domains: ['lever.co'] },
  { name: 'ashby(?:hq)?', domains: ['ashbyhq.com'] },
  { name: 'smartrecruiters', domains: ['smartrecruiters.com'] },
  { name: 'icims', domains: ['icims.com'] },
  { name: 'jobvite', domains: ['jobvite.com'] },
  { name: 'bamboohr', domains: ['bamboohr.com'], payroll: true },
  { name: 'rippling', domains: ['rippling.com'], payroll: true },
  { name: 'workable(?:mail)?', domains: ['workable.com', 'workablemail.com'] },
  { name: 'breezy', domains: ['breezy.hr'] },
  { name: 'recruitee', domains: ['recruitee.com'] },
  { name: 'jazzhr', domains: ['jazzhr.com'] },
  { name: 'applytojob', domains: ['applytojob.com'] },
  { name: 'paylocity', domains: ['paylocity.com'], payroll: true },
  { name: 'paycom', domains: ['paycomonline.net'], payroll: true },
  { name: 'dover', domains: ['dover.com'] },
  { name: 'wellfound', domains: ['wellfound.com'] },
  { name: 'clearco(?:mpany)?\\b', domains: ['clearcompany.com'] },
  { name: 'hirebridge', domains: ['hirebridge.com'] },
  { name: 'ultipro', domains: ['ultipro.com'], payroll: true },
  { name: '\\bukg\\b', domains: [], payroll: true },
  { name: 'dayforce', domains: ['dayforcehcm.com'], payroll: true },
  { name: 'isolved', domains: ['isolvedhire.com'], payroll: true },
  { name: 'appone', domains: ['appone.com'] },
  { name: 'paycor', domains: ['paycor.com'], payroll: true },
  { name: 'taleo', domains: ['taleo.net'] },
  { name: 'successfactors', domains: ['successfactors.com'] },
  { name: 'teamtailor', domains: ['teamtailor.com'] },
  { name: 'pinpoint', domains: ['pinpointhq.com'] },
  { name: 'comeet', domains: [] },
  { name: 'personio', domains: [] },
  { name: 'hireology', domains: ['hireology.com'] },
  { name: 'applicantpro', domains: ['applicantpro.com'] },
  { name: 'trinet', domains: ['trinet.com'], payroll: true },
  { name: 'zoho ?recruit', domains: ['zohorecruit.com'] },
  { name: 'freshteam', domains: ['freshteam.com'] },
  { name: 'careerplug', domains: ['careerplug.com'] },
  { name: 'workforcenow', domains: [], payroll: true },
  { name: '\\badp\\b', domains: ['adp.com'], payroll: true },
  { name: 'indeed', domains: [] },
  { name: 'linkedin', domains: [] },
  { name: 'ziprecruiter', domains: [] },
  { name: 'glassdoor', domains: [] },
];
// Shared mailbox names that say nothing about the employer either.
var SITE_NAMES = ['no-?reply', 'do-?not-?reply', 'notifications?'].concat(JOB_SITE_LIST.map(function (s) { return s.name; }));
// Phrases that mark job mail from anyone, a hiring system or not.
var JOB_PHRASES = ['thank you for applying', 'your application', 'application received', 'move forward', 'moving forward',
  'interview', 'candidacy', 'received your resume', 'interest in employment'];
// Words in order, any punctuation or spacing between them, as Gmail matches a quoted phrase.
var JOB_PHRASE = new RegExp('\\b(?:' + JOB_PHRASES.map(function (p) {
  return p.split(/\s+/).map(escapeRe).join('\\W+');
}).join('|') + ')\\b', 'i');

// The Gmail query for job mail: '{"thank you for applying" …} OR from:{greenhouse.io …}'.
function jobsFilterQuery() {
  var domains = [];
  JOB_SITE_LIST.forEach(function (s) { domains = domains.concat(s.domains); });
  return '{' + JOB_PHRASES.map(function (p) { return '"' + p + '"'; }).join(' ') + '} OR from:{' + domains.join(' ') + '}';
}
// Run from the Apps Script editor to print the query, e.g. to paste into a Gmail filter so mail is labeled the
// moment it arrives rather than at the next sync.
function logJobsFilter() { Logger.log(jobsFilterQuery()); }

// The JOB_SITE_LIST entry whose domain sent the email (subdomains included), or null.
function jobSiteFor(m) {
  var domain = senderAddress(m).split('@')[1] || '';
  for (var i = 0; i < JOB_SITE_LIST.length; i++) {
    var hit = JOB_SITE_LIST[i].domains.some(function (d) { return domain === d || domain.slice(-(d.length + 1)) === '.' + d; });
    if (hit) return JOB_SITE_LIST[i];
  }
  return null;
}
// True when the email matches the Jobs filter: sent by a hiring system, or using one of the job phrases.
// A payroll system's mail must also talk about an application, so pay stubs and benefits mail stay out.
function jobSiteMail(m) {
  var subject = String(m.getSubject() || '');
  var text = subject + '\n' + String(m.getPlainBody() || '').slice(0, 4000);
  if (ignoredSender(m, text)) return false;
  var site = jobSiteFor(m);
  if (site) return !site.payroll || JOB_TALK.test(text);
  return JOB_PHRASE.test(text);
}
// Adds the Jobs label to new mail that matches the filter, so no Gmail filter has to be kept by hand. Like a
// filter it looks past the inbox (archived or deleted mail counts, spam doesn't); adding the label is the only change.
function labelJobSiteMail(since) {
  var label = GmailApp.getUserLabelByName(JOBS_LABEL);
  if (!label) return [];
  var threads = searchAll('in:anywhere -in:spam -label:' + JOBS_LABEL + ' -from:me after:' + since +
    ' (' + jobsFilterQuery() + ')');
  var labeled = [];
  threads.forEach(function (t) {
    // The search matches whole threads; only a new message that matches counts.
    var hit = t.getMessages().some(function (m) { return m.getDate().getTime() / 1000 >= since && jobSiteMail(m); });
    if (!hit) return;
    t.addLabel(label);
    labeled.push(t);
  });
  if (labeled.length) Logger.log('Labeled ' + labeled.length + ' thread(s) ' + JOBS_LABEL + ' by the Jobs filter.');
  return labeled;
}

// ---------- labeling mail from companies you applied to ----------
// The Jobs filter guesses at job mail from sites and phrases, and each company words its mail differently.
// The sheet already lists every company you applied to, so inbox mail that names one of them in its sender,
// subject or "applying to …" text, and talks about an application, gets the Jobs label too. The only change this
// makes to mail is adding that label. A company's newsletter can still slip through; the sync then saves it for
// review rather than changing the row.
var JOB_TALK = /\b(appl(ied|ying|ications?)|candida(te|tes|cy)|positions?|interview\w*|r[eé]sum[eé]s?|hiring|recruit\w*|assessment)\b/i;
var LABEL_SCAN = 200;  // newest inbox threads read per run
function labelTrackedMail(sheet, since) {
  var label = GmailApp.getUserLabelByName(JOBS_LABEL);
  if (!label) return [];
  // Read the Company column once for the whole scan. Safe here: labeling only adds Gmail labels, never writes
  // rows, and the cache is gone before any row is matched for an update.
  companyCache = { sheet: null, names: null };
  try {
    var threads = GmailApp.search('in:inbox -in:spam -label:' + JOBS_LABEL + ' -from:me after:' + since, 0, LABEL_SCAN);
    var labeled = [];
    threads.forEach(function (t) {
      var hit = t.getMessages().some(function (m) {
        return m.getDate().getTime() / 1000 >= since && namesTrackedCompany(sheet, m);
      });
      if (!hit) return;
      t.addLabel(label);
      labeled.push(t);
    });
    if (labeled.length) Logger.log('Labeled ' + labeled.length + ' thread(s) ' + JOBS_LABEL + ' by company name.');
    return labeled;
  } finally {
    companyCache = null;
  }
}
// True when the email comes from or names a company in the sheet and talks about an application.
// A company merely mentioned deep in the body (a news story, a receipt) doesn't count.
function namesTrackedCompany(sheet, m) {
  var subject = String(m.getSubject() || '');
  var body = String(m.getPlainBody() || '').slice(0, 4000);
  var text = subject + '\n' + body;
  if (!JOB_TALK.test(text) || ignoredSender(m, text)) return false;
  var named = namedCompany(m, subject, body);
  if (named && matchCompany(sheet, normalize(named)).length) return true;
  return matchCompany(sheet, normalize(m.getFrom() + ' ' + subject)).length > 0;
}

// Sender names that are an address, a no-reply box or a job site (applicant tracking system), not the company.
// Built from JOB_SITE_LIST; a name matches anywhere in the text ("us.greenhouse-mail.io", "Workday Notifications").
var JOB_SITES = new RegExp(SITE_NAMES.map(function (n) { return '(?:' + n + ')'; }).join('|'), 'i');
// A department with no company name: "Human Resources", "Hiring Team", "Talent Acquisition".
var DEPARTMENT_ONLY = /^(the )?(human resources|hr|people( operations| ops| team)?|talent( acquisition)?( team)?|recruit(ing|ment|er)s?( team)?|hiring( team| manager)?|careers?( team)?|jobs|team|admin(istrator)?|support|applications?)$/i;
// A sender name that reads like a subject line, not a name: "Update on your Larkspur Application",
// "Thank you for applying", "Your application status". Some job sites put the subject in the From name.
var SENTENCE_SENDER = /\b(your|you|thank(s| you)?|applying|application|update (on|about|from|regarding)|regarding|status|interview|candidacy)\b|[!?:]/i;
function usableSender(s) {
  s = String(s || '').trim();
  return !!s && s.indexOf('@') < 0 && !JOB_SITES.test(s) && !DEPARTMENT_ONLY.test(s) && !SENTENCE_SENDER.test(s);
}

// Keep a captured name only if it's short and not a phrase like "the role" / "joining our team".
function cleanName(s, maxWords) {
  s = String(s || '').replace(/\s+/g, ' ').replace(/^[\s"'“”]+|[\s"'“”!.,:;-]+$/g, '').trim();
  if (!s || /^(the|our|this|a|an|joining|working|being|us|you|your|interest|considering|applying)\b/i.test(s)) return '';
  return s.split(' ').length <= maxWords ? s : '';
}
