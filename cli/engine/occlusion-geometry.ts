// Prototype: geometry-based occlusion detection for §1.9.
//
// Goal: detect "content is visually covered by an interactive element" (A) and
// "interactive content is covered by another element" (B), using only layout
// rects + sample points (no hit-testing). Negative margin is only reported as
// the cause of a hit, never as an entry gate.

import { collectInteractiveRoots } from './interactivity.js';

export interface GeoRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface GeoPoint {
  x: number;
  y: number;
  /** Text line center point (counts as a hit on its own). */
  center?: boolean;
}

export interface GeoAnchor {
  owner: any;
  kind: 'text' | 'media';
  rects: GeoRect[];
  points: GeoPoint[];
  box: GeoRect;
}

export interface GeoHit {
  direction: 'A' | 'B';
  occluder: any;
  occluderDesc: string;
  occluderHtml: string;
  occluderBox: GeoRect;
  targetOwner: any;
  targetDesc: string;
  targetHtml: string;
  targetBox: GeoRect;
  targetKind: 'text' | 'media';
  covered: number;
  total: number;
  centerCovered: boolean;
  screenWidth: number;
  cause: string;
}

export interface GeometryStats {
  screenWidth: number;
  textAnchors: number;
  mediaAnchors: number;
  samplePoints: number;
  interactiveRoots: number;
  pairChecks: number;
  msAnchors: number;
  msRoots: number;
  msMatchA: number;
  msMatchB: number;
  msTotal: number;
}

export interface GeometryResult {
  hits: GeoHit[];
  stats: GeometryStats;
}

const MEDIA_TAGS = new Set([
  'img',
  'video',
  'audio',
  'canvas',
  'iframe',
  'embed',
  'object',
  'picture',
]);

function rectOf(raw: any): GeoRect {
  const left = Number(raw?.left) || 0;
  const top = Number(raw?.top) || 0;
  const right = Number.isFinite(raw?.right) ? Number(raw.right) : left + (Number(raw?.width) || 0);
  const bottom = Number.isFinite(raw?.bottom) ? Number(raw.bottom) : top + (Number(raw?.height) || 0);
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function bboxOf(rects: GeoRect[]): GeoRect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of rects) {
    if (r.width <= 0 || r.height <= 0) continue;
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  if (!Number.isFinite(left)) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function boxesIntersect(a: GeoRect, b: GeoRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function pointInRects(p: GeoPoint, rects: GeoRect[]): boolean {
  for (const r of rects) {
    if (p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom) return true;
  }
  return false;
}

function elementRects(el: any): GeoRect[] {
  const out: GeoRect[] = [];
  try {
    const list = el.getClientRects ? Array.from(el.getClientRects()) : [];
    for (const raw of list) {
      const r = rectOf(raw);
      if (r.width > 0.5 && r.height > 0.5) out.push(r);
    }
  } catch {
    // ignore
  }
  if (out.length === 0) {
    try {
      const r = rectOf(el.getBoundingClientRect());
      if (r.width > 0.5 && r.height > 0.5) out.push(r);
    } catch {
      // ignore
    }
  }
  return out;
}

/** 4x4 grid sampled at each cell center (16 points). */
function grid4Points(box: GeoRect): GeoPoint[] {
  const points: GeoPoint[] = [];
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      points.push({
        x: box.left + ((i + 0.5) / 4) * box.width,
        y: box.top + ((j + 0.5) / 4) * box.height,
      });
    }
  }
  return points;
}

/** Text line: 3 points at 25% / 50% / 75% horizontally; center flagged. */
function textLinePoints(rect: GeoRect): GeoPoint[] {
  const cy = rect.top + rect.height / 2;
  if (rect.width < 40) return [{ x: rect.left + rect.width / 2, y: cy, center: true }];
  return [
    { x: rect.left + rect.width * 0.25, y: cy },
    { x: rect.left + rect.width * 0.5, y: cy, center: true },
    { x: rect.left + rect.width * 0.75, y: cy },
  ];
}

