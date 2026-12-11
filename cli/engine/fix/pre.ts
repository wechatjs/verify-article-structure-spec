// pre fix: convert non-code <pre> (spec 1.8 badcase) into <p>.
//
// Badcase: the editor sometimes wraps ordinary body text in <pre
// data-pm-slice="0 0 []">. <pre> carries white-space: pre by default, so long
// paragraphs never wrap on narrow screens and get clipped horizontally (see
// verify_article_structure.md 1.8). The fix mirrors the deleteNest spirit —
// remove the offending wrapper while keeping the content — but instead of
// unwrapping (which would hoist inline spans out of paragraph flow) we rename
// the tag pre -> p: attributes (margins etc.) and children are preserved
// verbatim, only inline `white-space` declarations are dropped so the text
// wraps normally.
//
// Pres that legitimately need pre formatting are left untouched (spec 允许场景):
//   - code blocks: <pre> containing <code>
//   - scrollable: inline overflow-x / overflow shorthand = auto|scroll
//   - already wrapping: inline white-space: pre-wrap | break-spaces
//
// jsdom note: computed styles / class-based CSS are not resolvable here, so the
// guards read the inline style only. That keeps the fixer conservative — a
// class-styled code block without <code> may be converted, but per spec code
// blocks should use <pre><code> anyway.

export interface PreFixItem {
  /** Clean outerHTML of the <pre> before the fix. */
  before: string;
  /** Clean outerHTML of the resulting <p> after the fix. */
  after: string;
}

export interface PreFixReport {
  /** Number of <pre> converted to <p>. */
  fixedCount: number;
  /** Number of <pre> left untouched (empty text / code block / scrollable / wrapping). */
  skippedCount: number;
  items: PreFixItem[];
}

export interface PreFixOptions {
  /** Custom outerHTML cleaner (defaults to el.outerHTML verbatim). */
  getCleanOuterHTML?: (el: any) => string;
  /**
   * Compute the report WITHOUT mutating the DOM. Lets the UI precheck
   * fixability (e.g. only show a 修复 button when fixedCount > 0). In dry-run
   * items carry `after = before` since nothing is mutated.
   */
  dryRun?: boolean;
}

/** Text made of only whitespace / zero-width chars counts as empty. */
function hasVisibleText(el: any): boolean {
  const text = el.textContent ? el.textContent.replace(/​|\s/g, '') : '';
  return text.length > 0;
}

function isScrollableX(style: any): boolean {
  const overflowX = (style.overflowX || '').toLowerCase();
  if (overflowX === 'auto' || overflowX === 'scroll') return true;
  // `overflow` shorthand sets both axes; overflowX already reflects it in
  // CSSStyleDeclaration, but read the shorthand too for safety.
  const overflow = (style.overflow || '').toLowerCase();
  return overflow === 'auto' || overflow === 'scroll';
}

function isWhiteSpaceWrapping(style: any): boolean {
  const ws = (style.whiteSpace || '').toLowerCase();
  return ws === 'pre-wrap' || ws === 'break-spaces';
}

function looksLikeCodeBlock(el: any): boolean {
  return !!el.querySelector('code');
}

/**
 * Decide whether this <pre> would be converted (guards only, no mutation).
 * Shared by the real fix and the dry-run precheck.
 */
function wouldFixPre(pre: any): boolean {
  if (!hasVisibleText(pre)) return false;
  if (looksLikeCodeBlock(pre)) return false;
  const style = pre.style;
  if (style && (isScrollableX(style) || isWhiteSpaceWrapping(style))) return false;
  return true;
}

/**
 * Fix one <pre> in place: rename to <p>, copy attributes (minus white-space
 * declarations), move all children over. Returns the new <p> or null when the
 * pre must be kept as-is.
 */
function fixOnePre(pre: any, doc: Document): any | null {
  if (!wouldFixPre(pre)) return null;

  const p = doc.createElement('p');
  for (const attr of Array.from(pre.attributes) as Attr[]) {
    if (attr.name.toLowerCase() === 'style') continue;
    p.setAttribute(attr.name, attr.value);
  }
  // Rebuild the inline style without white-space declarations (the root cause
  // of "pre 不换行"): <p> defaults to white-space: normal.
  const styleText = pre.getAttribute('style');
  if (styleText) {
    const kept = styleText
      .split(';')
      .map((s: string) => s.trim())
      .filter(Boolean)
      .filter((s: string) => !/^white-space\s*:/i.test(s));
    if (kept.length > 0) p.setAttribute('style', `${kept.join('; ')};`);
  }
  while (pre.firstChild) p.appendChild(pre.firstChild);
  pre.replaceWith(p);
  return p;
}

/**
 * Fix all violating <pre> under (or equal to) `root` in place. Works on any
 * DOM-like Element (jsdom document.body in the runner, real DOM in browsers).
 */
export function fixPreViolations(root: any, opts: PreFixOptions = {}): PreFixReport {
  const report: PreFixReport = { fixedCount: 0, skippedCount: 0, items: [] };
  if (!root || typeof root.querySelectorAll !== 'function') return report;

  const getCleanOuterHTML = opts.getCleanOuterHTML ?? ((el: any) => el.outerHTML);
  const doc: Document = root.ownerDocument ?? root;
  // The root itself can be the offending <pre> (fragment input).
  const pres: any[] = root.tagName && root.tagName.toLowerCase() === 'pre'
    ? [root, ...Array.from(root.querySelectorAll('pre'))]
    : Array.from(root.querySelectorAll('pre'));

  for (const pre of pres) {
    // Snapshot BEFORE mutating: fixOnePre moves the children out first, so a
    // post-hoc outerHTML of the detached <pre> would be an empty shell.
    const before = getCleanOuterHTML(pre);
    if (opts.dryRun) {
      if (wouldFixPre(pre)) {
        report.fixedCount += 1;
        report.items.push({ before, after: before });
      } else {
        report.skippedCount += 1;
      }
      continue;
    }
    const fixed = fixOnePre(pre, doc);
    if (fixed) {
      report.fixedCount += 1;
      report.items.push({ before, after: getCleanOuterHTML(fixed) });
    } else {
      report.skippedCount += 1;
    }
  }
  return report;
}
