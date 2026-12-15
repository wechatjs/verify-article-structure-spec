/**
 * behavior/violation-ids-all.test.ts — 每条规则的条目都带 violationIds
 *
 * 0.2.34 起只有结构类条目输出 violationIds；样式类条目（width / line-height / pre 等）
 * 的节点同样盖了 data-violation-id，但单数 violationId 在最终过滤时被丢掉，暗色模式
 * 条目则从未盖 id。调用方（结构检测弹窗）对这些行只能按段号定位，高亮整段而不是
 * 违规的那张图片。本用例锁住：每条规则的每个条目都带非空 violationIds，且都能在
 * 原文 DOM 里按 data-violation-id 取到节点。例外是在布局沙箱副本里测出的条目
 * （height-nodisplay、line-height 的兜底检测）：嫌疑节点只有副本、没有原文引用，
 * 原文没盖过的不补造 id（补在副本上调用方取不到），条目不带 id。
 *
 * 用例来源：cases.config.js 的线上 badcases——每条预期规则键取第一个登记它的 badcase，
 * 新增规则键登记后自动纳入，不需要改这里。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchBrowser, runVerify } from '../../src/browser-runner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SPEC_DIR = path.resolve(__dirname, '../../..');
const require = createRequire(import.meta.url);
const { badcases } = require(path.join(SPEC_DIR, 'cases.config.js')) as {
  badcases: Array<{ id: string; expectInvalidKeys?: string[]; skip?: boolean }>;
};

// 每条规则键 → 第一个登记它的 badcase
const CASE_BY_KEY = new Map<string, string>();
badcases.forEach((c) => {
  if (c.skip) return;
  (c.expectInvalidKeys || []).forEach((k) => {
    if (!CASE_BY_KEY.has(k)) CASE_BY_KEY.set(k, c.id);
  });
});

function loadBadcase(id: string): string {
  const p = path.join(SPEC_DIR, '__tests__/fixtures/badcases', `${id}.html`);
  if (!fs.existsSync(p)) return '';
  return fs.readFileSync(p, 'utf8');
}

// 1x1 png：避免图片等待超时，宽度由 inline style 给出
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

// 同一篇文章里同时出现：样式类单数 id（width 的图片与段落、pre）、结构类复数 id
// （nodeLeaf）、暗色模式条目（渐变背景）——检验几条产出路径合在一起时 id 也不撞车
const SYNTHETIC = [
  '<section nodeleaf=""><section>bad</section></section>',
  `<p><img style="width: 500px; height: 10px;" src="${PIXEL}"></p>`,
  `<pre>${'const a = 1; '.repeat(40)}</pre>`,
  '<section style="background-image: linear-gradient(90deg, #ff0000, #0000ff); color: #ffffff; padding: 16px 0; text-align: center;">渐变背景上的文字</section>',
].join('');

type Observed = {
  isValid: boolean;
  groups: Array<{ key: string; items: Array<{ paragraphIndex: number; violationIds?: string[]; outerHTML?: string }> }>;
  stamped: Record<string, string>;
};

describe('every rule exposes violationIds resolvable in the source DOM', () => {
  let browser: Awaited<ReturnType<typeof launchBrowser>>['browser'] | null = null;
  let page: Awaited<ReturnType<typeof launchBrowser>>['page'] | null = null;

  beforeAll(async () => {
    const launched = await launchBrowser();
    browser = launched.browser;
    page = launched.page;
  }, 120000);

  afterAll(async () => {
    if (browser) await browser.close();
  });

  /** 在空白页里跑引擎，返回每条规则的条目与原文 DOM 上所有 data-violation-id。 */
  const observe = async (html: string): Promise<Observed> => page!.evaluate(
    async (articleHtml: string) => {
      const container = document.createElement('div');
      container.innerHTML = articleHtml;
      const result = await (window as any).verifyArticleStructure(container);
      const stamped: Record<string, string> = {};
      container.querySelectorAll('[data-violation-id]').forEach((n: Element) => {
        stamped[n.getAttribute('data-violation-id')!] = n.tagName.toLowerCase();
      });
      const groups: Observed['groups'] = [];
      Object.entries(result.inValidInfo).forEach(([key, g]: [string, any]) => {
        groups.push({
          key,
          items: (g.items || []).map((it: any) => ({
            paragraphIndex: it.paragraphIndex,
            violationIds: it.violationIds,
            outerHTML: it.outerHTML,
            rules: it.rules,
          })),
        });
      });
      return { isValid: result.isValid, groups, stamped };
    },
    html,
  );

  /**
   * 不变量：除「在布局沙箱副本里测出的条目」（height-nodisplay、line-height 的兜底检测；
   * 原文没盖过的节点不补造 id）外条条带非空 id；id 能在原文取到节点；条目内 id 不重复。
   * 同一节点的 id 可以出现在多个条目里（如 text-align 按屏幕宽度各出一条），全文不要求唯一。
   */
  const expectInvariant = (observed: Observed, label: string) => {
    const withoutIds: string[] = [];
    const unresolved: string[] = [];
    const duplicatedInItem: string[] = [];
    observed.groups.forEach((g) => {
      g.items.forEach((it) => {
        if (!it.violationIds || !it.violationIds.length) {
          withoutIds.push(`${g.key}${(it.rules || '').includes('兜底') ? '(fallback)' : ''}@${it.paragraphIndex}`);
          return;
        }
        if (new Set(it.violationIds).size !== it.violationIds.length) duplicatedInItem.push(`${g.key}@${it.paragraphIndex}`);
        it.violationIds.forEach((id) => {
          if (!(id in observed.stamped)) unresolved.push(`${g.key}:${id}`);
        });
      });
    });
    // height-nodisplay 的嫌疑节点在布局沙箱副本里，原文没盖过时不补造 id
    const unexpected = withoutIds.filter((s) => !s.startsWith('height-nodisplay@') && !s.startsWith('line-height(fallback)@'));
    expect(unexpected, `${label}: items without violationIds`).toEqual([]);
    expect(unresolved, `${label}: ids not resolvable in the source DOM`).toEqual([]);
    expect(duplicatedInItem, `${label}: duplicated ids inside one item`).toEqual([]);
  };

  test('darkmode items: node stamped, id output, outerHTML carries no locate marker', async () => {
    const html = loadBadcase('darkmode-gradient-multi-paragraph');
    expect(html).not.toBe('');
    const observed = await observe(html);
    const darkGroups = observed.groups.filter((g) => g.key.startsWith('darkmode'));
    expect(darkGroups.length).toBeGreaterThan(0);
    darkGroups.forEach((g) => {
      g.items.forEach((it) => {
        expect(it.violationIds, `${g.key}@${it.paragraphIndex}`).toHaveLength(1);
        expect(observed.stamped[it.violationIds![0]]).toBeTruthy();
        expect((it.outerHTML || '').includes('data-violation-id')).toBe(false);
        expect((it.outerHTML || '').includes('data-blockidx')).toBe(false);
      });
    });
  }, 180000);

  describe.each(Array.from(CASE_BY_KEY.entries()))('badcase for key %s', (key, id) => {
    test(`every item of "${key}" carries resolvable ids (${id})`, async () => {
      const html = loadBadcase(id);
      if (!html) {
        console.warn(`[violation-ids-all] fixture missing for ${id}, skipping`);
        return;
      }
      const observed = await observe(html);
      expect(observed.isValid).toBe(false);
      expect(observed.groups.map((g) => g.key), `${id}: expected key "${key}"`).toContain(key);
      expectInvariant(observed, id);
    }, 180000);
  });

  test('mixed article: style / structure / darkmode ids stay unique together', async () => {
    const observed = await observe(SYNTHETIC);
    const keys = observed.groups.map((g) => g.key);
    // 三条产出路径都要真实出现，否则断言空转
    ['width', 'pre', 'nodeLeaf'].forEach((k) => expect(keys).toContain(k));
    expect(keys.some((k) => k.startsWith('darkmode'))).toBe(true);
    expectInvariant(observed, 'synthetic');
  }, 120000);

  test('width item id points at the overflowing img itself', async () => {
    const target = await page!.evaluate(async (html: string) => {
      const container = document.createElement('div');
      container.innerHTML = html;
      const result = await (window as any).verifyArticleStructure(container);
      const img = container.querySelector('img') as Element;
      return {
        widthIds: (result.inValidInfo.width?.items || []).flatMap((it: any) => it.violationIds || []),
        imgId: img.getAttribute('data-violation-id'),
      };
    }, SYNTHETIC);
    expect(target.imgId).toBeTruthy();
    expect(target.widthIds).toContain(target.imgId);
  }, 120000);

  test('runVerify output keeps violationIds through serialization', async () => {
    const result = await runVerify(page!, SYNTHETIC);
    const widthIds = (result.inValidInfo.width?.items || []).flatMap((it: any) => it.violationIds || []);
    expect(widthIds.length).toBeGreaterThan(0);
  }, 120000);
});
