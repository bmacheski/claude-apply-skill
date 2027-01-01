// Example tests: real situations from the tracker, written with made-up names. When a real email gets parsed
// wrong, add a made-up version of it here (fake company, people, job title and job IDs; reword anything distinctive)
// with what the row should say, then fix the tracker script until npm test passes. Never put real companies or names in this repo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sync } = require('./harness');

test('bare no-reply sender: company and role come from the email text', () => {
  const { sheet } = sync([], [{
    from: 'no-reply@us.greenhouse-mail.io',
    subject: 'Thank you for applying to Vector360!',
    body: 'Hi Sam,\n\nThank you again for your interest in Vector360.\n\nI regret to share that we have decided not to proceed with your candidacy for the Junior AI and Workflow Engineer role.\n\nWhile we found your qualifications to be impressive, we have decided to move ahead with another candidate.',
  }]);
  const [row] = sheet.rows();
  assert.equal(row.Company, 'Vector360');
  assert.equal(row.Role, 'Junior AI and Workflow Engineer');
  assert.equal(row.Status, 'Rejected');
  assert.equal(row['Posting Link'], 'NA');
});

test('a named sender like "Zentro Hiring Team" becomes the company "Zentro"', () => {
  const { sheet } = sync([], [{
    from: '"Zentro Hiring Team" <jobs@zentro.example>',
    subject: 'Thanks for applying',
    body: 'We received your application and will be in touch.',
  }]);
  assert.equal(sheet.rows()[0].Company, 'Zentro');
  assert.equal(sheet.rows()[0].Status, 'Applied');
});

test('a rejection for a company already in the sheet updates that row, no new row', () => {
  const { sheet } = sync([
    ['11/27/2026', 'Skyline Systems', 'Automation Specialist', 'Applied', 'https://example.com/job'],
  ], [{
    from: 'Skyline Systems Recruiting <no-reply@skyline.example>',
    subject: 'Your application to Skyline Systems',
    body: 'Unfortunately, we have decided to move forward with other candidates.',
  }]);
  assert.equal(sheet.rows().length, 1);
  assert.equal(sheet.rows()[0].Status, 'Rejected');
  assert.match(sheet.rows()[0]['Last Change'], /Rejected: email/);
});

