// Node programmatic entry for rule fixes — the `./fix` subpath export of the
// npm package. Re-exports the jsdom-based runFix (html string in, fixed html
// string out) plus the pure-DOM fixPreViolations for callers that already hold
// a real DOM Element. jsdom stays external (runtime dependency, never bundled).

export { runFix } from './fix-runner.js';
export type { FixRunResult } from './fix-runner.js';
export { fixMarginViolations } from '../engine/fix/margin.js';
export type { MarginFixSide, MarginFixItem, MarginFixReport, MarginFixOptions } from '../engine/fix/margin.js';
export { fixPreViolations } from '../engine/fix/pre.js';
export type { PreFixItem, PreFixReport, PreFixOptions } from '../engine/fix/pre.js';
export { fixWidthViolations, DEFAULT_MIN_IMG_WIDTH } from '../engine/fix/width.js';
export type { WidthFixItem, WidthFixReport, WidthFixOptions } from '../engine/fix/width.js';
export { fixers, FIXABLE_RULES, isFixableRule } from '../engine/fix/index.js';
export type { FixerOptions, FixerReport } from '../engine/fix/index.js';
