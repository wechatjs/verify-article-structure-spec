// Build a CJS bundle for the '.' export — bundles mp-darkmode + all engine
// deps into a single file at ES2016 (no optional chaining). This lets webpack 4
// consume the package without parsing mp-darkmode's minified bundle separately.
import esbuild from 'esbuild';

esbuild.buildSync({
  entryPoints: ['engine/index.ts'],
  bundle: true,
  format: 'cjs',
  outfile: 'dist/verify-article-structure.lib.cjs',
  platform: 'browser',
  target: 'es2016',
  legalComments: 'none',
});

console.log('✅ dist/verify-article-structure.lib.cjs (CJS, ES2016) built');

// Node-side fix API (exports['./fix']): dual CJS + ESM so both require() and
// import consumers get named exports. jsdom is a runtime dep — keep it external.
for (const [format, outfile] of /** @type {const} */ ([['cjs', 'dist/fix.cjs'], ['esm', 'dist/fix.mjs']])) {
  esbuild.buildSync({
    entryPoints: ['src/fix-lib.ts'],
    bundle: true,
    format,
    outfile,
    platform: 'node',
    target: 'es2019',
    external: ['jsdom'],
    legalComments: 'none',
  });
  console.log(`✅ ${outfile} (${format}) built`);
}
