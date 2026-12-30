import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, loadPlan, next, reconcile } from '../runner/plan.mjs';
import { git, workspace } from '../runner/host.mjs';
import { tools } from '../runner/tools.mjs';
import { exclusive, readProgress, release, run } from '../runner/run.mjs';

function fixture(t) {
  const cwd = process.cwd();
  const root = mkdtempSync(join(tmpdir(), 'specforge-test-'));
  t.after(() => {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  });
  process.chdir(root);
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'SpecForge Test');
  git('config', 'commit.gpgSign', 'false');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  git('worktree', 'add', '-q', '--detach', 'target');
  process.chdir('target');
  mkdirSync('specs');
  const plan = {
    schema: 1, checks: { baseline: { argv: ['node', '-v'], expect: 'v' } },
    regression: ['baseline'], final: ['baseline'], features: []
  };
  for (const id of ['F00', 'F01']) {
    plan.checks[id] = { argv: ['node', `${id}.cjs`], expect: 'ok' };
    plan.features.push({
      id, depends: id === 'F00' ? [] : ['F00'], acceptance: [id],
      tasks: [{
        id: `${id}-T01`, depends: id === 'F00' ? [] : ['F00-T01'],
        requirements: [`FR-${id}-01`], criteria: [`AC-${id}-01`],
        paths: [`${id}.cjs`, `${id}.txt`], tests: [`${id}.cjs`],
        red: id, failure: 'wrong value', verify: [id]
      }]
    });
  }
  plan.features[0].tasks[0].bootstrap = { harness: 'F00.cjs', preflight: ['baseline'] };
  const options = { scope: 'all-remaining', minutes: 5, calls: 12, credits: 1, commit: false };
  function approve() {
    const body = plan.features.map(f =>
      `### ${f.id} feature\nFR-${f.id}-01 AC-${f.id}-01\n#### ${f.id}-T01 task`).join('\n');
    const source = `---\nversion: "1.0"\nstatus: finalized\n---\n${body}\n\`\`\`specforge\n${JSON.stringify(plan)}\n\`\`\`\n`;
    writeFileSync('specs/PRD.md', source);
    options.approved = digest(source);
    writeFileSync('specs/PRD.lock.json', JSON.stringify({
      sha256: options.approved, version: '1.0', approved_by: 'user', approval_evidence: 'fixture'
    }));
  }
  approve();
  return { options, plan, approve };
}

function edit(request) {
  const id = request.task.split('-')[0];
  writeFileSync(request.paths[0], request.phase === 'tests' ?
    `const fs=require('node:fs');if(!fs.existsSync('${id}.txt')||fs.readFileSync('${id}.txt','utf8')!=='pass'){console.log('wrong value');process.exit(1)}console.log('ok')`
    : 'pass');
  return { status: 'READY', summary: 'edited' };
}

test('rejects missing approval, forward edges and invalid paths before dispatch', t => {
  const { plan, approve } = fixture(t);
  writeFileSync('specs/PRD.lock.json', '{}');
  assert.throws(() => loadPlan(), /approval/);
  const task = plan.features[0].tasks[0];
  task.depends.push('F01-T01');
  approve();
  assert.throws(() => loadPlan(), /forward/);
  task.depends = [];
  task.paths.push('../outside');
  approve();
  assert.throws(() => loadPlan(), /unsafe/);
});

test('documented plan validates and next leaves the worktree untouched', t => {
  fixture(t);
  const reference = readFileSync(new URL('../docs/runner-plan.md', import.meta.url), 'utf8');
  const contract = reference.match(/```specforge[\s\S]+?```/)[0];
  const source = `---\nversion: 1.0\nstatus: finalized\n---\n### F01 Parser\nFR-F01-01 AC-F01-01\n#### F01-T01 Parse\n${contract}\n`;
  writeFileSync('specs/PRD.md', source);
  writeFileSync('specs/PRD.lock.json', JSON.stringify({
    sha256: digest(source), version: '1.0', approved_by: 'user', approval_evidence: 'fixture'
  }));
  const cli = fileURLToPath(new URL('../runner/cli.mjs', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [cli, 'next']));
  assert.equal(result.action, 'implement');
  assert.equal(result.id, 'F01-T01');
  assert.equal(readProgress(), null);
});

test('runs only the approved environment remedy and respects a PRD blocker', t => {
  const { plan, approve, options } = fixture(t);
  plan.checks.baseline = {
    argv: ['node', '-e', `if(!require('fs').existsSync('cache')){console.log('missing cache');process.exit(1)}console.log('ready')`],
    expect: 'ready', recover: { match: 'missing cache', remedy: 'restore' }
  };
  plan.checks.restore = {
    argv: ['node', '-e', `require('fs').writeFileSync('cache','test');console.log('restored')`],
    expect: 'restored'
  };
  writeFileSync(join(git('rev-parse', '--git-common-dir').trim(), 'info', 'exclude'), 'cache\n');
  approve();
  const result = run(options, () => ({ status: 'BLOCKED_PRD', summary: 'ambiguous scope' }));
  assert.equal(result.state, 'blocked');
  assert.match(result.reason, /BLOCKED_PRD/);
  assert.equal(result.retryable, false);
  assert.deepEqual(result.history.filter(h => h.event.check).map(h => h.event.check),
    ['baseline', 'restore', 'baseline']);
});

