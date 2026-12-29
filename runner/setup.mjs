import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { requireThat } from './plan.mjs';
import { checkHost, git } from './host.mjs';

export const forge = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');

export function init(args, check = checkHost) {
  let root;
  try {
    root = resolve(git('rev-parse', '--show-toplevel').trim());
    git('rev-parse', '--verify', 'HEAD');
  } catch {
    throw new Error('Start in a Git project with at least one commit');
  }
  const options = { branch: 'specforge-build', path: `${root}-build` };
  for (const arg of args) {
    const match = /^--(branch|path)=(.+)$/.exec(arg);
    requireThat(match, `Invalid option: ${arg}. Use --branch=<name> or --path=<folder>`);
    options[match[1]] = match[2];
  }
  const path = resolve(options.path);
  requireThat(!existsSync(path), `${path} already exists. Open it to continue, or choose another --path`);
  requireThat(!/[*?()[\]{}]/.test(path), `Choose a --path without brackets or wildcards: ${path}`);
  check();
  const dirty = Boolean(git('status', '--porcelain').trim());
  git('worktree', 'add', '-q', '-b', options.branch, path, 'HEAD');
  mkdirSync(join(path, 'specs'), { recursive: true });
  return { path, branch: options.branch, dirty };
}

export function outdatedAgents(home = process.env.COPILOT_HOME ?? join(homedir(), '.copilot')) {
  const source = join(forge, '.github', 'agents');
  const normalized = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  return ['.github', home].flatMap(base => readdirSync(source)
    .filter(name => name.startsWith('spec-') && name.endsWith('.agent.md'))
    .map(name => [join(source, name), resolve(base, 'agents', name)])
    .filter(([from, to]) => existsSync(to) && normalized(from) !== normalized(to))
    .map(([, to]) => to));
}

export function sessionArgs(command, words, amend) {
  const idea = words.join(' ').trim();
  const contract = `Use ${join(forge, 'README.md')} as the reference for the specforge block in section 9.`;
  const prompt = command === 'review'
    ? 'Review specs/PRD.md for automated execution with the local runner. Resolve objective issues, ' +
      'ask me about open decisions, then show me the final plan and exact commands before requesting my approval.'
    : `${amend ? 'Amend specs/PRD.md and keep it' : 'Analyze this project and create a PRD that is'} ` +
      `compatible with the local runner in automated mode. ${contract} ` +
      (idea ? `My request: ${idea}` : 'First ask me what I want to build or change.');
  return ['--add-dir', forge, '--agent', command === 'review' ? 'spec-reviewer' : 'spec-prd-writer', '-i', prompt];
}

export async function session(args) {
  const ignore = () => {};
  process.on('SIGINT', ignore);
  try {
    const code = await new Promise((done, fail) => {
      spawn('copilot', args, { stdio: 'inherit' }).on('error', fail).on('close', done);
    });
    requireThat(code === 0, `Copilot exited with code ${code}`);
  } finally {
    process.off('SIGINT', ignore);
  }
}

export function runOptions(command, args, plan, state) {
  const known = state?.schema === 2 && state.prd.sha256 === plan.sha256;
  const options = {
    approved: known ? plan.sha256 : undefined, scope: 'all-remaining',
    minutes: 60, calls: 12, credits: 5, commit: false, retry: false
  };
  if (known && command === 'resume') {
    options.commit = Boolean(state.commit);
    if (state.scope && state.scope !== 'all-remaining') options.scope = 'current-feature';
  }
  for (const arg of args) {
    const limit = /^--(minutes|calls|credits)=([1-9]\d{0,4})$/.exec(arg);
    const approved = /^(?:--approved=)?([a-f0-9]{64})$/.exec(arg);
    if (['current-feature', 'all-remaining'].includes(arg)) options.scope = arg;
    else if (arg === '--commit') options.commit = true;
    else if (arg === '--retry' && command === 'resume') options.retry = true;
    else if (approved) options.approved = approved[1];
    else {
      requireThat(limit && Number(limit[2]) <= 10000, `Invalid option: ${arg}`);
      options[limit[1]] = Number(limit[2]);
    }
  }
  return options;
}

export async function confirm(plan, options) {
  requireThat(process.stdin.isTTY && process.stdout.isTTY,
    `No terminal to confirm this plan. Review it with next, then pass --approved=<sha256>`);
  console.log(`Approved PRD ${plan.version} (${plan.sha256})\n\nThese commands will run with your permissions:`);
  for (const [name, check] of Object.entries(plan.checks)) {
    console.log(`  ${name}: ${JSON.stringify(check.argv)}`);
  }
  console.log(`\nScope: ${options.scope}. Limits: ${options.minutes} minutes, ${options.calls} worker calls, ` +
    `${options.credits} AI credits per call. Local commits: ${options.commit ? 'yes' : 'no'}.`);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await prompt.question('Start? [y/N] ')).trim());
  } finally {
    prompt.close();
  }
}