function isHitPoints(kind: 'text' | 'media', points: GeoPoint[], mask: boolean[]): { hit: boolean; covered: number; centerCovered: boolean } {
  const covered = mask.reduce((n, v) => n + (v ? 1 : 0), 0);
  const centerIdx = points.findIndex(p => p.center);
  const centerCovered = centerIdx >= 0 && !!mask[centerIdx];
  if (kind === 'text') {
    const need = points.length >= 3 ? 2 : 1;
    return { hit: centerCovered || covered >= need, covered, centerCovered };
  }
  const need = Math.ceil(points.length * 0.3125); // 16 points -> 5
  return { hit: covered >= need, covered, centerCovered };
}

function alphaOf(color: string): number {
  const c = (color || '').trim().toLowerCase();
  if (!c || c === 'transparent') return 0;
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return 0.5;
  const parts = m[1].split(',').map(s => s.trim());
  if (parts.length < 4) return 1;
  const a = parseFloat(parts[3]);
  return Number.isFinite(a) ? a : 1;
}

/** Minimum effective background opacity for an element to count as visually blocking. */
const OCCLUDER_MIN_BG_ALPHA = 0.5;

/**
 * Interactive roots whose painted content stays below this effective opacity
 * (CSS opacity compounds down the tree) are visually invisible: they neither
 * hide readable content nor visibly block anything, so they are exempt from
 * A-direction occlusion (e.g. editor-inserted `opacity:0` hidden image links).
 */
const INVISIBLE_OPACITY_THRESHOLD = 0.05;

function effectiveOpacityOf(el: any, sandbox: any, getCS: (el: any) => any): number {
  let value = 1;
  let cur: any = el;
  while (cur && cur !== sandbox) {
    try {
      const raw = parseFloat(getCS(cur).opacity);
      if (Number.isFinite(raw)) value *= raw;
    } catch {
      // ignore
    }
    if (value <= INVISIBLE_OPACITY_THRESHOLD) return value;
    cur = cur.parentElement;
  }
  return value;
}

function elementPaintsItself(tag: string, cs: any): boolean {
  if (MEDIA_TAGS.has(tag) || tag === 'svg' || /^mp[\w-]*$/i.test(tag)) return true;
  if (SVG_PRIMITIVES.has(tag)) return true;
  if (alphaOf(cs.backgroundColor || '') > 0) return true;
  if (cs.backgroundImage && cs.backgroundImage !== 'none' && backgroundImageAlpha(cs.backgroundImage) > 0) return true;
  for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
    const width = parseFloat(cs[`border${side}Width`] || '0');
    const style = cs[`border${side}Style`];
    if (width > 0 && style && style !== 'none' && alphaOf(cs[`border${side}Color`] || '') > 0) return true;
  }
  return false;
}

/** Whether the element subtree paints anything visible (effective opacity above threshold). */
function hasVisiblePaint(root: any, sandbox: any, getCS: (el: any) => any): boolean {
  const walk = (node: any): boolean => {
    let cs: any;
    try {
      cs = getCS(node);
    } catch {
      return false;
    }
    // NB: skip `visibility` here — the offscreen measurement sandbox sets
    // visibility:hidden on itself and every descendant inherits it.
    if (cs.display === 'none') return false;
    if (effectiveOpacityOf(node, sandbox, getCS) <= INVISIBLE_OPACITY_THRESHOLD) return false;
    const tag = String(node.tagName || node.localName || '').toLowerCase();
    if (elementPaintsItself(tag, cs)) return true;
    const kids = node.childNodes ? Array.from(node.childNodes) as any[] : [];
    for (const child of kids) {
      if (child.nodeType === 3) {
        if (String(child.nodeValue || '').trim().length > 0) return true;
      } else if (child.nodeType === 1) {
        if (walk(child)) return true;
      }
    }
    return false;
  };
  return walk(root);
}

