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
});
