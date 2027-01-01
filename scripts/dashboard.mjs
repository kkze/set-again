// Build a self-contained Worker for the dashboard editor, which has no ASSETS binding.
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

// Keep this list explicit. Unrelated local files must never enter a deployment.
const files = {
  'text/html; charset=utf-8': ['index.html', 'privacy.html'],
  'text/css; charset=utf-8': ['styles.css'],
  'text/javascript; charset=utf-8': ['main.mjs', 'app.mjs', 'compare.mjs', 'model.mjs', 'example.mjs'],
  'image/svg+xml': ['mark.svg'],
  'font/woff2': ['space-grotesk.woff2'],
  'text/plain; charset=utf-8': ['OFL.txt'],
};

const entries = [];
for (const [type, names] of Object.entries(files)) {
  for (const name of names) {
    const bytes = await readFile('public/' + name);
    const contents = type === 'font/woff2'
      ? `Uint8Array.from(atob("${bytes.toString('base64')}"), c => c.charCodeAt(0))`
      : JSON.stringify(bytes.toString('utf8'));
    entries.push(`["/${name}", new Blob([${contents}], { type: "${type}" })]`);
  }
}

await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import worker from './server/worker.mjs';
      const files = new Map([${entries.join(',')}]);
      const ASSETS = {
        fetch(request) {
          const file = files.get(new URL(request.url).pathname);
          if (!file) return new Response(null, { status: 404 });
          return new Response(request.method === 'HEAD' ? null : file, {
            headers: { 'Content-Type': file.type },
          });
        },
      };
      export default {
        fetch(request, env) {
          return worker.fetch(request, { ...env, ASSETS });
        },
      };
    `,
  },
  outfile: 'dist/dashboard.mjs',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  charset: 'ascii',
});
