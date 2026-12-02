// fix runner: jsdom parse HTML -> apply rule fixes on the real DOM -> serialize
// body innerHTML back. Mirrors clean-runner but does NOT need the mutable AST:
// the pre fix uses standard DOM APIs (createElement / replaceWith), which work
// fine on jsdom's real DOM without the parentNode-readonly problem that forced
// clean onto the AST.

import { JSDOM } from 'jsdom';
import { fixPreViolations, type PreFixReport } from '../engine/fix/pre.js';

export interface FixRunResult {
  /** Fixed HTML (body content, no wrapping <body> — fragments round-trip as-is). */
  html: string;
  /** Per-rule reports, keyed by rule name. */
  reports: { pre: PreFixReport };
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
  return { html: body.innerHTML, reports: { pre } };
}
