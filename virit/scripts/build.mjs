// Builds the game.
//   node scripts/build.mjs           -> www/ (Capacitor web assets: index.html, main.js, style.css, fonts/, assets/)
// Models and textures come from public/ (see scripts/fetch-assets.mjs) and are copied to www/assets/.
//   node scripts/build.mjs --single  -> dist/virit.html (one self-contained page, fonts inlined)
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, cpSync, existsSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const single = process.argv.includes('--single');
const nm = join(root, 'node_modules', '@fontsource');

// Exo 2 for text, Russo One for headings; Cyrillic and basic Latin subsets only.
const FONT_CSS = [
  ['russo-one', '400.css'],
  ['exo-2', '500.css'],
  ['exo-2', '700.css'],
  ['exo-2', '800.css'],
];

function fontFaces(inline) {
  const files = [];
  let css = '';
  for (const [pkg, file] of FONT_CSS) {
    const src = readFileSync(join(nm, pkg, file), 'utf8');
    for (const block of src.split('@font-face').slice(1)) {
      const m = block.match(/url\(\.\/files\/([^)]+?-(cyrillic|latin)-\d+-normal\.woff2)\)/);
      if (!m) continue;
      const fontFile = join(nm, pkg, 'files', m[1]);
      const family = block.match(/font-family:\s*'([^']+)'/)[1];
      const weight = block.match(/font-weight:\s*(\d+)/)[1];
      const range = block.match(/unicode-range:\s*([^;]+);/)[1];
      const url = inline ? `data:font/woff2;base64,${readFileSync(fontFile).toString('base64')}` : `fonts/${m[1]}`;
      css += `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url(${url}) format('woff2');unicode-range:${range}}\n`;
      files.push(fontFile);
    }
  }
  return { css, files };
}

const minifyCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{}:;,>])\s*/g, '$1').replace(/;}/g, '}').trim();

async function bundle() {
  const r = await build({
    entryPoints: [join(root, 'src', 'main.js')],
    bundle: true,
    format: 'esm',
    minify: true,
    target: ['es2020', 'safari14', 'chrome90'],
    write: false,
    legalComments: 'none',
    logLevel: 'warning',
  });
  return r.outputFiles[0].text;
}

const BODY = `<canvas id="game" aria-label="VIRIT battlefield"></canvas>
<div id="hud" class="hud" hidden></div>
<div id="ui"></div>`;

const js = await bundle();
const css = minifyCss(readFileSync(join(root, 'src', 'style.css'), 'utf8'));

if (single) {
  const fonts = fontFaces(true);
  const out = join(root, 'dist');
  mkdirSync(out, { recursive: true });
  // Artifact page: no doctype/head/body wrappers, everything inline.
  const html = `<title>VIRIT</title>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<style>${minifyCss(fonts.css)}${css}</style>
${BODY}
<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>
`;
  writeFileSync(join(out, 'virit.html'), html);
  console.log(`dist/virit.html  ${(html.length / 1024).toFixed(0)} KB`);
} else {
  const out = join(root, 'www');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'fonts'), { recursive: true });
  const fonts = fontFaces(false);
  for (const f of fonts.files) copyFileSync(f, join(out, 'fonts', basename(f)));
  if (existsSync(join(root, 'public'))) cpSync(join(root, 'public'), join(out, 'assets'), { recursive: true });
  // KTX2 transcoder (textures are Basis UASTC, see scripts/ktx.mjs)
  mkdirSync(join(out, 'assets', 'basis'), { recursive: true });
  for (const f of ['basis_transcoder.js', 'basis_transcoder.wasm']) copyFileSync(join(root, 'node_modules/three/examples/jsm/libs/basis', f), join(out, 'assets', 'basis', f));
  writeFileSync(join(out, 'main.js'), js);
  writeFileSync(join(out, 'style.css'), minifyCss(fonts.css) + css);
  writeFileSync(join(out, 'index.html'), `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#0b0a0e">
<meta name="color-scheme" content="dark">
<meta name="format-detection" content="telephone=no">
<title>VIRIT</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
${BODY}
<script type="module" src="main.js"></script>
</body>
</html>
`);
  console.log(`www/ built: main.js ${(js.length / 1024).toFixed(0)} KB, ${fonts.files.length} font files`);
}
