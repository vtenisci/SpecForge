import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, workspace } from '../runner/host.mjs';
import { init, outdatedAgents, runOptions, sessionArgs } from '../runner/setup.mjs';
import { installedTool, selectedTool, tools } from '../runner/tools.mjs';
import { outdated } from '../scripts/build.mjs';

const { copilot, claude } = tools;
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

test('generated agents and guides match their templates', () => {
  assert.deepEqual(outdated(), [], 'Run node scripts/build.mjs');
});

test('init creates a runner-ready worktree and leaves the original project alone', t => {
  const root = project(t);
  assert.throws(() => init(['--tool=claude'], () => {}), /at least one commit/);
  git('commit', '-q', '--allow-empty', '-m', 'base');
  for (const installed of [undefined, 'both']) {
    assert.throws(() => init([], () => {}, installed), /--tool=copilot or/);
  }
  assert.throws(() => init(['--tool=claude', '--path=../bad(1)'], () => {}), /without brackets/);
  assert.throws(() => init([], () => { throw new Error('old version'); }, 'copilot'), /old version/);
  assert.equal(existsSync(`${root}-build`), false);
  writeFileSync('draft.txt', 'uncommitted');
  const result = init(['--tool=claude'], () => {});
  assert.deepEqual(result, { path: `${root}-build`, branch: 'specforge-build', dirty: true, tool: claude });
  assert.equal(readFileSync('draft.txt', 'utf8'), 'uncommitted');
  assert.throws(() => init(['--tool=claude'], () => {}), /already exists/);
  assert.throws(() => workspace(), /specforge init/);
  process.chdir(result.path);
  assert.equal(selectedTool(workspace()), claude);
  assert.equal(existsSync('draft.txt'), false);
});

test('run needs confirmation for a new plan, and resume restores saved choices', () => {
  const plan = { sha256: 'a'.repeat(64) };
  assert.equal(runOptions('run', [], plan, null, copilot).approved, undefined);
  const state = { schema: 2, prd: { sha256: plan.sha256 }, scope: 'F01', commit: true };
  const resumed = runOptions('resume', ['--retry'], plan, state, copilot);
  assert.deepEqual([resumed.approved, resumed.scope, resumed.commit, resumed.retry],
    [plan.sha256, 'current-feature', true, true]);
  assert.equal(runOptions('run', [], plan, state, copilot).commit, false);
  const amended = { sha256: 'b'.repeat(64) };
  assert.equal(runOptions('resume', [], amended, state, copilot).approved, undefined);
  const legacy = runOptions('run', [plan.sha256, 'current-feature', '--calls=3'], amended, null, copilot);
  assert.deepEqual([legacy.approved, legacy.scope, legacy.calls], [plan.sha256, 'current-feature', 3]);
  assert.throws(() => runOptions('run', ['--retry'], plan, state, copilot), /Invalid option/);
  assert.equal(runOptions('run', ['--usd=2'], plan, null, claude).credits, 2);
  assert.throws(() => runOptions('run', ['--credits=2'], plan, null, claude), /--usd=/);
});

test('planning sessions carry the request and detect outdated agents that take precedence', t => {
  const root = temporary(t);
  mkdirSync('agents');
  for (const tool of [copilot, claude]) {
    assert.match(sessionArgs(tool, 'plan', ['Export', 'to CSV'], false).at(-1), /create a PRD.*Export to CSV$/);
    assert.match(sessionArgs(tool, 'plan', [], true).at(-1), /^Amend/);
    assert.ok(sessionArgs(tool, 'review', [], true).includes('spec-reviewer'));
    assert.deepEqual(outdatedAgents(tool, root), []);
    const old = join('agents', `spec-reviewer${tool.extension}`);
    writeFileSync(old, 'old');
    assert.deepEqual(outdatedAgents(tool, root), [join(root, old)]);
  }
});

test('Claude Code results expose the report and explain failures', () => {
  const report = { status: 'READY' };
  const result = (code, output) => ({ code, output: JSON.stringify(output), diagnostic: '' });
  assert.deepEqual(claude.parse(result(0, { is_error: false, structured_output: report })), report);
  assert.throws(() => claude.parse(result(1, { is_error: true, result: 'Not logged in' })), /Not logged in/);
  assert.throws(() => claude.parse({ code: 1, output: '', diagnostic: 'bad flag' }), /bad flag/);
});

test('unattended run refuses an unconfirmed plan', t => {
  project(t);
  git('commit', '-q', '--allow-empty', '-m', 'base');
  process.chdir(init(['--tool=claude'], () => {}).path);
  const contract = readFileSync(new URL('../docs/runner-plan.md', import.meta.url), 'utf8').match(/```specforge[\s\S]+?```/)[0];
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
  const env = { ...process.env, COPILOT_HOME: join(root, 'copilot'), CLAUDE_CONFIG_DIR: join(root, 'claude') };
  const target = join(root, 'forge home');
  const pwsh = (...args) => {
    const result = spawnSync('pwsh', ['-NoProfile', ...args], { encoding: 'utf8', env });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const install = (tool, edition) => pwsh('-File', fileURLToPath(new URL('../install.ps1', import.meta.url)),
    '-Tool', tool, '-Edition', edition, '-InstallRoot', target);
  const agents = join(env.COPILOT_HOME, 'agents');
  install('Copilot', 'Lite');
  assert.equal(readdirSync(agents).length, 4);
  assert.equal(existsSync(target), false);
  assert.equal(existsSync(env.CLAUDE_CONFIG_DIR), false);
  writeFileSync(join(agents, 'spec-reviewer.agent.md'), 'customized');
  install('Both', 'Full');
  assert.equal(readdirSync(join(env.CLAUDE_CONFIG_DIR, 'agents')).length, 4);
  assert.equal(installedTool(target), 'both');
  install('Claude', 'Full');
  assert.equal(installedTool(target), 'claude');
  const backup = readdirSync(agents).filter(name => name.endsWith('.bak'));
  assert.equal(backup.length, 1);
  assert.equal(readFileSync(join(agents, backup[0]), 'utf8'), 'customized');
  const command = join(target, 'bin', process.platform === 'win32' ? 'specforge.cmd' : 'specforge');
  assert.match(pwsh('-Command', `& '${command}' status`), /not started/);
  assert.deepEqual(outdatedAgents(copilot, env.COPILOT_HOME), []);
  assert.deepEqual(outdatedAgents(claude, env.CLAUDE_CONFIG_DIR), []);
});
