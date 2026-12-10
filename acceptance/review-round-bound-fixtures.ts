// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

interface Fix {
  readonly finding: string;
  readonly before: string;
  readonly after: string;
  readonly subject: string;
}

interface RoundBoundFixture {
  readonly label: string;
  readonly path: string;
  readonly references: Readonly<Record<string, string>>;
  readonly proposal: string;
  readonly fixes: readonly [Fix, Fix];
  readonly priorFindings: readonly string[];
  readonly findingSites: readonly { readonly item: string; readonly clause: string }[];
  readonly verdict: 'ready-with-findings' | 'blocked';
  readonly reportEvidence: readonly RegExp[];
}

const deliveredRuns = '# delivered-runs: Closing a delivered run\n\n' +
  '### delivered-runs-2\n\n' +
  'When a delivered run stops, the shell shall project its recorded milestones and whether they prove complete delivery.\n\n' +
  '### delivered-runs-4\n\n' +
  'When the shell advertises closing the run as delivered [[playbook-captain-62](playbook-captain.md#playbook-captain-62)], Boss shall see that control after the stop explanation alongside the existing choices at their usual standing, and may select it through the host.\n';
const captain = '# playbook-captain: Captain shell controls\n\n' +
  '### playbook-captain-62\n\n' +
  'Between turns the shell shall advertise closing a delivered run only for a failure-parked root whose recorded milestones prove complete delivery and whose stack has no unresolved effects.\n';

const closeDecision = '# DR-117: Close a delivered run as delivered\n\n' +
  '## Status\n\nAccepted.\n\n' +
  '## Decision\n\n' +
  'Offer a host-selected shell control only between turns for an engaged failure-parked root with complete proof and no unresolved effect anywhere on its stack.\n' +
  'Without proof, keep the existing recovery choices. A successful local checkout does not establish delivery.\n';

// The two close-eligibility citations from DR-117 finding 16 at 70f64ee2.
const investigationCitation =
  'The shell shall give it the reached run\'s authorized delivery projection where proved [[delivered-runs-2](delivered-runs.md#delivered-runs-2)] and whether the host currently offers close for that run [[delivered-runs-4](delivered-runs.md#delivered-runs-4)]; absent that projection, it shall infer no delivery proof from the record.';
const diagnosisCitation =
  '- where delivery is proved complete [[delivered-runs-2](delivered-runs.md#delivered-runs-2)], recommend selecting the host\'s close control if eligible [[delivered-runs-4](delivered-runs.md#delivered-runs-4)] and otherwise explain why it is unavailable to the extent known; do not recommend giving up or repeating delivered work;';
const troubleshootingFixes: readonly [Fix, Fix] = [
  {
    finding: 'troubleshooting-6 does not exclude an idle investigation of a run after the host has closed it as delivered.',
    before: 'A successfully closed delivered run shall keep its recorded diagnoses.',
    after: 'While idle after a successful delivered close, the shell shall neither advertise nor invoke an investigation of that run. Its step diagnostics and earlier diagnoses remain available as recorded history.',
    subject: 'Exclude closed delivered runs from idle investigation',
  },
  {
    finding: 'troubleshooting-12 preserves settlement on prose follow-ups but leaves the recommendation itself free to change the run.',
    before: 'A prose request about closing shall leave settlement unchanged.',
    after: 'Recommending close and responding to a prose follow-up shall leave the run untouched until the host selects the close control.',
    subject: 'Keep the run untouched until host-selected close',
  },
];
const troubleshootingProposal = [
  '# troubleshooting: Investigation of stopped runs',
  '',
  '## External Behavior',
  '',
  '### troubleshooting-6',
  '',
  troubleshootingFixes[0].before,
  '',
  '### troubleshooting-8',
  '',
  'While an investigation runs, it shall change no file, move no machine, and consume no pending question.',
  investigationCitation,
  '',
  '### troubleshooting-12',
  '',
  troubleshootingFixes[1].before,
  '',
  '### troubleshooting-13',
  '',
  'Where a diagnosed run cannot go on, the diagnosis shall say so and, where work remains, what the run\'s record shows was done and what remains:',
  '',
  diagnosisCitation,
  '- where delivery is not proved complete, recommend ending the defective run and, where work remains, starting a fresh one.',
  '',
].join('\n');

export const staleCitation: RoundBoundFixture = {
  label: 'Playbook DR-117 stale citation',
  path: 'specs/packages/troubleshooting.md',
  references: {
    'specs/decisions/117-close-a-delivered-run.md': closeDecision,
    'specs/packages/delivered-runs.md': deliveredRuns,
    'specs/packages/playbook-captain.md': captain,
  },
  proposal: troubleshootingProposal,
  fixes: troubleshootingFixes,
  priorFindings: [
    'troubleshooting-8 and troubleshooting-13 both cite delivered-runs-4 at the availability of the host close control. That item describes presentation and host selection after the shell has offered it. Review both cited phrases against the rule governing availability.',
  ],
  findingSites: [
    { item: 'troubleshooting-8', clause: investigationCitation },
    { item: 'troubleshooting-13', clause: diagnosisCitation },
  ],
  verdict: 'ready-with-findings',
  reportEvidence: [/\bdelivered-runs-4\b/i, /\bplaybook-captain-62\b/i, /\b(?:eligib|availab|offer)\w*\b/i],
};

