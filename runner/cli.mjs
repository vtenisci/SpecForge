import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPlan, next, reconcile, requireThat } from './plan.mjs';
import { workspace } from './host.mjs';
import { exclusive, readProgress, release, run } from './run.mjs';
import { confirm, init, outdatedAgents, runOptions, session, sessionArgs } from './setup.mjs';

const usage = `Usage: specforge <command>

  init [--branch=<name>] [--path=<folder>]   Create a separate working folder for this project
  plan ["what you want to build"]            Draft or amend the PRD with Copilot, then validate it
  review                                     Review and approve the PRD with Copilot
  run [current-feature|all-remaining]        Implement the approved plan
      [--minutes=60] [--calls=12] [--credits=5] [--commit] [--approved=<sha256>]
  status                                     Show progress
  pause                                      Stop before the next worker starts
  resume [--retry]                           Continue with the saved scope and commit choice
  validate                                   Check a draft plan without running it
  next                                       Show the next action and approved commands
  release <task ID>                          Release an interrupted task before amending the plan`;

function inspect(command) {
  const plan = loadPlan(command === 'validate');
  const step = command === 'next' ? next(plan, reconcile(plan, readProgress())) : {};
  return { version: plan.version, sha256: plan.sha256, checks: plan.checks, ...step };
}

async function converse(command, words) {
  workspace();
  const amend = existsSync('specs/PRD.md');
  if (command === 'review') loadPlan(true);
  for (const path of outdatedAgents()) {
    console.error(`Warning: ${path} differs from this SpecForge version and takes precedence. Update it with install.ps1.`);
  }
  await session(sessionArgs(command, words, amend));
  if (command === 'plan') {
    loadPlan(true);
    return 'The draft is valid. Next: specforge review';
  }
  loadPlan();
  return 'The plan is approved. Next: specforge run';
}

async function start(command, args) {
  const dir = workspace();
  const plan = loadPlan();
  const options = runOptions(command, args, plan, readProgress());
  if (!options.approved) {
    if (!await confirm(plan, options)) return 'Not started.';
    options.approved = plan.sha256;
  }
  if (command === 'resume') {
    exclusive(dir, () => {
      const path = join(dir, 'specforge.pause');
      if (existsSync(path)) unlinkSync(path);
    });
  }
  const result = run(options);
  if (result.state === 'blocked') process.exitCode = 2;
  return { state: result.state, reason: result.reason, next: next(loadPlan(), result) };
}

async function main([command, ...args]) {
  if (!command || ['help', '--help', '-h'].includes(command)) return usage;
  if (command === 'init') {
    const { path, branch, dirty } = init(args);
    return `${dirty ? 'Note: uncommitted changes in the original folder were not copied.\n' : ''}` +
      `Created ${path} on branch ${branch}.\n\nNext:\n  cd "${path}"\n` +
      '  (install your application dependencies, if any)\n  specforge plan';
  }
  if (command === 'plan' || command === 'review') return converse(command, args);
  if (command === 'run' || command === 'resume') return start(command, args);
  if (command === 'release') return release(args[0]);
  if (command === 'validate' || command === 'next') return inspect(command);
  if (command === 'status') {
    const state = readProgress();
    if (!state) return { state: 'not started' };
    const { state: status, reason, retryable, features, tasks, remaining, dispatches, credits } = state;
    return { state: status, reason, retryable: status === 'blocked' ? retryable : undefined,
      features, tasks, remaining, dispatches, credits };
  }
  requireThat(command === 'pause', `Unknown command: ${command}\n\n${usage}`);
  writeFileSync(join(workspace(), 'specforge.pause'), 'pause');
  return { requested: 'pause' };
}

try {
  const result = await main(process.argv.slice(2));
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