test('serializes writers and restricts worker tools to file operations', t => {
  fixture(t);
  const dir = workspace();
  exclusive(dir, () => assert.throws(() => exclusive(dir, () => {}), /locked/));
  const copilot = tools.copilot.workerArgs({ paths: ['a.txt'] }, 2);
  assert.ok(copilot.includes('--deny-tool=shell'));
  assert.ok(!copilot.includes('--allow-all-tools'));
  const claude = tools.claude.workerArgs({ paths: ['src/a.txt'] }, 2);
  assert.ok(claude.includes('--restricted'));
  assert.equal(claude[claude.indexOf('--tools') + 1], 'Read,Glob,Grep,Edit,Write');
  assert.deepEqual(claude.slice(claude.indexOf('--allowedTools') + 1, claude.indexOf('--disallowedTools')),
    ['Edit(/src/a.txt)']);
  for (const args of [copilot, claude]) assert.match(args.at(-1), /Do not claim tests passed/);
});

test('repairs a failed implementation, resumes at a feature boundary and commits only on opt-in', t => {
  const { options } = fixture(t);
  const initial = git('rev-parse', 'HEAD');
  const calls = [];
  const partial = run({ ...options, scope: 'current-feature' }, request => {
    calls.push(request.phase);
    const report = edit(request);
    if (calls.length === 2) writeFileSync('F00.txt', 'fail');
    if (calls.length === 3) assert.match(request.failure, /wrong value/);
    return report;
  });
  assert.equal(partial.state, 'idle', partial.reason);
  assert.deepEqual(calls, ['tests', 'implement', 'implement']);
  assert.equal(initial, git('rev-parse', 'HEAD'));
  const result = run({ ...options, commit: true }, edit);
  assert.equal(result.state, 'completed', result.reason);
  assert.equal(result.tasks['F00-T01'].attempts, 2);
  assert.equal(result.tasks['F01-T01'].attempts, 1);
  assert.equal(git('show', '--format=', '--name-only', 'HEAD').trim(), 'F01.cjs\nF01.txt');
  assert.equal(run(options, () => assert.fail()).state, 'completed');
});

test('stops repeated failure, never dispatches downstream or silently retries a block', t => {
  const { options } = fixture(t);
  let calls = 0;
  const result = run(options, request => {
    const report = edit(request);
    if (request.phase === 'implement') writeFileSync('F00.txt', String(++calls));
    return report;
  });
  assert.match(result.reason, /Repeated failure/);
  assert.equal(calls, 2);
  assert.equal(next(loadPlan(), readProgress()).action, 'blocked');
  assert.throws(() => run(options, edit), /Blocked/);
  assert.equal(readProgress().tasks['F01-T01'].attempts, 0);
});

test('pause preserves red evidence, conflicting edits stop resume', t => {
  const { options } = fixture(t);
  const pause = join(workspace(), 'specforge.pause');
  const result = run(options, request => {
    writeFileSync(pause, '');
    return edit(request);
  });
  assert.equal(result.state, 'paused', result.reason);
  rmSync(pause);
  writeFileSync('external', 'user edit');
  assert.throws(() => run(options, edit), /Workspace changed/);
  assert.equal(readFileSync('external', 'utf8'), 'user edit');
  rmSync('external');
  const resumed = run(options, request => {
    assert.notEqual(request.phase === 'tests' && request.task === 'F00-T01', true);
    return edit(request);
  });
  assert.equal(resumed.state, 'completed', resumed.reason);
});

test('amendments retire removed work and invalidate verified evidence', t => {
  const { plan, approve } = fixture(t);
  const previous = reconcile(loadPlan());
  for (const entry of Object.values(previous.tasks)) entry.status = 'done';
  plan.features.pop();
  approve();
  const amended = reconcile(loadPlan(), previous);
  assert.equal(amended.tasks['F01-T01'].status, 'obsolete');
  assert.equal(next(loadPlan(), amended).action, 'reverify');
});

test('a false readiness claim cannot skip the failing test or alter task scope', t => {
  const { options } = fixture(t);
  const result = run(options, request => {
    writeFileSync('unapproved.txt', 'unapproved');
    return edit(request);
  });
  assert.match(result.reason, /Unexpected edits/);
  assert.throws(() => release('F00-T01'), /unapproved/);
  rmSync('unapproved.txt');
  rmSync('F00.cjs');
  assert.equal(release('F00-T01').state, 'blocked');
  assert.equal(readProgress().active, undefined);
});

test('an authorized acceptance repair reruns the gate and final failure prevents completion', t => {
  const { plan, approve, options } = fixture(t);
  plan.features.pop();
  const feature = plan.features[0];
  feature.repair = 'F00-T01';
  feature.acceptance = ['accept'];
  plan.checks.accept = { argv: ['node', '-e', 'console.log("missing")'], expect: 'fixed' };
  plan.final = ['final'];
  plan.checks.final = { argv: ['node', '-v'], expect: 'never matches' };
  feature.tasks[0].paths.push('repair.txt');
  plan.checks.accept.argv[2] = `console.log(require('fs').existsSync('repair.txt')?'fixed':'missing')`;
  approve();
  const result = run(options, request => {
    if (!request.failure) return edit(request);
    writeFileSync('repair.txt', 'repair');
    return { status: 'READY', summary: 'repaired' };
  });
  assert.match(result.reason, /Final verification failed/);
  assert.equal(result.features.F00.status, 'done');
  assert.equal(result.tasks['F00-T01'].attempts, 2);
  assert.equal(result.history.filter(h => h.event.check === 'accept').length, 2);
});
