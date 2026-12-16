/**
 * behavior/regression.test.ts — behavior regression contract
 *
 * Runs the cli's vendored engine bundle against this spec repo's
 * badcases/goodcases fixtures (local only, no network). Asserts:
 *   - badcase: Object.keys(inValidInfo) ⊇ expectInvalidKeys AND isValid === false
 *   - goodcase: isValid === true AND inValidInfo is empty
 *   - skip:true cases are skipped (matching run.js)
 *
 * This is the safety net for the vendor + refactor: it must stay green before
 * and after every module refactor step. Same injection path as the CLI itself
 * (browser-runner: puppeteer + cli vendor bundle + about:blank + free div).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchBrowser, runVerify } from '../../src/browser-runner.js';

// cli/tests/behavior/ → repo root is 3 levels up (../../../).
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SPEC_DIR = path.resolve(__dirname, '../../..');
const require = createRequire(import.meta.url);
const { badcases, goodcases } = require(`${SPEC_DIR}/cases.config.js`) as {
  badcases: Array<{ id: string; expectInvalidKeys: string[]; skip?: boolean; skipReason?: string; desc?: string }>;
  goodcases: Array<{ id: string; desc?: string }>;
};

const FIXTURES_DIR = path.join(SPEC_DIR, '__tests__/fixtures');

function loadFixture(id: string, kind: 'badcases' | 'goodcases'): string | null {
  const p = path.join(FIXTURES_DIR, kind, `${id}.html`);
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  return null;
}

describe('cli vendored engine — behavior regression (spec badcases/goodcases)', () => {
  // One shared browser per test file to keep puppeteer launch cost down.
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

  describe.each(badcases)('badcase $id', (c) => {
    const testFn = c.skip ? test.skip : test;
    testFn(`detects ⊇ ${JSON.stringify(c.expectInvalidKeys)} (${c.desc ?? ''})`, async () => {
      const html = loadFixture(c.id, 'badcases');
      if (!html) {
        // Fixture missing: skip with a warning (matches run.js), do not block.
        console.warn(`[regression] fixture missing for badcase ${c.id}, skipping`);
        return;
      }
      const result = await runVerify(page!, html);
      expect(result.isValid).toBe(false);
      const keys = Object.keys(result.inValidInfo);
      for (const expectedKey of c.expectInvalidKeys) {
        expect(keys).toContain(expectedKey);
      }
    }, 120000);
  });

  describe.each(goodcases)('goodcase $id', (c) => {
    test(`stays clean (isValid=true, empty inValidInfo) (${c.desc ?? ''})`, async () => {
      const html = loadFixture(c.id, 'goodcases');
      if (!html) {
        console.warn(`[regression] fixture missing for goodcase ${c.id}, skipping`);
        return;
      }
      const result = await runVerify(page!, html);
      expect(result.isValid).toBe(true);
      expect(Object.keys(result.inValidInfo)).toHaveLength(0);
    }, 120000);
  });

  describe('pre horizontal overflow (#45)', () => {
    const original = loadFixture('pre-scrollable-code', 'goodcases');
    if (!original) throw new Error('Missing pre-scrollable-code fixture');
    const blocks = original.match(/<pre\b[\s\S]*?<\/pre>/g)!;
    const setOverflow = (css: string) => original.replace(/overflow-x: auto;/g, css);
    const scenarios = [
      { name: 'auto: original long and short code blocks', html: original, count: 0 },
      { name: 'scroll: long code remains readable', html: setOverflow('overflow-x: scroll;'), count: 0 },
      { name: 'default: unscrollable long code still warns', html: setOverflow(''), count: 1 },
      { name: 'hidden: clipped long code still warns', html: setOverflow('overflow-x: hidden;'), count: 1 },
      { name: 'clip: clipped long code still warns', html: setOverflow('overflow-x: clip;'), count: 1 },
      { name: 'short: code fits without scrolling', html: blocks[1], count: 0 },
      { name: 'wrap: long code fits after wrapping', html: setOverflow('').replace(/white-space: pre;/g, 'white-space: pre-wrap; overflow-wrap: anywhere;'), count: 0 },
      { name: 'shorthand: overflow:auto enables scrolling', html: setOverflow('overflow: auto;'), count: 0 },
      { name: 'class: computed CSS enables scrolling', html: '<style>.scrollable-code { overflow-x: auto; }</style>' + setOverflow('').replace(/<pre /g, '<pre class="scrollable-code" '), count: 0 },
      { name: 'mixed: only the clipped long block warns', html: blocks[0] + blocks[0].replace('overflow-x: auto;', 'overflow-x: hidden;'), count: 1 },
      { name: 'ignore-width: clipped pre still warns', html: setOverflow('overflow-x: hidden;').replace(/<pre /g, '<pre data-ignore-width '), count: 1 },
    ];

    test.each(scenarios)('$name', async ({ html, count }) => {
      const result = await runVerify(page!, html);
      expect(result.inValidInfo.pre?.items ?? []).toHaveLength(count);
      expect(Object.keys(result.inValidInfo)).toEqual(count ? ['pre'] : []);
      expect(result.isValid).toBe(count === 0);
    }, 120000);
  });

  describe('SVG animation triggers (#53)', () => {
    const scenarios = ['animate', 'animateTransform', 'animateMotion'].flatMap(tag =>
      ['touchstart', 'click', 'touchstart;click'].flatMap(begin =>
        [false, true].map(hasWidth => ({ tag, begin, hasWidth })),
      ),
    );

    test.each(scenarios)('$tag begin=$begin width=$hasWidth', async ({ tag, begin, hasWidth }) => {
      const attrs = tag === 'animateTransform'
        ? 'attributeName="transform" type="translate" from="0 0" to="10 0"'
        : tag === 'animateMotion' ? 'path="M0,0 L10,0"' : 'attributeName="x" from="0" to="10"';
      const html = `<p>动画示例<svg viewBox="0 0 80 80"${hasWidth ? ' width="80"' : ''}><g><circle r="5"/><${tag} ${attrs} begin="${begin}" dur="1s"/></g></svg></p>`;
      const result = await runVerify(page!, html);
      expect(result.inValidInfo['animate-begin']?.items ?? []).toHaveLength(begin === 'touchstart' ? 1 : 0);
    }, 120000);
  });

  describe('text-align start/end conflict (#1.6)', () => {
    // start/end 只有与外层生效对齐冲突时才报：忽略→继承外层，支持→解析为左/右，
    // 两种渲染不同。解析结果与外层一致时（start 在 left 内 / end 在 right 内）无害。
    const wrap = (outer: string, inner: string) =>
      `<section style="text-align: ${outer};"><span style="text-align: ${inner};">看完了绚烂的灯光秀</span></section>`;
    const scenarios = [
      { name: 'conflict: start inside center', html: wrap('center', 'start'), count: 1 },
      { name: 'conflict: end inside center', html: wrap('center', 'end'), count: 1 },
      { name: 'conflict: end inside left', html: wrap('left', 'end'), count: 1 },
      { name: 'conflict: start inside right', html: wrap('right', 'start'), count: 1 },
      { name: 'harmless: start inside left', html: wrap('left', 'start'), count: 0 },
      { name: 'harmless: end inside right', html: wrap('right', 'end'), count: 0 },
      { name: 'harmless: start without outer alignment', html: '<span style="text-align: start;">纯 start</span>', count: 0 },
      { name: 'harmless: non-logical value (left inside center)', html: wrap('center', 'left'), count: 0 },
      {
        name: 'conflict: nearest explicit ancestor (center>start>start flags middle only)',
        html: '<section style="text-align: center;"><section style="text-align: start;"><span style="text-align: start;">嵌套</span></section></section>',
        count: 1,
      },
    ];

    test.each(scenarios)('$name', async ({ html, count }) => {
      const result = await runVerify(page!, html);
      expect(result.inValidInfo['text-align']?.items ?? []).toHaveLength(count);
      expect(Object.keys(result.inValidInfo)).toEqual(count ? ['text-align'] : []);
      expect(result.isValid).toBe(count === 0);
    }, 120000);
  });

  describe('negative margin occlusion (#1.9)', () => {
    // 遮挡阈值：任一方向计算后 ≤ -50px 才提示；小于 50px 的微调、SVG 内部元素、
    // data-ignore-margin 子树豁免均不提示。百分比无法静态换算，交给沙箱实测。
    // 真实案例形态：负 margin 区块与段落平级、内部是 SVG/图片等非块级内容
    // （getParaList 对含块级子元素的容器会递归下钻，margin 需落在段落根上）。
    const wrap = (marginStyle: string, extra = '') =>
      `<section><p><span leaf="">上文文字，可能被下方上移的区块遮挡</span></p></section>` +
      `<section${extra} style="${marginStyle}"><span leaf="">下文文字</span></section>`;
    const scenarios = [
      { name: 'flag: px margin-top -100px', html: wrap('margin-top: -100px;'), count: 1 },
      { name: 'flag: shorthand margin -46.67% 0 0 (real ad-occlusion case)', html: wrap('margin: -46.67% 0 0;max-width: 100%;'), count: 1 },
      { name: 'flag: boundary -50px counts as occlusion', html: wrap('margin-top: -50px;'), count: 1 },
      { name: 'flag: margin-left -60px via shorthand', html: wrap('margin: 0 0 0 -60px;'), count: 1 },
      { name: 'pass: small -8px fine-tuning', html: wrap('margin-top: -8px;'), count: 0 },
      { name: 'pass: -49px below threshold', html: wrap('margin-top: -49px;'), count: 0 },
      { name: 'pass: positive margins', html: wrap('margin: 10px 8px 8px;'), count: 0 },
      { name: 'pass: data-ignore-margin exempts subtree', html: wrap('margin-top: -150px;', ' data-ignore-margin'), count: 0 },
      {
        name: 'pass: negative margin inside svg has no layout effect',
        html: `<p>文本<svg viewBox="0 0 100 100"><g style="margin-top: -100px;"><circle r="5"/></g></svg></p>`,
        count: 0,
      },
    ];

    test.each(scenarios)('$name', async ({ html, count }) => {
      const result = await runVerify(page!, html);
      // 只断言 margin 规则本身：大负 margin 会连带压塌沙箱高度、同时触发
      // height-nodisplay（对这类破损布局是合理提示），keys 不做全等断言。
      expect(result.inValidInfo['margin']?.items ?? []).toHaveLength(count);
      if (count > 0) {
        expect(Object.keys(result.inValidInfo)).toContain('margin');
        expect(result.isValid).toBe(false);
      } else {
        expect(result.inValidInfo['margin']).toBeUndefined();
      }
    }, 120000);
  });

  // #45: srcless <img /> must not trigger the 5s hard wait in waitForImagesToLoad.
  test('srcless img does not hit the 5s image-wait timeout', async () => {
    const html = loadFixture('srcless-img-no-wait', 'goodcases');
    expect(html).toBeTruthy();
    const t0 = Date.now();
    const result = await runVerify(page!, html!);
    const elapsed = Date.now() - t0;
    expect(result.isValid).toBe(true);
    // 修复前实测 ~5.4s（等满超时）；修复后 ~0.5s。阈值取 3s（超时 5s 的一半），
    // 容忍 CI 波动的同时确保「死等超时」的回归必然被抓住。
    expect(elapsed).toBeLessThan(3000);
  }, 120000);

  test('editing a reused node updates gradient diagnostics on every verification (#53)', async () => {
    const counts = await page!.evaluate(async () => {
      const container = document.createElement('div');
      container.innerHTML = '<p style="color:#222">深色模式重复验证</p>';
      const target = container.firstElementChild as HTMLElement;
      const counts: number[] = [];
      for (const background of ['linear-gradient(90deg,#fff,#eee)', 'none', 'linear-gradient(90deg,#fff,#eee)', 'none']) {
        target.style.backgroundImage = background;
        const result = await (window as any).verifyArticleStructure(container);
        counts.push(result.inValidInfo['darkmode-no-gradient']?.items.length ?? 0);
      }
      return counts;
    });
    expect(counts).toEqual([1, 0, 1, 0]);
  }, 120000);

  // darkmode 容器违规归属（对齐结构类兜底）：渐变挂在「包着段落」的容器上
  // → 归第一个被包段（不再「未归属到段落」）；渐变挂在叶子段自己身上
  // → 直接归该段；条目带 id 且与 DOM 盖章一一对应（0.2.36 起统一输出）。
  test('darkmode violations on paragraph-wrapping containers are attributed and carry violationIds', async () => {
    const observed = await page!.evaluate(async () => {
      const container = document.createElement('div');
      // 容器 A：直接持有块级 <p> → 段落切分时被拆开，自己不占段号（包住段 0、1）
      // 叶子 B：只含 inline span → 自己就是一段（段 2）
      container.innerHTML =
        '<section style="background-image: linear-gradient(to right, rgb(219, 231, 251), rgb(255, 255, 255)); padding: 15px;">'
        + '<p>第一段</p><p>第二段</p></section>'
        + '<section style="background-image: linear-gradient(to right, rgb(219, 231, 251), rgb(255, 255, 255));"><span>只有内联文字</span></section>';
      const result = await (window as any).verifyArticleStructure(container);
      const items = result.inValidInfo['darkmode-no-gradient']?.items ?? [];
      return {
        paras: items.map((it: any) => it.paragraphIndex),
        allHaveIds: items.every((it: any) => Array.isArray(it.violationIds) && it.violationIds.length > 0),
        stamped: Array.from(container.querySelectorAll('[data-violation-id]'))
          .map((n: Element) => n.getAttribute('data-violation-id')),
        outputIds: items.flatMap((it: any) => it.violationIds ?? []),
      };
    });
    // 容器 A 包住段 0、1 → 归第一个被包段 0；叶子 B 自己是段 2 → 直接归属
    expect(observed.paras.sort((a: number, b: number) => a - b)).toEqual([0, 2]);
    expect(observed.allHaveIds).toBe(true);
    // 输出的 id 与 DOM 盖章一一对应（无重复、无遗漏）
    expect(new Set(observed.stamped).size).toBe(2);
    expect(observed.stamped.slice().sort()).toEqual(observed.outputIds.slice().sort());
  }, 120000);

  // 结构类问题（nodeLeaf 等）：每个违规节点盖 data-violation-id，同行全部 id 随条目输出，
  // 调用方按 id 取节点即可与引擎的归属一致（序列化再解析的 DOM 无法持有节点引用）。
  test('structure violations expose violationIds matching the stamped offending nodes', async () => {
    const observed = await page!.evaluate(async () => {
      const container = document.createElement('div');
      container.innerHTML = [
        '<p>甲</p>',
        '<section nodeleaf="" data-para-index="2"><section>bad</section></section>',
        '<p>乙</p>',
        '<section nodeleaf=""><section>bad outer</section><section nodeleaf=""><section>bad inner</section></section></section>',
      ].join('');
      const result = await (window as any).verifyArticleStructure(container);
      const items = result.inValidInfo.nodeLeaf?.items ?? [];
      return {
        items,
        stamped: Array.from(container.querySelectorAll('[data-violation-id]')).map(
          (n: Element) => n.getAttribute('data-violation-id'),
        ),
        nodeleafCount: container.querySelectorAll('[nodeleaf]').length,
        otherKeys: Object.keys(result.inValidInfo).filter((k: string) => k !== 'nodeLeaf'),
      };
    });

    expect(observed.nodeleafCount).toBe(3);
    // 带 data-para-index 的容器归第 3 段（引擎最优先读编辑器段落编号）；
    // 后两个容器不在段落列表内，但自己包着段落 → 归到各自包住的第一个段落（第 4、5 段）
    expect(observed.items.map((it: any) => it.paragraphIndex).sort((a: number, b: number) => a - b))
      .toEqual([2, 3, 4]);
    observed.items.forEach((it: any) => expect(it.violationIds).toHaveLength(1));

    const paraIdxItem = observed.items.find((it: any) => it.paragraphIndex === 2);
    expect(paraIdxItem.violationIds).toHaveLength(1);

    const allIds = observed.items.flatMap((it: any) => it.violationIds);
    expect(new Set(allIds).size).toBe(3);
    expect(observed.stamped.slice().sort()).toEqual(allIds.slice().sort());

    // 段落内的两个违规容器（外层 + 内层）：不论引擎把它们聚成几条，每个节点的 id 都唯一且全部输出
    const inParagraph = await page!.evaluate(async () => {
      const container = document.createElement('div');
      container.innerHTML = '<p style="line-height: 20px;">'
        + '<section nodeleaf=""><section>bad outer</section>'
        + '<section nodeleaf=""><section>bad inner</section></section></section></p>';
      const result = await (window as any).verifyArticleStructure(container);
      const items = result.inValidInfo.nodeLeaf?.items ?? [];
      return {
        ids: items.flatMap((it: any) => it.violationIds ?? []),
        stamped: Array.from(container.querySelectorAll('[data-violation-id]'))
          .map((n: Element) => n.getAttribute('data-violation-id')),
      };
    });
    expect(inParagraph.ids).toHaveLength(2);
    expect(new Set(inParagraph.ids).size).toBe(2);
    expect(inParagraph.stamped.slice().sort()).toEqual(inParagraph.ids.slice().sort());
  }, 120000);

  // 最外层容器（如带 nodeleaf 的卡片）包着多个段落：此前归不出段号（-1），现在归到它包住的第一个段落
  test('a violating wrapper that contains paragraphs is attributed to its first inner paragraph', async () => {
    const observed = await page!.evaluate(async () => {
      const container = document.createElement('div');
      container.innerHTML = '<p style="line-height: 20px;">甲</p>'
        + '<section nodeleaf="" style="border: 1px solid rgb(199, 199, 199); padding: 8px;">'
        + '<section style="line-height: 20px;"><p><span>乙</span></p></section>'
        + '<section style="line-height: 20px;"><p><span>丙</span></p></section>'
        + '</section>'
        + '<p style="line-height: 20px;">丁</p>';
      const result = await (window as any).verifyArticleStructure(container);
      const items = result.inValidInfo.nodeLeaf?.items ?? [];
      const wrapper = container.querySelector('section[nodeleaf]') as Element;
      return { items, wrapperId: wrapper.getAttribute('data-violation-id') };
    });

    expect(observed.items.length).toBeGreaterThanOrEqual(1);
    const wrapperItem = observed.items.find((it: any) => it.violationIds.includes(observed.wrapperId));
    expect(wrapperItem).toBeTruthy();
    // 归到容器包住的第一个段落（第 2 段，paragraphIndex=1），不再是 -1
    expect(wrapperItem.paragraphIndex).toBe(1);
  }, 120000);
});
