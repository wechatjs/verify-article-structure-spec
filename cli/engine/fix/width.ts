// width fix: repair elements that carry a hardcoded pixel width (spec 1.4
// badcases). Two sub-cases, both "keep the author's proportions, make it
// self-centering / responsive":
//
//   1. img : a fixed `width: Npx` on an inline <img> in a text paragraph makes
//            it share its line with neighbouring text, so on wide screens it
//            lands off-center while on narrow screens `max-width:100%` clamps
//            it to full width → 居中布局不一致 / 宽度差异. Fix: keep `width`,
//            add `display:block` + `margin-left/right:auto` (+ `max-width:100%`
//            when absent) so the image occupies its own line and stays centered
//            at every screen width.
//   2. th  : table header cells with fixed px widths (inline `style`, HTML
//            `width` attribute, or `data-colwidth`) → convert each to a
//            percentage of the header row's total px width (200+400px →
//            33.33%/66.67%), preserving proportions and staying responsive.
//
// `skippedCount` counts only elements that DID carry a fixed px width but were
// left untouched. Elements with no fixed width are not width-fix targets and
// are not counted.
//
// Skipped (kept as-is):
//   - no fixed-px width anywhere (auto / % / calc / vw / em ...)
//   - small fixed-width images (< DEFAULT_MIN_IMG_WIDTH) — icons / avatars that
//     must stay inline; making them block breaks the text flow
//   - images inside an inline-block / flex / grid / float layout — the card
//     layout is deliberate; auto margins there mean "absorb free space"
//   - `data-ignore-width` (author explicitly opted out of width checks)
//   - ProseMirror-separator (editor cursor artifact)
//   - already self-centered (auto horizontal margins) — idempotent
//   - table header rows that are not uniformly px-sized (mixed / missing widths)

export type WidthFixKind = 'img' | 'th';

export interface WidthFixItem {
  /** Clean outerHTML of the element before the fix. */
  before: string;
  /** Clean outerHTML of the element after the fix. */
  after: string;
  /** Which sub-case produced this item. */
  kind: WidthFixKind;
  /** Fixed pixel width that was kept (img). */
  width?: number;
  /** Percentage width applied (th). */
  percent?: number;
}

export interface WidthFixReport {
  /** Number of fixed-width elements repaired. */
  fixedCount: number;
  /** Number of fixed-width elements left untouched. */
  skippedCount: number;
  items: WidthFixItem[];
}

export interface WidthFixOptions {
  /** Custom outerHTML cleaner (defaults to el.outerHTML verbatim). */
  getCleanOuterHTML?: (el: any) => string;
  /**
   * Images narrower than this are treated as icons/avatars and left untouched
   * (making them block would break inline text flow). Defaults to 375 (the
   * narrowest screen the checker measures).
   */
  minImgWidth?: number;
  /**
   * Compute the report WITHOUT mutating the DOM. Lets the UI precheck
   * fixability (e.g. only show a 修复 button when fixedCount > 0). In dry-run
   * items carry `after = before` since nothing is mutated.
   */
  dryRun?: boolean;
}

/** Narrowest screen width the layout detector measures (DEFAULT_SCREENS[375]). */
export const DEFAULT_MIN_IMG_WIDTH = 375;

/** Parse `width: <N>px[ !important]` from an inline style string. */
function getFixedPxWidth(styleText: string): number | null {
  if (!styleText) return null;
  const m = styleText.match(/(?:^|;)\s*width\s*:\s*(-?\d+(?:\.\d+)?)px\s*(?:!important)?/i);
  if (!m) return null;
  const w = parseFloat(m[1]);
  return Number.isFinite(w) && w > 0 ? w : null;
}

function hasDeclaration(styleText: string, re: RegExp): boolean {
  return !!styleText && re.test(styleText);
}

function hasAutoHorizontalMargin(styleText: string): boolean {
  return hasDeclaration(styleText, /margin(?:-left|-right)?\s*:\s*[^;]*auto/i);
}

/** Walk up ancestors (bounded) looking for a special layout context. */
function isInsideSpecialLayout(el: any): boolean {
  let n = el && el.parentElement;
  let depth = 0;
  while (n && depth < 8) {
    const st = (n.getAttribute && n.getAttribute('style')) || '';
    if (
      hasDeclaration(st, /display\s*:\s*(inline-block|inline-flex|inline-grid|flex|grid)\b/i)
      || hasDeclaration(st, /float\s*:/i)
    ) {
      return true;
    }
    n = n.parentElement;
    depth += 1;
  }
  return false;
}

