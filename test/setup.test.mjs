import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, workspace } from '../runner/host.mjs';
import { init, outdatedAgents, runOptions, sessionArgs } from '../runner/setup.mjs';

const cli = fileURLToPath(new URL('../runner/cli.mjs', import.meta.url));

function temporary(t) {
  const cwd = process.cwd();
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'specforge-setup-')));
  t.after(() => {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  });
  process.chdir(root);
  return root;
}

function project(t) {
  const root = join(temporary(t), 'app');
  mkdirSync(root);
  process.chdir(root);
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'SpecForge Test');
  git('config', 'commit.gpgSign', 'false');
  return root;
}

test('init creates a runner-ready worktree and leaves the original project alone', t => {
  const root = project(t);
  assert.throws(() => init([], () => {}), /at least one commit/);
  git('commit', '-q', '--allow-empty', '-m', 'base');
  assert.throws(() => init(['--path=../bad(1)'], () => {}), /without brackets/);
  assert.throws(() => init([], () => { throw new Error('old copilot'); }), /old copilot/);
  assert.equal(existsSync(`${root}-build`), false);
  writeFileSync('draft.txt', 'uncommitted');
  const result = init([], () => {});
  assert.deepEqual(result, { path: `${root}-build`, branch: 'specforge-build', dirty: true });
  assert.equal(readFileSync('draft.txt', 'utf8'), 'uncommitted');
  assert.throws(() => init([], () => {}), /already exists/);
  assert.throws(() => workspace(), /specforge init/);
  process.chdir(result.path);
  assert.ok(workspace());
  assert.equal(existsSync('draft.txt'), false);
});

test('run needs confirmation for a new plan, and resume restores saved choices', () => {
  const plan = { sha256: 'a'.repeat(64) };
  assert.equal(runOptions('run', [], plan, null).approved, undefined);
  const state = { schema: 2, prd: { sha256: plan.sha256 }, scope: 'F01', commit: true };
  const resumed = runOptions('resume', ['--retry'], plan, state);
  assert.deepEqual([resumed.approved, resumed.scope, resumed.commit, resumed.retry],
    [plan.sha256, 'current-feature', true, true]);
  assert.equal(runOptions('run', [], plan, state).commit, false);
  const amended = { sha256: 'b'.repeat(64) };
  assert.equal(runOptions('resume', [], amended, state).approved, undefined);
  const legacy = runOptions('run', [plan.sha256, 'current-feature', '--calls=3'], amended, null);
  assert.deepEqual([legacy.approved, legacy.scope, legacy.calls], [plan.sha256, 'current-feature', 3]);
  assert.throws(() => runOptions('run', ['--retry'], plan, state), /Invalid option/);
});

test('planning sessions carry the request and detect outdated agents that take precedence', t => {
  const root = temporary(t);
  assert.match(sessionArgs('plan', ['Export', 'to CSV'], false).at(-1), /create a PRD.*Export to CSV$/);
  assert.match(sessionArgs('plan', [], true).at(-1), /^Amend/);
  assert.ok(sessionArgs('review', [], true).includes('spec-reviewer'));
  mkdirSync('agents');
  assert.deepEqual(outdatedAgents(root), []);
  writeFileSync(join('agents', 'spec-reviewer.agent.md'), 'old');
  assert.deepEqual(outdatedAgents(root), [join(root, 'agents', 'spec-reviewer.agent.md')]);
});

test('unattended run refuses an unconfirmed plan', t => {
  project(t);
  git('commit', '-q', '--allow-empty', '-m', 'base');
  process.chdir(init([], () => {}).path);
  const contract = readFileSync(new URL('../README.md', import.meta.url), 'utf8').match(/```specforge[\s\S]+?```/)[0];
  writeFileSync('specs/PRD.md',
    `---\nversion: 1.0\nstatus: finalized\n---\n### F01 Parser\nFR-F01-01 AC-F01-01\n#### F01-T01 Parse\n${contract}\n`);
  const { sha256 } = JSON.parse(spawnSync(process.execPath, [cli, 'validate'], { encoding: 'utf8' }).stdout);
  writeFileSync('specs/PRD.lock.json', JSON.stringify({
    sha256, version: '1.0', approved_by: 'user', approval_evidence: 'fixture'
  }));
  const result = spawnSync(process.execPath, [cli, 'run'], { encoding: 'utf8', input: 'y\n' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--approved=/);
  assert.equal(existsSync('specs/progress.json'), false);
});

test('installer sets up each edition and preserves modified agents', t => {
  const root = temporary(t);
  const env = { ...process.env, COPILOT_HOME: join(root, 'copilot') };
  const target = join(root, 'forge home');
  const pwsh = (...args) => {
    const result = spawnSync('pwsh', ['-NoProfile', ...args], { encoding: 'utf8', env });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const install = edition => pwsh('-File', fileURLToPath(new URL('../install.ps1', import.meta.url)),
    '-Edition', edition, '-InstallRoot', target);
  const agents = join(env.COPILOT_HOME, 'agents');
  install('Lite');
  assert.equal(readdirSync(agents).length, 4);
  assert.equal(existsSync(target), false);
  writeFileSync(join(agents, 'spec-reviewer.agent.md'), 'customized');
  install('Full');
  const backup = readdirSync(agents).filter(name => name.endsWith('.bak'));
  assert.equal(backup.length, 1);
  assert.equal(readFileSync(join(agents, backup[0]), 'utf8'), 'customized');
  const command = join(target, 'bin', process.platform === 'win32' ? 'specforge.cmd' : 'specforge');
  assert.match(pwsh('-Command', `& '${command}' status`), /not started/);
  assert.deepEqual(outdatedAgents(env.COPILOT_HOME), []);
});
