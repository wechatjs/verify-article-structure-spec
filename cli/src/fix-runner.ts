// fix runner: jsdom parse HTML -> apply rule fixes on the real DOM -> serialize
// body innerHTML back. Mirrors clean-runner but does NOT need the mutable AST:
// the pre fix uses standard DOM APIs (createElement / replaceWith), which work
// fine on jsdom's real DOM without the parentNode-readonly problem that forced
// clean onto the AST.

import { JSDOM } from 'jsdom';
import { fixAnimateBeginViolations, type AnimateBeginFixReport } from '../engine/fix/animate-begin.js';
import { fixCaretColorViolations, type CaretColorFixReport } from '../engine/fix/caret-color.js';
import { fixHeightViolations, type HeightFixReport } from '../engine/fix/height.js';
import { fixMarginViolations, type MarginFixReport } from '../engine/fix/margin.js';
import { fixPreViolations, type PreFixReport } from '../engine/fix/pre.js';
import { fixWidthViolations, type WidthFixReport } from '../engine/fix/width.js';

export interface FixRunResult {
  /** Fixed HTML (body content, no wrapping <body> — fragments round-trip as-is). */
  html: string;
  /** Per-rule reports, keyed by the inValidInfo violation key. */
  reports: {
    margin: MarginFixReport;
    pre: PreFixReport;
    width: WidthFixReport;
    'caret-color': CaretColorFixReport;
    'animate-begin': AnimateBeginFixReport;
    height: HeightFixReport;
  };
}

/**
 * Run all implemented fixes on an HTML string and return the fixed HTML plus
 * per-rule reports. jsdom parses into a real DOM (intermediate), fixes mutate
 * it in place, body.innerHTML serializes the result back.
 */
export function runFix(html: string): FixRunResult {
  const dom = new JSDOM(html);
  const { body } = dom.window.document;
  const pre = fixPreViolations(body);
  const width = fixWidthViolations(body);
  const margin = fixMarginViolations(body);
  const caretColor = fixCaretColorViolations(body);
  const animateBegin = fixAnimateBeginViolations(body);
  const height = fixHeightViolations(body);
  return {
    html: body.innerHTML,
    reports: {
      pre,
      width,
      margin,
      'caret-color': caretColor,
      'animate-begin': animateBegin,
      height,
    },
  };
}
