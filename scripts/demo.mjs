// Publish the fictional log independently of the OAuth review build.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const read = (name, format = 'utf8') => readFile('public/' + name, format);
const [template, style, logo, font, notice, bundle] = await Promise.all([
  read('index.html'), read('styles.css'), read('mark.svg', 'base64'),
  read('space-grotesk.woff2', 'base64'), read('OFL.txt'),
  build({
    stdin: {
      contents: "import { showSample } from './public/app.mjs'; showSample();",
      resolveDir: process.cwd(),
    },
    bundle: true, write: false, format: 'iife', target: 'es2022', charset: 'utf8',
  }),
]);
const script = bundle.outputFiles[0].text;
const css = style.replace('/space-grotesk.woff2', 'data:font/woff2;base64,' + font);
const html = template
  .replace(/ *<link rel="preload".*\n/, '')
  .replaceAll('/mark.svg', 'data:image/svg+xml;base64,' + logo)
  .replace('href="/"', 'href="#workspace"')
  .replace(/<link rel="stylesheet".*?>/, () => `<style>${css}</style>`)
  .replace(/ *<script type="module".*?<\/script>\n/, '')
  .replace(/  <dialog id="consent"[\s\S]*?<\/dialog>/, '')
  .replace('href="/privacy.html"', 'href="https://github.com/kkze/set-again/blob/main/public/privacy.html"')
  .replace('An independent tool for Hevy · No tracking scripts', 'Sample only · No connection to Hevy')
  .replace('</body>', () => `<!-- ${notice} -->\n<script>${script}</script>\n</body>`);

if (/\/api\/|\/oauth\/|\bfetch\s*\(|\bsrc="\/|href="\/|rel="stylesheet"|type="module"/.test(html)) {
  throw new Error('The offline demo must be self-contained and must not use the connected app.');
}
await mkdir('docs', { recursive: true });
await writeFile('docs/index.html', html);
await writeFile('docs/.nojekyll', '');
