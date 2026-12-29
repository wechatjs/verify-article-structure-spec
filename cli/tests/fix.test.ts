/**
 * fix.test.ts — E2E test for the `fix` CLI (rule fixes)
 *
 * Runs the real CLI as a subprocess (tsx src/fix.ts), same "drive the surface"
 * approach as clean.test.ts. Verifies: non-code <pre> is converted to <p>
 * (attributes + children preserved, white-space dropped), code blocks /
 * scrollable / pre-wrap pres are kept, empty pre kept, --out writes file,
 * report goes to stderr, --help, missing-source exit code.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_DIR = path.resolve(__dirname, '..');
const TSX = path.join(CLI_DIR, 'node_modules', '.bin', 'tsx');
const FIX_TS = path.join(CLI_DIR, 'src', 'fix.ts');
const FIXTURES = path.join(CLI_DIR, 'tests', 'fixtures');

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runFix(args: string[]): RunResult {
  const res = spawnSync(TSX, [FIX_TS, ...args], {
    cwd: CLI_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120000,
  });
  return {
    code: res.status ?? 2,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

function writeFixture(name: string, html: string): string {
  const p = path.join(FIXTURES, name);
  fs.writeFileSync(p, html, 'utf8');
  return p;
}

/** The real-world badcase: editor wraps ordinary body text in <pre data-pm-slice>. */
function editorPreBadcase(): string {
  return `<pre style="margin-left: 8px;margin-right: 8px;" data-pm-slice="0 0 []">
  <span leaf="" style="color: rgba(0, 0, 0, 0.9);font-size: 17px;line-height: 1.6;letter-spacing: 0.034em;">
    <span textstyle="" style="font-size: 16px;">就像在我最喜欢的《塞尔达传说旷野之息》里，我们一出生就知道我们的最终目标是灾厄盖农，可我们偏偏绕开了那座城堡。</span>
  </span>
</pre>`;
}

