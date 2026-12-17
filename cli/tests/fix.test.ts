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

  test('skips images inside inline-block / flex card layouts', () => {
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
    // only the plain-paragraph image is repaired
    expect(res.stderr).toContain('width: 1 处已修复，2 处保持原样');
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

  test('skips non-uniform table header rows', () => {
    const p = writeFixture(
      'fix-width-th-skip.html',
      [
        '<table><thead><tr>',
        '<th style="width: 200px;">列1</th>',
        '<th>列2</th>',
        '</tr></thead></table>',
      ].join('\n'),
    );
    const res = runFix([p]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('width: 200px');
    expect(res.stderr).toContain('width: 0 处已修复，1 处保持原样');
  });

  // ===== margin（负外边距遮挡归零）=====

  const marginBadcasePath = writeFixture(
    'fix-margin-badcase.html',
    [
      '<section>',
      '<p><span leaf="">上方文字</span></p>',
      '<section style="margin: -46.67% 0 0;max-width: 100%;isolation: isolate;"><span leaf="">广告区块</span></section>',
      '<section style="margin: 10px 0 -60px 0;"><span leaf="">保留上方间距</span></section>',
      '<section style="margin-left: -60px; margin-right: auto;"><span leaf="">只改左侧</span></section>',
      '<section style="margin-top: -8px;"><span leaf="">小幅微调</span></section>',
      '<section style="margin-top: -49px;"><span leaf="">阈值内微调</span></section>',
      '<section style="margin-top: -5%;"><span leaf="">安全百分比微调</span></section>',
      '<section data-ignore-margin style="margin-top: -150px;"><span leaf="">豁免</span></section>',
      '<p>文本<svg viewBox="0 0 100 100"><g style="margin-top: -100px;"><circle r="5"/></g></svg></p>',
      '</section>',
    ].join('\n'),
  );

  test('resets only the offending negative margin side to 0px', () => {
    const res = runFix([marginBadcasePath]);
    expect(res.code).toBe(0);
    expect(res.stderr).toContain('margin: 3 处已修复，5 处保持原样');
    // shorthand negative top -> 0px, other props preserved
    expect(res.stdout).toContain('margin: 0px 0px 0px 0px');
    expect(res.stdout).toContain('max-width: 100%');
    expect(res.stdout).toContain('isolation: isolate');
    // positive top spacing kept, only the negative bottom side zeroed
    expect(res.stdout).toContain('margin: 10px 0px 0px 0px');
    // longhand fixed, auto centering preserved
    expect(res.stdout).toContain('margin-left: 0px');
    expect(res.stdout).toContain('margin-right: auto');
    // below-threshold / opted-out / svg inner margins untouched
    expect(res.stdout).toContain('margin-top: -8px');
    expect(res.stdout).toContain('margin-top: -49px');
    expect(res.stdout).toContain('margin-top: -5%');
    expect(res.stdout).toContain('margin-top: -150px');
    expect(res.stdout).toContain('margin-top: -100px');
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
    // rules without an auto-fixer must answer false (popup hides the button)
    expect(isFixableRule('line-height')).toBe(false);
    expect(isFixableRule('opacity')).toBe(false);
    expect(isFixableRule('')).toBe(false);
    // no prototype pollution
    expect(isFixableRule('constructor')).toBe(false);
    expect(isFixableRule('__proto__')).toBe(false);
    expect(FIXABLE_RULES).toContain('margin');
    expect(FIXABLE_RULES).toContain('pre');
    expect(FIXABLE_RULES).toContain('width');
    expect(FIXABLE_RULES).toHaveLength(3);
  });

  test('dryRun reports would-fix counts without mutating the DOM', () => {
    const html = [
      '<section>',
      editorPreBadcase(),
      '<pre style="overflow-x: auto;"><code>const x = 1;</code></pre>',
      '<img style="width: 644.922px;" />',
      '<img style="width: 24px;" />',
      '<section style="margin-top: -120px;">遮挡区块</section>',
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
  });

  test('dryRun counts match a real run on the same input', () => {
    const html = [
      '<p><img style="width: 644.922px;" /></p>',
      '<table><thead><tr>',
      '<th style="width: 200px;">列1</th>',
      '<th width="400">列2</th>',
      '</tr></thead></table>',
      '<section style="margin-top: -120px;">遮挡区块</section>',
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

  test('dryRun on an already-clean article reports zero fixed', () => {
    const dom = new JSDOM('<p>普通正文</p><img style="width: 100%;" />');
    const body = dom.window.document.body;
    expect(fixers.pre(body, { dryRun: true })!.fixedCount).toBe(0);
    expect(fixers.width(body, { dryRun: true })!.fixedCount).toBe(0);
    expect(fixers.margin(body, { dryRun: true })!.fixedCount).toBe(0);
    expect(body.innerHTML).toBe('<p>普通正文</p><img style="width: 100%;">');
  });
});
