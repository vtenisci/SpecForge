import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { digest, requireThat } from './plan.mjs';

export function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

export function workspace() {
  requireThat(git('rev-parse', '--show-prefix').trim() === '' &&
    resolve(git('rev-parse', '--git-dir').trim()) !== resolve(git('rev-parse', '--git-common-dir').trim()),
  'Run from the root of a dedicated linked Git worktree. Create one with: specforge init');
  cleanIndex();
  requireThat(lstatSync('specs').isDirectory(), 'Expected a local specs directory');
  for (const path of ['specs/PRD.md', 'specs/PRD.lock.json', 'specs/progress.json']) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    requireThat(!stat || stat.isFile(), `Expected regular file: ${path}`);
  }
  return git('rev-parse', '--absolute-git-dir').trim();
}

export function cleanIndex() {
  requireThat(!git('diff', '--cached', '--name-only').trim(), 'Unexpected staged changes');
}

export function regularPath(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  requireThat(!stat || stat.isFile(), `Expected a regular file: ${path}`);
  for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) {
    const parent = lstatSync(dir, { throwIfNoEntry: false });
    requireThat(!parent || parent.isDirectory(), `Expected a directory, not a link: ${dir}`);
  }
}

export function snapshot() {
  const paths = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0');
  const files = Object.create(null);
  for (const path of paths) {
    if (!path || ['specs/progress.json', 'specs/PRD.md', 'specs/PRD.lock.json'].includes(path)) continue;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) continue;
    requireThat(stat.isFile() || stat.isSymbolicLink(), `Unsupported workspace entry: ${path}`);
    files[path] = `${stat.mode}:${digest(stat.isSymbolicLink() ? readlinkSync(path) : readFileSync(path))}`;
  }
  return files;
}

export function differences(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(path => before[path] !== after[path]);
}

export function execute(argv, timeout) {
  const result = spawnSync(argv[0], argv.slice(1), {
    timeout, encoding: 'utf8', shell: false, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4 * 1024 * 1024
  });
  if (result.error) throw result.error;
  requireThat(result.status !== null, `Interrupted process: ${argv[0]}`);
  return { code: result.status, output: result.stdout, diagnostic: result.stderr };
}