function backgroundImageAlpha(bgImage: string): number {
  const s = (bgImage || '').toLowerCase();
  if (!s || s === 'none') return 0;
  if (s.includes('url(')) return 1;
  const alphas: number[] = [];
  for (const m of s.matchAll(/rgba\(([^)]+)\)/g)) {
    const parts = m[1].split(',').map(x => x.trim());
    if (parts.length >= 4) {
      const a = parseFloat(parts[3]);
      if (Number.isFinite(a)) alphas.push(a);
    }
  }
  if (alphas.length > 0) return Math.max(...alphas);
  return 1;
}

function hasOwnPaint(el: any, tag: string, cs: any): boolean {
  if (MEDIA_TAGS.has(tag) || tag === 'svg' || /^mp[\w-]*$/i.test(tag)) return true;
  const opacityRaw = parseFloat(cs.opacity);
  const opacity = Number.isFinite(opacityRaw) ? opacityRaw : 1;
  if (alphaOf(cs.backgroundColor || '') * opacity >= OCCLUDER_MIN_BG_ALPHA) return true;
  if (cs.backgroundImage && backgroundImageAlpha(cs.backgroundImage) * opacity >= OCCLUDER_MIN_BG_ALPHA) return true;
  return false;
}

const SVG_SKIP_TAGS = new Set([
  'defs',
  'clippath',
  'mask',
  'filter',
  'pattern',
  'symbol',
  'marker',
  'lineargradient',
  'radialgradient',
  'animate',
  'animatetransform',
  'animatemotion',
  'set',
  'title',
  'desc',
  'metadata',
  'style',
  'script',
]);

const SVG_PRIMITIVES = new Set([
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'text',
  'tspan',
  'textpath',
  'image',
  'use',
  'foreignobject',
]);

/**
 * Rectangles of actually painted primitives inside an <svg>. SVG animation
 * layers often have a huge outer box (width:100% / max-width:none / animated
 * groups with opacity 0), which is NOT what is visibly painted. For occlusion
 * we only care about visible leaf shapes / images / text.
 */
function svgPaintedRects(svg: any, getCS: (el: any) => any): GeoRect[] {
  const rects: GeoRect[] = [];
  let cs: any;
  try {
    cs = getCS(svg);
  } catch {
    return rects;
  }
  if (parseFloat(cs.opacity) === 0 || cs.display === 'none') return rects;
  // background / background-image paint applied on the svg element itself
  if (alphaOf(cs.backgroundColor || '') > 0.02 || (cs.backgroundImage && cs.backgroundImage !== 'none')) {
    const r = rectOf(svg.getBoundingClientRect());
    if (r.width > 0.5 && r.height > 0.5) rects.push(r);
  }

  const walk = (node: any) => {
    const tag = String(node.tagName || node.localName || '').toLowerCase();
    if (SVG_SKIP_TAGS.has(tag)) return;
    let ncs: any;
    try {
      ncs = getCS(node);
    } catch {
      return;
    }
    if (ncs.display === 'none' || parseFloat(ncs.opacity) === 0) return;
    if (SVG_PRIMITIVES.has(tag)) {
      try {
        const r = rectOf(node.getBoundingClientRect());
        if (r.width > 0.5 && r.height > 0.5) {
          rects.push(r);
          return;
        }
      } catch {
        // ignore
      }
      return;
    }
    const children = node.children ? Array.from(node.children) : [];
    for (const child of children) walk(child);
  };

  const children = svg.children ? Array.from(svg.children) : [];
  for (const child of children) walk(child);
  return rects;
}

/**
 * §1.9 is about STATIC content covering static content. A template can place a
 * decorative layer inside an auto-playing SMIL layout animation (e.g. the
 * 135editor "滑动查看" carousel animates a spacer svg's width 100%..700%,
 * reflowing slides); the layer's position is a transient animation frame, not
 * a static overlap. Elements whose container reflows via an auto SMIL animation
 * are skipped; paint-only animations (transform pulse) and click-triggered ones
 * (begin="click") don't move layout and stay eligible.
 */
