import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { requireThat } from './plan.mjs';
import { git } from './host.mjs';
import { choiceFile, forge, installedTool, tools } from './tools.mjs';

export function init(args, check = tool => tool.check(), installed = installedTool()) {
  let root;
  try {
    root = resolve(git('rev-parse', '--show-toplevel').trim());
    git('rev-parse', '--verify', 'HEAD');
  } catch {
    throw new Error('Start in a Git project with at least one commit');
  }
  const options = { branch: 'specforge-build', path: `${root}-build`, tool: installed };
  for (const arg of args) {
    const match = /^--(branch|path|tool)=(.+)$/.exec(arg);
    requireThat(match, `Invalid option: ${arg}. Use --tool=copilot|claude, --branch=<name> or --path=<folder>`);
    options[match[1]] = match[2];
  }
  requireThat(Object.hasOwn(tools, options.tool ?? ''),
    'Choose which tool to use: specforge init --tool=copilot or specforge init --tool=claude');
  const tool = tools[options.tool];
  const path = resolve(options.path);
  requireThat(!existsSync(path), `${path} already exists. Open it to continue, or choose another --path`);
  requireThat(!/[*?()[\]{}]/.test(path), `Choose a --path without brackets or wildcards: ${path}`);
  check(tool);
  const dirty = Boolean(git('status', '--porcelain').trim());
  git('worktree', 'add', '-q', '-b', options.branch, path, 'HEAD');
  mkdirSync(join(path, 'specs'), { recursive: true });
  writeFileSync(choiceFile(git('-C', path, 'rev-parse', '--absolute-git-dir').trim()), tool.id);
  return { path, branch: options.branch, dirty, tool };
}

export function outdatedAgents(tool, home = tool.home()) {
  const source = join(forge, tool.agents);
  const normalized = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  return [tool.agents, join(home, 'agents')].flatMap(folder => readdirSync(source)
    .filter(name => name.startsWith('spec-'))
    .map(name => [join(source, name), resolve(folder, name)])
    .filter(([from, to]) => existsSync(to) && normalized(from) !== normalized(to))
    .map(([, to]) => to));
}

export function sessionArgs(tool, command, words, amend) {
  const idea = words.join(' ').trim();
  const contract = `Use ${join(forge, 'docs', 'runner-plan.md')} as the reference for the specforge block in section 9.`;
  const prompt = command === 'review'
    ? 'Review specs/PRD.md for automated execution with the local runner. Resolve objective issues, ' +
      'ask me about open decisions, then show me the final plan and exact commands before requesting my approval.'
    : `${amend ? 'Amend specs/PRD.md and keep it' : 'Analyze this project and create a PRD that is'} ` +
      `compatible with the local runner in automated mode. ${contract} ` +
      (idea ? `My request: ${idea}` : 'First ask me what I want to build or change.');
  return tool.sessionArgs(command === 'review' ? 'spec-reviewer' : 'spec-prd-writer', prompt);
}

export async function session(tool, args) {
  const ignore = () => {};
  process.on('SIGINT', ignore);
  try {
    const code = await new Promise((done, fail) => {
      spawn(tool.command, args, { stdio: 'inherit' })
        .on('error', error => fail(new Error(`Cannot start ${tool.name}: ${error.message}`))).on('close', done);
    });
    requireThat(code === 0, `${tool.name} exited with code ${code}`);
  } finally {
    process.off('SIGINT', ignore);
  }
}

export function runOptions(command, args, plan, state, tool) {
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
    const limit = /^--(minutes|calls|credits|usd)=([1-9]\d{0,4})$/.exec(arg);
    const approved = /^(?:--approved=)?([a-f0-9]{64})$/.exec(arg);
    if (['current-feature', 'all-remaining'].includes(arg)) options.scope = arg;
    else if (arg === '--commit') options.commit = true;
    else if (arg === '--retry' && command === 'resume') options.retry = true;
    else if (approved) options.approved = approved[1];
    else {
      requireThat(limit && Number(limit[2]) <= 10000, `Invalid option: ${arg}`);
      const perCall = !['minutes', 'calls'].includes(limit[1]);
      requireThat(!perCall || limit[1] === tool.limit, `Use --${tool.limit}=<number> to limit each ${tool.name} call`);
      options[perCall ? 'credits' : limit[1]] = Number(limit[2]);
    }
  }
  return options;
}

export async function confirm(plan, options, tool) {
  requireThat(process.stdin.isTTY && process.stdout.isTTY,
    `No terminal to confirm this plan. Review it with next, then pass --approved=<sha256>`);
  console.log(`Approved PRD ${plan.version} (${plan.sha256})\n\nThese commands will run with your permissions:`);
  for (const [name, check] of Object.entries(plan.checks)) {
    console.log(`  ${name}: ${JSON.stringify(check.argv)}`);
  }
  console.log(`\nTool: ${tool.name}. Scope: ${options.scope}. Limits: ${options.minutes} minutes, ${options.calls} worker calls, ` +
    `${options.credits} ${tool.unit} per call. Local commits: ${options.commit ? 'yes' : 'no'}.`);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await prompt.question('Start? [y/N] ')).trim());
  } finally {
    prompt.close();
  }
}
