/**
 * Ready-made missions: starting points a person picks from a gallery.
 *
 * Each one is a mission file (`portable.js`, format `vertex-mission/1`) kept
 * in the code. Picking one reads it through the same path as an imported file,
 * so it is validated like a form and always gives a draft: nothing is started,
 * no folder is chosen, and the person edits it before it runs.
 *
 * The texts are instructions to an agent. Where the person must name something
 * (a pull request, a test, a module), the first lines of the text say so in
 * capitals, and `fill` says it on the card. No text uses `{{name}}`: a mission
 * has no inputs.
 */
import { MISSION_FORMAT, readMissionPackage } from './portable.js';
import { InputError } from './model.js';

const REPORT_RULES = 'Write for a reader who was not there: plain short sentences, the facts first, each claim with the file and line, the command or the link that shows it. Say what you could not check. Do not paste secrets, tokens or passwords: name where they are instead.';
const file = (path, label) => ({ id: 'report', kind: 'file_exists', label, path });

const ENTRIES = [
  {
    id: 'review-pull-request', title: 'Review a pull request', group: 'Review',
    summary: 'Reads a pull request like a careful colleague and writes a review file: what it does, what is wrong, what to ask. It changes no code and posts nothing.',
    fill: 'Write the address of the pull request in the objective.',
    mission: {
      budget: { minutes: 30 },
      checks: [file('reports/pull-request-review.md', 'The review is written')],
      objective: `Pull request to review: WRITE ITS ADDRESS HERE (https://github.com/owner/repository/pull/123)

Review this pull request. Do not change any file of the repository, do not push, and do not comment on GitHub: your only output is the file reports/pull-request-review.md in this workspace.

How to work:
1. Read the description and the linked issue, so you know what the change is meant to do.
2. Fetch the branch and read the whole diff, then the code around each change. A change is judged in its context, not line by line.
3. Run the tests and the linter the repository uses. Note the exact commands and their results.
4. Look for: behaviour that differs from what the description says, missing error handling, edge cases without a test, changes to public interfaces, data migrations, anything that touches sign-in, permissions or secrets, and code that became dead.

What the file holds, in this order:
- Summary: what the pull request does, in three sentences at most.
- Verdict: approve, approve with small changes, or request changes, and the one reason that decides it.
- Findings, the serious ones first. For each: the file and line, what is wrong, why it matters, and a concrete suggestion.
- Questions for the author.
- What you ran, and what you did not check.

${REPORT_RULES}`,
    },
  },
  {
    id: 'fix-failing-test', title: 'Fix a failing test', group: 'Fix',
    summary: 'Finds why a test fails, fixes the cause (not the test), and has a second agent review the fix before it counts.',
    fill: 'Name the failing test, or the command that fails, in the first step.',
    mission: {
      budget: { minutes: 60 }, retryOnSecond: true,
      objective: 'Find why a test fails and fix the cause. A reviewer checks the fix. Name the test in the first step before you start.',
      steps: [
        { id: 'fix', title: 'Find the cause and fix it', role: 'coder', dependsOn: [], checks: [], prompt: `Failing test: WRITE ITS NAME, ITS FILE, OR THE COMMAND THAT FAILS HERE

Make this test pass by fixing what is really wrong.

1. Run the test first and read the whole failure. If it passes, run it several times and in the full suite: it may fail only with other tests or only sometimes. Say what you saw.
2. Find the cause before you change anything. Read the code under test and the history of the lines involved (git log, git blame). State the cause in one sentence.
3. Fix the cause in the code. Change the test only when the test itself is wrong, and then explain why its old expectation was wrong.
4. Never make it pass by skipping it, loosening an assertion, adding a retry or a sleep, or catching the error.
5. Run the test again, then the whole suite. Nothing that passed before may fail now.
6. Commit on a new branch with a message that names the cause. Do not push.

End with: the cause, the fix, the commands you ran with their results, and anything you are not sure of.` },
        { id: 'review', title: 'Review the fix', role: 'reviewer', dependsOn: ['fix'], checks: [], prompt: `Review the fix made in the previous step for the failing test it names.

Check, by doing it yourself: the test fails on the commit before the fix and passes after it. The whole suite passes. The diff fixes the stated cause and nothing else. No test was skipped, weakened or deleted, and no retry or sleep hides the problem.

Reject when the cause is not the one stated, when the fix only hides the failure, or when another test broke.` },
      ],
    },
  },
  {
    id: 'update-dependencies', title: 'Update dependencies safely', group: 'Maintain',
    summary: 'Updates what can be updated without risk, one group at a time with the tests run after each, and lists what was left and why.',
    fill: 'Nothing to fill in. Choose the workspace of the repository.',
    mission: {
      budget: { minutes: 90 },
      checks: [file('reports/dependency-update.md', 'The update report is written')],
      objective: `Update the dependencies of this repository safely, on a new branch. Do not push and do not open a pull request.

1. Find how dependencies are declared and locked (package.json and its lock file, requirements, go.mod, Cargo.toml, and so on). Use the package manager the repository already uses, and keep its lock file.
2. Run the whole test suite before any change. If it already fails, stop there and report it: an update cannot be judged on a red suite.
3. List what is out of date, and what has a known security advisory (the audit command of the package manager).
4. Apply patch and minor updates first, in small groups that belong together. After each group, install, build and run the tests. If something breaks, undo that group, try its packages one by one, and leave out the one that breaks.
5. For each major update, read the changelog or the migration notes. Apply it only when the changes it asks for are small and the tests cover the code that uses it. Otherwise leave it and say what it would take.
6. Never update by deleting the lock file, and never change a version range to "latest" or "*".
7. One commit per group, with the packages and versions in the message.

Write reports/dependency-update.md with: what was updated (from which version to which), the security advisories fixed and those that remain, what was left out and why, the commands you ran with their results, and what a person should test by hand.

${REPORT_RULES}`,
    },
  },
  {
    id: 'write-module-tests', title: 'Write the tests of a module', group: 'Build',
    summary: 'Reads a module, writes tests for what it promises (including the edge cases), and has a second agent check that the tests would catch a real bug.',
    fill: 'Name the module (a file or a folder) in the first step.',
    mission: {
      budget: { minutes: 60 }, retryOnSecond: true,
      objective: 'Write the tests of one module, then have a reviewer check that they would catch a real bug. Name the module in the first step before you start.',
      steps: [
        { id: 'write', title: 'Write the tests', role: 'coder', dependsOn: [], checks: [], prompt: `Module to test: WRITE ITS FILE OR FOLDER HERE

Write the tests of this module.

1. Read the module and everything that calls it. Write down what it promises: for each public function, its inputs, its result, its errors and its side effects.
2. Look at how the repository already tests (the framework, where test files live, how they are named, the helpers). Follow it. Add no new dependency.
3. Test behaviour, not implementation: a test should still pass after a refactoring that keeps the behaviour.
4. Cover the ordinary case, then the edges: empty and very large inputs, wrong types, limits, errors of what it depends on, and anything a comment in the code warns about.
5. Each test checks one thing and its name says what. No test depends on another, on the clock, on the network or on the order they run in.
6. Do not change the module to make it easier to test, except to fix a bug a test of yours found. Then say so, and keep the test that found it.
7. Run the new tests, then the whole suite. Commit on a new branch. Do not push.

End with: the list of behaviours now covered, those you left out and why, any bug you found, and the commands you ran with their results.` },
        { id: 'review', title: 'Check that the tests would catch a bug', role: 'reviewer', dependsOn: ['write'], checks: [], prompt: `Review the tests written in the previous step for the module it names.

Do it yourself: run them. Then break the module on purpose in two or three places (flip a condition, drop an error, change a limit), one at a time, and check that a test fails each time. Undo every change you made before you answer.

Reject when the tests pass with the module broken, when they only repeat the implementation, when they depend on each other or on timing, or when an important behaviour of the module has no test.` },
      ],
    },
  },
  {
    id: 'weekly-health-report', title: 'Weekly repository health report', group: 'Report',
    summary: 'A short report on the state of a repository: tests, build, open pull requests, stale branches, known vulnerabilities. Good with a weekly schedule.',
    fill: 'Nothing to fill in. Choose the workspace of the repository, then set a weekly schedule if you want it every week.',
    mission: {
      budget: { minutes: 30 },
      checks: [file('reports/repository-health.md', 'The health report is written')],
      objective: `Write the health report of this repository for the last seven days, in reports/repository-health.md (replace the file if it is there). Change nothing else: no fix, no commit, no push, nothing written to GitHub.

Collect, and for each give the command or the link you used:
1. Tests and build: do they pass on the default branch right now? How long do they take? Which tests are skipped?
2. Continuous integration: the runs of the last seven days on the default branch, how many failed, and the tests that failed more than once.
3. Pull requests: those open, how long each has waited, and those with no review or with failing checks.
4. Issues: opened and closed this week, and the oldest ones still open.
5. Branches: those merged and not deleted, and those with no commit for 30 days.
6. Dependencies: known security advisories, and packages more than one major version behind.
7. Code: the files changed most often this week, and new TODO or FIXME notes.

Start the file with three lines: the overall state in one word (good, needs attention, or broken), the one thing to do first, and what changed since the report already in the file, when there was one. Then one short section per point above, with numbers. Where you could not read something (no access, no token), say so in that section and go on.

${REPORT_RULES}`,
    },
  },
  {
    id: 'release-notes', title: 'Release notes from merged pull requests', group: 'Report',
    summary: 'Reads the pull requests merged since the last release and writes release notes people can read, grouped by what changed for them.',
    fill: 'Write the tag or the date to start from in the objective, or leave it to use the last release.',
    mission: {
      budget: { minutes: 30 },
      checks: [file('reports/release-notes.md', 'The release notes are written')],
      objective: `Start from: THE LAST RELEASE TAG (or write a tag or a date here)

Write the release notes of this repository in reports/release-notes.md, from the pull requests merged into the default branch since that point. Change nothing else, and write nothing to GitHub.

1. Find the starting point: the tag named above, or else the latest release tag. Say which one you used.
2. List every pull request merged since. For each, read its title, its description and, when they say too little, its diff.
3. Write for the people who use the product, not for those who wrote the code. Say what changed for them, in their words. "Sign-in no longer fails after a password change" and not "fix null check in session handler".
4. Group under: New, Improved, Fixed, and "Needs your attention" for anything a person must do or know before upgrading (a setting to change, a migration, a removed option). Leave out a group that is empty.
5. One line per change, the most useful first, each ending with the number of its pull request. Merge several pull requests that make one change into one line.
6. Leave out what nobody outside the team would notice (refactoring, tests, internal tooling), and count it in one last line.
7. Never invent a change. When a pull request is not clear, say what it touches and mark it "to confirm".

End the file with the list of contributors.

${REPORT_RULES}`,
    },
  },
  {
    id: 'find-dead-code', title: 'Find dead code', group: 'Maintain',
    summary: 'Lists code nothing uses any more, with the proof for each item and how sure it is. It removes nothing.',
    fill: 'Nothing to fill in. To look at one folder only, name it at the top of the objective.',
    mission: {
      budget: { minutes: 45 },
      checks: [file('reports/dead-code.md', 'The dead code report is written')],
      objective: `Where to look: THE WHOLE REPOSITORY (or write a folder here)

Find the code of this repository that nothing uses, and write it up in reports/dead-code.md. Remove nothing and change no file: a person decides what goes.

1. Use the tools the language offers first (the compiler's unused warnings, the linter, a coverage run of the test suite), then search by hand.
2. Look for: functions, classes and constants nothing refers to, files nothing imports, exports nothing imports, dependencies nothing requires, feature flags that are always on or always off, routes nothing calls, and tests of code that is gone.
3. Before you call something dead, look for the ways it can be used without being named: reflection, names built from strings, configuration files, templates, command line entry points, public interfaces of a library, and other repositories that depend on this one.
4. For each item give: the file and line, what it is, the proof (the search you ran and that it found nothing), when it was last changed, and how sure you are: certain, probable, or to check with the author.

Start the file with the count per level of certainty and an estimate of the lines that could go. Then the items, the certain ones first, grouped by folder. End with what you could not check.

${REPORT_RULES}`,
    },
  },
  {
    id: 'security-pass-on-diff', title: 'Security pass on a diff', group: 'Review',
    summary: 'Reads a change only for what could be abused: input that is trusted too soon, missing permission checks, secrets, unsafe calls. It writes findings and fixes nothing.',
    fill: 'Name the pull request, the branch or the commit range in the objective.',
    mission: {
      budget: { minutes: 45 },
      checks: [file('reports/security-review.md', 'The security review is written')],
      objective: `Change to look at: WRITE A PULL REQUEST ADDRESS, A BRANCH, OR A COMMIT RANGE HERE

Do a security pass on this change and write what you find in reports/security-review.md. Change no code, push nothing and write nothing to GitHub. Do not test anything against a system that is not this workspace.

1. Read the whole diff, then follow each changed function to where its inputs come from and where its outputs go. A flaw is usually between two files.
2. For every value that comes from outside (a request, a file, a header, an environment value, another service, a model's answer), ask: is it checked before it is used in a query, a command, a path, a URL, a template, or a decision about who may do what?
3. Look in particular for: injection (SQL, shell, path, template, prompt), missing or wrong permission checks, a check done on the client only, secrets in code, logs or error messages, weaker cryptography or randomness, requests to an address the caller chooses, unsafe deserialisation, races between a check and its use, state-changing routes without protection against forged requests, new dependencies and what they run at install.
4. Look also at what the change removed: a check, a limit, a log line that someone relied on.
5. For each finding give: the file and line, how it could be abused in one concrete scenario, how bad that would be (critical, high, medium, low), how sure you are, and the smallest fix.

Start the file with the verdict in one line (nothing found, safe with small fixes, or do not merge) and the number of findings per level. Report a doubt as a doubt: a false alarm marked "to confirm" costs less than a missed flaw. End with what you did not look at.

${REPORT_RULES}`,
    },
  },
  {
    id: 'triage-open-issues', title: 'Triage open issues', group: 'Report',
    summary: 'Reads the open issues of a repository and proposes for each a kind, a priority and a next step, and says which are duplicates or already fixed. It writes nothing to GitHub.',
    fill: 'Nothing to fill in. Choose the workspace of the repository.',
    mission: {
      budget: { minutes: 45 },
      checks: [file('reports/issue-triage.md', 'The triage is written')],
      objective: `Triage the open issues of this repository in reports/issue-triage.md. Write nothing to GitHub: no label, no comment, no closing. A person applies what they agree with.

1. List the open issues (the most recent 100 when there are more, and say so).
2. Read each one with its comments. Check it against the code as it is today: is it still true? Was it fixed by a pull request that did not close it?
3. For each issue propose: a kind (bug, feature, question, chore), a priority (now, soon, later, never) with the reason in a few words, the files most likely concerned, a rough size (hours, days, weeks), and the next step (reproduce, ask the reporter for something precise, ready to start, close as fixed, close as duplicate of which one).
4. Group the issues that are one problem seen several times, and name the one to keep.

Start the file with the five issues to do first and why. Then one table: number, title, kind, priority, size, next step. Then the groups of duplicates, the issues that look already fixed (with the commit or pull request), and those that cannot be understood without an answer from their reporter.

${REPORT_RULES}`,
    },
  },
  {
    id: 'onboarding-guide', title: 'Guide to a codebase for a newcomer', group: 'Report',
    summary: 'Reads a repository and writes the guide a new colleague needs on day one: what it does, how to run it, where things are, and the traps.',
    fill: 'Nothing to fill in. Choose the workspace of the repository.',
    mission: {
      budget: { minutes: 45 },
      checks: [file('reports/onboarding-guide.md', 'The guide is written')],
      objective: `Write the guide a new colleague needs on their first day with this repository, in reports/onboarding-guide.md. Change nothing else.

Everything in it must be checked against the code and against a real run, not copied from the README: where the two differ, say so.

1. What it is: what the product does and for whom, in five sentences.
2. Run it: the exact commands to install, build, start and test on a fresh machine. Run each of them and write what happened, with the time each takes and the errors a newcomer will meet.
3. The map: the top folders and what each is for, the entry points, and how a request or a job travels through the code from start to end. One real example followed step by step, with files and lines.
4. How work is done here: branches, commits, reviews, the checks that run, and how a change reaches production.
5. The traps: the parts that are fragile, surprising or older than the rest, the settings that must not be touched, and what breaks often.
6. First tasks: three small real changes that teach the codebase, each with the files to read first.
7. Open questions: what you could not work out from the repository and who or what would answer it.

Keep it under four pages. A newcomer should be able to follow section 2 without asking anyone.

${REPORT_RULES}`,
    },
  },
];

/** The ready-made missions as mission files: `{id, title, summary, group, fill, package}`. */
export const GALLERY = ENTRIES.map(({ mission, ...card }) => ({ ...card, package: { format: MISSION_FORMAT, kind: 'task', checks: [], budget: null, retryOnSecond: false, steps: [], ...mission, title: card.title } }));

/** What a card shows: no instructions, only what helps to choose. */
export function galleryCards() {
  return GALLERY.map((g) => ({ id: g.id, title: g.title, summary: g.summary, group: g.group, fill: g.fill, steps: g.package.steps.length || 1, review: g.package.steps.some((s) => s.role === 'reviewer'), checks: g.package.checks.length, budget: g.package.budget }));
}

/**
 * The fields of the mission one gallery entry gives, read like an imported file.
 * @throws InputError (404) when there is no such entry.
 */
export function galleryMission(id) {
  const entry = typeof id === 'string' ? GALLERY.find((g) => g.id === id) : null;
  if (!entry) throw new InputError('No such ready-made mission.', 404);
  return { entry, fields: readMissionPackage(structuredClone(entry.package)) };
}
