// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
const PREFIX = 'SDLC-Review/';
const VERSION_PREFIX = `${PREFIX}1 `;
const RECEIVER = {
    'review-design': 'review',
    'review-implementation': 'review',
    'verify-design': 'review',
    design: 'code',
    implementation: 'pr',
};
const REVIEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
function supportsHandoff(target) {
    return target === 'code' || target === 'review' || target === 'pr';
}
function ownFields(value, label) {
    if (typeof value !== 'object' || value === null) {
        throw new TypeError(`${label} must be a plain JSON object`);
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError(`${label} must be a plain JSON object`);
    }
    const fields = new Map();
    const descriptors = Object.getOwnPropertyDescriptors(value);
    for (const key of Reflect.ownKeys(descriptors)) {
        if (typeof key !== 'string') {
            throw new TypeError(`${label} must contain only string-keyed data properties`);
        }
        const descriptor = descriptors[key];
        if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
            throw new TypeError(`${label} must contain only enumerable string-keyed data properties`);
        }
        fields.set(key, descriptor.value);
    }
    return fields;
}
function requireExactFields(fields, expected, label) {
    if (fields.size !== expected.length || !expected.every((key) => fields.has(key))) {
        throw new TypeError(`${label} must contain exactly ${expected.join(', ')}`);
    }
}
function requireOid(value, label) {
    if (typeof value !== 'string' || !OID.test(value)) {
        throw new TypeError(`${label} must be a full lowercase Git OID`);
    }
    return value;
}
function requireReviewId(value, label) {
    if (typeof value !== 'string' || !REVIEW_ID.test(value)) {
        throw new TypeError(`${label} must be a canonical UUID`);
    }
    return value;
}
/** Read a recording declaration before the script checks whether its two pins agree. */
export function readScriptConfirmationPins(value, label = 'script confirmOnZero') {
    const fields = ownFields(value, label);
    requireExactFields(fields, ['kind', 'sourceReviewId', 'evaluatedRevision', 'pullRequestUrl', 'publishedHead'], label);
    if (fields.get('kind') !== 'pr-recorded')
        throw new TypeError(`${label}.kind must be pr-recorded`);
    const pullRequestUrl = fields.get('pullRequestUrl');
    if (typeof pullRequestUrl !== 'string' || !pullRequestUrl.trim()) {
        throw new TypeError(`${label}.pullRequestUrl must be a non-empty string`);
    }
    return Object.freeze({
        kind: 'pr-recorded',
        sourceReviewId: requireReviewId(fields.get('sourceReviewId'), `${label}.sourceReviewId`),
        evaluatedRevision: requireOid(fields.get('evaluatedRevision'), `${label}.evaluatedRevision`),
        pullRequestUrl,
        publishedHead: requireOid(fields.get('publishedHead'), `${label}.publishedHead`),
    });
}
function readReport(value) {
    const label = 'Review handoff report';
    const fields = ownFields(value, label);
    requireExactFields(fields, ['sourceReviewId', 'evaluatedRevision', 'reviewerOutput'], label);
    const sourceReviewId = requireReviewId(fields.get('sourceReviewId'), `${label} sourceReviewId`);
    const reviewerOutput = fields.get('reviewerOutput');
    if (typeof reviewerOutput !== 'string' || reviewerOutput.trim() === '') {
        throw new TypeError(`${label} reviewerOutput must be nonblank text`);
    }
    return {
        sourceReviewId,
        evaluatedRevision: requireOid(fields.get('evaluatedRevision'), `${label} evaluatedRevision`),
        reviewerOutput,
    };
}
function readHeader(value) {
    const label = 'Review handoff header';
    const fields = ownFields(value, label);
    const kind = fields.get('kind');
    switch (kind) {
        case 'review-design':
        case 'review-implementation':
        case 'literal':
            requireExactFields(fields, ['kind'], label);
            return { kind };
        case 'design':
        case 'implementation':
            requireExactFields(fields, ['kind', 'report'], label);
            return { kind, report: readReport(fields.get('report')) };
        case 'verify-design':
            requireExactFields(fields, ['kind', 'report', 'firstImplementationCommit'], label);
            return {
                kind,
                report: readReport(fields.get('report')),
                firstImplementationCommit: requireOid(fields.get('firstImplementationCommit'), `${label} firstImplementationCommit`),
            };
        default:
            throw new TypeError(`${label} has an unsupported kind`);
    }
}
function requireReceiver(target, handoff) {
    if (RECEIVER[handoff.kind] !== target) {
        throw new TypeError(`Review handoff ${handoff.kind} does not apply to ${target}`);
    }
}
function parseHeader(json) {
    let parsed;
    try {
        parsed = JSON.parse(json);
    }
    catch {
        throw new TypeError('Review handoff header contains invalid JSON');
    }
    const header = readHeader(parsed);
    // JSON.parse keeps the last duplicate member. The exact header and report
    // shapes use distinct names, so a repeated member name is always invalid.
    const keys = new Set();
    for (const [, token, colon] of json.matchAll(/("(?:[^"\\]|\\.)*")([ \t]*:)?/g)) {
        if (colon === undefined)
            continue;
        const key = JSON.parse(token);
        if (keys.has(key))
            throw new TypeError(`Review handoff header repeats ${key}`);
        keys.add(key);
    }
    return header;
}
/** Frame a typed nested call, or escape an ordinary request with a reserved prefix. */
export function encodeReviewHandoff(target, request, handoff) {
    if (handoff === undefined) {
        return supportsHandoff(target) && request.startsWith(PREFIX)
            ? `${VERSION_PREFIX}{"kind":"literal"}\n${request}`
            : request;
    }
    const header = readHeader(handoff);
    if (header.kind === 'literal') {
        throw new TypeError('The literal review header is reserved for escaping ordinary requests');
    }
    requireReceiver(target, header);
    return `${VERSION_PREFIX}${JSON.stringify(header)}\n${request}`;
}
/** Decode once on typed nested entry, before the receiver processes request quotes. */
export function decodeReviewHandoff(target, text, pins) {
    if (!supportsHandoff(target) || !text.startsWith(PREFIX))
        return { request: text };
    if (!text.startsWith(VERSION_PREFIX)) {
        throw new TypeError('Unsupported review handoff header version');
    }
    const separator = text.indexOf('\n', VERSION_PREFIX.length);
    if (separator === -1) {
        throw new TypeError('Review handoff header requires an LF separator');
    }
    const json = text.slice(VERSION_PREFIX.length, separator);
    if (json.includes('\r')) {
        throw new TypeError('Review handoff header must occupy one line ending in LF');
    }
    const header = parseHeader(json);
    const request = text.slice(separator + 1);
    if (header.kind === 'literal') {
        if (!request.startsWith(PREFIX)) {
            throw new TypeError('The literal review header requires a request with the reserved prefix');
        }
        return { request };
    }
    requireReceiver(target, header);
    if ('report' in header && pins?.evaluatedRevision !== undefined &&
        header.report.evaluatedRevision !== pins.evaluatedRevision) {
        throw new TypeError('Review handoff evaluatedRevision disagrees with the typed entry pin');
    }
    if (header.kind === 'verify-design' && pins?.firstImplementationCommit !== undefined &&
        header.firstImplementationCommit !== pins.firstImplementationCommit) {
        throw new TypeError('Review handoff firstImplementationCommit disagrees with the typed entry pin');
    }
    return { request, handoff: header };
}