/** Shared repair for images: center via auto horizontal margins, cap if absent. */
function centerViaAutoMargins(el: any, styleText: string): void {
  el.style.marginLeft = 'auto';
  el.style.marginRight = 'auto';
  if (!hasDeclaration(styleText, /(?:^|;)\s*max-width\s*:/i)) {
    el.style.maxWidth = '100%';
  }
}

/** Resolve a th's fixed px width from inline style, `width` attr, or `data-colwidth`. */
function getThFixedPx(th: any): number | null {
  const fromStyle = getFixedPxWidth(th.getAttribute('style') || '');
  if (fromStyle !== null) return fromStyle;
  for (const attr of ['width', 'data-colwidth']) {
    const raw = th.getAttribute(attr);
    if (raw) {
      const v = parseFloat(raw);
      if (Number.isFinite(v) && v > 0) return v;
    }
  }
  return null;
}

/**
 * Fix all fixed-width violating elements under (or equal to) `root` in place —
 * images and table header cells. Works on any DOM-like Element (jsdom
 * document.body in the runner, real DOM in browsers). Mirrors the pre fixer's
 * shape.
 */
export function fixWidthViolations(root: any, opts: WidthFixOptions = {}): WidthFixReport {
  const report: WidthFixReport = { fixedCount: 0, skippedCount: 0, items: [] };
  if (!root || typeof root.querySelectorAll !== 'function') return report;

  const getCleanOuterHTML = opts.getCleanOuterHTML ?? ((el: any) => el.outerHTML);
  const minImgWidth = opts.minImgWidth ?? DEFAULT_MIN_IMG_WIDTH;
  const optOut = (el: any) => !!(el.closest && el.closest('[data-ignore-width]'));

  // ---- 1. images ----
  const imgs: any[] = root.tagName && root.tagName.toLowerCase() === 'img'
    ? [root, ...Array.from(root.querySelectorAll('img'))]
    : Array.from(root.querySelectorAll('img'));

  for (const img of imgs) {
    if ((img.className || '').toString().includes('ProseMirror-separator')) {
      report.skippedCount += 1;
      continue;
    }
    const styleText = img.getAttribute('style') || '';
    const width = getFixedPxWidth(styleText);
    if (width === null) continue;
    if (optOut(img)) { report.skippedCount += 1; continue; }
    if (width < minImgWidth) { report.skippedCount += 1; continue; }
    if (isInsideSpecialLayout(img)) { report.skippedCount += 1; continue; }
    if (hasDeclaration(styleText, /display\s*:\s*block/i) && hasAutoHorizontalMargin(styleText)) {
      report.skippedCount += 1;
      continue;
    }

    const before = getCleanOuterHTML(img);
    if (opts.dryRun) {
      report.fixedCount += 1;
      report.items.push({ before, after: before, kind: 'img', width });
      continue;
    }
    img.style.display = 'block';
    centerViaAutoMargins(img, styleText);
    report.fixedCount += 1;
    report.items.push({ before, after: getCleanOuterHTML(img), kind: 'img', width });
  }

  // ---- 2. table header cells ----
  const tables: any[] = root.tagName && root.tagName.toLowerCase() === 'table'
    ? [root, ...Array.from(root.querySelectorAll('table'))]
    : Array.from(root.querySelectorAll('table'));

  for (const table of tables) {
    const headerRow = table.querySelector('thead tr') || table.querySelector('tr');
    if (!headerRow) continue;
    const ths: any[] = Array.from(headerRow.querySelectorAll(':scope > th') as any[]);
    if (ths.length === 0) continue;

    const widths: (number | null)[] = ths.map((th) => getThFixedPx(th));
    const fixedThCount = widths.filter((w) => w !== null).length;

    // All-or-nothing: only convert when every th has a numeric px width.
    if (widths.some((w) => w === null)) {
      report.skippedCount += fixedThCount; // fixed-width th left alone (row not uniform)
      continue;
    }
    const nums = widths as number[];
    const total = nums.reduce((s, w) => s + w, 0);
    if (total <= 0) continue;

    ths.forEach((th, i) => {
      const percent = Math.round((nums[i] / total) * 1000000) / 10000;
      const before = getCleanOuterHTML(th);
      if (opts.dryRun) {
        report.fixedCount += 1;
        report.items.push({ before, after: before, kind: 'th', percent });
        return;
      }
      th.style.width = `${percent}%`;
      report.fixedCount += 1;
      report.items.push({ before, after: getCleanOuterHTML(th), kind: 'th', percent });
    });
  }

  return report;
}
