// Builds the site into a new release folder and switches www/current to it atomically.
// Every change goes through here, one at a time.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from '../lib/wiki.mjs';
import { git } from '../lib/git.mjs';

const WWW = path.join(ROOT, 'www');
const RELEASES = path.join(WWW, 'releases');
const CURRENT = path.join(WWW, 'current');
const KEEP = 3;

let queue = Promise.resolve();
/** Run fn exclusively (edits, uploads and builds never overlap). */
export const exclusive = (fn) => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};

function runBuild(outDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'node_modules/astro/bin/astro.mjs'), 'build', '--silent'], {
      cwd: ROOT,
      env: { ...process.env, OUT_DIR: outDir, ASTRO_TELEMETRY_DISABLED: '1' },
    });
    let log = '';
    child.stdout.on('data', (d) => (log += d));
    child.stderr.on('data', (d) => (log += d));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(log) : reject(Object.assign(new Error('Build failed'), { log: log.slice(-4000) }))));
  });
}

/** Build into a fresh release; on success point www/current at it. */
export async function buildAndSwitch() {
  fs.mkdirSync(RELEASES, { recursive: true });
  const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + process.pid + '-' + Math.random().toString(36).slice(2, 6);
  const out = path.join(RELEASES, id);
  try {
    const log = await runBuild(out);
    if (!fs.existsSync(path.join(out, 'index.html')))
      throw Object.assign(new Error('Build produced no home page'), { log: log.slice(-4000) });
  } catch (e) {
    fs.rmSync(out, { recursive: true, force: true });
    throw e;
  }
  const tmp = path.join(WWW, `current.${id}`);
  fs.symlinkSync(path.join('releases', id), tmp);
  fs.renameSync(tmp, CURRENT);
  // Prune old releases, never the live one.
  const live = fs.readlinkSync(CURRENT);
  fs.readdirSync(RELEASES)
    .sort()
    .reverse()
    .filter((d) => path.join('releases', d) !== live)
    .slice(KEEP - 1)
    .forEach((d) => fs.rmSync(path.join(RELEASES, d), { recursive: true, force: true }));
  return id;
}

/**
 * Apply a change to the working tree, rebuild, and commit only if the build works.
 * apply() returns the repo-relative paths it touched; undo() restores them on failure.
 */
export function publish({ apply, undo, author, message }) {
  return exclusive(async () => {
    const paths = await apply();
    try {
      await buildAndSwitch();
    } catch (e) {
      await undo();
      throw e;
    }
    git(['add', '--', ...paths]);
    const staged = git(['diff', '--cached', '--name-only']).trim();
    if (staged) {
      git(['commit', '-q', `--author=${author.name} <${author.email}>`, '-m', message], {
        env: { ...process.env, GIT_COMMITTER_NAME: 'Borghipedia', GIT_COMMITTER_EMAIL: 'info@lorenzoborghi.it' },
      });
    }
  });
}

export const hasRelease = () => fs.existsSync(CURRENT);
export const releaseDir = () => CURRENT;
