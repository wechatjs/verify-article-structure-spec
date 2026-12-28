// §1.9 occlusion: identify clickable / interactive regions so decorative
// overlap can be allowed while anything interactive stays unoccluded.

const USER_EVENT_ATTRS = new Set([
  'onclick',
  'ondblclick',
  'onmousedown',
  'onmouseup',
  'ontouchstart',
  'ontouchend',
  'onpointerdown',
  'onpointerup',
  'ontap',
  'oncontextmenu',
]);

const INTERACTIVE_ROLES = new Set([
  'link',
  'button',
  'checkbox',
  'radio',
  'switch',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'option',
  'slider',
  'combobox',
  'textbox',
  'searchbox',
  'spinbutton',
]);

const INTERACTIVE_TAGS = new Set([
  'button',
  'input',
  'select',
  'textarea',
  'label',
  'details',
  'summary',
  'video',
  'audio',
  'iframe',
  'embed',
  'object',
]);

const SVG_INTERACTIVE_ANIMATIONS = new Set([
  'animate',
  'animatetransform',
  'animatemotion',
  'set',
]);

// Events that turn an SVG animation into a click/touch interaction.
const INTERACTIVE_EVENT_RE = /\b(?:click|dblclick|mousedown|mouseup|touchstart|touchend|pointerdown|pointerup)\b/i;

function tagOf(el: any): string {
  return String((el && (el.tagName || el.localName)) || '').toLowerCase();
}

function attrOf(el: any, name: string): string | null {
  if (!el || typeof el.getAttribute !== 'function') return null;
  const value = el.getAttribute(name);
  return value === null || value === undefined ? null : String(value);
}

function hasHref(el: any): boolean {
  return !!(attrOf(el, 'href') || attrOf(el, 'xlink:href'));
}

// WeChat mini-program jump link: often written on <a> without href, or on an
// image/section via data-miniprogram-appid / data-miniprogram-path.
function hasMiniProgramJump(el: any): boolean {
  return !!(attrOf(el, 'data-miniprogram-appid') || attrOf(el, 'data-miniprogram-path'));
}

/** Explicit (inline) pointer-events value; null when not declared on the element. */
function explicitPointerEvents(el: any): string | null {
  const attrPe = attrOf(el, 'pointer-events');
  if (attrPe !== null) return attrPe.trim().toLowerCase();
  const stylePe = el && el.style && el.style.pointerEvents;
  if (stylePe) return String(stylePe).trim().toLowerCase();
  const styleAttr = attrOf(el, 'style') || '';
  const m = styleAttr.match(/pointer-events\s*:\s*([^;]+)/i);
  return m ? m[1].trim().toLowerCase() : null;
}

function isPointerEventsNone(el: any): boolean {
  return explicitPointerEvents(el) === 'none';
}

function hasUserEventAttr(el: any): boolean {
  if (!el) return false;
  if (typeof el.getAttributeNames === 'function') {
    const names = el.getAttributeNames();
    for (const name of names) {
      if (USER_EVENT_ATTRS.has(String(name).toLowerCase())) return true;
    }
    return false;
  }
  if (typeof el.hasAttribute === 'function') {
    for (const name of USER_EVENT_ATTRS) {
      if (el.hasAttribute(name)) return true;
    }
  }
  return false;
}

function hasInteractiveRole(el: any): boolean {
  const role = (attrOf(el, 'role') || '').trim().toLowerCase();
  if (!role) return false;
  return role.split(/\s+/).some(r => INTERACTIVE_ROLES.has(r));
}

function isInteractiveAnimation(el: any): boolean {
  if (!SVG_INTERACTIVE_ANIMATIONS.has(tagOf(el))) return false;
  // Animation editors emit `<set attributeName="visibility" ... begin="click">`
  // (click-to-hide) inside purely decorative animation blocks; toggling
  // visibility/display does not make the SVG a clickable target.
  const animated = (attrOf(el, 'attributeName') || attrOf(el, 'attributename') || '').trim().toLowerCase();
  if (animated === 'visibility' || animated === 'display') return false;
  const begin = attrOf(el, 'begin') || '';
  const end = attrOf(el, 'end') || '';
  return INTERACTIVE_EVENT_RE.test(begin) || INTERACTIVE_EVENT_RE.test(end);
}

/** Clickable SVG: contains a link, an event handler, an interactive animation trigger, etc. */
export function isSvgInteractive(svg: any): boolean {
  if (!svg) return false;

  const scan = (el: any, inheritedNone: boolean): boolean => {
    const pe = explicitPointerEvents(el);
    const blocked = pe === 'none' ? true : pe !== null ? false : inheritedNone;

    if (!blocked) {
      const tag = tagOf(el);
      if (tag === 'a' && (hasHref(el) || hasMiniProgramJump(el))) return true;
      if (hasUserEventAttr(el)) return true;
      if (hasMiniProgramJump(el)) return true;
      if (hasInteractiveRole(el)) return true;
      if (attrOf(el, 'tabindex') !== null) return true;
      if (isInteractiveAnimation(el)) return true;
    }

    const children = el.children ? Array.from(el.children) : [];
    for (const child of children) {
      if (scan(child, blocked)) return true;
    }
    return false;
  };

  return scan(svg, false);
}

/** Whether this single element is an interactive HTML element (does not look at descendants). */
export function isElementInteractive(el: any): boolean {
  if (!el || !el.tagName) return false;
  if (isPointerEventsNone(el)) return false;

  const tag = tagOf(el);
  if (tag === 'a' || tag === 'area') return hasHref(el) || hasMiniProgramJump(el);
  if (hasMiniProgramJump(el)) return true;
  if (INTERACTIVE_TAGS.has(tag)) return true;
  // WeChat components: mp-common-profile, mpvoice, mpvideo, mpprofile, ...
  if (/^mp[\w-]*$/i.test(tag)) return true;
  if (hasUserEventAttr(el)) return true;
  if (hasInteractiveRole(el)) return true;
  if (attrOf(el, 'tabindex') !== null) return true;
  const editable = attrOf(el, 'contenteditable');
  if (editable !== null && editable.trim().toLowerCase() !== 'false') return true;

  return false;
}

/**
 * Outermost interactive roots under `root`. HTML interactive containers are
 * kept as one region (their descendants are not listed again); an interactive
 * <svg> is represented by the <svg> element itself.
 */
export function collectInteractiveRoots(root: any): any[] {
  if (!root) return [];
  const roots: any[] = [];

  const visit = (el: any) => {
    if (!el) return;
    const tag = tagOf(el);

    if (tag === 'svg') {
      if (isSvgInteractive(el)) roots.push(el);
      // isSvgInteractive already scans inside the svg; never descend further.
      return;
    }

    if (tag !== 'style' && tag !== 'script' && tag !== 'noscript' && tag !== 'template' && isElementInteractive(el)) {
      roots.push(el);
      return;
    }

    const children = el.children ? Array.from(el.children) : [];
    for (const child of children) visit(child);
  };

  const children = root.children ? Array.from(root.children) : [];
  for (const child of children) visit(child);
  return roots;
}