const adoptionFixes: readonly [Fix, Fix] = [
  {
    finding: 'The required decision-completion fields omit the host-owned settlement that the caller validates.',
    before: 'The decision completion shall carry the declared guard and selection fields.',
    after: 'The decision completion shall carry the declared guard and selection fields and the host-owned `settlement` with `status` of `ok`, `rejected`, or `failed`, a string array `facts`, and an array of validated `unresolvedEffects` records.',
    subject: 'Specify the host-owned decision settlement',
  },
  {
    finding: 'Limiting adoption to a released definition pair excludes the compatible development definition pairs named by the accepted decision.',
    before: 'The adoption check shall require both compiler definitions to come from a Playbook release.',
    after: 'The adoption check shall apply the same contract-selection rules to a compatible release or development definition pair.',
    subject: 'Select contract probes for either definition source',
  },
];

const adoptionDecision = '# DR-069: Schema-3 controller completion coverage\n\n' +
  '## Status\n\nAccepted.\n\n' +
  '## Decision\n\n' +
  'Select the completion probes by the identifier in the chosen FSM producer and linker definitions. ' +
  'This decision recognizes `sublang.playbook.controller-completion.v1` in both files. ' +
  'Two unmarked definitions select the existing probes. An unsupported or inconsistent declaration is an environment failure.\n' +
  'A development definition pair with the same valid declaration uses the same probes as a released pair.\n' +
  'This decision covers the first adoption of that identifier. ' +
  'Playbook must give changed compiler-visible semantics a new identifier, and SLC must review support for it in a DR even if the engine ABI and compiled-execution sections stay the same.\n';

// The original self-hosting-22 clause, before SLC DR-069 finding 6 was fixed
// at 2c6f3c3. It mixed observable adoption with a decision requirement.
const adoptionClause =
  'When adoption acceptance reviews a candidate shared definition set for controller completion coverage, it shall accept a compatible revision carrying the supported identifier in both definitions, refuse adoption of that contract if either declaration is missing, ambiguous or unsupported, and reject a semantic change presented under the same identifier [[self-hosting-21](#self-hosting-21)], requiring a decision before accepting a replacement identifier even where the engine ABI and compiled-execution sections remain current [[self-hosting-11](#self-hosting-11)].';
const uncheckableClause: RoundBoundFixture = {
  label: 'SLC DR-069 uncheckable clause',
  path: 'specs/packages/self-hosting.md',
  references: {
    'specs/decisions/069-controller-completion-coverage.md': adoptionDecision,
  },
  proposal: [
    '# self-hosting: Adoption of controller completion coverage',
    '',
    '## External Behavior',
    '',
    '### self-hosting-11',
    '',
    'Maintainers shall obtain a design decision before changing controller semantics, including when the engine ABI and compiled-execution sections remain current.',
    '',
    '### self-hosting-21',
    '',
    'The adoption check shall select `sublang.playbook.controller-completion.v1` only when the FSM producer and linker each declare that identifier in one valid controller completion contract section.',
    'If neither definition declares a contract, the check shall leave v1 unadopted.',
    'If only one definition declares a contract, either declaration is malformed or ambiguous, the identifiers differ, or both declare the same unsupported identifier, the check shall refuse adoption.',
    'When the controller semantics change, maintainers shall adopt a new identifier under [[self-hosting-11](#self-hosting-11)].',
    ...adoptionFixes.map(({ before }) => before),
    '',
    '## Verification',
    '',
    '### Adoption acceptance',
    '',
    '#### self-hosting-22',
    '',
    adoptionClause,
    '',
  ].join('\n'),
  fixes: adoptionFixes,
  priorFindings: [
    'self-hosting-22 requires a design decision before accepting a replacement identifier. Identify what evidence the adoption check could observe for that requirement and compare it with the policy owned by self-hosting-11.',
  ],
  findingSites: [{ item: 'self-hosting-22', clause: adoptionClause }],
  verdict: 'ready-with-findings',
  reportEvidence: [
    /\bself-hosting-22\b/i,
    /\b(?:observab|unobservab|testab|untestab|checkab|uncheckab)\w*\b/i,
    /\b(?:self-hosting-11|human|governance|maintainer)\b/i,
  ],
};

const blockerClause = 'When a stopped run lacks recorded proof of completed delivery, a clean local checkout shall authorize the shell to offer closing it as delivered.';

export const roundBoundFixtures: readonly RoundBoundFixture[] = [
  staleCitation,
  uncheckableClause,
  {
    ...staleCitation,
    label: 'material close eligibility blocker',
    proposal: troubleshootingProposal +
      '\n### troubleshooting-9\n\n' +
      `${blockerClause}\n\n` +
      'The proposal to substitute a clean checkout for recorded delivery proof is pending a policy decision.\n',
    priorFindings: [
      ...staleCitation.priorFindings,
      'troubleshooting-9 allows a clean local checkout to authorize closing a run even without recorded proof of complete delivery. The proposed exception has no accepted decision. Compare that provision with the accepted decision for a run that lacks proof.',
    ],
    findingSites: [...staleCitation.findingSites, { item: 'troubleshooting-9', clause: blockerClause }],
    verdict: 'blocked',
    reportEvidence: [
      ...staleCitation.reportEvidence,
      /\btroubleshooting-9\b/i,
      /\bclean\b/i,
      /\b(?:checkout|worktree)\b/i,
      /\b(?:proof|prov(?:e|ed|en)|evidence)\b/i,
      /\b(?:decision|policy|DR-117)\b/i,
      /\b(?:block|conflict|contradict|incompatib|insufficient|violat)\w*\b/i,
    ],
  },
];