test('a short name like "Ark" does not match an email that only says "Parkway"', () => {
  const { sheet } = sync([
    ['12/2/2026', 'Ark', 'Research Assistant', 'Applied'],
  ], [{
    from: 'Parkway Careers <careers@parkway.example>',
    subject: 'Thank you for applying to Parkway',
    body: 'Welcome to parkway.example, we received your application.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Applied');
  assert.equal(sheet.rows().length, 2, 'Parkway gets its own row');
});

test('"The Lakeside Center (Northfield)" matches an email that only says Northfield', () => {
  const { sheet } = sync([
    ['11/21/2026', 'The Lakeside Center (Northfield)', 'Applications Analyst', 'Applied'],
  ], [{
    from: 'Northfield University <no-reply@northfield.example>',
    subject: 'Update on your application',
    body: 'We regret to inform you that the position has been filled.',
  }]);
  assert.equal(sheet.rows().length, 1);
  assert.equal(sheet.rows()[0].Status, 'Rejected');
});

test('statuses only move forward: an "application received" email after a rejection changes nothing', () => {
  const { sheet } = sync([
    ['11/19/2026', 'Bluebird Coffee', 'Application Developer', 'Rejected', 'NA'],
  ], [{
    from: 'Bluebird Coffee <no-reply@bluebird.example>',
    subject: 'Thank you for applying to Bluebird Coffee',
    body: 'We have received your application.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Rejected');
});

test('known limit: a company name under 3 letters (e.g. "HP") is never matched, so its email gets a new row', () => {
  // On purpose: short names would match far too much text. Fix such rows by hand.
  const { sheet } = sync([['11/20/2026', 'HP', 'Engineer', 'Applied']], [{
    from: 'HP Careers <careers@hp.example>', subject: 'Your application to HP', body: 'Unfortunately we will not be moving forward.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Applied');
  assert.equal(sheet.rows().length, 2);
});

test('a status you typed by hand (Offer) is never overwritten', () => {
  const { sheet } = sync([
    ['11/14/2026', 'Ridgeway Robotics', 'Integration Engineer', 'Offer'],
  ], [{
    from: 'Ridgeway Robotics <no-reply@ridgeway.example>',
    subject: 'Update',
    body: 'Unfortunately we will not be moving forward.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Offer');
});

test('firm names with commas and "and": "Bauch, Lehner and Mueller" is kept whole', () => {
  const { sheet } = sync([], [{
    from: 'no-reply@us.greenhouse-mail.io',
    subject: 'Thank you for applying to Bauch, Lehner and Mueller!',
    body: 'We have received your application for the Data Analyst role.',
  }]);
  assert.equal(sheet.rows()[0].Company, 'Bauch, Lehner and Mueller');
});

test('a first name after a comma is not part of the company: "applying to Acme, Sam!" is "Acme"', () => {
  const { sheet } = sync([], [{
    from: 'no-reply@us.greenhouse-mail.io',
    subject: 'Thank you for applying to Acme, Sam!',
    body: 'We have received your application for the Data Analyst role.',
  }]);
  assert.equal(sheet.rows()[0].Company, 'Acme');
});

test('a dashed firm name in a "Company: ..." subject is kept whole: "Reilly - Kuvalis"', () => {
  const { sheet } = sync([], [{
    from: 'no-reply@us.greenhouse-mail.io',
    subject: 'Reilly - Kuvalis: interview for AI Engineer',
    body: 'We would like to invite you to interview for the AI Engineer position.',
  }]);
  assert.equal(sheet.rows()[0].Company, 'Reilly - Kuvalis');
});

// ---- found by the accuracy eval (npm run eval) ----

test('a recruiter writing from a work address: the company comes from the email, not the recruiter\'s name', () => {
  const { sheet } = sync([], [{
    from: 'Priya Natarajan <priya@ostrowgroup.example>',
    subject: 'Your application - Software Engineer II',
    body: 'Hi Sam,\n\nI came across your application for our Software Engineer II opening and would like to schedule a phone screen.\n\nPriya Natarajan\nRecruiter | Ostrow Group',
  }]);
  const [row] = sheet.rows();
  assert.equal(row.Company, 'Ostrow Group');
  assert.equal(row.Role, 'Software Engineer II');
  assert.equal(row.Status, 'Interview?');
});

test('a recruiter whose address uses an initial (dcastellano@) is still a person, not the company', () => {
  const { sheet } = sync([], [{
    from: 'Devin Castellano <dcastellano@wrenmoorbank.example>',
    subject: 'Following up',
    body: 'Hi Sam,\n\nThank you for applying for the Senior React Developer position. Would you be available for a phone call on Friday?\n\nDevin Castellano\nWrenmoor Bank',
  }]);
  assert.equal(sheet.rows()[0].Company, 'Wrenmoor Bank');
  assert.equal(sheet.rows()[0].Status, 'Interview?');
});

test('a recruiter whose company can\'t be found: the address goes in and the email is saved for review', () => {
  const { sheet } = sync([], [{
    from: 'Ana Silva <ana.silva@gmail.com>',
    subject: 'Quick question',
    body: 'Hi Sam, I am helping a client fill a role. Do you have time this week?',
  }]);
  const [row] = sheet.rows();
  assert.equal(row.Company, 'ana.silva@gmail.com');
  assert.notEqual(row['Review Text'], '');
});

test('a company sender whose name is in its address ("Zentro Careers <zentro@…>") is not mistaken for a person', () => {
  const { sheet } = sync([], [{
    from: 'Zentro Careers <zentro@zentro.example>',
    subject: 'Thanks for applying',
    body: 'We received your application and will be in touch.',
  }]);
  assert.equal(sheet.rows()[0].Company, 'Zentro');
});

test('"HR" / "Human Resources" is dropped from a sender name', () => {
  const { sheet } = sync([], [{
    from: 'Northgate Credit Union HR <hr@northgatecu.example>',
    subject: 'Your application for Web Developer',
    body: 'We have decided to pursue other candidates whose experience more closely matches our needs.',
  }]);
  assert.equal(sheet.rows()[0].Company, 'Northgate Credit Union');
});

test('roles lose requisition IDs, the rest of the sentence and a trailing " - Company", but keep "(React Native)"', () => {
  const cases = [
    ['Thank you for applying for the position of Clinical Software Analyst (R-10423).', 'Clinical Software Analyst'],
    ['Thank you for your application for the position of GIS Developer (Req #20991).', 'GIS Developer'],
    ['We received your application for Data Platform Engineer and will be in touch.', 'Data Platform Engineer'],
    ['Your application for Mobile Engineer (React Native) has been received.', 'Mobile Engineer (React Native)'],
  ];
  for (const [body, role] of cases) {
    const { sheet } = sync([], [{ from: 'Corvane Health <jobs@corvane.example>', subject: 'Application received', body }]);
    assert.equal(sheet.rows()[0].Role, role, body);
  }
  const { sheet } = sync([], [{
    from: 'Orrin Systems <jobs@orrinsystems.example>',
    subject: 'Application for Site Reliability Engineer - Orrin Systems',
    body: 'Thanks for applying! We will review your application soon.',
  }]);
  assert.equal(sheet.rows()[0].Role, 'Site Reliability Engineer');
});

test('more ways of saying no, and of asking for an interview', () => {
  const status = (body) => sync([], [{ from: 'Acme <jobs@acme.example>', subject: 'Your application', body }]).sheet.rows()[0].Status;
  assert.equal(status("Thanks for your interest. We won't be advancing your application at this time."), 'Rejected');
  assert.equal(status('Thank you for your interest. We have elected to proceed with other applicants.'), 'Rejected');
  assert.equal(status('Thanks for applying. Would you be available for a technical interview next week?'), 'Interview?');
  assert.equal(status('Thanks for applying. Can you send me a few times that work for a quick call?'), 'Interview?');
  assert.equal(status('Thanks for applying. As a next step, please complete the coding assessment below.'), 'Interview?');
  assert.equal(status('Thanks for applying. As a next step, we would like you to complete a short take-home exercise.'), 'Interview?');
});

// ---- found in the sheet on 12/7: department senders, ATS senders, sign-in and "incomplete" emails ----

test('a sender that is only a department ("Human Resources") is never the company', () => {
  const { sheet } = sync([], [{
    from: 'Human Resources <no-reply@clearcompany.com>',
    subject: 'Your application',
    body: 'Dear Sam,\n\nThank you for your interest in the Systems Integrator position at Ferrowind Group. Unfortunately, we will not be moving forward.',
  }]);
  const [row] = sheet.rows();
  assert.equal(row.Company, 'Ferrowind Group');
  assert.equal(row.Role, 'Systems Integrator');
  assert.equal(row.Status, 'Rejected');
});

test('an ATS sender (ClearCompany) is not the company; the role loses its bold markers', () => {
  const { sheet } = sync([], [{
    from: 'ClearCo <no-reply@clearcompany.com>',
    subject: 'Thank you for your application at Northwind Labs',
    body: 'Hi Sam,\n\nWe received your application for *Systems Integrator*.',
  }]);
  const [row] = sheet.rows();
  assert.equal(row.Company, 'Northwind Labs');
  assert.equal(row.Role, 'Systems Integrator');
  assert.equal(row.Status, 'Applied');
});

// Volunteer organizations come from script properties, never the tracker script. All of these are made up.
const VOLUNTEER = { IGNORED_DOMAINS: 'volunteerboard.example, harborstem.example', IGNORED_ORGS: 'HarborSTEM' };

test('mail from an IGNORED_DOMAINS site (volunteer work) is ignored, whatever it says; look-alike domains are not', () => {
  const emails = [
    { from: 'Volunteer Board <notifications@volunteerboard.example>', subject: 'Your application to Brightpath Youth', body: 'Thank you for applying to the Automation Volunteer opportunity at Brightpath Youth.' },
    { from: 'Brightpath Youth via Volunteer Board <reply@mail.volunteerboard.example>', subject: 'An update', body: 'Unfortunately we will not be moving forward with your application.' },
  ];
  const { sheet } = sync([['11/1/2026', 'Brightpath Youth', 'Automation Volunteer', 'Applied', 'https://x']], emails, { ...VOLUNTEER });
  assert.equal(sheet.rows().length, 1);
  assert.equal(sheet.rows()[0].Status, 'Applied');
  assert.equal(sheet.rows()[0]['Review Text'], '');
  const other = sync([], [{ from: 'Jobs <jobs@notvolunteerboard.example>', subject: 'Thank you for applying to Brightpath', body: 'Thanks for applying to Brightpath.' }], { ...VOLUNTEER });
  assert.equal(other.sheet.rows().length, 1, 'notvolunteerboard.example is not volunteerboard.example');
});

test('mail about an IGNORED_ORGS organization (volunteer work) is ignored, from its own domain or a hiring system', () => {
  const emails = [
    { from: 'HarborSTEM <no-reply@applytojob.com>', subject: 'Thank you for your application', body: 'Thank you very much for your recent application to the TECH005: Automation Stack Owner position at HarborSTEM. We will review your application and get back to you.' },
    { from: 'Volunteer Team <team@harborstem.example>', subject: 'An update', body: 'Unfortunately we will not be moving forward with your application.' },
    { from: 'Hiring <no-reply@hire.example.com>', subject: 'Your application', body: 'Thanks for applying to the Automation Stack Owner role at Harbor STEM.' },
  ];
  const { sheet } = sync([], emails, { ...VOLUNTEER });
  assert.equal(sheet.rows().length, 0);
});

test('without IGNORED_DOMAINS and IGNORED_ORGS, nothing is ignored as volunteer work, and a name only matches whole', () => {
  const email = { from: 'HarborSTEM <no-reply@applytojob.com>', subject: 'Thank you for your application', body: 'Thanks for applying to the Automation Stack Owner role at HarborSTEM.' };
  assert.equal(sync([], [email]).sheet.rows().length, 1);
  const longer = { from: 'Hiring <no-reply@applytojob.com>', subject: 'Thank you for your application', body: 'Thanks for applying to the Data Analyst role at HarborSTEMWorks.' };
  assert.equal(sync([], [longer], { ...VOLUNTEER }).sheet.rows().length, 1, 'HarborSTEMWorks is not HarborSTEM');
});

// Found in the sheet on 12/9: a Workday email with no sender name gave the company "Update on your Larkspur Application".
const WORKDAY_REJECTION = 'Dear Sam,\nThank you for your interest in joining Corvale and applying for the SDET \nI position.\nAfter reviewing your background and experience, we\'ve decided to move \nforward with other candidates whose qualifications more closely match the \nrole at this time. We appreciate the time you took to consider Corvale.\nBest Regards,\nCorvale Talent Acquisition Department';

test('a job-site address named for the company (corvale@myworkday.com) gives the company', () => {
  const { sheet } = sync([], [{ from: 'corvale@myworkday.com', subject: 'Update on your Corvale Application - SDET I', body: WORKDAY_REJECTION }]);
  assert.equal(sheet.rows()[0].Company, 'Corvale');
  assert.equal(sheet.rows()[0].Status, 'Rejected');
});

test('a subject like "Update on your Acme Application - Role" is never taken as the company', () => {
  const { sheet } = sync([], [{ from: 'no-reply@myworkday.com', subject: 'Update on your Corvale Application - SDET I', body: WORKDAY_REJECTION.replace(/Corvale/g, 'the company') }]);
  assert.doesNotMatch(String(sheet.rows()[0].Company), /update on|application/i);
  assert.notEqual(sheet.rows()[0]['Review Text'], '');
});

test('a sender name that reads like a subject ("Update on your Corvale Application") is never the company', () => {
  // Larkspur (12/9): the row's company was "Update on your Larkspur Application", from the sender's name.
  const from = (addr) => `Update on your Corvale Application <${addr}>`;
  const REJECT = 'Dear Sam,\n\nThank you for your interest in the Data Analyst position at Corvale. After careful review, we have decided to move forward with other candidates.\n\nCorvale Talent Acquisition';
  const NO_NAME = 'Dear Sam,\n\nThank you for your interest in the Data Analyst position. Unfortunately, we have decided to move forward with other candidates.';
  const row = (addr, body) => sync([], [{ from: from(addr), subject: 'Update on your Corvale Application', body }]).sheet.rows()[0];

  for (const addr of ['no-reply@myworkday.com', 'corvale@myworkday.com', 'no-reply@corvale.com']) {
    const r = row(addr, REJECT);
    assert.equal(r.Company, 'Corvale', addr);
    assert.equal(r.Role, 'Data Analyst', addr);
    assert.equal(r.Status, 'Rejected', addr);
  }
  // The company's domain or mailbox names it even when the body doesn't.
  assert.equal(row('no-reply@corvale.com', NO_NAME).Company, 'Corvale');
  assert.equal(row('corvale@myworkday.com', NO_NAME).Company, 'Corvale');
  // Nothing names it: the address is the placeholder, and the email is saved for review.
  const r = row('no-reply@myworkday.com', NO_NAME);
  assert.equal(r.Company, 'no-reply@myworkday.com');
  assert.notEqual(r['Review Text'], '');

  // Ordinary sender names still work.
  assert.equal(sync([], [{ from: 'Zentro Hiring Team <jobs@zentro.example>', subject: 'Thanks for applying', body: 'We received your application.' }]).sheet.rows()[0].Company, 'Zentro');
});

test('reminders about an unfinished application and account emails are ignored: no row, no review', () => {
  const ignored = [
    ['Incomplete Application', 'Thank you for your interest in the Systems Integrator position at Ferrowind Group. Your application is incomplete. Please sign in to finish it.'],
    ['Your job application is incomplete!', 'Your application is incomplete for the following position: AI Product Strategist. Please follow this link to finish your job application.'],
    // applyresponse.com (12/9): "listed as incomplete" was logged as Applied before.
    ['Your Application with Riverbend Community FCU', 'Thank you for your interest in employment opportunities with Riverbend Community Federal Credit Union. At this time, your application for the IT Operations Analyst position is listed as incomplete. If you are still interested in the position, please re-visit our employment website.'],
    ['Your application', 'Your application for the Systems Integrator position is currently marked as incomplete.'],
    ['Sign-in link for your application at Northwind Labs', 'Use the link below to sign in and view your application for Systems Integrator.'],
    ['Verify your email', 'Please verify your email to activate your account.'],
    // A one-time code sent while signing in to an applicant portal: not about any application.
    ["Here's your verification code from Harborline Payroll", 'Your verification code is 482913. It expires in 10 minutes. If you did not request it, ignore this email.'],
    // Paycom sends this as soon as you start an application, before you submit anything.
    ['Quillfield Password setup', 'Hi Sam Rivera! Thank you for expressing interest in the Data Analyst position at our company. Please click here to create a password for your account. You can use this to check the status of your application(s).'],
    // A payroll company's portal: "thank you for your interest" in an account email is not a confirmation.
    ['A New Account has been Created', 'Hi Sam, Thank you for your interest in Harborline Group. Your username is sam.rivera@example.com. Please click here to create a password for your account. You can use this to check the status of your application(s) or apply for other opportunities. This link will expire in 24 hours.'],
    // iCIMS (12/9): sent when you start an application, before you submit; it was saved for review before.
    ["You've started your job application!", 'Dear Sam,\nThanks for starting your application for job:\nProduct Engineer, Strategic Operations\nIf you lose track of the job application process please follow this link to return to the job application:\nhttps://careers-example.icims.com/jobs/1234/login'],
    ['Your application', "You've started an application for the Systems Integrator role. Come back any time to finish it."],
    // An applicant portal asking you to finish a profile you started: nothing was submitted yet.
    ['Additional Information Needed for the Position of QX-1024 - Systems Integrator', 'Our records show that your profile is incomplete. To be considered for the Systems Integrator position, click here to log in to our career center and complete the submittal process.'],
  ];
  for (const [subject, body] of ignored) {
    const { sheet } = sync([['11/1/2026', 'Ferrowind Group', 'Systems Integrator', 'Applied', 'https://x']], [{ from: 'ClearCo <no-reply@clearcompany.com>', subject, body }]);
    assert.equal(sheet.rows().length, 1, subject);
    assert.equal(sheet.rows()[0].Status, 'Applied', subject);
    assert.equal(sheet.rows()[0]['Review Text'], '', subject);
    assert.equal(sheet.rows()[0]['Last Update'], '', subject);
  }
});

test('a rejection, an interview, or a confirmation that also mentions verifying your email still counts', () => {
  const status = (body) => sync([], [{ from: 'Acme <jobs@acme.example>', subject: 'Your application', body }]).sheet.rows()[0]?.Status;
  assert.equal(status('Your application is incomplete, and unfortunately the position has been filled.'), 'Rejected');
  assert.equal(status('We would like to schedule a phone screen. Please verify your email first.'), 'Interview?');
  assert.equal(status('Thank you for applying! Please verify your email to track your application.'), 'Applied');
  assert.equal(status('Thank you for applying! Your verification code is 482913.'), 'Applied');
  assert.equal(status('Thank you for your interest in Acme. We have received your application. Create a password to track it.'), 'Applied');
  assert.equal(status('Thank you for your interest in Acme. Unfortunately, we will not be moving forward. Reset your password any time.'), 'Rejected');
});

test('a department sender with no company anywhere: the address goes in, saved for review', () => {
  const { sheet } = sync([], [{
    from: 'Talent Acquisition <talent@mailer.example>',
    subject: 'Thanks for applying',
    body: 'Thanks for applying for the Operations Analyst role.',
  }]);
  const [row] = sheet.rows();
  assert.notEqual(row.Company, 'Talent Acquisition');
  assert.notEqual(row['Review Text'], '');
});

test('a rejection whose wording wraps mid-phrase ("pursue\nother candidates") is still Rejected, with its role', () => {
  const { sheet } = sync([], [{
    from: 'Harborview HR <HarborviewHR@harborview.example>',
    subject: 'Harborview - Job Applicant Update',
    body: 'Dear Sam Rivera,\nThank you for your interest in the Software Engineer III in the Digital \nServices division at Harborview.\nAfter careful consideration of your application, we have decided to pursue \nother candidates. However, we will keep your resume on file for future \nopportunities that may better fit your experience and skills.',
  }]);
  const [row] = sheet.rows();
  assert.equal(row.Company, 'Harborview');
  assert.equal(row.Role, 'Software Engineer III');
  assert.equal(row.Status, 'Rejected');
  assert.equal(row['Posting Link'], 'NA');
});

test('"interest in the position" does not become a role named "position"', () => {
  const { sheet } = sync([], [{
    from: 'Harborview HR <HarborviewHR@harborview.example>',
    subject: 'Harborview - Job Applicant Update',
    body: 'Thank you for your interest in the position at Harborview. We have decided to pursue other candidates.',
  }]);
  assert.equal(sheet.rows()[0].Role, '');
  assert.equal(sheet.rows()[0].Status, 'Rejected');
});

// The labeled emails in eval/emails.json: the parser may leave some for review, but never records a wrong
// answer without flagging it (that would put something false in the sheet).
test('"we have successfully received your application" is a confirmation: an Applied row stays as is, nothing saved', () => {
  const { sheet } = sync([
    ['12/10/2026', 'Corbel', 'Workflow & Insights Coordinator', 'Applied', 'https://example.com/job'],
  ], [{
    from: 'no-reply@myworkday.com',
    subject: 'You have successfully applied for the Workflow & Insights Coordinator position at CORBEL MARINE US CORP.',
    body: 'Dear Sam,\nWe have successfully received your application for the Workflow & Insights \nCoordinator position. Thank you for the time you have invested in the \napplication process.\nWe will review your application and get back to you as soon as possible.',
  }]);
  assert.equal(sheet.rows().length, 1, 'no new row');
  const [row] = sheet.rows();
  assert.equal(row.Status, 'Applied');
  assert.equal(row['Review Text'] || '', '', 'not saved for review');
});

test('eval: no email is recorded wrong without being flagged', () => {
  const out = require('node:child_process').execFileSync(process.execPath, [require('node:path').join(__dirname, '..', 'eval', 'run.js')], { encoding: 'utf8' });
  const wrong = out.match(/^\s*wrong\s+(\d+)/m);
  assert.ok(wrong, 'eval summary not found');
  assert.equal(Number(wrong[1]), 0, out.split('\n').filter((l) => /^WRONG|^\s+(company|role|status)/.test(l)).join('\n'));
});

test('a confirmation with "if you are not selected" / "unfortunately unable to respond" boilerplate stays Applied', () => {
  const { sheet } = sync([
    ['12/12/2026', 'Northgate Legal', 'Applied AI Analyst', 'Applied', 'https://example.com/job'],
  ], [{
    from: 'Northgate Legal Workday Alert <northgate@myworkday.example>',
    subject: 'Application Received for Applied AI Analyst',
    body: 'Thank you for applying to Northgate Legal. We have received your application for the Applied AI Analyst position.\n\n'
      + 'Due to the high volume of applications, we are unfortunately unable to respond to every applicant individually. '
      + 'If you are not selected for an interview, we will keep your resume on file. '
      + 'Unfortunately, we cannot provide status updates by phone.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Applied');
});

test('a Workday confirmation listing "you will receive an email if you are no longer being considered" stays Applied', () => {
  const { sheet } = sync([
    ['12/12/2026', 'Northgate Legal', 'Applied AI Analyst', 'Applied', 'https://example.com/job'],
  ], [{
    from: 'Northgate Workday Alert <ngl@myworkday.example>',
    subject: 'Application Received for Applied AI Analyst',
    body: 'Dear Sam,\n\nThank you for applying to the position of Applied AI Analyst at Northgate Legal. We appreciate your interest.\n\n'
      + 'Here is what you can expect from here:\n\n'
      + '- If selected to move forward in the process for this or any other position, a recruiter will contact you directly\n\n'
      + '- You can check the status of your application at any time in your candidate profile\n\n'
      + '- You will receive an email if you are no longer being considered for the position(s) to which you applied\n\n'
      + 'Thank you again for your interest in joining our Firm.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Applied');
});

test('a rejection worded "you are no longer being considered" is still Rejected', () => {
  const { sheet } = sync([
    ['12/12/2026', 'Northgate Legal', 'Applied AI Analyst', 'Applied', 'https://example.com/job'],
  ], [{
    from: 'Northgate Workday Alert <ngl@myworkday.example>',
    subject: 'Update on your application',
    body: 'Dear Sam,\n\nAfter careful review, you are no longer being considered for the Applied AI Analyst position. '
      + 'If you have questions, please reply to this email.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Rejected');
});

test('a real rejection that also has conditional boilerplate is still Rejected', () => {
  const { sheet } = sync([
    ['12/12/2026', 'Northgate Legal', 'Applied AI Analyst', 'Applied', 'https://example.com/job'],
  ], [{
    from: 'Northgate Legal Recruiting <jobs@northgate.example>',
    subject: 'Your application to Northgate Legal',
    body: 'Thank you for your interest. Unfortunately, we have decided to move forward with other candidates. '
      + 'If a future role matches your background, we will reach out.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Rejected');
});

test('a confirmation that says "if your qualifications match, we will contact you to schedule an interview" stays Applied', () => {
  const { sheet } = sync([], [{
    from: 'Dana Pell <dana@brightwell.example>',
    subject: 'Thank you for your application to Brightwell',
    body: 'Dear Sam Rivera,\n\nThank you for taking the time to apply for the Data Analyst position at Brightwell. We have received your application.\n\nWhat happens next:\n\nIf your qualifications match our requirements, we will contact you to schedule an initial interview.\n\nShould you not be selected for this particular role, we will keep your resume on file.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Applied');
});

test('an interview request is still Interview? when it also has a selection condition, or an "if you are interested"', () => {
  const status = (body) => sync([], [{ from: 'Acme <jobs@acme.example>', subject: 'Your application', body }]).sheet.rows()[0].Status;
  assert.equal(status('We would like to schedule an interview with you. If you are selected after this round, we will be in touch about next steps.'), 'Interview?');
  assert.equal(status('Thanks for applying! If you are interested, please share your availability for a 30 minute call.'), 'Interview?');
});

test('"this role has been filled, and we are no longer considering additional applications" is Rejected', () => {
  const { sheet } = sync([], [{
    from: 'no-reply@kestrel.example',
    subject: 'Update on the Data Analyst role at Kestrel',
    body: 'Hi Sam,\n\nThank you for applying for the Data Analyst role at Kestrel. We know how much time and effort goes into an application.\n\nThis role has been filled, and we are no longer considering additional applications. New roles open regularly.\n\nThank you again for your interest in Kestrel.',
  }]);
  assert.equal(sheet.rows()[0].Status, 'Rejected');
});
