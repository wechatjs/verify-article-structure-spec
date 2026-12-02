// Node programmatic entry for rule fixes — the `./fix` subpath export of the
// npm package. Re-exports the jsdom-based runFix (html string in, fixed html
// string out) plus the pure-DOM fixPreViolations for callers that already hold
// a real DOM Element. jsdom stays external (runtime dependency, never bundled).

export { runFix } from './fix-runner.js';
export type { FixRunResult } from './fix-runner.js';
export { fixPreViolations } from '../engine/fix/pre.js';
export type { PreFixItem, PreFixReport, PreFixOptions } from '../engine/fix/pre.js';
