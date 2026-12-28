// Prototype benchmark for geometry-based occlusion detection (§1.9).
//
// Usage (from cli/): pnpm tsx scripts/occlusion-geometry-bench.ts [--verbose] [--with-b]
//
// Loads every local fixture under __tests__/fixtures/{badcases,goodcases}, plus
// synthetic cases mirroring the known template families, renders each in an
// offscreen sandbox at 3 screen widths, and reports geometry hits + timings.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_DIR = path.resolve(__dirname, '..');
const REPO_DIR = path.resolve(CLI_DIR, '..');
const FIXTURES_DIR = path.join(REPO_DIR, '__tests__/fixtures');
const VERBOSE = process.argv.includes('--verbose');
const WITH_B = process.argv.includes('--with-b');

const BROWSER_ENTRY = `
import { detectGeometryOcclusion } from './engine/occlusion-geometry.ts';

if (!document.getElementById('geo-base-style')) {
  const style = document.createElement('style');
  style.id = 'geo-base-style';
  style.textContent = \`
    .rich_media_content * {
      max-width: 100% !important;
      box-sizing: border-box !important;
      -webkit-box-sizing: border-box !important;
      word-wrap: break-word !important;
    }
  \`;
  document.head.appendChild(style);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

window.__geoRun = async (html, widths, waitMs = 1500, includeB = false) => {
  const sandbox = document.createElement('div');
  sandbox.id = 'test';
  sandbox.className = 'rich_media_content';
  Object.assign(sandbox.style, {
    position: 'fixed',
    left: '-9999px',
    top: '-9999px',
    visibility: 'hidden',
    pointerEvents: 'auto',
    zIndex: '-1',
    boxSizing: 'border-box',
    color: 'rgba(0, 0, 0, 0.9)',
    fontSize: '17px',
    overflow: 'hidden',
    textAlign: 'justify',
  });
  document.body.appendChild(sandbox);
  sandbox.innerHTML = html;

  try {
    const imgs = Array.from(sandbox.querySelectorAll('img')).filter(img => {
      const cls = String(img.className || '');
      if (cls.includes('ProseMirror-separator')) return false;
      const src = img.getAttribute('src') || '';
      if (!src) return false;
      if (img.complete) return false;
      return true;
    });
    if (imgs.length) {
      await Promise.race([
        Promise.all(imgs.map(img => new Promise(res => {
          img.addEventListener('load', res, { once: true });
          img.addEventListener('error', res, { once: true });
        }))),
        sleep(waitMs),
      ]);
    }
    // Remember original inline widths so percent-sized lazy images are re-measured per screen.
    sandbox.querySelectorAll('img').forEach(img => {
      if (String(img.className || '').includes('ProseMirror-separator')) return;
      img.dataset.geoInlineWidth = img.style.width || '';
    });

    const screens = [];
    const hits = [];
    let totalMs = 0;
    for (const w of widths) {
      sandbox.style.width = w + 'px';
      sandbox.getBoundingClientRect();
      // Fallback sizing for images that did not actually load (data-src lazy images).
      sandbox.querySelectorAll('img').forEach(img => {
        if (String(img.className || '').includes('ProseMirror-separator')) return;
        if (img.complete && img.naturalWidth > 0) return;
        const dataW = parseFloat(img.getAttribute('data-w'));
        const ratio = parseFloat(img.getAttribute('data-ratio'));
        const originalInline = (img.dataset.geoInlineWidth || '').trim();
        const htmlWidthAttr = parseFloat(img.getAttribute('width'));
        let width = null;
        if (originalInline) {
          if (originalInline.endsWith('%')) {
            const pct = parseFloat(originalInline) / 100;
            const pw = img.parentElement ? img.parentElement.clientWidth : sandbox.clientWidth;
            if (pw > 0 && pct > 0) width = pw * pct;
          } else {
            const n = parseFloat(originalInline);
            if (Number.isFinite(n) && n > 0) width = n;
          }
        }
        if ((!width || width <= 0 || Number.isNaN(width)) && Number.isFinite(dataW) && dataW > 0) width = dataW;
        if ((!width || width <= 0 || Number.isNaN(width)) && Number.isFinite(htmlWidthAttr) && htmlWidthAttr > 0) width = htmlWidthAttr;
        if (width && width > 0 && Number.isFinite(width)) {
          const pw = img.parentElement ? img.parentElement.clientWidth : sandbox.clientWidth;
          if (pw > 0 && width > pw) width = pw;
          img.style.setProperty('width', width + 'px', 'important');
          if (ratio && ratio > 0 && Number.isFinite(ratio)) img.style.setProperty('height', (width * ratio) + 'px', 'important');
        } else {
          img.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'%3E%3C/svg%3E";
        }
      });
      sandbox.getBoundingClientRect();
      const res = detectGeometryOcclusion(sandbox, w, { includeB });
      screens.push(res.stats);
      hits.push(...res.hits);
      totalMs += res.stats.msTotal;
    }
    return { screens, hits, totalMs: Math.round(totalMs * 10) / 10 };
  } finally {
    sandbox.remove();
  }
};
`;

