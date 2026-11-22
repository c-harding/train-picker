import { defineConfig, type Plugin } from 'vite';

/**
 * The fleet page (/fleet/) is the same app as the main page (main.ts switches to it by
 * the path): the dev server answers /fleet with index.html, and the build writes a copy
 * of index.html to fleet/index.html.
 */
function fleetPage(): Plugin {
  return {
    name: 'fleet-page',
    enforce: 'post',
    configureServer(server) {
      server.middlewares.use((req: { url?: string }, _res: unknown, next: () => void) => {
        const m = req.url?.match(/^\/fleet\/?(\?.*)?$/);
        if (m) req.url = `/${m[1] ?? ''}`;
        next();
      });
    },
    generateBundle(_options, bundle) {
      const index = bundle['index.html'];
      if (index?.type === 'asset') this.emitFile({ type: 'asset', fileName: 'fleet/index.html', source: index.source });
    },
  };
}

/** Node's child_process.execFile (loaded untyped: the project has only the browser's types). */
type ExecFile = (file: string, args: string[], options: { cwd: string }, done: (error: unknown, stdout: string, stderr: string) => void) => void;

/** Type-checks the project (tsc --noEmit, incrementally), with its errors if it fails. */
async function typeCheck(root: string): Promise<{ ok: boolean; output: string }> {
  const { execFile } = (await import('node:child_process' as string)) as { execFile: ExecFile };
  const args = ['--noEmit', '-p', '.', '--incremental', '--tsBuildInfoFile', 'node_modules/.cache/hmr.tsbuildinfo', '--pretty'];
  return new Promise((resolve) => {
    execFile(`${root}/node_modules/.bin/tsc`, args, { cwd: root }, (error, stdout, stderr) => resolve({ ok: !error, output: `${stdout}${stderr}`.trim() }));
  });
}

/**
 * A hot update re-runs the whole app: main.ts accepts its own updates and tears down the
 * renderer, scene and listeners, so every module under src/ is swapped with it, not only
 * the edited one and its importers (which would leave the others holding the old state).
 *
 * A burst of file changes (several files saved at once) becomes one update, sent once the
 * changes stop: every module invalidated with the same timestamp, then main.ts updated.
 * One update per file would have the browser import a new main.ts while the next update
 * was already invalidating modules, so two versions could share a module, and the older
 * version's teardown would take the newer one's scene with it. That goes for a file
 * replaced (written elsewhere and renamed over it, as many tools save) as much as one
 * changed: Vite sees that as deleted and created, and must not send updates of its own.
 *
 * The update is only sent once the code type-checks (an incremental tsc, well under a second):
 * a half-finished edit, say an export renamed in one file before its importers, is held back,
 * its errors printed here, and the page keeps running the last good version.
 *
 * And the app's modules are always sent in full, never answered "not modified" from the browser's
 * cache: Firefox has been seen reusing a broken cached copy that way mid-update (it then reports
 * an export the module plainly has as missing).
 */
function hotReloadWholeApp(): Plugin {
  // (the locales too: left to Vite, a change there would re-run the app with only the modules
  // that import them fresh, beside others still waiting on a held-back update)
  const isAppModule = (file: string | null) => !!file && /\/src\/.*\.(ts|json)$/.test(file);
  let pending: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let root = '.';
  return {
    name: 'hot-reload-whole-app',
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.middlewares.use((req: { url?: string; headers: Record<string, unknown> }, _res: unknown, next: () => void) => {
        if (req.url?.startsWith('/src/')) delete req.headers['if-none-match'];
        next();
      });
    },
    hotUpdate({ file }) {
      if (this.environment.name !== 'client' || !isAppModule(file)) return;
      const env = this.environment;
      clearTimeout(pending);
      const gen = ++generation;
      pending = setTimeout(async () => {
        const check = await typeCheck(root);
        if (gen !== generation) return; // (changed again meanwhile: that change's own check decides)
        if (!check.ok) {
          console.log(`\x1b[33m[hot reload held back: the code doesn't type-check]\x1b[0m\n${check.output}`);
          return;
        }
        const graph = env.moduleGraph;
        // (not modules of deleted files, which nothing imports any more)
        const app = [...graph.idToModuleMap.values()].filter((m) => isAppModule(m.file) && (m.importers.size > 0 || m.isSelfAccepting));
        const main = app.find((m) => m.isSelfAccepting && m.file!.endsWith('/src/main.ts'));
        if (!main) return env.hot.send({ type: 'full-reload' });
        const timestamp = Date.now();
        const seen = new Set<(typeof app)[number]>();
        for (const m of app) graph.invalidateModule(m, seen, timestamp, true);
        env.hot.send({ type: 'update', updates: [{ type: 'js-update', path: main.url, acceptedPath: main.url, timestamp }] });
      }, 150);
      return [];
    },
  };
}

export default defineConfig({
  // three.js in a chunk of its own: ~620 kB minified, so the default 500 kB warning would always fire
  build: {
    chunkSizeWarningLimit: 700,
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] } } },
  },
  plugins: [fleetPage(), hotReloadWholeApp()],
});
