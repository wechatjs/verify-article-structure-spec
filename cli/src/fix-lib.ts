// Node programmatic entry for rule fixes — the `./fix` subpath export of the
// npm package. Re-exports the jsdom-based runFix (html string in, fixed html
// string out) plus the pure-DOM fix*Violations for callers that already hold
// a real DOM Element. jsdom stays external (runtime dependency, never bundled).

export { runFix } from './fix-runner.js';
export type { FixRunResult } from './fix-runner.js';
export { fixAnimateBeginViolations, appendClickToBegin } from '../engine/fix/animate-begin.js';
export type { AnimateBeginFixItem, AnimateBeginFixReport, AnimateBeginFixOptions } from '../engine/fix/animate-begin.js';
export { fixCaretColorViolations } from '../engine/fix/caret-color.js';
export type { CaretColorFixItem, CaretColorFixReport, CaretColorFixOptions } from '../engine/fix/caret-color.js';
export { fixHeightViolations } from '../engine/fix/height.js';
export type { HeightFixItem, HeightFixReport, HeightFixOptions } from '../engine/fix/height.js';
export { fixMarginViolations } from '../engine/fix/margin.js';
export type { MarginFixSide, MarginFixItem, MarginFixReport, MarginFixOptions } from '../engine/fix/margin.js';
export { fixPreViolations } from '../engine/fix/pre.js';
export type { PreFixItem, PreFixReport, PreFixOptions } from '../engine/fix/pre.js';
export { fixWidthViolations, DEFAULT_MIN_IMG_WIDTH, DEFAULT_MIN_CONTAINER_WIDTH } from '../engine/fix/width.js';
export type { WidthFixItem, WidthFixReport, WidthFixOptions } from '../engine/fix/width.js';
export { fixers, FIXABLE_RULES, isFixableRule } from '../engine/fix/index.js';
export type { FixerOptions, FixerReport } from '../engine/fix/index.js';