describe('fix CLI (E2E)', () => {
  const badcasePath = writeFixture('fix-pre-badcase.html', editorPreBadcase());
  const mixedPath = writeFixture(
    'fix-pre-mixed.html',
    [
      '<section>',
      editorPreBadcase(),
      '<pre style="overflow-x: auto;"><code>const x = 1;</code></pre>',
      '<pre style="white-space: pre-wrap;">kept-wrapping-text</pre>',
      '<pre>   \n  </pre>',
      '</section>',
    ].join('\n'),
  );

  test('converts non-code <pre> to <p>, keeps attributes and children', () => {
    const res = runFix([badcasePath]);
    expect(res.code).toBe(0);
    expect(res.stdout).not.toContain('<pre');
    // jsdom normalizes attribute order & style spacing — assert on the pieces.
    expect(res.stdout).toContain('data-pm-slice="0 0 []"');
    expect(res.stdout).toContain('margin-left: 8px');
    expect(res.stdout).toContain('margin-right: 8px');
    expect(res.stdout).toContain('塞尔达传说旷野之息');
    expect(res.stdout).toContain('<span leaf=""');
    expect(res.stderr).toContain('pre: 1 处已修复');
  });

  test('keeps legit code blocks / pre-wrap / empty pres untouched', () => {
    const res = runFix([mixedPath]);
    expect(res.code).toBe(0);
    // badcase fixed
    expect(res.stdout).toContain('margin-left: 8px');
    // code block kept with overflow-x and <code>
    expect(res.stdout).toContain('<pre style="overflow-x: auto;"><code>const x = 1;</code></pre>');
    // pre-wrap kept
    expect(res.stdout).toContain('<pre style="white-space: pre-wrap;">kept-wrapping-text</pre>');
    // empty pre kept
    expect((res.stdout.match(/<pre/g) || []).length).toBe(3);
    expect(res.stderr).toContain('1 处已修复，3 处保持原样');
  });

  test('drops inline white-space declarations on converted <p>', () => {
    const p = writeFixture('fix-pre-whitespace.html', '<pre style="white-space: pre;margin: 0 8px;">普通正文</pre>');
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).not.toContain('white-space');
    expect(res.stdout).toContain('<p style="margin: 0 8px;">普通正文</p>');
  });

  test('--out writes fixed HTML to file, stdout stays empty', () => {
    const out = path.join(FIXTURES, 'fix-pre-out.html');
    const res = runFix([badcasePath, `--out=${out}`]);
    expect(res.code).toBe(0);
    expect(res.stdout).toBe('');
    const fixed = fs.readFileSync(out, 'utf8');
    expect(fixed).not.toContain('<pre');
    expect(fixed).toContain('<p');
    fs.rmSync(out, { force: true });
  });

  test('--help prints usage and exits 0', () => {
    const res = runFix(['-h']);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('文章规则修复 CLI');
  });

  test('missing file exits 2', () => {
    const res = runFix(['./no-such-file.html']);
    expect(res.code).toBe(2);
    expect(res.stderr).toContain('文件不存在');
  });

  // ===== width（固定像素宽度图片自适应居中）=====

  const widthBadcasePath = writeFixture(
    'fix-width-badcase.html',
    [
      '<p style="margin: 0px 8px; text-align: center;">',
      '<span>封面图片来源：截图</span>',
      '<span><img data-w="1080" width="592px" style="max-width: 100%; height: auto !important; width: 644.922px !important;" /></span>',
      '<span>本文转载自红星新闻</span>',
      '</p>',
    ].join('\n'),
  );

  const widthMixedPath = writeFixture(
    'fix-width-mixed.html',
    [
      '<section>',
      '<img style="width: 644.922px;" />',
      '<img style="width: 24px;" />',
      '<img style="width: 100%;" />',
      '<img data-ignore-width style="width: 500px;" />',
      '<img class="ProseMirror-separator" style="width: 500px;" />',
      '<img style="width: 500px; display: block; margin: 0 auto;" />',
      '</section>',
    ].join('\n'),
  );

  test('converts fixed-width img to a centered block, keeps the pixel width', () => {
    const res = runFix([widthBadcasePath]);
    expect(res.code).toBe(0);
    // keeps the original width and data-w, adds block centering + max-width
    expect(res.stdout).toContain('width: 644.922px !important');
    expect(res.stdout).toContain('display: block');
    expect(res.stdout).toContain('margin-left: auto');
    expect(res.stdout).toContain('margin-right: auto');
    expect(res.stdout).toContain('max-width: 100%');
    expect(res.stdout).toContain('data-w="1080"');
    expect(res.stderr).toContain('width: 1 处已修复');
  });

  test('skips small icons, percent widths, opted-out, separators, already-fixed', () => {
    const res = runFix([widthMixedPath]);
    expect(res.code).toBe(0);
    // one img fixed; the other four fixed-width imgs left alone; the 100% img
    // has no fixed width so it is not counted.
    expect(res.stderr).toContain('width: 1 处已修复，4 处保持原样');
    // 24px icon keeps inline width untouched
    expect(res.stdout).toContain('width: 24px');
    // 100% untouched
    expect(res.stdout).toContain('width: 100%');
    // data-ignore-width untouched (500px, no block added)
    expect(res.stdout).toContain('data-ignore-width');
  });

  test('adds max-width:100% only when the image lacks one', () => {
    const p = writeFixture(
      'fix-width-maxwidth.html',
      '<img style="width: 600px; max-width: 50%;" />',
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('max-width: 50%');
    expect(res.stdout).not.toContain('max-width: 100%');
  });

  test('skips images inside inline-block / flex card layouts (fixed container is made responsive)', () => {
    const p = writeFixture(
      'fix-width-img-skip.html',
      [
        '<section style="display: inline-block;width: 578px;"><img style="width: 578px;" /></section>',
        '<section style="display: flex;"><img style="width: 578px;" /></section>',
        '<p><img style="width: 578px;" /></p>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    // the 578px card container + the plain-paragraph image are repaired;
    // the two card-layout images stay skipped
    expect(res.stderr).toContain('width: 2 处已修复，2 处保持原样');
    // container became responsive
    expect(res.stdout).toContain('width: 100%');
    expect(res.stdout).toContain('box-sizing: border-box');
  });

  test('converts table th fixed px widths to percentages of the row (style + width attr)', () => {
    const p = writeFixture(
      'fix-width-th.html',
      [
        '<table><thead><tr>',
        '<th style="width: 200px;">列1</th>',
        '<th width="400">列2</th>',
        '</tr></thead></table>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('width: 33.3333%');
    expect(res.stdout).toContain('width: 66.6667%');
    expect(res.stderr).toContain('width: 2 处已修复');
  });

  test('handles table header rows with missing widths by distributing the remainder', () => {
    const p = writeFixture(
      'fix-width-th-mixed.html',
      [
        '<table><thead><tr>',
        '<th style="width: 200px;">列1</th>',
        '<th>列2</th>',
        '</tr></thead></table>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('width: 50%');
    expect(res.stderr).toContain('width: 2 处已修复，0 处保持原样');
  });

  test('skips table rows mixing px widths with explicit non-px widths', () => {
    const p = writeFixture(
      'fix-width-th-skip.html',
      [
        '<table><thead><tr>',
        '<th style="width: 200px;">列1</th>',
        '<th style="width: 50%;">列2</th>',
        '</tr></thead></table>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('width: 200px');
    expect(res.stderr).toContain('width: 0 处已修复，1 处保持原样');
  });

  test('rewrites oversized inline max-width on images to 100% (keeping !important)', () => {
    const p = writeFixture(
      'fix-width-img-maxwidth-px.html',
      [
        '<section style="text-align: start;">',
        '<img data-w="1280" style="vertical-align: bottom; max-width: 858px !important; width: 624px; height: 385px;" />',
        '<img data-w="630" style="max-width:858px !important;vertical-align:bottom;" />',
        '</section>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).not.toContain('858px');
    expect(res.stdout).toContain('max-width: 100% !important');
    expect(res.stdout).toContain('display: block');
    expect(res.stderr).toContain('width: 2 处已修复');
  });

  test('makes large fixed-width non-table containers 100% and leaves small decorations alone', () => {
    const p = writeFixture(
      'fix-width-container.html',
      [
        '<section style="padding: 27px;display: inline-block;width: 566.438px;">',
        '<section style="width: 253.422px;height: 5px;background-color: red;"></section>',
        '<section style="width: 6px;height: 6px;border-radius: 100px;"></section>',
        '</section>',
        '<section data-ignore-width style="width: 578px;">豁免</section>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('width: 100%');
    expect(res.stdout).toContain('box-sizing: border-box');
    // small decorative widths stay untouched
    expect(res.stdout).toContain('width: 253.422px');
    expect(res.stdout).toContain('width: 6px');
    // opted-out container untouched
    expect(res.stdout).toContain('data-ignore-width');
    expect(res.stdout).toContain('width: 578px');
    expect(res.stderr).toContain('width: 1 处已修复，1 处保持原样');
  });

  test('converts fixed-width tables and row cell px widths to responsive percentages', () => {
    const p = writeFixture(
      'fix-width-table.html',
      [
        '<table style="table-layout: fixed; width: 577px;"><tbody>',
        '<tr><td colspan="2" width="246" style="padding: 0pt 5.4pt;">A</td><td colspan="2" width="246">B</td></tr>',
        '<tr><td width="123">1</td><td data-colwidth="123">2</td><td style="width: 123px;">3</td><td>4</td></tr>',
        '</tbody></table>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('width: 100%');
    expect(res.stdout).toContain('width: 50%');
    expect(res.stdout).toContain('width: 25%');
    expect(res.stdout).not.toContain('577px');
  });

  test('resets only the offending large horizontal margin side to 0px', () => {
    const p = writeFixture(
      'fix-width-margin-overflow.html',
      [
        '<p style="margin-left: 294pt;text-align: right;">落款</p>',
        '<p style="margin: 10px auto 20px;">居中正常</p>',
        '<p style="margin-left: 40px;margin-right: 20px;">正常缩进</p>',
        '<p style="margin-left: 400px;margin-right: 400px;">两侧都超</p>',
        '<p data-ignore-width style="margin-left: 294pt;">豁免</p>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('margin-left: 0px');
    expect(res.stdout).toContain('text-align: right');
    // auto centering and normal margins preserved
    expect(res.stdout).toContain('margin: 10px auto 20px');
    expect(res.stdout).toContain('margin-left: 40px');
    // both huge sides reset
    expect(res.stdout.match(/margin-left: 0px/g)?.length).toBeGreaterThanOrEqual(2);
    expect(res.stdout).toContain('margin-right: 0px');
    // opted out untouched
    expect(res.stdout).toContain('margin-left: 294pt');
  });

  // ===== margin（元素重叠遮挡：按几何检测命中修复）=====

  const marginBadcasePath = writeFixture(
    'fix-margin-badcase.html',
    [
      '<section>',
      '<p><span leaf="">上方文字</span></p>',
      // 命中 1：遮挡节点自身 shorthand 负 top -> 仅 top 归零
      '<section data-violation-id="violation-1-o0-1700000000000" style="margin: -46.67% 0 0;max-width: 100%;isolation: isolate;"><a href="https://example.com">广告区块</a></section>',
      // 命中 2：保留正 top，仅负 bottom 归零
      '<section data-violation-id="violation-1-o1-1700000000001" style="margin: 10px 0 -60px 0;"><a href="https://example.com">保留上方间距</a></section>',
      // 命中 3：longhand 负 left 归零，right:auto 保留
      '<section data-violation-id="violation-1-o2-1700000000002" style="margin-left: -60px; margin-right: auto;"><a href="https://example.com">只改左侧</a></section>',
      // 命中 4：新版取消 50px 阈值，命中节点的小幅负 margin 也归零
      '<section data-violation-id="violation-1-o3-1700000000003" style="margin-top: -8px;"><a href="https://example.com">小幅但命中</a></section>',
      // 命中 5：成因在遮挡节点的祖先上（沿成因链向上找到父级负 margin）
      '<section style="margin-top: -75px;"><a data-violation-id="violation-1-o4-1700000000004" href="https://example.com">祖先负 margin 成因</a></section>',
      // 未命中（无遮挡标记）：无论幅度多大都不动
      '<section style="margin-top: -150px;"><span leaf="">未命中大负 margin</span></section>',
      '<section style="margin-left: -60px;"><span leaf="">未命中负 margin</span></section>',
      // 命中但成因为 transform（无负 margin 可改）：保持原样
      '<section style="transform: translateY(-60px);"><a data-violation-id="violation-1-o5-1700000000005" href="https://example.com">transform 成因</a></section>',
      // 命中但带 data-ignore-margin 豁免：保持原样
      '<section data-violation-id="violation-1-o6-1700000000006" data-ignore-margin style="margin-top: -150px;"><a href="https://example.com">豁免</a></section>',
      // SVG 内部：margin 不产生布局效果，保持原样
      '<p><a data-violation-id="violation-1-o7-1700000000007" href="https://example.com">文本<svg viewBox="0 0 100 100"><g style="margin-top: -100px;"><circle r="5"/></g></svg></a></p>',
      '</section>',
    ].join('\n'),
  );

  test('fixes only geometry-hit occluders (negative margin side reset, no static threshold)', () => {
    const res = runFix([marginBadcasePath]);
    expect(res.code).toBe(0);
    expect(res.stderr).toContain('margin: 5 处已修复，3 处保持原样');
    // 命中 1：shorthand negative top -> 0px, other props preserved
    expect(res.stdout).toContain('margin: 0px 0px 0px 0px');
    expect(res.stdout).toContain('max-width: 100%');
    expect(res.stdout).toContain('isolation: isolate');
    // 命中 2：positive top spacing kept, only the negative bottom side zeroed
    expect(res.stdout).toContain('margin: 10px 0px 0px 0px');
    // 命中 3：longhand fixed, auto centering preserved
    expect(res.stdout).toContain('margin-left: 0px');
    expect(res.stdout).toContain('margin-right: auto');
    // 命中 4：small negative margin on a hit is zeroed too (old 50px gate gone)
    expect(res.stdout).toContain('margin-top: 0px');
    // 命中 5：ancestor cause fixed
    expect(res.stdout).toContain('margin-top: 0px');
    // 未命中：大负 margin 原样保留
    expect(res.stdout).toContain('margin-top: -150px');
    expect(res.stdout).toContain('margin-left: -60px');
    expect(res.stdout).not.toContain('-75px');
    // transform cause: untouched (transform still there, no margin added)
    expect(res.stdout).toContain('transform: translateY(-60px)');
    // data-ignore-margin / svg inner: untouched
    expect(res.stdout).toContain('data-ignore-margin');
    expect(res.stdout).toContain('margin-top: -100px');
  });

  test('leaves raw HTML without detection marks untouched (no static negative-margin fixing)', () => {
    const p = writeFixture(
      'fix-margin-unmarked.html',
      [
        '<section>',
        '<section style="margin-top: -120px;">无检测标记的大负 margin</section>',
        '<a href="https://example.com" style="margin-left: -80px;">无检测标记的遮挡链接</a>',
        '</section>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stderr).toContain('margin: 0 处已修复，0 处保持原样');
    expect(res.stdout).toContain('margin-top: -120px');
    expect(res.stdout).toContain('margin-left: -80px');
  });

  // ===== caret-color（透明光标移除）=====

  test('removes transparent caret-color declarations and keeps other styles', () => {
    const p = writeFixture(
      'fix-caret-color.html',
      [
        '<p style="caret-color: rgba(0, 0, 0, 0); font-size: 17px; color: rgb(0, 0, 0);">透明光标段落</p>',
        '<p style="caret-color: rgba(0,0,0,0)">紧凑写法</p>',
        '<p style="caret-color: rgb(255, 0, 0);">红色光标保持不变</p>',
        '<p>普通段落</p>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).not.toContain('caret-color: rgba(');
    expect(res.stdout).toContain('font-size: 17px');
    expect(res.stdout).toContain('color: rgb(0, 0, 0)');
    expect(res.stdout).toContain('caret-color: rgb(255, 0, 0)');
    expect(res.stderr).toContain('caret-color: 2 处已修复');
  });

  // ===== animate-begin（追加 click）=====

  test('appends click to touchstart-only SVG animate begin attributes', () => {
    const p = writeFixture(
      'fix-animate-begin.html',
      [
        '<svg viewBox="0 0 100 100">',
        '<animate attributeName="x" begin="touchstart" dur="1s"></animate>',
        '<animate attributeName="opacity" begin="touchstart+0.05; 2s" dur="1s"></animate>',
        '<animateTransform attributeName="transform" type="translate" begin="touchstart;" dur="1s"></animateTransform>',
        '<animate attributeName="x" begin="touchstart; click" dur="1s"></animate>',
        '<animate attributeName="x" begin="click" dur="1s"></animate>',
        '</svg>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('begin="touchstart; click"');
    expect(res.stdout).toContain('begin="touchstart+0.05; 2s; click"');
    expect(res.stdout).toContain('begin="touchstart; click"');
    // animateTransform (camelCase SVG tag) was also fixed
    expect(res.stdout).toContain('animateTransform');
    expect(res.stdout).not.toContain('begin="touchstart;"');
    // already having click is untouched (no doubled `click`)
    expect(res.stdout).not.toContain('click; click');
    expect(res.stderr).toContain('animate-begin: 3 处已修复');
  });

  // ===== height（height:0 含文字 → auto）=====

  test('changes height:0 containers with visible text to height:auto', () => {
    const p = writeFixture(
      'fix-height-zero.html',
      [
        '<section style="height: 0; visibility: visible;"><span leaf="">移动端不可见的文字</span></section>',
        '<section style="height: 0px; color: red;">零像素高度</section>',
        '<section style="height: 0;"><span leaf=""><br /></span></section>',
        '<section style="height: 0;"><img src="x.png" /></section>',
        '<section data-mode="svg" style="height: 0;">SVG 交互文字</section>',
        '<section style="height: 10px;"><svg viewBox="0 0 10 10"><text style="height: 0;">SVG 内部文字</text></svg></section>',
        '<section style="height: 10px;">正常高度</section>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout.match(/height: auto/g)?.length).toBe(2);
    expect(res.stdout).toContain('visibility: visible');
    expect(res.stdout).toContain('color: red');
    // no-text / SVG-mode / inside-SVG / normal-height containers untouched
    expect(res.stdout.match(/height: 0/g)?.length).toBeGreaterThanOrEqual(3);
    expect(res.stdout).toContain('height: 10px');
    expect(res.stderr).toContain('height: 2 处已修复');
  });
});

// ===== fixers registry + dryRun（弹窗“修复”按钮显隐判定）=====

import { JSDOM } from 'jsdom';
import { fixers, FIXABLE_RULES, isFixableRule } from '../engine/fix/index.js';

describe('fixer registry (programmatic)', () => {
  test('registry is keyed by inValidInfo violation keys', () => {
    expect(isFixableRule('margin')).toBe(true);
    expect(isFixableRule('pre')).toBe(true);
    expect(isFixableRule('width')).toBe(true);
    expect(isFixableRule('caret-color')).toBe(true);
    expect(isFixableRule('animate-begin')).toBe(true);
    expect(isFixableRule('height')).toBe(true);
    // rules without an auto-fixer must answer false (popup hides the button)
    expect(isFixableRule('line-height')).toBe(false);
    expect(isFixableRule('opacity')).toBe(false);
    expect(isFixableRule('height-nodisplay')).toBe(false);
    expect(isFixableRule('')).toBe(false);
    // no prototype pollution
    expect(isFixableRule('constructor')).toBe(false);
    expect(isFixableRule('__proto__')).toBe(false);
    expect(FIXABLE_RULES).toContain('margin');
    expect(FIXABLE_RULES).toContain('pre');
    expect(FIXABLE_RULES).toContain('width');
    expect(FIXABLE_RULES).toContain('caret-color');
    expect(FIXABLE_RULES).toContain('animate-begin');
    expect(FIXABLE_RULES).toContain('height');
    expect(FIXABLE_RULES).toHaveLength(6);
  });

  test('dryRun reports would-fix counts without mutating the DOM', () => {
    const html = [
      '<section>',
      editorPreBadcase(),
      '<pre style="overflow-x: auto;"><code>const x = 1;</code></pre>',
      '<img style="width: 644.922px;" />',
      '<img style="width: 24px;" />',
      '<section data-violation-id="violation-3-o0-1700000000000" style="margin-top: -120px;">遮挡区块</section>',
      '</section>',
    ].join('\n');
    const dom = new JSDOM(html);
    const body = dom.window.document.body;
    const snapshot = body.innerHTML;

    const preReport = fixers.pre(body, { dryRun: true })!;
    expect(preReport.fixedCount).toBe(1); // only the badcase pre, code block skipped
    expect(body.innerHTML).toBe(snapshot); // nothing mutated

    const widthReport = fixers.width(body, { dryRun: true })!;
    expect(widthReport.fixedCount).toBe(1); // 644px img, 24px icon skipped
    expect(body.innerHTML).toBe(snapshot);

    const marginReport = fixers.margin(body, { dryRun: true })!;
    expect(marginReport.fixedCount).toBe(1);
    expect(body.innerHTML).toBe(snapshot);

    const caretReport = fixers['caret-color'](body, { dryRun: true })!;
    expect(caretReport.fixedCount).toBe(0);
    const animateReport = fixers['animate-begin'](body, { dryRun: true })!;
    expect(animateReport.fixedCount).toBe(0);
    const heightReport = fixers.height(body, { dryRun: true })!;
    expect(heightReport.fixedCount).toBe(0);
    expect(body.innerHTML).toBe(snapshot);
  });

  test('dryRun counts match a real run on the same input', () => {
    const html = [
      '<p><img style="width: 644.922px;" /></p>',
      '<table><thead><tr>',
      '<th style="width: 200px;">列1</th>',
      '<th width="400">列2</th>',
      '</tr></thead></table>',
      '<section data-violation-id="violation-3-o0-1700000000000" style="margin-top: -120px;">遮挡区块</section>',
    ].join('\n');

    const dryDom = new JSDOM(html).window.document.body;
    const dry = fixers.width(dryDom, { dryRun: true })!;
    expect(dryDom.innerHTML).toContain('width: 644.922px');
    const dryMargin = fixers.margin(dryDom, { dryRun: true })!;
    expect(dryDom.innerHTML).toContain('margin-top: -120px');

    const realDom = new JSDOM(html).window.document.body;
    const real = fixers.width(realDom)!;
    expect(real.fixedCount).toBe(dry.fixedCount); // 1 img + 2 th
    expect(realDom.innerHTML).toContain('margin-left: auto');
    expect(realDom.innerHTML).toContain('width: 33.3333%');
    const realMargin = fixers.margin(realDom)!;
    expect(realMargin.fixedCount).toBe(dryMargin.fixedCount); // 1 margin element
    expect(realDom.innerHTML).toContain('margin-top: 0px');
  });

  test('second run on already-fixed output reports zero fixed (idempotent)', () => {
    const html = [
      '<section style="width: 566px; padding: 20px;"><p style="margin-left: 294pt;text-align: right;">落款</p></section>',
      '<img data-w="1000" style="width: 600px; max-width: 858px !important;" />',
      '<table style="table-layout: fixed; width: 577px;"><tr><td width="200">A</td><td width="200">B</td></tr></table>',
      '<p style="caret-color: rgba(0, 0, 0, 0);">文字</p>',
      '<svg viewBox="0 0 10 10"><animate attributeName="x" begin="touchstart"></animate></svg>',
      '<section style="height: 0;">高度为零文字</section>',
    ].join('\n');
    const first = new JSDOM(html).window.document.body;
    expect(fixers.width(first)!.fixedCount).toBeGreaterThan(0);
    expect(fixers.margin(first)!.fixedCount).toBe(0);
    expect(fixers['caret-color'](first)!.fixedCount).toBe(1);
    expect(fixers['animate-begin'](first)!.fixedCount).toBe(1);
    expect(fixers.height(first)!.fixedCount).toBe(1);

    const second = new JSDOM(first.innerHTML).window.document.body;
    expect(fixers.width(second)!.fixedCount).toBe(0);
    expect(fixers.margin(second)!.fixedCount).toBe(0);
    expect(fixers['caret-color'](second)!.fixedCount).toBe(0);
    expect(fixers['animate-begin'](second)!.fixedCount).toBe(0);
    expect(fixers.height(second)!.fixedCount).toBe(0);
  });

  test('dryRun on an already-clean article reports zero fixed', () => {
    const dom = new JSDOM('<p>普通正文</p><img style="width: 100%;" />');
    const body = dom.window.document.body;
    expect(fixers.pre(body, { dryRun: true })!.fixedCount).toBe(0);
    expect(fixers.width(body, { dryRun: true })!.fixedCount).toBe(0);
    expect(fixers.margin(body, { dryRun: true })!.fixedCount).toBe(0);
    expect(fixers['caret-color'](body, { dryRun: true })!.fixedCount).toBe(0);
    expect(fixers['animate-begin'](body, { dryRun: true })!.fixedCount).toBe(0);
    expect(fixers.height(body, { dryRun: true })!.fixedCount).toBe(0);
    expect(body.innerHTML).toBe('<p>普通正文</p><img style="width: 100%;">');
  });
});
