// CLI entry for rule fixes: parse args -> read HTML -> jsdom fix pipeline
// -> output fixed HTML (stdout / --out), report counts to stderr. HELP text
// and error messages stay Chinese. Fixed HTML always goes to stdout so it can
// be redirected.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runFix } from './fix-runner.js';

const HELP = `文章规则修复 CLI（jsdom 解析 → 按规则修复 → 序列化输出）

用法:
  pnpm fix <file.html> [options]

位置参数:
  file                HTML 文件路径（必填）

已实现修复:
  pre                 非代码用途的 <pre> 转为 <p>（规范 1.8：pre 导致窄屏不换行）
                      保留属性与内容，仅剔除 white-space 声明；含 <code>、
                      可横向滚动或已设 pre-wrap 的代码块保持原样
  width               固定宽度/外边距溢出改为自适应（规范 1.4：固定宽度导致
                      居中不一致/宽度差异/溢出）：
                      - 图片：追加 display:block + 左右 auto margin（必要时补
                        max-width:100%；内联超大 px max-width 改为 100% 并保留
                        !important）；小图标（<375px）/卡片布局内图片保持原样
                      - 表格：固定 px 宽度改为 100%；行内单元格固定 px 宽度
                        按行总和换算成百分比（缺失列按已知列均值补齐）
                      - 普通容器：>=375px 的固定 px 宽度改为 100%（图标/圆点/
                        色条等小宽度保持原样）
                      - 外边距：左右正 margin 之和超过 375px 时，从最大侧开始
                        归零，保留 auto 居中与纵向间距
  margin              元素重叠遮挡按检测命中修复（规范 1.9）。
                      仅处理检测实际命中的遮挡节点（带 data-violation-id
                      遮挡标记），沿成因链找到首层负 margin 成因，只把负侧
                      归零，保留其他侧正常 margin 与 auto；transform/定位等
                      无负 margin 成因的命中不自动改写；未命中的负 margin
                      无论幅度多大都不动
  caret-color         透明 caret-color 内联声明移除（规范 1.2），回退默认可见光标
  animate-begin       SVG 动画 begin 含 touchstart 且无 click 时追加 ; click
                      （规范 1.7：PC 端可用鼠标触发）
  height              height:0/0px 且含文字改为 height:auto（规范 1.5.1）；
                      SVG 内部 / data-mode=svg / 无文字容器保持原样

选项:
  --out=<path>        修复后 HTML 写入指定文件（默认写 stdout）
  -h, --help          显示帮助

退出码:
  0  修复成功（不区分是否有违规，总是输出修复结果）
  2  执行异常（读取来源失败 / jsdom 解析失败等）
`;

interface ParsedArgs {
  file?: string;
  out?: string;
  help: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const args: ParsedArgs = { help: false };
  const positional: string[] = [];
  for (const a of argv) {
    if (a === '-h' || a === '--help') {
      args.help = true;
    } else if (a.startsWith('--out=')) {
      args.out = a.slice('--out='.length);
    } else if (a.startsWith('--')) {
      throw new Error(`未知选项：${a}`);
    } else {
      positional.push(a);
    }
  }
  args.file = positional[0];
  return args;
}

async function readHtml(args: ParsedArgs): Promise<string> {
  if (!args.file) {
    throw new Error('未指定 HTML 来源：需提供文件路径');
  }
  // npm scripts run `cd .../cli && tsx ...`, so process.cwd() is cli/ and a
  // relative path would resolve against cli/ and miss the file. npm/pnpm inject
  // the invoking directory as INIT_CWD; resolve against it so a relative path
  // from the repo root still works. Absolute paths are unaffected.
  const baseDir = process.env.INIT_CWD ?? process.cwd();
  const filePath = path.resolve(baseDir, args.file);
  if (!fs.existsSync(filePath)) {
    throw new Error(`文件不存在：${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

/** Print per-rule fix counts to stderr (stdout stays pure HTML). */
function printReports(reports: {
  pre: { fixedCount: number; skippedCount: number };
  width: { fixedCount: number; skippedCount: number };
  margin: { fixedCount: number; skippedCount: number };
  'caret-color': { fixedCount: number; skippedCount: number };
  'animate-begin': { fixedCount: number; skippedCount: number };
  height: { fixedCount: number; skippedCount: number };
}): void {
  const { fixedCount: preFixed, skippedCount: preSkipped } = reports.pre;
  process.stderr.write(`pre: ${preFixed} 处已修复，${preSkipped} 处保持原样（空文本/代码块/可滚动/已换行）\n`);
  const { fixedCount: wFixed, skippedCount: wSkipped } = reports.width;
  process.stderr.write(`width: ${wFixed} 处已修复，${wSkipped} 处保持原样（小图标/已豁免/特殊布局/已居中）\n`);
  const { fixedCount: mFixed, skippedCount: mSkipped } = reports.margin;
  process.stderr.write(`margin: ${mFixed} 处已修复，${mSkipped} 处保持原样（transform/定位成因/已豁免/SVG 内部）\n`);
  const { fixedCount: cFixed, skippedCount: cSkipped } = reports['caret-color'];
  process.stderr.write(`caret-color: ${cFixed} 处已修复，${cSkipped} 处保持原样\n`);
  const { fixedCount: aFixed, skippedCount: aSkipped } = reports['animate-begin'];
  process.stderr.write(`animate-begin: ${aFixed} 处已修复，${aSkipped} 处保持原样\n`);
  const { fixedCount: hFixed, skippedCount: hSkipped } = reports.height;
  process.stderr.write(`height: ${hFixed} 处已修复，${hSkipped} 处保持原样\n`);
}

async function main(args: string[]) {
  const parsed = parseArgs(args);
  if (parsed.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }

  let html: string;
  try {
    html = await readHtml(parsed);
  } catch (e) {
    process.stderr.write(`✗ 读取来源失败：${(e as Error).message}\n`);
    process.exit(2);
  }

  try {
    const { html: fixedHtml, reports } = runFix(html);
    printReports(reports);
    writeOutput(parsed, fixedHtml);
    process.exit(0);
  } catch (e) {
    process.stderr.write(`✗ 修复执行失败：${(e as Error).message}\n`);
    process.exit(2);
  }
}

/** Write fixed HTML to --out file (resolved against INIT_CWD) or stdout. */
function writeOutput(args: ParsedArgs, fixedHtml: string): void {
  if (args.out) {
    const baseDir = process.env.INIT_CWD ?? process.cwd();
    const outPath = path.resolve(baseDir, args.out);
    fs.writeFileSync(outPath, fixedHtml, 'utf8');
  } else {
    process.stdout.write(fixedHtml);
  }
}

/**
 * Programmatic fix entry: parse the given args and run the fix pipeline.
 * Exported so the bin dispatcher (cli.ts) and tests can call it. Internally
 * calls process.exit on completion (0 success / 2 error).
 */
export async function runFixCommand(args: string[]): Promise<void> {
  await main(args);
}

// Run directly via `tsx src/fix.ts ...` (tests / `pnpm fix`), but stay inert
// when imported by the dispatcher (cli.ts). The ESM direct-execute guard
// compares the current module URL against the entry script path.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => {
    process.stderr.write(`✗ 未捕获异常：${(e as Error)?.stack || e}\n`);
    process.exit(2);
  });
}
