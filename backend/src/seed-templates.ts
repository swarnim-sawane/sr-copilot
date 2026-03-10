import { db } from './db.js';

const TEMPLATES = [
    // ── ODM ──────────────────────────────────────────────────────────────────
    {
        id: 'odm-issue',
        name: 'ODM Customer Issue/Question',
        category: 'ODM',
        trigger: 'manual',
        sort_order: 1,
        structure: `Question/Actual Behavior:
<Describe the issue or question clearly>

Expected Behavior:
<What should happen>

Steps to Reproduce:
<Steps to reproduce the issue>

Business Impact:
<Customer's stated business impact>

Verification:
<How the issue was verified - logs, screenshots, reproduced>`,
        fill_prompt: `Fill using SR data:
- Question/Actual Behavior: exact error or question from customer messages
- Expected Behavior: what the customer expects
- Steps to Reproduce: steps extracted from SR conversation
- Business Impact: customer's exact words about impact
- Verification: what files, logs, or screenshots were shared`,
    },
    {
        id: 'odm-cause',
        name: 'ODM Customer Cause',
        category: 'ODM',
        trigger: 'manual',
        sort_order: 2,
        structure: `Cause Determination:
<Clear statement of root cause>

Evidence of Cause:
<Specific log lines, error messages, timestamps proving the cause>

Support of Conclusion:
<Why the evidence points to this cause, referencing documentation>

References:
<KM articles, bug IDs, Slack threads, Oracle docs>`,
        fill_prompt: `Fill using SR data:
- Cause Determination: one clear sentence stating root cause from pre-analysis hypothesis
- Evidence of Cause: exact log lines with timestamps, error codes, config values
- Support of Conclusion: explain chain of causation using key facts
- References: bug IDs, Slack links, or doc links found in SR`,
    },
    {
        id: 'odm-solution',
        name: 'ODM Customer Solution/Answer',
        category: 'ODM',
        trigger: 'manual',
        sort_order: 3,
        structure: `Proposed Solution:
<One line summary of the solution>

Why This Will Resolve The Issue:
<Specific reasoning tied to the root cause>

Solution Action Plan:
<Numbered steps with exact config values, commands, parameters>

References:
<KM articles, documentation, defect IDs>`,
        fill_prompt: `Fill using SR data:
- Proposed Solution: one line from specificFix in pre-analysis
- Why This Will Resolve: explain how the fix addresses the exact root cause
- Solution Action Plan: numbered steps with EXACT parameter names and values
- References: all sources from search results and Slack`,
    },
    {
        id: 'odm-action-plan',
        name: 'ODM Action Plan',
        category: 'ODM',
        trigger: 'manual',
        sort_order: 4,
        structure: `Owner (Who):
<Engineer name or Oracle Support>

Follow-up (When):
<Date and time for next update>

Action Plan (What, Why):
<Specific next steps and rationale>`,
        fill_prompt: `Fill using SR data:
- Owner: assigned engineer from SR metadata or 'Oracle Support'
- Follow-up: based on severity (Sev1=same day, Sev2=24h, Sev3=48h)
- Action Plan: specific next steps from diagnosis, with reasons`,
    },
    {
        id: 'odm-data-collection',
        name: 'ODM Data Collection',
        category: 'ODM',
        trigger: 'file-upload',
        sort_order: 5,
        structure: `File Name or Source:
<file name>

Description:
<What this file is and what time period it covers>

Relevant Information Collection:
<Key log lines, errors, or data points found in the file>

Relevance to Issue:
<How this file is relevant to the SR issue>`,
        fill_prompt: `Fill for the uploaded file:
- File Name: exact file name provided
- Description: type of file (log, config, trace), what system it came from, time range covered
- Relevant Information Collection: specific lines, errors, timestamps found — quote them directly
- Relevance to Issue: how the content confirms or relates to the SR root cause`,
    },

    // ── Non-ODM ───────────────────────────────────────────────────────────────
    {
        id: 'escalation-update',
        name: 'Escalation Update',
        category: 'Non-ODM',
        trigger: 'manual',
        sort_order: 9,
        structure: `ESCALATION UPDATE: <Date & Time>

CUSTOMER NAME:
TEMPERATURE: <Hot / Warm / Cold>

PRODUCT(S):

SERVICE REQUEST: <SR Number>
SR SUB-STATUS: <CUS, DEV, SUP, OPS>
SEVERITY:
SR Escalation Level: <L1, L2, Non-Esc>
BUG/JIRA:

ISSUE SUMMARY:


CURRENT STATUS:


NEXT ACTION(s):
- Who:
- What:
- When:

RELATED SR(s) (If any):

HISTORY:`,
        fill_prompt: `Fill this Escalation Update template using the rules below for each field:

ESCALATION UPDATE date/time: today's date and current time in format "YYYY-MM-DD HH:MM UTC"
CUSTOMER NAME: primary customer contact's full name from SR metadata or messages
TEMPERATURE: infer from customer tone and urgency —
  Hot = customer mentioned business impact, go-live risk, repeated outages, escalated language, or explicit frustration
  Warm = customer is engaged, following up regularly, mild urgency
  Cold = routine SR, no urgency signals
PRODUCT(S): exact Oracle product name from SR metadata
SR Number: exact SR number
SR SUB-STATUS: pick ONE based on current state —
  CUS = waiting for customer to provide info, test a fix, or confirm
  DEV = bug filed, waiting on dev team or engineering
  SUP = oracle support actively investigating, customer is responsive
  OPS = waiting on OPS or infrastructure team action
SEVERITY: exact severity from SR metadata
SR Escalation Level: infer from SR metadata escalation field —
  L1 = executive escalation
  L2 = manager escalation
  Non-Esc = not escalated
BUG/JIRA: any bug ID or Jira ticket mentioned in SR messages or Slack threads, or "None" if absent
ISSUE SUMMARY: 2-3 sentences — what the customer is experiencing, which product/component, business impact
CURRENT STATUS: 2-3 sentences — what has been investigated so far, current state, what is blocking resolution
NEXT ACTION(s): most important next step only —
  Who: specific person or team (engineer name, dev team, customer name)
  What: exact action in one sentence
  When: specific timeframe (today, within 24hrs, by YYYY-MM-DD)
RELATED SR(s): any related SR numbers mentioned in messages, or "None"
HISTORY: chronological bullet list using exact timestamps from SR —
  format each as "YYYY-MM-DD: <what happened>"
  include: first customer report, key engineer actions, customer responses, fixes tried, escalations
  minimum 3 bullets, maximum 8 bullets`,
    },
    {
        id: 'end-of-shift',
        name: 'End of Shift Note',
        category: 'Non-ODM',
        trigger: 'manual',
        sort_order: 10,
        structure: `ENGINEER NAME: <Assigned Engineer>

Accomplished Actions:
<What was done during this shift>

Pending Actions / What's Next:
<Open items, waiting on, next steps>

Warm Handoff:
<Brief summary for next engineer picking up the SR>`,
        fill_prompt: `Fill using SR data:
- Engineer Name: assigned engineer from SR metadata
- Accomplished Actions: bullet list of what was investigated/tried/communicated in this SR
- Pending Actions: what is still unresolved, outstanding customer asks
- Warm Handoff: 2-3 sentence summary so next engineer can immediately understand status`,
    },
    {
        id: 'sev1-activity',
        name: 'Sev1 Activity Response',
        category: 'Non-ODM',
        trigger: 'manual',
        sort_order: 11,
        structure: `Hi,

In order to provide the most efficient resolution, we require customers to work 24x7 with Oracle Support to resolve Service Requests where the Issue Type is set to "Critical Outage".

Initial Technical & Business Impact

a. Please describe the business impact, include milestone dates if applicable:
<Business impact from SR>

b. Do you have a Complete Loss of Service?
<Yes/No>

c. Is this a Test or Production Environment?
<Environment type>

d. Is there a workaround?
<Yes/No + description if available>

Regards,
[NAME]
Oracle Global Customer Support`,
        fill_prompt: `Fill using SR data:
- Business impact: exact customer words about impact
- Complete Loss of Service: yes if total outage, no if intermittent
- Environment: production/UAT/dev from SR messages
- Workaround: yes/no + describe if one was mentioned`,
    },
    {
        id: 'conclude-sr',
        name: 'Conclude SR',
        category: 'Non-ODM',
        trigger: 'manual',
        sort_order: 12,
        structure: `Hello <CustomerFirstName>,

Please note that we have concluded our work on Service Request # <SR Number>: <SR Summary> and will be closing the SR. If you would like to revisit this matter, you may go to My Oracle Cloud Support at http://support.oracle.com, retrieve the Service Request and reopen it within 7 days.

You should receive an invitation to our brief one page survey for this SR shortly. We greatly appreciate you providing us with your feedback.

Thank you,
Oracle Global Customer Support`,
        fill_prompt: `Fill using SR data:
- CustomerFirstName: primary customer contact's first name
- SR Number: exact SR number
- SR Summary: one line description of what was resolved`,
    },
    {
        id: 'call-inbound',
        name: 'Call Inbound (Customer Entry)',
        category: 'Non-ODM',
        trigger: 'manual',
        sort_order: 13,
        structure: `Customer Contact: <Primary / Alternate / Manager>

Customer Name:
Customer Phone#:
Customer E-mail:
Preferred contact method: PHONE OR My Oracle Cloud Support portal

Comments for this update:
<Summary of call>

Action Plan:
<What was agreed on the call>`,
        fill_prompt: `Fill using SR data:
- Customer Contact: role of the person
- Customer details: from SR contact information
- Comments: what was discussed based on SR context
- Action Plan: next agreed steps`,
    },

    // ── Defect ────────────────────────────────────────────────────────────────
    {
        id: 'defect-esc',
        name: 'Defect Escalation Request',
        category: 'Defect',
        trigger: 'manual',
        sort_order: 20,
        structure: `Please Review and Approve

1. Created by (email): <engineer email>
2. Created on (Date): <today's date>
3. Impact Date: <milestone/go-live date if any>

4. Defect Details: <description of the bug>
5. Defect #: <bug ID>
6. Defect URL: <link if available>

7. Customer Service Request #: <SR number>
8. SR Severity: <severity>

9. Business Impact: <from customer>
10. Instance affected: <Production/UAT/Dev>
11. Is a workaround available? Yes/No
12. If workaround available, what is it and why unacceptable?

13. Additional Comment: <any other context>`,
        fill_prompt: `Fill using SR data:
- Engineer email: from SR assigned engineer
- Today's date: current date
- Bug ID and URL: from SR messages or Slack threads if mentioned
- SR details: from SR metadata
- Business impact: from customer messages
- Instance: production/UAT/dev from SR messages
- Workaround: from diagnosis`,
    },
];

export function seedTemplates(): void {
    const row = db.prepare(`SELECT COUNT(*) as c FROM templates`).get() as any;
    if (row.c > 0) {
        console.log(`[Templates] ${row.c} templates already in DB — skipping seed`);
        return;
    }

    console.log(`[Templates] Seeding ${TEMPLATES.length} templates...`);
    const stmt = db.prepare(`
        INSERT INTO templates (id, name, category, trigger, structure, fill_prompt, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const t of TEMPLATES) {
        stmt.run(t.id, t.name, t.category, t.trigger, t.structure, t.fill_prompt, t.sort_order);
    }

    console.log(`[Templates] ✅ Seeded ${TEMPLATES.length} templates`);
}
