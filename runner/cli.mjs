import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPlan, next, reconcile, requireThat } from './plan.mjs';
import { workspace } from './host.mjs';
import { exclusive, readProgress, release, run } from './run.mjs';

function main([command, ...args]) {
  if (command === 'release') return release(args[0]);
  if (command === 'validate' || command === 'next') {
    const plan = loadPlan(command === 'validate');
    const step = command === 'next' ? next(plan, reconcile(plan, readProgress())) : {};
    return { version: plan.version, sha256: plan.sha256, checks: plan.checks, ...step };
  }
  if (command === 'status') {
    const state = readProgress();
    if (!state) return { state: 'not started' };
    const { state: status, reason, features, tasks, remaining, dispatches, credits } = state;
    return { state: status, reason, features, tasks, remaining, dispatches, credits };
  }
  if (command === 'pause') {
    writeFileSync(join(workspace(), 'specforge.pause'), 'pause');
    return { requested: 'pause' };
  }
  requireThat(['run', 'resume'].includes(command),
    'Usage: node runner/cli.mjs validate|next|status|pause|run|resume|release');
  const [approved, scope, ...flags] = args;
  requireThat(/^[a-f0-9]{64}$/.test(approved) && ['current-feature', 'all-remaining'].includes(scope),
    'Specify SHA256 and current-feature or all-remaining');
  const options = { approved, scope, minutes: 60, calls: 12, credits: 5, commit: false, retry: false };
  for (const flag of flags) {
    if (flag === '--commit') options.commit = true;
    else if (flag === '--retry' && command === 'resume') options.retry = true;
    else {
      const match = /^--(minutes|calls|credits)=([1-9]\d{0,4})$/.exec(flag);
      requireThat(match && Number(match[2]) <= 10000, `Invalid option: ${flag}`);
      options[match[1]] = Number(match[2]);
    }
  }
  if (command === 'resume') {
    const dir = workspace();
    exclusive(dir, () => {
      const path = join(dir, 'specforge.pause');
      if (existsSync(path)) unlinkSync(path);
    });
  }
  const result = run(options);
  if (result.state === 'blocked') process.exitCode = 2;
  return { state: result.state, reason: result.reason, next: next(loadPlan(), result) };
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