function dataImg(w: number, h: number, color = '#cccccc'): string {
  return `<img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'%3E%3Crect width='${w}' height='${h}' fill='${encodeURIComponent(color)}'/%3E%3C/svg%3E" width="${w}" height="${h}" style="display:block;width:${w}px;height:${h}px;" />`;
}

const syntheticCases: Array<{ name: string; expect: string; expectWithB?: string; html: string }> = [
  {
    name: 'syn:往期列表 margin-bottom:-12px（12条链接）',
    expect: '0',
    html: [
      '<section><p style="margin:0 0 10px;"><span leaf="">上文正文段落，用来承接列表。</span></p></section>',
      ...Array.from({ length: 12 }, (_, i) =>
        `<section style="background:#fff;margin-bottom:-12px;padding:8px 0;"><p style="margin:0;line-height:22px;"><span leaf=""><a href="https://mp.weixin.qq.com/s/item${i}" style="color:#576b95;">第 ${i + 1} 篇往期文章标题——个体户确认式申报指引</a></span></p></section>`,
      ).join(''),
      '<section><p style="margin:10px 0 0;"><span leaf="">列表结束，下方正文。</span></p></section>',
    ].join(''),
  },
  {
    name: 'syn:无缝图 margin:-1px auto（两张链接图片）',
    expect: '0',
    html: [
      '<section><p style="margin:0 0 8px;"><span leaf="">上方正文。</span></p></section>',
      '<section style="margin:-1px auto !important;line-height:0;font-size:0;"><a href="https://example.com/a">' + dataImg(400, 120) + '</a></section>',
      '<section style="margin:-1px auto !important;line-height:0;font-size:0;"><a href="https://example.com/b">' + dataImg(400, 120) + '</a></section>',
      '<section><p style="margin:8px 0 0;"><span leaf="">下方正文。</span></p></section>',
    ].join(''),
  },
  {
    name: 'syn:视频卡片 + margin-top:-35px 半透明标题条链接',
    expect: '0',
    html: [
      '<section style="width:100%;">',
      '<mp-common-videosnap style="display:block;width:400px;height:225px;background:#1a2a4a;"></mp-common-videosnap>',
      '<section style="width:100%;padding:10px;margin-top:-35px;z-index:3;">',
      '<p style="margin:0;line-height:15px;"><span leaf=""><a href="https://example.com/news" style="display:block;background-color:rgba(0,0,0,0.45);color:#fff;font-size:13px;">多所高校发布紧急通知</a></span></p>',
      '</section></section>',
      '<section><p style="margin:10px 0 0;"><span leaf="">下方正文内容。</span></p></section>',
    ].join(''),
  },
  {
    name: 'syn:100x100 白色空块 margin-top:-97px 盖正文',
    expect: '0',
    html: [
      '<section style="display:flex;width:100%;flex-flow:column;">',
      '<section><p style="margin:0;"><span leaf="">' + '上方正文内容，用来检验空白块遮挡。'.repeat(8) + '</span></p></section>',
      '<section style="z-index:auto;"><section style="text-align:left;margin:-97px 0 -3px;transform:translate3d(-3px,0,0);">',
      '<section style="display:inline-block;width:100px;height:100px;vertical-align:top;overflow:hidden;background-color:#fff;" data-ignore-width="">',
      '<section style="text-align:justify;"><p style="white-space:normal;margin:0;padding:0;"><span leaf=""><br></span></p></section>',
      '</section></section></section></section>',
    ].join(''),
  },
  {
    name: 'syn:真阳性 可点击SVG上移盖正文',
    expect: '1',
    html: [
      '<section><p style="margin:0;line-height:24px;"><span leaf="">上方正文段落，将被下方上移的可点击 SVG 区块盖住中心。</span></p></section>',
      '<section style="margin:-60px 0 0;max-width:100%;">',
      '<svg viewBox="0 0 400 160" width="400" height="160" style="display:block;max-width:100%;height:auto;">',
      '<g><rect width="400" height="160" fill="#2266cc"></rect>',
      '<animateTransform attributeName="transform" type="translate" from="0 0" to="10 0" begin="click" dur="1s"></animateTransform></g></svg>',
      '</section>',
    ].join(''),
  },
  {
    name: 'syn:真阳性 链接图片上移盖正文',
    expect: '1',
    html: [
      '<section><p style="margin:0;line-height:24px;"><span leaf="">上方正文段落，将被下方上移的链接图片盖住。</span></p></section>',
      '<section style="margin:-60px 0 0;"><a href="https://example.com/promo" style="display:block;">' + dataImg(400, 80, '#cc4444') + '</a></section>',
    ].join(''),
  },
  {
    name: 'syn:B-静态块上移压住链接文字（B 方向，默认关闭）',
    expect: '0',
    expectWithB: '1',
    html: [
      '<section><p style="margin:0;line-height:24px;"><span leaf=""><a href="https://example.com/link" style="color:#576b95;">可点击链接文字，将被下方静态块盖住</a></span></p></section>',
      '<section style="margin:-40px 0 0;height:36px;background:#ffffff;"></section>',
    ].join(''),
  },
  {
    name: 'syn:B-pointer-events:none 装饰层上移盖链接文字（B 方向，默认关闭）',
    expect: '0',
    expectWithB: '1',
    html: [
      '<section><p style="margin:0;line-height:24px;"><span leaf=""><a href="https://example.com/link" style="color:#576b95;">可点击链接文字，将被下方穿透装饰层盖住</a></span></p></section>',
      '<section style="margin:-40px 0 0;height:36px;background:#ffffff;pointer-events:none;"></section>',
    ].join(''),
  },
  {
    name: 'syn:往期目录 margin-bottom:-13px 白底 section 包链接（4条）',
    expect: '0',
    html: [
      '<section><p style="margin:0 0 10px;"><span leaf="">上文正文段落。</span></p></section>',
      ...Array.from({ length: 4 }, (_, i) =>
        `<section style="margin-bottom:-13px;padding:8px 0;background-color:rgb(255,255,255);"><p style="margin:0;line-height:22px;"><span leaf=""><a href="https://mp.weixin.qq.com/s?mid=${i}">往期文章第 ${i + 1} 篇——个体户确认式申报指引</a></span></p></section>`,
      ).join(''),
      '<section><p style="margin:10px 0 0;"><span leaf="">列表结束，下方正文。</span></p></section>',
    ].join(''),
  },
  {
    name: 'syn:SVG 装饰 margin-top:-1px 内嵌往期链接',
    expect: '0',
    html: [
      '<section><p style="margin:0 0 8px;"><span leaf="">上文正文内容。</span></p></section>',
      '<section style="margin-top:-1px;line-height:0;"><svg viewBox="0 0 400 120" width="400" height="120" style="display:block;max-width:100%;height:auto;"><rect width="400" height="120" fill="#eef2ff"></rect><a href="https://mp.weixin.qq.com/s?mid=9"><rect x="20" y="20" width="360" height="40" fill="#ffffff"></rect><text x="30" y="46" font-size="16" fill="#333">往期文章：合集入口</text></a></svg></section>',
      '<section><p style="margin:8px 0 0;"><span leaf="">下方正文内容。</span></p></section>',
    ].join(''),
  },
  {
    name: 'syn:图片链接 + flex 半透明标题条（rgba 0.28，样本 28 结构）',
    expect: '0',
    html: [
      '<section style="display:flex;align-items:flex-end;">',
      '<section style="width:100%;"><a href="https://mp.weixin.qq.com/s?mid=28" style="display:block;">' + dataImg(585, 200, '#8899aa') + '</a></section>',
      '<section style="width:100%;margin-left:-100.1%;">',
      '<section style="background:rgba(49,49,49,0.28);color:#fff;padding:3px 10px;font-size:14px;line-height:1.75em;"><p style="margin:0;">' + '往期推荐标题文字'.repeat(12) + '</p></section>',
      '</section></section>',
    ].join(''),
  },
  {
    name: 'syn:B-图片链接 + flex 不透明标题条（#fff 盖住图片底部，B 方向默认关闭）',
    expect: '0',
    expectWithB: '3',
    html: [
      '<section style="display:flex;align-items:flex-end;">',
      '<section style="width:100%;"><a href="https://mp.weixin.qq.com/s?mid=28" style="display:block;">' + dataImg(585, 200, '#8899aa') + '</a></section>',
      '<section style="width:100%;margin-left:-100.1%;">',
      '<section style="background:#ffffff;color:#333;padding:3px 10px;font-size:14px;line-height:1.75em;"><p style="margin:0;">' + '往期推荐标题文字'.repeat(12) + '</p></section>',
      '</section></section>',
    ].join(''),
  },
];

