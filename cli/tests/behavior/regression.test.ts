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

    test('multiple touchstart-only animations in one paragraph are all reported', async () => {
      const html = `<p>动画示例<svg viewBox="0 0 80 80">
        <animate attributeName="x" from="0" to="10" begin="touchstart" dur="1s"/>
        <animateTransform attributeName="transform" type="translate" from="0 0" to="10 0" begin="touchstart+0.05" dur="1s"/>
        <animate attributeName="opacity" from="0" to="1" begin="click" dur="1s"/>
        <animate attributeName="x" from="0" to="20" begin="touchstart" dur="1s"/>
      </svg></p>`;
      const result = await runVerify(page!, html);
      expect(result.inValidInfo['animate-begin']?.items ?? []).toHaveLength(3);
      const ids = (result.inValidInfo['animate-begin']?.items ?? []).flatMap((it: any) => it.violationIds ?? []);
      expect(new Set(ids).size).toBe(3);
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

  describe('geometry occlusion (#1.9)', () => {
    // 规则口径（几何版 §1.9）：
    // - A 方向（默认开启）：可点击/可交互元素（链接、带链接/小程序跳转的图片、可点击 SVG、mp-* 等）
    //   不得盖住其他内容（正文文字行中心或 ≥2/3 采样点被盖；图片/卡片/SVG 16 格心点被盖 ≥5 个）。
    //   负 margin 只作为成因提示，不再有 50px 门槛；transform / 绝对定位造成的遮挡同样命中。
    // - B 方向（静态内容盖住可点击内容）默认关闭，通过 includeOcclusionB=false 屏蔽。
    // - 可点击元素覆盖自己的内容、pointer-events:none / opacity:0、自动 SMIL 布局重排动画、
    //   data-ignore-margin 子树不参与判定。
    const IMG_SRC = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100'%3E%3Crect width='100' height='100' fill='%23ccc'/%3E%3C/svg%3E";
    const plainImg = (w = 100, h = 100) =>
      `<img src="${IMG_SRC}" width="${w}" height="${h}" style="display:block;width:${w}px;height:${h}px;" />`;
    const link = (text = '可点击链接') =>
      `<a href="https://example.com" style="color:#576b95;">${text}</a>`;
    const clickableSvg = (animation = '<animateTransform attributeName="transform" type="translate" from="0 0" to="10 0" begin="click" dur="1s"/>') =>
      `<svg viewBox="0 0 100 100" width="100" height="100" style="display:block;width:100px;height:100px;">` +
      `<g><rect width="100" height="100" fill="#ddd"></rect>${animation}</g></svg>`;
    const decorativeSvg = () =>
      `<svg viewBox="0 0 100 100" width="100" height="100" style="display:block;width:100px;height:100px;">` +
      `<g><rect width="100" height="100" fill="#ddd"></rect></g></svg>`;
    // Decorative animation block (editor pulse preset): click-to-hide visibility
    // <set> is not a click target, so the whole SVG stays non-interactive.
    const animatedBlockSvg = () =>
      `<svg viewBox="0 0 79 76" width="100" height="96" style="display:block;width:100px;height:96px;overflow:visible;">` +
      `<g><animateTransform attributeName="transform" type="translate" begin="0s" dur="2s" values="0 0; -7.9 -7.6; 0 0" repeatCount="indefinite"/>` +
      `<rect x="0" y="0" width="100%" height="100%" opacity="0" fill="transparent" style="pointer-events: visible;"><set attributeName="visibility" from="visible" to="hidden" begin="click"/></rect>` +
      `<foreignObject width="100%" height="100%"><span>动画内容</span></foreignObject></g></svg>`;
    // Editor-generated hidden image link (sample: 往期推荐 card): the <a> itself
    // has opacity 1, but its only painted content sits in an opacity:0 section.
    const hiddenImgLink = (opacity = '0') =>
      `<a title="https://mp.weixin.qq.com/s?mid=1" linktype="image" href="https://mp.weixin.qq.com/s?mid=1" target="_blank" rel="noopener noreferrer" style="box-sizing: border-box;">` +
      `<section style="text-align: center;margin: -150px 0% 8px;opacity: ${opacity};line-height: 0;box-sizing: border-box;">` +
      `<section style="max-width: 100%;vertical-align: middle;display: inline-block;line-height: 0;box-sizing: border-box;" nodeleaf="">` +
      `${plainImg(100, 42)}</section></section></a>`;
    const block = (inner: string, style: string) =>
      `<section style="${style}background-color:#FA5151;"><span leaf="">${inner}</span></section>`;
    // 上文内容 + 下方上移的静态遮挡区块（B 方向场景：静态块盖住可交互内容，默认不报）。
    const cover = (above: string, occluderInner: string, marginStyle = 'margin-top:-60px;height:60px;') =>
      `<section>${above}</section>` + block(occluderInner, marginStyle);
    const textAbove = (text = '上文正文文字') => `<p><span leaf="">${text}</span></p>`;
    const linkAbove = (text = '可点击链接') => `<p><span leaf="">${link(text)}</span></p>`;
    const imgAbove = () => `<p>${plainImg()}</p>`;
    const linkedImgAbove = () => `<p><a href="https://example.com" style="display:block;width:100px;height:100px;">${plainImg()}</a></p>`;
    const svgAbove = (svg = decorativeSvg()) => `<p>${svg}</p>`;
    // 上方长正文 + 下方带交互内容的区块上移（负 margin 或 transform）盖住正文。
    const interactiveOccluder = (inner: string, marginStyle = 'margin-top:-60px;', extraAttr = '') =>
      `<section>${textAbove('上方正文段落，用来检验交互元素上移后的遮挡。'.repeat(8))}</section>` +
      `<section ${extraAttr}style="${marginStyle}">${inner}</section>`;

    const scenarios = [
      // ---- 命中（A 方向）：可点击/可交互元素盖住其他内容 ----
      {
        name: 'flag: linked image pulled over plain text',
        html: interactiveOccluder(`<a href="https://example.com" style="display:block;width:120px;height:60px;">${plainImg(120, 60)}</a>`),
        count: 1,
      },
      {
        name: 'flag: clickable svg pulled over plain text',
        html: interactiveOccluder(clickableSvg()),
        count: 1,
      },
      {
        name: 'flag: linked text pulled over plain text',
        html: interactiveOccluder(`<span leaf="">${link('可点击链接文字，上移后会盖住上方正文内容。'.repeat(3))}</span>`),
        count: 1,
      },
      {
        name: 'flag: mini-program text link pulled over plain text',
        html: interactiveOccluder(
          `<a class="weapp_text_link js_weapp_entry" data-miniprogram-type="text" data-miniprogram-appid="wx1234567890abcdef" data-miniprogram-path="pages/index/index" style="display:block;height:60px;color:#576b95;">小程序链接</a>`,
        ),
        count: 1,
      },
      {
        name: 'flag: image with mini-program jump pulled over plain text',
        html: interactiveOccluder(
          `<img src="${IMG_SRC}" width="120" height="60" data-miniprogram-type="image" data-miniprogram-appid="wx1234567890abcdef" data-miniprogram-path="pages/index/index" style="display:block;width:120px;height:60px;" />`,
        ),
        count: 1,
      },
      {
        name: 'flag: clickable svg with touchstart/click animation pulled over plain text',
        html: interactiveOccluder(clickableSvg('<animate attributeName="x" from="0" to="10" begin="touchstart;click" dur="1s"/>')),
        count: 1,
      },
      {
        name: 'flag: clickable svg moved over text by transform (no negative margin)',
        html: interactiveOccluder(clickableSvg(), 'transform:translateY(-60px);'),
        count: 1,
      },
      {
        name: 'flag: faintly visible (opacity:0.1) linked image pulled over plain text',
        html: interactiveOccluder(hiddenImgLink('0.1')),
        count: 1,
      },
      {
        name: 'flag: absolute positioned link overlays sibling text',
        html: `<section style="position:relative;">` +
          `<p><span leaf="">${'正文段落文字，用来检验绝对定位链接覆盖。'.repeat(16)}</span></p>` +
          `<a href="https://example.com" style="position:absolute;left:0;top:0;width:100%;height:100%;display:block;color:#576b95;">覆盖链接</a>` +
          `</section>`,
        count: 1,
      },

      // ---- 放行：纯静态内容之间的重叠 ----
      { name: 'pass: static block covers plain text', html: cover(textAbove(), '装饰区块'), count: 0 },
      { name: 'pass: static block covers plain image', html: cover(imgAbove(), '装饰区块'), count: 0 },
      { name: 'pass: static block covers non-interactive svg', html: cover(svgAbove(decorativeSvg()), '装饰区块'), count: 0 },
      {
        name: 'pass: animated block svg with click-to-hide visibility set is not clickable',
        html: interactiveOccluder(animatedBlockSvg()),
        count: 0,
      },
      {
        name: 'pass: opacity:0 hidden image link (nested opacity) pulled over text',
        html: interactiveOccluder(hiddenImgLink('0')),
        count: 0,
      },
      {
        name: 'pass: near-zero opacity (0.03) hidden image link pulled over text',
        html: interactiveOccluder(hiddenImgLink('0.03')),
        count: 0,
      },
      { name: 'pass: small -8px fine-tuning', html: cover(textAbove(), '装饰区块', 'margin-top:-8px;height:20px;'), count: 0 },
      { name: 'pass: positive margins', html: cover(textAbove(), '装饰区块', 'margin: 10px 8px 8px;'), count: 0 },

      // ---- 放行（B 方向默认关闭）：静态区块盖住可点击/可交互内容 ----
      { name: 'pass (B off): static block covers a clickable link', html: cover(linkAbove(), '遮挡装饰块'), count: 0 },
      { name: 'pass (B off): static block covers a linked image', html: cover(linkedImgAbove(), '遮挡装饰块'), count: 0 },
      {
        name: 'pass (B off): static block covers a mini-program text link without href',
        html: cover('<p><a class="weapp_text_link js_weapp_entry" data-miniprogram-type="text" data-miniprogram-appid="wx1234567890abcdef" data-miniprogram-path="pages/index/index" style="color:#576b95;">小程序链接</a></p>', '遮挡装饰块'),
        count: 0,
      },
      {
        name: 'pass (B off): static block covers an image with mini-program jump',
        html: cover(`<p><img src="${IMG_SRC}" width="100" height="100" data-miniprogram-type="image" data-miniprogram-appid="wx1234567890abcdef" data-miniprogram-path="pages/index/index" style="display:block;width:100px;height:100px;" /></p>`, '遮挡装饰块'),
        count: 0,
      },
      { name: 'pass (B off): static block covers a clickable svg', html: cover(svgAbove(clickableSvg()), '遮挡装饰块'), count: 0 },
      {
        name: 'pass (B off): static block covers a svg with touchstart/click animation',
        html: cover(svgAbove(clickableSvg('<animate attributeName="x" from="0" to="10" begin="touchstart;click" dur="1s"/>')), '遮挡装饰块'),
        count: 0,
      },
      {
        name: 'pass (B off): -50px static block covering a link (old 50px gate removed)',
        html: cover(linkAbove(), '遮挡装饰块', 'margin-top:-50px;height:60px;'),
        count: 0,
      },
      {
        name: 'pass (B off): shorthand percentage static block covering a clickable svg (real ad-svg form)',
        html: cover(svgAbove(clickableSvg()), '遮挡装饰块', 'margin:-46.67% 0 0;height:320px;'),
        count: 0,
      },
      {
        name: 'pass (B off): semi-transparent caption over image link (sample 28 structure)',
        html: `<section style="display:flex;align-items:flex-end;">` +
          `<section style="width:100%;"><a href="https://mp.weixin.qq.com/s?mid=28" style="display:block;">${plainImg(400, 200)}</a></section>` +
          `<section style="width:100%;margin-left:-100.1%;">` +
          `<section style="background:rgba(49,49,49,0.28);color:#fff;padding:3px 10px;font-size:14px;line-height:1.75em;"><p style="margin:0;">${'往期推荐标题文字'.repeat(12)}</p></section>` +
          `</section></section>`,
        count: 0,
      },

      // ---- 放行：同一家 / 不可点击 / 豁免 ----
      {
        name: 'pass: clickable link covering its own image and text',
        html: `<p><a href="https://example.com" style="display:block;width:120px;">${plainImg(120, 60)}链接图片说明文字</a></p>`,
        count: 0,
      },
      {
        name: 'pass: archive list links with margin-bottom:-12px',
        html: [
          '<section><p style="margin:0 0 10px;"><span leaf="">上文正文段落。</span></p></section>',
          ...Array.from({ length: 6 }, (_, i) =>
            `<section style="margin-bottom:-12px;padding:8px 0;"><p style="margin:0;line-height:22px;"><span leaf=""><a href="https://mp.weixin.qq.com/s/item${i}" style="color:#576b95;">第 ${i + 1} 篇往期文章标题——个体户确认式申报指引</a></span></p></section>`,
          ),
          '<section><p style="margin:10px 0 0;"><span leaf="">列表结束，下方正文。</span></p></section>',
        ].join(''),
        count: 0,
      },
      {
        name: 'pass: seamless linked images with margin:-1px',
        html: [
          '<section><p style="margin:0 0 8px;"><span leaf="">上方正文。</span></p></section>',
          `<section style="margin:-1px auto;line-height:0;font-size:0;"><a href="https://example.com/a">${plainImg(400, 120)}</a></section>`,
          `<section style="margin:-1px auto;line-height:0;font-size:0;"><a href="https://example.com/b">${plainImg(400, 120)}</a></section>`,
          '<section><p style="margin:8px 0 0;"><span leaf="">下方正文。</span></p></section>',
        ].join(''),
        count: 0,
      },
      {
        name: 'pass: pointer-events:none wrapper makes svg not clickable',
        html: interactiveOccluder(clickableSvg(), 'margin-top:-60px;pointer-events:none;'),
        count: 0,
      },
      {
        name: 'pass: data-ignore-margin exempts interactive occluder subtree',
        html: interactiveOccluder(clickableSvg(), 'margin-top:-60px;', 'data-ignore-margin '),
        count: 0,
      },
      {
        name: 'pass: negative margin inside svg has no layout effect',
        html: `<p>文本<svg viewBox="0 0 100 100"><g style="margin-top: -100px;"><circle r="5"/></g></svg></p>`,
        count: 0,
      },
    ];

    test.each(scenarios)('$name', async ({ html, count }) => {
      const result = await runVerify(page!, html);
      // 只断言 margin 规则本身：布局类规则可能连带触发其他问题，keys 不做全等断言。
      expect(result.inValidInfo['margin']?.items ?? []).toHaveLength(count);
      if (count > 0) {
        expect(Object.keys(result.inValidInfo)).toContain('margin');
        expect(result.isValid).toBe(false);
      } else {
        expect(result.inValidInfo['margin']).toBeUndefined();
      }
    }, 120000);

    test('B direction is behind includeOcclusionB=false by default', async () => {
      const counts = await page!.evaluate(async () => {
        const html = '<section><p><span>可点击链接文字</span></p></section>'
          + '<p><span><a href="https://example.com" style="color:#576b95;">被下方静态块盖住的链接文字</a></span></p>'
          + '<section style="margin-top:-40px;height:36px;background:#ffffff;"></section>';
        const run = async (includeOcclusionB: boolean) => {
          const container = document.createElement('div');
          container.innerHTML = html;
          const result = await (window as any).verifyArticleStructure(container, {
            layoutDetectOptions: { includeOcclusionB },
          });
          return result.inValidInfo['margin']?.items?.length ?? 0;
        };
        return { off: await run(false), on: await run(true) };
      });
      expect(counts.off).toBe(0);
      expect(counts.on).toBe(1);
    }, 120000);

    test('occlusion hit stamps an occlusion-format id on the occluder (fixer entry gate)', async () => {
      const out = await page!.evaluate(async () => {
        const html = '<section>'
          + '<p><span leaf="">' + '上方正文段落，用来检验交互元素上移后的遮挡。'.repeat(8) + '</span></p>'
          + '<section style="margin-top:-60px;">'
          + '<a href="https://example.com" style="display:block;height:60px;color:#576b95;">被上移的链接文字</a>'
          + '</section></section>';
        const container = document.createElement('div');
        container.innerHTML = html;
        const result = await (window as any).verifyArticleStructure(container);
        const item = result.inValidInfo['margin']?.items?.[0];
        const link = container.querySelector('a');
        return { ids: item?.violationIds || [], attr: link?.getAttribute('data-violation-id') || null, rules: item?.rules || '' };
      });
      expect(out.ids).toHaveLength(1);
      expect(out.ids[0]).toMatch(/^violation--?\d+-o\d+-\d+$/);
      expect(out.attr).toBe(out.ids[0]);
      expect(out.rules).toContain('margin-top:-60px');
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
