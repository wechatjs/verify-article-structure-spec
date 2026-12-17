// width fix: repair width/centering/overflow violations (spec 1.4 badcases).
// Five sub-cases, all "keep the author's intent, make it responsive":
//
//   1. img       : a fixed `width: Npx` on an inline <img> in a text paragraph
//                  makes it share its line with neighbouring text, so on wide
//                  screens it lands off-center while on narrow screens
//                  `max-width:100%` clamps it to full width → 居中布局不一致 /
//                  宽度差异. Fix: keep `width`, add `display:block` +
//                  `margin-left/right:auto` (+ `max-width:100%` when absent)
//                  so the image occupies its own line and stays centered at
//                  every screen width. Images whose inline `max-width` is an
//                  oversized px value (e.g. `max-width: 858px !important` that
//                  overrides the responsive cap) get it rewritten to
//                  `max-width: 100%` (keeping `!important` when present).
//   2. table/cell: table fixed px width (e.g. `width: 577px`) → `width: 100%`;
//                  row cells with fixed px widths (inline `style`, HTML `width`
//                  attribute or `data-colwidth`) → converted to percentages of
//                  the row's total px width (200+400px → 33.33%/66.67%),
//                  preserving proportions. If only some cells in a row carry a
//                  px width, the remaining cells split the average of the known
//                  widths (81+224+? → 17.7%/48.96%/33.33%).
//   3. container : non-img / non-svg / non-table elements with a large fixed
//                  px width (>= DEFAULT_MIN_CONTAINER_WIDTH, the narrowest
//                  measured screen) → `width: 100%` (+ `box-sizing: border-box`
//                  when absent) so the block fills every screen instead of
//                  being left-aligned on wide screens and clamped on narrow
//                  ones. Small fixed px widths (icons / dots / spacer bars /
//                  decorative inner cards < 375px) are left untouched.
//   4. margin    : positive horizontal margins whose sum on a 375px screen can
//                  push the box out of the container (e.g. `margin-left:
//                  294pt`) → reset the largest side(s) to `0px` until the
//                  remaining horizontal margin fits the narrowest screen;
//                  `auto` centering and vertical margins are preserved.
//
// `skippedCount` counts only elements that DID carry a fix-target fixed width
// but were left untouched. Elements with no fixed width are not width-fix
// targets and are not counted.
//
// Skipped (kept as-is):
//   - no fixed-px width anywhere (auto / % / calc / vw / em ...)
//   - small fixed-width images (< DEFAULT_MIN_IMG_WIDTH) — icons / avatars that
//     must stay inline; making them block breaks the text flow
//   - images inside an inline-block / flex / grid / float layout — the card
//     layout is deliberate; auto margins there mean "absorb free space"
//   - small fixed-width containers below DEFAULT_MIN_CONTAINER_WIDTH
//   - `data-ignore-width` (author explicitly opted out of width checks)
//   - elements inside <svg>
//   - ProseMirror-separator (editor cursor artifact)
//   - already self-centered (auto horizontal margins) — idempotent
//   - table rows that mix px widths with non-px widths (percent/auto/calc)

export type WidthFixKind = 'img' | 'th' | 'cell' | 'table' | 'container' | 'margin';

export interface WidthFixItem {
  /** Clean outerHTML of the element before the fix. */
  before: string;
  /** Clean outerHTML of the element after the fix. */
  after: string;
  /** Which sub-case produced this item. */
  kind: WidthFixKind;
  /** Fixed pixel width that was kept (img) or replaced (container/table). */
  width?: number;
  /** Percentage width applied (th/cell/table/cell). */
  percent?: number;
  /** Horizontal margin sides reset to 0px (margin). */
  sides?: Array<'left' | 'right'>;
  /** Original values of the reset margin sides (margin). */
  previous?: Partial<Record<'left' | 'right', string>>;
}

export interface WidthFixReport {
  /** Number of width violations / fixed-width elements repaired. */
  fixedCount: number;
  /** Number of fix-target elements left untouched. */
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
   * Non-image containers narrower than this are treated as icons / dots /
   * spacer bars / decorative inner cards and left untouched. Defaults to 375
   * (the narrowest screen the checker measures).
   */
  minContainerWidth?: number;
  /**
   * Compute the report WITHOUT mutating the DOM. Lets the UI precheck
   * fixability (e.g. only show a 修复 button when fixedCount > 0). In dry-run
   * items carry `after = before` since nothing is mutated.
   */
  dryRun?: boolean;
}

