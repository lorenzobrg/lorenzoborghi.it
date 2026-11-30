// Git helpers shared by the build (last edit per page) and the CMS (commits, history).
import { execFileSync } from 'node:child_process';
import { ROOT } from './wiki.mjs';

export const git = (args, opts = {}) =>
  execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

const SEP = '\x1f';

/** Commits touching a path (newest first): [{ hash, name, email, date, subject }]. */
export function log(path, limit = 200) {
  let out = '';
  try {
    out = git(['log', `-n${limit}`, ...(path ? ['--follow'] : []), `--format=%H${SEP}%an${SEP}%ae${SEP}%aI${SEP}%s`, '--', ...(path ? [path] : [])]);
  } catch {
    return [];
  }
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [hash, name, email, date, subject] = l.split(SEP);
      return { hash, name, email, date, subject };
    });
}

export const lastEdit = (path) => log(path, 1)[0];