const LAYOUT_ANIM_ATTRS = new Set([
  'width', 'height', 'x', 'y', 'dx', 'dy', 'cx', 'cy', 'r', 'rx', 'ry',
  'points', 'd', 'viewbox', 'x1', 'x2', 'y1', 'y2',
]);

function isAutoLayoutAnimation(anim: any): boolean {
  const tag = String(anim?.tagName || '').toLowerCase();
  const attr = String(anim?.getAttribute?.('attributeName') || anim?.getAttribute?.('attributename') || '').toLowerCase();
  const begin = String(anim?.getAttribute?.('begin') || '').toLowerCase();
  // Only geometry attributes that trigger reflow (transform animations don't).
  if (tag === 'animatetransform' || tag === 'animatemotion') return false;
  if (!LAYOUT_ANIM_ATTRS.has(attr)) return false;
  // user-triggered (begin="click"/mouse/touch) or manual (indefinite) → static until interaction
  if (/click|mouse|touch|indefinite/.test(begin)) return false;
  return true;
}

function hasAutoLayoutAnimation(node: any): boolean {
  const anims = node?.querySelectorAll ? node.querySelectorAll('animate,animateTransform,animateMotion,set') : [];
  for (const a of Array.from(anims) as any[]) {
    if (isAutoLayoutAnimation(a)) return true;
  }
  return false;
}

function isInsideAutoLayoutAnimation(el: any, sandbox: any): boolean {
  let cur = el;
  for (let depth = 0; cur && cur !== sandbox && depth < 8; depth++, cur = cur.parentElement) {
    const kids = cur.children ? Array.from(cur.children) as any[] : [];
    for (const k of kids) {
      const t = String(k.tagName || '').toLowerCase();
      if (t === 'animate' || t === 'animatetransform' || t === 'animatemotion' || t === 'set') {
        if (isAutoLayoutAnimation(k)) return true;
      } else if (t === 'svg' && hasAutoLayoutAnimation(k)) {
        return true;
      }
    }
  }
  return false;
}

function htmlSnippet(el: any, limit = 420): string {
  try {
    return String(el?.outerHTML || '').replace(/\s+/g, ' ').slice(0, limit);
  } catch {
    return '';
  }
}

function describe(el: any): string {
  if (!el) return '';
  const tag = String(el.tagName || el.localName || '').toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const cls = typeof el.className === 'string' && el.className.trim()
    ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
    : '';
  const text = String(el.textContent || '').replace(/\s+/g, '').slice(0, 16);
  return `<${tag}${id}${cls}>${text ? '“' + text + '”' : ''}`;
}

function findCause(el: any, sandbox: any, getCS: (e: any) => any): string {
  const parts: string[] = [];
  let cur = el;
  for (let depth = 0; cur && cur !== sandbox && depth < 5; depth++, cur = cur.parentElement) {
    let cs: any;
    try {
      cs = getCS(cur);
    } catch {
      break;
    }
    const sides = ['top', 'right', 'bottom', 'left'];
    for (const side of sides) {
      const raw = cs[`margin${side[0].toUpperCase()}${side.slice(1)}`];
      const val = parseFloat(raw);
      if (Number.isFinite(val) && val < -0.5) parts.push(`margin-${side}:${raw}`);
    }
    if (cs.transform && cs.transform !== 'none') parts.push('transform');
    if (parts.length) break;
  }
  return parts.join(' ');
}

export interface GeometryOptions {
  /**
   * B direction (non-interactive / visually blocking element covering an
   * interactive element). Disabled by default: many normal templates overlay
   * captions or interactive-SVG layers on clickable content. Kept behind this
   * flag so it can be re-enabled after the B design is finalized.
   */
  includeB?: boolean;
}

/**
 * Detect geometry-based interactive occlusion inside a rendered sandbox.
 * Caller is responsible for setting the sandbox width (one call per screen).
 */