/** Narrowest screen width the layout detector measures (DEFAULT_SCREENS[375]). */
export const DEFAULT_MIN_IMG_WIDTH = 375;

/** Fixed container widths below this are decorative and left untouched. */
export const DEFAULT_MIN_CONTAINER_WIDTH = 375;

const NARROWEST_SCREEN_WIDTH = 375;

const TABLE_TAGS = new Set([
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'col', 'colgroup',
  'img', 'svg', 'video', 'canvas', 'iframe',
]);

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

interface MaxWidthDecl {
  /** Fixed px value when the declaration is a px length. */
  px: number | null;
  /** Percentage value when the declaration is a percentage. */
  percent: number | null;
  important: boolean;
}

/** Parse the inline `max-width` declaration (first one wins, matching CSS). */
function getMaxWidthDecl(styleText: string): MaxWidthDecl | null {
  if (!styleText) return null;
  const m = styleText.match(/(?:^|;)\s*max-width\s*:\s*([^;]+)/i);
  if (!m) return null;
  const raw = m[1].trim();
  const important = /!important\s*$/i.test(raw);
  const value = raw.replace(/\s*!important\s*$/i, '').trim();
  const pxMatch = value.match(/^(\d+(?:\.\d+)?)px$/i);
  const pctMatch = value.match(/^(\d+(?:\.\d+)?)%$/i);
  return {
    px: pxMatch ? parseFloat(pxMatch[1]) : null,
    percent: pctMatch ? parseFloat(pctMatch[1]) : null,
    important,
  };
}

/**
 * Whether the image's inline max-width defeats the responsive cap: a px cap
 * at least as wide as the narrowest target screen, or a percentage > 100%.
 */
function getOversizedMaxWidth(styleText: string, minWidth: number): MaxWidthDecl | null {
  const decl = getMaxWidthDecl(styleText);
  if (!decl) return null;
  if (decl.px !== null && decl.px >= minWidth) return decl;
  if (decl.percent !== null && decl.percent > 100) return decl;
  return null;
}

function readPriority(el: any, prop: string): string {
  const style = el && el.style;
  if (!style || typeof style.getPropertyPriority !== 'function') return '';
  return style.getPropertyPriority(prop) || '';
}

/** Rewrite one declaration in the raw style attribute (jsdom drops !important via CSSOM). */
function setImportantDeclaration(el: any, prop: string, value: string): void {
  const styleText = el.getAttribute('style') || '';
  const parts: string[] = styleText.split(';').map((s: string) => s.trim()).filter(Boolean);
  let found = false;
  const next = parts.map((part: string) => {
    const idx = part.indexOf(':');
    if (idx < 0) return part;
    const name = part.slice(0, idx).trim().toLowerCase();
    if (name !== prop.toLowerCase()) return part;
    found = true;
    return `${prop}: ${value} !important`;
  });
  if (!found) next.push(`${prop}: ${value} !important`);
  el.setAttribute('style', next.length ? `${next.join('; ')};` : '');
}

/** Set a CSS property, preserving the declaration's original priority. */
function setCssProperty(el: any, prop: string, value: string, priorityOverride?: boolean | string): void {
  const style = el.style;
  const priority = typeof priorityOverride === 'string'
    ? priorityOverride
    : (priorityOverride === true ? 'important' : (priorityOverride === false ? '' : readPriority(el, prop)));
  if (priority === 'important') {
    setImportantDeclaration(el, prop, value);
    return;
  }
  if (style && typeof style.setProperty === 'function') {
    style.setProperty(prop, value, '');
  } else if (style) {
    style[prop] = value;
  }
}

/** Resolve a raw length to px against the narrowest screen; null when unsupported. */
function resolveLengthToPx(raw: string, base = NARROWEST_SCREEN_WIDTH): number | null {
  const v = raw.trim();
  const m = v.match(/^(-?\d*\.?\d+)(px|pt|%)?$/i);
  if (!m) return null;
  const num = parseFloat(m[1]);
  if (!Number.isFinite(num)) return null;
  const unit = (m[2] || 'px').toLowerCase();
  if (unit === 'px') return num;
  if (unit === 'pt') return (num * 4) / 3;
  return (num / 100) * base;
}

/** Expand a 1-4 component margin shorthand into {top,right,bottom,left}. */
function expandMarginShorthand(value: string): Record<'top' | 'right' | 'bottom' | 'left', string> | null {
  const parts = value.trim().split(/\s+/).filter((p) => p.length > 0);
  if (parts.length === 0 || parts.length > 4) return null;
  const a = parts[0];
  const b = parts[1] !== undefined ? parts[1] : a;
  const c = parts[2] !== undefined ? parts[2] : a;
  const d = parts[3] !== undefined ? parts[3] : b;
  return { top: a, right: b, bottom: c, left: d };
}

