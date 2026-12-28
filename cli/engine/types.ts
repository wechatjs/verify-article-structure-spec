// Shared types for the verification engine.

export interface InvalidNode {
  paragraphIndex: number;
  node: any;
  property: string;
  value?: string | null;
  rule?: string;
  violationId: string | null;
  outerHTML?: string;
  overflowOnly?: boolean;
  thIndex?: number;
}

export interface WidthFinding {
  violationId: string;
  node: any;
  property: 'width';
  screenWidth: number;
  widthRatio: number;
  computedWidth: number;
  isHeightZero: boolean;
  isOverflowing: boolean;
  isHorizontallyCentered: boolean;
  overflowOnly?: boolean;
}

export interface LineHeightFinding {
  node: any;
  violationId: string;
  property: 'line-height';
  isOverlapping: boolean;
}

export interface PreFinding {
  violationId: string;
  isOverflowing: boolean;
  screenWidth: number;
}

export interface ScreenFindings {
  width: WidthFinding[];
  'line-height': LineHeightFinding[];
  pre?: PreFinding[];
}

export interface StyleViolationItem {
  paragraphIndex: number | string;
  outerHTML?: string;
  violationId?: string | null;
  value?: string | null;
  rules?: string;
  thIndex?: number;
}

export interface LayoutViolationItem {
  paragraphIndex: number | string;
  outerHTML?: string;
  violationId?: string | null;
  screenFindings?: WidthFinding[] | LineHeightFinding[];
  rules?: string;
  violateRules?: string;
  childHeight?: number;
  parentHeight?: number;
  /**
   * `data-violation-id` values of the offending node(s) behind this item. Output for every rule
   * (structure rules list all nodes of the paragraph; style / darkmode rules list their one node).
   * Absent only when the node could not be stamped (e.g. `height-nodisplay` measured in the
   * layout sandbox copy on an unstamped node) — callers then fall back to paragraphIndex.
   */
  violationIds?: string[];
}

export interface DarkmodeViolationItem {
  paragraphIndex: number;
  outerHTML: string;
  key?: string;
}

export type ViolationItem = StyleViolationItem | LayoutViolationItem | DarkmodeViolationItem | Record<string, unknown>;

export interface ViolationEntry {
  violateRules: string;
  items: ViolationItem[];
}

export interface VerifyResult {
  isValid: boolean;
  inValidInfo: Record<string, ViolationEntry>;
}

export interface VerifyOpts {
  getNestedStructure?: boolean;
  ignoreFlexChildren?: boolean;
  ignoreNotWriteableChildren?: boolean;
  getSpan?: boolean;
  layoutDetectOptions?: LayoutDetectOptions;
}

export interface LayoutDetectOptions {
  screenConfigs?: { width: number; style: { width: string } }[];
  /** Keep the sandbox in the viewport for debugging; do not auto-remove. */
  debugSandbox?: boolean;
  /**
   * §1.9 B direction (non-interactive content covering clickable/interactive
   * content). Off by default; A direction (interactive covering content) is
   * always on.
   */
  includeOcclusionB?: boolean;
}
