// Build / load the engine's browser single-file IIFE bundle.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BuildOptions } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Absolute path to cli/ (parent of src/). */
const CLI_DIR = path.resolve(__dirname, '..');

/**
 * cli's vendored engine entry (esbuild entry, self-contained source of truth).
 *
 * Dev (tsx): engine/index.ts (TS source). Published (compiled): engine/index.js
 * (tsc output in dist/engine/). Try .ts first, fall back to .js so the same
 * loader works for `tsx src/index.ts` and `node dist/src/cli.js`.
 */
function resolveEngineEntry(): string {
  const candidates = [
    path.join(CLI_DIR, 'engine', 'index.ts'),
    path.join(CLI_DIR, 'engine', 'index.js'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error(`engine entry not found: tried ${candidates.join(', ')}`);
}

/**
 * Bundle output path. Writes to cli/dist/ at the cli root for both layouts
 * (dev tsx and published dist/), so loadBrowserBundle always reads a stable path.
 */
const CLI_BUNDLE_PATH = path.join(CLI_DIR, 'dist', 'verify_article_structure.browser.js');

/** esbuild build params (same shape as scripts/build-browser.js). */
function buildBundleOptions(entry: string, outfile: string): BuildOptions {
  return {
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    globalName: '__verifyArticleStructureModule__',
    outfile,
    platform: 'browser',
    target: 'es2016',
    legalComments: 'none',
  };
}

/**
 * Load the browser bundle source string.
 *
 * Builds the bundle into cli/dist/verify_article_structure.browser.js via
 * esbuild and returns its source (for page.evaluate injection).
 */
export async function loadBrowserBundle(): Promise<string> {
  const esbuild = await import('esbuild');
  const entry = resolveEngineEntry();
  fs.mkdirSync(path.dirname(CLI_BUNDLE_PATH), { recursive: true });
  // vitest 并行 worker 会各自调用 loadBrowserBundle：直接 buildSync 写目标文件时，
  // 并发读者会读到写了一半的 bundle，page.evaluate 注入报
  // 「SyntaxError: Unexpected identifier 'window'」（main CI #19 实际踩中）。
  // 修复：写随机后缀临时文件后原子 rename——读者要么拿到完整旧文件、要么
  // 拿到完整新文件，永远拿不到半截。vitest 线程池共享 pid，不能用 pid 做后缀。
  const tmpPath = `${CLI_BUNDLE_PATH}.tmp-${randomUUID()}`;
  try {
    esbuild.buildSync(buildBundleOptions(entry, tmpPath) as Parameters<typeof esbuild.buildSync>[0]);
    fs.renameSync(tmpPath, CLI_BUNDLE_PATH);
  } finally {
    // rename 成功后 tmp 已不存在；构建中途抛错时清掉残留
    fs.rmSync(tmpPath, { force: true });
  }
  return fs.readFileSync(CLI_BUNDLE_PATH, 'utf8');
}