/** Read effective left/right margin declarations from an inline style string. */
function readMarginDeclarations(styleText: string): Partial<Record<'left' | 'right', string>> {
  const sides: Record<'top' | 'right' | 'bottom' | 'left', string> = { top: '', right: '', bottom: '', left: '' };
  if (!styleText) return sides;
  for (const part of styleText.split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const prop = part.slice(0, idx).trim().toLowerCase();
    const value = part.slice(idx + 1).replace(/!important\s*$/i, '').trim();
    if (!value) continue;
    if (prop === 'margin') {
      const expanded = expandMarginShorthand(value);
      if (expanded) {
        sides.top = expanded.top;
        sides.right = expanded.right;
        sides.bottom = expanded.bottom;
        sides.left = expanded.left;
      }
    } else if (prop === 'margin-left') {
      sides.left = value;
    } else if (prop === 'margin-right') {
      sides.right = value;
    }
  }
  return sides;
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
function centerViaAutoMargins(el: any, styleText: string, oversizedMax: MaxWidthDecl | null): void {
  el.style.marginLeft = 'auto';
  el.style.marginRight = 'auto';
  if (oversizedMax) {
    // Existing inline px max-width (often !important) blocks the responsive
    // cap — rewrite it in place, keeping the original priority.
    setCssProperty(el, 'max-width', '100%', oversizedMax.important);
  } else if (!hasDeclaration(styleText, /(?:^|;)\s*max-width\s*:/i)) {
    el.style.maxWidth = '100%';
  }
}

/** Effective width hint from attributes when inline width is absent. */
function getImageAttrWidth(el: any): number | null {
  for (const attr of ['data-w', 'width']) {
    const raw = el.getAttribute ? el.getAttribute(attr) : null;
    if (!raw) continue;
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return null;
}

/** Resolve a cell's fixed px width from inline style, `width` attr, or `data-colwidth`. */
function getCellFixedPx(cell: any): number | null {
  const styleText = cell.getAttribute('style') || '';
  if (hasDeclaration(styleText, /(?:^|;)\s*width\s*:/i)) {
    // An explicit inline width wins over width attrs; non-px widths are not
    // fixed px widths (and must not fall through to the stale HTML attribute).
    return getFixedPxWidth(styleText);
  }
  const widthAttr = cell.getAttribute('width');
  if (widthAttr) {
    const v = parseFloat(widthAttr);
    if (Number.isFinite(v) && v > 0) return v;
  }
  const colwidth = cell.getAttribute('data-colwidth');
  if (colwidth) {
    const nums = colwidth
      .split(/[,\s]+/)
      .map((x: string) => parseFloat(x))
      .filter((v: number) => Number.isFinite(v) && v > 0);
    if (nums.length > 0) return nums.reduce((s: number, v: number) => s + v, 0);
  }
  return null;
}

/** Whether the cell carries any (non-px) width declaration. */
function hasNonPxCellWidth(cell: any): boolean {
  const styleText = cell.getAttribute('style') || '';
  if (hasDeclaration(styleText, /(?:^|;)\s*width\s*:/i)) return getFixedPxWidth(styleText) === null;
  const widthAttr = cell.getAttribute('width');
  if (!widthAttr) return false;
  const raw = widthAttr.trim();
  if (/^\d+(?:\.\d+)?$/.test(raw)) return false;
  return raw !== '';
}

function roundPercent(percent: number): number {
  return Math.round(percent * 10000) / 10000;
}

/**
 * Fix all width/overflow violating elements under (or equal to) `root` in
 * place — images, table widths/cells, fixed-width containers, and horizontal
 * margin overflow. Works on any DOM-like Element (jsdom document.body in the
 * runner, real DOM in browsers).
 */
export function fixWidthViolations(root: any, opts: WidthFixOptions = {}): WidthFixReport {
  const report: WidthFixReport = { fixedCount: 0, skippedCount: 0, items: [] };
  if (!root || typeof root.querySelectorAll !== 'function') return report;

  const getCleanOuterHTML = opts.getCleanOuterHTML ?? ((el: any) => el.outerHTML);
  const minImgWidth = opts.minImgWidth ?? DEFAULT_MIN_IMG_WIDTH;
  const minContainerWidth = opts.minContainerWidth ?? DEFAULT_MIN_CONTAINER_WIDTH;
  const optOut = (el: any) => !!(el.closest && el.closest('[data-ignore-width]'))
    || !!(el.hasAttribute && el.hasAttribute('data-ignore-width'));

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
    const fixedWidth = getFixedPxWidth(styleText);
    const oversizedMax = getOversizedMaxWidth(styleText, minImgWidth);
    // no fixed px width and no oversized max-width → not a width-fix target
    if (fixedWidth === null && oversizedMax === null) continue;

    if (fixedWidth === null && oversizedMax) {
      // max-width-only case (e.g. data-w sized image with max-width:858px
      // !important): only touch images large enough to be content, same rule
      // as fixed-width icons.
      const hint = getImageAttrWidth(img);
      if (hint !== null && hint < minImgWidth) {
        report.skippedCount += 1;
        continue;
      }
    }
    if (optOut(img)) { report.skippedCount += 1; continue; }
    if (fixedWidth !== null && fixedWidth < minImgWidth && !oversizedMax) {
      report.skippedCount += 1;
      continue;
    }
    if (isInsideSpecialLayout(img)) { report.skippedCount += 1; continue; }
    if (
      hasDeclaration(styleText, /display\s*:\s*block/i)
      && hasAutoHorizontalMargin(styleText)
      && !oversizedMax
    ) {
      report.skippedCount += 1;
      continue;
    }

    const before = getCleanOuterHTML(img);
    if (opts.dryRun) {
      report.fixedCount += 1;
      report.items.push({ before, after: before, kind: 'img', width: fixedWidth ?? undefined });
      continue;
    }
    img.style.display = 'block';
    centerViaAutoMargins(img, styleText, oversizedMax);
    report.fixedCount += 1;
    report.items.push({ before, after: getCleanOuterHTML(img), kind: 'img', width: fixedWidth ?? undefined });
  }

  // ---- 2. tables: fixed table width + fixed-px row cells → percentages ----
  const tables: any[] = root.tagName && root.tagName.toLowerCase() === 'table'
    ? [root, ...Array.from(root.querySelectorAll('table'))]
    : Array.from(root.querySelectorAll('table'));

  for (const table of tables) {
    if (optOut(table)) {
      const tableWidth = getFixedPxWidth(table.getAttribute('style') || '');
      if (tableWidth !== null && tableWidth >= minContainerWidth) report.skippedCount += 1;
      continue;
    }

    // 2a. table itself: large fixed px width → 100%
    const tableStyle = table.getAttribute('style') || '';
    const tableWidth = getFixedPxWidth(tableStyle);
    if (tableWidth !== null && tableWidth >= minContainerWidth) {
      const before = getCleanOuterHTML(table);
      if (opts.dryRun) {
        report.fixedCount += 1;
        report.items.push({ before, after: before, kind: 'table', width: tableWidth });
      } else {
        setCssProperty(table, 'width', '100%', readPriority(table, 'width'));
        if (!hasDeclaration(tableStyle, /(?:^|;)\s*box-sizing\s*:/i)) {
          setCssProperty(table, 'box-sizing', 'border-box', false);
        }
        report.fixedCount += 1;
        report.items.push({ before, after: getCleanOuterHTML(table), kind: 'table', width: tableWidth });
      }
    }

    // 2b. row cells: convert uniform fixed-px rows to percentages, and fill
    // unspecified cells in mixed rows from the average known width.
    const rows: any[] = Array.from(table.querySelectorAll('tr')).filter(
      (tr: any) => (tr.closest ? tr.closest('table') === table : true),
    );
    for (const row of rows) {
      const cells: any[] = Array.from(row.children || []).filter((c: any) => {
        const tag = (c.tagName || '').toLowerCase();
        return tag === 'th' || tag === 'td';
      });
      if (cells.length === 0) continue;

      const widths: (number | null)[] = cells.map((cell) => getCellFixedPx(cell));
      const fixedCount = widths.filter((w) => w !== null).length;
      if (fixedCount === 0) continue;

      // Mixed with an explicit non-px width (percent/auto/calc): bail out.
      if (cells.some((cell, i) => widths[i] === null && hasNonPxCellWidth(cell))) {
        report.skippedCount += fixedCount;
        continue;
      }

      const known = widths.filter((w): w is number => w !== null);
      const sumKnown = known.reduce((s, w) => s + w, 0);
      if (sumKnown <= 0) continue;
      const missingCount = cells.length - fixedCount;
      const avg = sumKnown / known.length;
      const total = sumKnown + missingCount * avg;
      if (total <= 0) continue;

      cells.forEach((cell, i) => {
        const w = widths[i] !== null ? (widths[i] as number) : avg;
        const percent = roundPercent((w / total) * 100);
        const tag = (cell.tagName || '').toLowerCase();
        const before = getCleanOuterHTML(cell);
        if (opts.dryRun) {
          report.fixedCount += 1;
          report.items.push({ before, after: before, kind: tag === 'th' ? 'th' : 'cell', percent });
          return;
        }
        setCssProperty(cell, 'width', `${percent}%`, readPriority(cell, 'width'));
        report.fixedCount += 1;
        report.items.push({
          before,
          after: getCleanOuterHTML(cell),
          kind: tag === 'th' ? 'th' : 'cell',
          percent,
        });
      });
    }
  }

  // ---- 3. fixed-width containers (non-img / non-svg / non-table) ----
  const styledElements: any[] = root.tagName
    ? [root, ...Array.from(root.querySelectorAll('[style]'))]
    : Array.from(root.querySelectorAll('[style]'));
  const seenContainers = new Set<any>();
  for (const el of styledElements) {
    if (seenContainers.has(el)) continue;
    seenContainers.add(el);
    const tag = (el.tagName || '').toLowerCase();
    if (TABLE_TAGS.has(tag)) continue;
    if (tag === 'body' || tag === 'html') continue;
    if ((el.className || '').toString().includes('ProseMirror-separator')) continue;
    const styleText = el.getAttribute('style') || '';
    const width = getFixedPxWidth(styleText);
    if (width === null) continue;
    if (width < minContainerWidth) continue; // decorative icon / dot / spacer / inner card
    if (el.closest && el.closest('svg')) { report.skippedCount += 1; continue; }
    if (optOut(el)) { report.skippedCount += 1; continue; }

    const before = getCleanOuterHTML(el);
    if (opts.dryRun) {
      report.fixedCount += 1;
      report.items.push({ before, after: before, kind: 'container', width });
      continue;
    }
    setCssProperty(el, 'width', '100%', readPriority(el, 'width'));
    if (!hasDeclaration(styleText, /(?:^|;)\s*box-sizing\s*:/i)) {
      setCssProperty(el, 'box-sizing', 'border-box', false);
    }
    report.fixedCount += 1;
    report.items.push({ before, after: getCleanOuterHTML(el), kind: 'container', width });
  }

  // ---- 4. positive horizontal margin causing narrow-screen overflow ----
  for (const el of styledElements) {
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'body' || tag === 'html') continue;
    if (el.closest && el.closest('svg')) continue;
    const styleText = el.getAttribute('style') || '';
    if (!styleText || !/margin/i.test(styleText)) continue;
    const sides = readMarginDeclarations(styleText);
    if (!sides.left && !sides.right) continue;

    const leftPx = sides.left ? resolveLengthToPx(sides.left) : 0;
    const rightPx = sides.right ? resolveLengthToPx(sides.right) : 0;
    const left = leftPx !== null && leftPx > 0 ? leftPx : 0;
    const right = rightPx !== null && rightPx > 0 ? rightPx : 0;
    if (left + right < NARROWEST_SCREEN_WIDTH) continue;
    if (optOut(el)) { report.skippedCount += 1; continue; }

    const before = getCleanOuterHTML(el);
    const offending: Array<'left' | 'right'> = [];
    const previous: Partial<Record<'left' | 'right', string>> = {};
    let remaining = left + right;
    // Reset the largest positive side(s) first until the rest fits.
    while (remaining >= NARROWEST_SCREEN_WIDTH) {
      let side: 'left' | 'right';
      if (left >= right) {
        if (offending.includes('left')) side = 'right';
        else side = 'left';
      } else {
        if (offending.includes('right')) side = 'left';
        else side = 'right';
      }
      if (offending.includes(side)) break;
      offending.push(side);
      previous[side] = sides[side] as string;
      remaining -= side === 'left' ? left : right;
    }
    if (offending.length === 0) continue;

    if (opts.dryRun) {
      report.fixedCount += 1;
      report.items.push({ before, after: before, kind: 'margin', sides: offending, previous });
      continue;
    }
    for (const side of offending) {
      setCssProperty(el, `margin-${side}`, '0px', undefined);
    }
    report.fixedCount += 1;
    report.items.push({ before, after: getCleanOuterHTML(el), kind: 'margin', sides: offending, previous });
  }

  return report;
}
