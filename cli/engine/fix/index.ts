// Rule-fix barrel: each module exports a fix*Violations() for one spec rule.
// `fixers` registers them under the matching inValidInfo key returned by
// verifyArticleStructure, so consumers (e.g. an editor popup) can decide
// whether to show a 修复 button for a given violation group.

import { fixAnimateBeginViolations } from './animate-begin.js';
import type { AnimateBeginFixOptions } from './animate-begin.js';
import { fixCaretColorViolations } from './caret-color.js';
import type { CaretColorFixOptions } from './caret-color.js';
import { fixHeightViolations } from './height.js';
import type { HeightFixOptions } from './height.js';
import { fixMarginViolations } from './margin.js';
import type { MarginFixOptions } from './margin.js';
import { fixPreViolations } from './pre.js';
import type { PreFixOptions } from './pre.js';
import { fixWidthViolations } from './width.js';
import type { WidthFixOptions } from './width.js';

export { fixAnimateBeginViolations, appendClickToBegin } from './animate-begin.js';
export type { AnimateBeginFixItem, AnimateBeginFixReport, AnimateBeginFixOptions } from './animate-begin.js';
export { fixCaretColorViolations } from './caret-color.js';
export type { CaretColorFixItem, CaretColorFixReport, CaretColorFixOptions } from './caret-color.js';
export { fixHeightViolations } from './height.js';
export type { HeightFixItem, HeightFixReport, HeightFixOptions } from './height.js';
export { fixMarginViolations } from './margin.js';
export type { MarginFixSide, MarginFixItem, MarginFixReport, MarginFixOptions } from './margin.js';
export { fixPreViolations } from './pre.js';
export type { PreFixItem, PreFixReport, PreFixOptions } from './pre.js';
export { fixWidthViolations, DEFAULT_MIN_IMG_WIDTH, DEFAULT_MIN_CONTAINER_WIDTH } from './width.js';
export type { WidthFixItem, WidthFixReport, WidthFixOptions } from './width.js';

/** Options every registered fixer accepts (subset union of per-rule options). */
export interface FixerOptions {
  /** Compute the report without mutating the DOM (fixability precheck). */
  dryRun?: boolean;
  /** Custom outerHTML cleaner (defaults to el.outerHTML verbatim). */
  getCleanOuterHTML?: (el: any) => string;
}

/** Common report shape every registered fixer returns. */
export interface FixerReport {
  fixedCount: number;
  skippedCount: number;
  items: unknown[];
}

/**
 * Auto-fixers keyed by the violation key of verifyArticleStructure's
 * inValidInfo (e.g. `margin`, `width`, `pre`, `caret-color`, `animate-begin`,
 * `height`). A violation group whose key is present here has an auto-fixer;
 * absent keys (line-height, opacity, text-align, …) are not auto-fixable yet.
 */
export const fixers: Record<string, (root: any, opts?: FixerOptions) => FixerReport> = {
  margin: (root, opts) => fixMarginViolations(root, opts as MarginFixOptions),
  pre: (root, opts) => fixPreViolations(root, opts as PreFixOptions),
  width: (root, opts) => fixWidthViolations(root, opts as WidthFixOptions),
  'caret-color': (root, opts) => fixCaretColorViolations(root, opts as CaretColorFixOptions),
  'animate-begin': (root, opts) => fixAnimateBeginViolations(root, opts as AnimateBeginFixOptions),
  height: (root, opts) => fixHeightViolations(root, opts as HeightFixOptions),
};

/** Rule keys that currently have an auto-fixer. */
export const FIXABLE_RULES: string[] = Object.keys(fixers);

/** Whether a violation key from the check result has an auto-fixer. */
export function isFixableRule(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(fixers, key);
}