function loadFixtures(): Array<{ group: string; name: string; html: string }> {
  const out: Array<{ group: string; name: string; html: string }> = [];
  for (const group of ['badcases', 'goodcases']) {
    const dir = path.join(FIXTURES_DIR, group);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.html')).sort()) {
      out.push({
        group,
        name: `${group}/${file}`,
        html: fs.readFileSync(path.join(dir, file), 'utf8'),
      });
    }
  }
  return out;
}

async function main() {
  const built = await esbuild.build({
    stdin: {
      contents: BROWSER_ENTRY,
      resolveDir: CLI_DIR,
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2016',
    legalComments: 'none',
    write: false,
  });
  const bundleCode = built.outputFiles[0].text;

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 677, height: 800 });
  await page.goto('about:blank');
  await page.evaluate(bundleCode);

  const widths = [585, 677, 375];
  const fixtures = loadFixtures();
  const extraFiles = process.argv
    .filter(a => a.startsWith('--file='))
    .map(a => a.slice('--file='.length));
  const imgWaitArg = process.argv.find(a => a.startsWith('--img-wait='));
  const extraWaitMs = imgWaitArg ? parseInt(imgWaitArg.split('=')[1], 10) || 1500 : 1500;
  const allCases = [
    ...fixtures.map(f => ({ name: f.name, expect: '?', html: f.html })),
    ...extraFiles.map(f => ({
      name: `extra/${path.basename(f)}`,
      expect: '?',
      html: fs.readFileSync(f, 'utf8'),
    })),
    ...syntheticCases.map(c => ({
      name: c.name,
      expect: WITH_B && c.expectWithB !== undefined ? c.expectWithB : c.expect,
      html: c.html,
    })),
  ];

  interface Row {
    name: string;
    expect: string;
    kb: number;
    anchors: number;
    roots: number;
    hitsRaw: number;
    hitsUnique: number;
    msTotal: number;
    msAnchors: number;
    msRoots: number;
    msMatchA: number;
    msMatchB: number;
    hitDesc: string[];
  }
  const rows: Row[] = [];

  for (const c of allCases) {
    try {
      const res: any = await page.evaluate(
        (html: string, ws: number[], waitMs: number, includeB: boolean) => (window as any).__geoRun(html, ws, waitMs, includeB),
        c.html,
        widths,
        c.name.startsWith('extra/') ? extraWaitMs : 1500,
        WITH_B,
      );
      const screens = res.screens as any[];
      const first = screens[0];
      const uniqueKeys = new Set<string>();
      const hitDesc: string[] = [];
      for (const h of res.hits) {
        const key = `${h.direction}|${h.occluderDesc}|${h.targetDesc}|${h.cause}`;
        if (uniqueKeys.has(key)) continue;
        uniqueKeys.add(key);
        hitDesc.push(`${h.direction} 遮挡物=${h.occluderDesc} 被遮=${h.targetDesc} 覆盖${h.covered}/${h.total}${h.centerCovered ? '(中心)' : ''} 屏${h.screenWidth} 成因=${h.cause || '-'}` + (VERBOSE ? ` | occ=${String(h.occluderHtml || '').slice(0, 160)} target=${String(h.targetHtml || '').slice(0, 100)}` : ''));
      }
      rows.push({
        name: c.name,
        expect: c.expect,
        kb: Math.round((Buffer.byteLength(c.html, 'utf8') / 1024) * 10) / 10,
        anchors: first ? first.textAnchors + first.mediaAnchors : 0,
        roots: first ? first.interactiveRoots : 0,
        hitsRaw: res.hits.length,
        hitsUnique: uniqueKeys.size,
        msTotal: res.totalMs,
        msAnchors: screens.reduce((n: number, s: any) => n + s.msAnchors, 0),
        msRoots: screens.reduce((n: number, s: any) => n + s.msRoots, 0),
        msMatchA: screens.reduce((n: number, s: any) => n + s.msMatchA, 0),
        msMatchB: screens.reduce((n: number, s: any) => n + s.msMatchB, 0),
        hitDesc,
      });
    } catch (err: any) {
      console.error(`[error] ${c.name}: ${err?.message || err}`);
    }
  }

  await browser.close();

  console.log('\n=== Geometry occlusion prototype (3 screens: 585 / 677 / 375) ===\n');
  console.log(WITH_B ? 'B direction: ON (--with-b)' : 'B direction: OFF (default, A only)');
  console.log(['case', 'KB', 'anchors', 'roots', 'hits', 'ms(3屏)', 'detail'].join('\t'));
  for (const r of rows) {
    const detail = VERBOSE || r.hitsUnique > 0 ? r.hitDesc.slice(0, VERBOSE ? 99 : 2).join(' || ') : '';
    console.log([`${r.name} [expect ${r.expect}]`, r.kb, r.anchors, r.roots, `${r.hitsUnique}(raw ${r.hitsRaw})`, r.msTotal, detail].join('\t'));
  }

  const fixtureRows = rows.filter(r => !r.name.startsWith('syn:') && !r.name.startsWith('extra/'));
  const synRows = rows.filter(r => r.name.startsWith('syn:'));
  const avg = (arr: number[]) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0);
  const sortedMs = fixtureRows.map(r => r.msTotal).sort((a, b) => a - b);
  const p95 = sortedMs.length ? sortedMs[Math.min(sortedMs.length - 1, Math.floor(sortedMs.length * 0.95))] : 0;

  console.log('\n--- Summary ---');
  console.log(`fixtures: ${fixtureRows.length}  |  with hits: ${fixtureRows.filter(r => r.hitsUnique > 0).length}  |  total unique hits: ${fixtureRows.reduce((n, r) => n + r.hitsUnique, 0)}`);
  console.log(`fixture timing ms(3屏): avg ${avg(fixtureRows.map(r => r.msTotal))}, p95 ${p95}, max ${Math.max(...sortedMs, 0)}`);
  console.log(`fixture step avg ms(3屏): anchors ${avg(fixtureRows.map(r => r.msAnchors))}, roots ${avg(fixtureRows.map(r => r.msRoots))}, matchA ${avg(fixtureRows.map(r => r.msMatchA))}, matchB ${avg(fixtureRows.map(r => r.msMatchB))}`);
  console.log('\n--- Synthetic ---');
  for (const r of synRows) {
    console.log(`${r.name} [expect ${r.expect}] -> hits=${r.hitsUnique}(raw ${r.hitsRaw}), ms=${r.msTotal}${r.hitDesc.length ? ' | ' + r.hitDesc.join(' || ') : ''}`);
  }
  const failed = synRows.filter(r => r.expect !== '?' && String(r.hitsUnique) !== r.expect);
  console.log(failed.length ? `\nSYNTHETIC MISMATCH: ${failed.map(r => r.name).join(', ')}` : '\nSynthetic expectations: ALL MATCH');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