export function detectGeometryOcclusion(sandbox: any, screenWidth: number, options: GeometryOptions = {}): GeometryResult {
  // The measurement sandbox itself is pointer-events:none (offscreen); that
  // would be inherited by every descendant and hide their real pointer-events.
  // Restore it to auto while measuring, then put it back.
  const prevPE = sandbox?.style?.pointerEvents;
  const toggled = prevPE === 'none';
  if (toggled) sandbox.style.pointerEvents = 'auto';
  try {
    return detectGeometryOcclusionInner(sandbox, screenWidth, options);
  } finally {
    if (toggled) sandbox.style.pointerEvents = prevPE;
  }
}

function detectGeometryOcclusionInner(sandbox: any, screenWidth: number, options: GeometryOptions = {}): GeometryResult {
  const includeB = options.includeB === true;
  const t0 = performance.now();
  const getCS = (el: any) => (el.ownerDocument?.defaultView || window).getComputedStyle(el);
  const hits: GeoHit[] = [];

  // ---------- Step 1: content anchors + sample points ----------
  const anchors: GeoAnchor[] = [];
  try {
    const walker = sandbox.ownerDocument.createTreeWalker(sandbox, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const text = node.nodeValue || '';
      const owner = node.parentElement;
      if (text.trim().length > 0 && owner) {
        const className = String(owner.className || '');
        const skipped = !!owner.closest?.('style,script,noscript,template,svg')
          || className.includes('ProseMirror-separator');
        if (!skipped) {
          const range = sandbox.ownerDocument.createRange();
          range.selectNodeContents(node);
          let rawRects: any[] = [];
          try {
            rawRects = Array.from(range.getClientRects());
          } catch {
            rawRects = [];
          }
          const rects: GeoRect[] = [];
          for (const raw of rawRects) {
            const r = rectOf(raw);
            if (r.width > 1 && r.height > 1) rects.push(r);
          }
          if (rects.length > 0) {
            const points: GeoPoint[] = [];
            for (const r of rects) points.push(...textLinePoints(r));
            anchors.push({ owner, kind: 'text', rects, points, box: bboxOf(rects) });
          }
        }
      }
      node = walker.nextNode();
    }
  } catch {
    // best effort
  }

  try {
    const allEls = Array.from(sandbox.querySelectorAll('*')) as any[];
    for (const el of allEls) {
      const tag = String(el.tagName || el.localName || '').toLowerCase();
      const isMedia = MEDIA_TAGS.has(tag) || /^mp[\w-]*$/i.test(tag);
      const isTopSvg = tag === 'svg' && !el.parentElement?.closest?.('svg');
      if (!isMedia && !isTopSvg) continue;
      if (tag === 'img' && String(el.className || '').includes('ProseMirror-separator')) continue;
      const box = rectOf(el.getBoundingClientRect());
      if (box.width < 4 || box.height < 4) continue;
      const rects = [box];
      anchors.push({ owner: el, kind: 'media', rects, points: grid4Points(box), box });
    }
  } catch {
    // best effort
  }

  const msAnchors = performance.now() - t0;
  const tRoots = performance.now();

  // ---------- Step 2: interactive roots ----------
  const roots: any[] = collectInteractiveRoots(sandbox);
  // computed pointer-events inherits from ancestors: a clickable-looking <a>/<svg>
  // inside a pointer-events:none wrapper is NOT actually clickable.
  const fullRoots = roots.filter(root => {
    let cs: any;
    try {
      cs = getCS(root);
    } catch {
      return false;
    }
    if (cs.pointerEvents === 'none') return false;
    // Visually invisible interactive roots (opacity:0 root or all of its
    // painted content under the threshold) don't occlude anything visible.
    if (!hasVisiblePaint(root, sandbox, getCS)) return false;
    // Subtree opt-out kept from the original §1.9 rule.
    if (root.closest?.('[data-ignore-margin]')) return false;
    if (isInsideAutoLayoutAnimation(root, sandbox)) return false;
    return true;
  });
  const rootInfos = fullRoots.map(root => {
    const rects = elementRects(root);
    return { root, rects, box: bboxOf(rects) };
  }).filter(info => info.rects.length > 0 && info.box.width > 0.5 && info.box.height > 0.5);
  const rootSet = new Set<any>(rootInfos.map(i => i.root));
  const msRoots = performance.now() - tRoots;

  // --- paint-order proxy (no hit-test): z-index first, then DOM order ---
  const zCache = new WeakMap<any, number>();
  const effectiveZ = (el: any): number => {
    if (!el || el === sandbox) return 0;
    const cached = zCache.get(el);
    if (cached !== undefined) return cached;
    let z = 0;
    try {
      const cs = getCS(el);
      const raw = cs.zIndex;
      if (raw !== 'auto') {
        const n = parseInt(raw, 10);
        if (Number.isFinite(n)) z = n;
      }
      if (z === 0 && el.parentElement && el.parentElement !== sandbox) z = effectiveZ(el.parentElement);
    } catch {
      z = 0;
    }
    zCache.set(el, z);
    return z;
  };
  const paintsAbove = (a: any, b: any): boolean => {
    if (!a || !b || a === b) return false;
    const za = effectiveZ(a);
    const zb = effectiveZ(b);
    if (za !== zb) return za > zb;
    const rel = b.compareDocumentPosition?.(a) ?? 0;
    if (rel & 4) return true; // DOCUMENT_POSITION_FOLLOWING: a comes after b
    if (rel & 2) return false; // a comes before b
    return false;
  };
  const closestRoot = (el: any): any => {
    let cur = el;
    while (cur && cur !== sandbox) {
      if (rootSet.has(cur)) return cur;
      cur = cur.parentElement;
    }
    return el;
  };

  let pairChecks = 0;

  // ---------- Step 3A: interactive root covers content ----------
  const tA = performance.now();
  for (const info of rootInfos) {
    let hitOnce = false;
    for (const anchor of anchors) {
      if (info.root.contains?.(anchor.owner)) continue; // own content
      if (!boxesIntersect(info.box, anchor.box)) continue;
      pairChecks++;
      // Only when the clickable root is painted above the target's host
      // (e.g. a caption bar later in DOM/z-index above a video card must not
      // be reported as being covered BY the card).
      const host = closestRoot(anchor.owner);
      if (host !== info.root && !paintsAbove(info.root, host)) continue;
      const mask = anchor.points.map(p => pointInRects(p, info.rects));
      const judged = isHitPoints(anchor.kind, anchor.points, mask);
      if (judged.hit) {
        hits.push({
          direction: 'A',
          occluder: info.root,
          occluderDesc: describe(info.root),
          occluderHtml: htmlSnippet(info.root),
          occluderBox: info.box,
          targetOwner: anchor.owner,
          targetDesc: describe(anchor.owner),
          targetHtml: htmlSnippet(anchor.owner),
          targetBox: anchor.box,
          targetKind: anchor.kind,
          covered: judged.covered,
          total: anchor.points.length,
          centerCovered: judged.centerCovered,
          screenWidth,
          cause: findCause(info.root, sandbox, getCS),
        });
        hitOnce = true;
        break;
      }
    }
    if (hitOnce) continue;
  }
  const msMatchA = performance.now() - tA;

  let msMatchB = 0;
  if (includeB) {
  // ---------- Step 3B: interactive content covered by another element ----------
  const tB = performance.now();
  const insideRoot = new WeakSet<any>();
  for (const info of rootInfos) {
    insideRoot.add(info.root);
    const desc = info.root.querySelectorAll ? Array.from(info.root.querySelectorAll('*')) : [];
    for (const d of desc) insideRoot.add(d);
  }

  // Target anchors per interactive root (its own visible content).
  const rootTargets = rootInfos.map(info => {
    let own = anchors.filter(a => info.root.contains?.(a.owner));
    if (own.length === 0) {
      const p: GeoAnchor = {
        owner: info.root,
        kind: 'media',
        rects: info.rects,
        points: grid4Points(info.box),
        box: info.box,
      };
      own = [p];
    }
    return { info, own };
  });

  const allEls = Array.from(sandbox.querySelectorAll('*')) as any[];
  const skipTags = new Set(['style', 'script', 'noscript', 'template', 'br', 'wbr', 'meta', 'link', 'head', 'title']);
  for (const el of allEls) {
    const tag = String(el.tagName || el.localName || '').toLowerCase();
    if (skipTags.has(tag)) continue;
    if (insideRoot.has(el)) continue;
    if (tag !== 'svg' && el.closest?.('svg')) continue;

    // For <svg> occluders use only actually painted primitive rects, not the
    // (often huge / transparent) outer animation container box.
    let paintRects: GeoRect[] | null = null;
    if (tag === 'svg') {
      paintRects = svgPaintedRects(el, getCS);
      if (paintRects.length === 0) continue;
    }

    let box: GeoRect | null = null;
    const intersecting: typeof rootTargets = [];
    for (const rt of rootTargets) {
      if (el === rt.info.root || el.contains?.(rt.info.root)) continue; // self or ancestor
      if (!box) {
        box = paintRects ? bboxOf(paintRects) : rectOf(el.getBoundingClientRect());
        if (box.width < 0.5 || box.height < 0.5) break;
      }
      if (boxesIntersect(box, rt.info.box)) intersecting.push(rt);
    }
    if (!box || intersecting.length === 0) continue;

    let cs: any;
    try {
      cs = getCS(el);
    } catch {
      continue;
    }
    if (tag !== 'svg' && !hasOwnPaint(el, tag, cs)) continue;
    // B direction: any visually blocking element covering an interactive element
    // counts as occlusion (no pointer-events / click-through distinction).
    // Text/caption elements whose background is see-through (effective alpha < 0.5)
    // are not occluders.
    if (isInsideAutoLayoutAnimation(el, sandbox)) continue;
    const coverRects = paintRects ?? [box];

    for (const rt of intersecting) {
      if (!paintsAbove(el, rt.info.root)) continue;
      pairChecks++;
      let hit = false;
      for (const target of rt.own) {
        const mask = target.points.map(p => pointInRects(p, coverRects));
        const judged = isHitPoints(target.kind, target.points, mask);
        if (judged.hit) {
          hits.push({
            direction: 'B',
            occluder: el,
            occluderDesc: describe(el),
            occluderHtml: htmlSnippet(el),
            occluderBox: box,
            targetOwner: rt.info.root,
            targetDesc: describe(rt.info.root),
            targetHtml: htmlSnippet(rt.info.root),
            targetBox: rt.info.box,
            targetKind: target.kind,
            covered: judged.covered,
            total: target.points.length,
            centerCovered: judged.centerCovered,
            screenWidth,
            cause: findCause(el, sandbox, getCS),
          });
          hit = true;
          break;
        }
      }
      if (hit) break;
    }
  }
  msMatchB = performance.now() - tB;
  }

  const textAnchors = anchors.filter(a => a.kind === 'text').length;
  const mediaAnchors = anchors.length - textAnchors;
  const samplePoints = anchors.reduce((n, a) => n + a.points.length, 0);
  const msTotal = performance.now() - t0;

  return {
    hits,
    stats: {
      screenWidth,
      textAnchors,
      mediaAnchors,
      samplePoints,
      interactiveRoots: rootInfos.length,
      pairChecks,
      msAnchors: Math.round(msAnchors * 10) / 10,
      msRoots: Math.round(msRoots * 10) / 10,
      msMatchA: Math.round(msMatchA * 10) / 10,
      msMatchB: Math.round(msMatchB * 10) / 10,
      msTotal: Math.round(msTotal * 10) / 10,
    },
  };
}
