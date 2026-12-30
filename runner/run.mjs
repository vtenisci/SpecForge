import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { digest, loadPlan, next, reconcile, requireThat } from './plan.mjs';
import { cleanIndex, differences, execute, git, regularPath, snapshot, workspace } from './host.mjs';
import { runWorker, selectedTool } from './tools.mjs';

export const progress = 'specs/progress.json';
export const readProgress = () => existsSync(progress) ? JSON.parse(readFileSync(progress, 'utf8')) : null;
const head = () => git('rev-parse', 'HEAD').trim();
const redact = line => line.replace(/(token|password|secret|authorization)\s*[:=].*/ig, '$1=[redacted]').slice(-600);
const lockHash = () => digest(readFileSync('specs/PRD.lock.json'));

export function exclusive(dir, operation) {
  const lock = new DatabaseSync(join(dir, 'specforge.sqlite'));
  try {
    lock.exec('BEGIN EXCLUSIVE');
    return operation();
  } finally {
    lock.close();
  }
}

function persist(dir, state, saved) {
  requireThat((existsSync(progress) ? readFileSync(progress, 'utf8') : null) === saved,
    'Progress modified outside the runner');
  const temp = `${progress}.${randomUUID()}`;
  const data = JSON.stringify(state, null, 2) + '\n';
  writeFileSync(temp, data, { flag: 'wx', flush: true });
  if (saved) writeFileSync(join(dir, 'specforge.previous.json'), saved, { flush: true });
  renameSync(temp, progress);
  return data;
}

export function release(id) {
  const dir = workspace();
  return exclusive(dir, () => {
    const saved = readFileSync(progress, 'utf8');
    const state = JSON.parse(saved);
    requireThat(state.schema === 2 && id && state.active?.id === id &&
      state.head === head(), 'Expected the in-flight task and original HEAD');
    const changes = differences(state.active.base, snapshot());
    requireThat(!changes.length, `Preserve then restore the pre-task files first: ${changes.join(', ')}`);
    state.tree = state.active.base;
    state.tasks[id].status = 'blocked';
    delete state.active;
    state.state = 'blocked';
    state.retryable = false;
    state.reason = `Released ${id} for PRD amendment; renewed approval required`;
    state.history.push({ at: new Date().toISOString(), event: state.reason });
    persist(dir, state, saved);
    return { state: state.state, reason: state.reason };
  });
}

export function run(options, worker) {
  const dir = workspace();
  return exclusive(dir, () => {
    const plan = loadPlan();
    requireThat(plan.sha256 === options.approved, 'Specify the approved PRD digest from next');
    const previous = readProgress();
    const state = reconcile(plan, previous);
    const lock = lockHash();
    const pause = join(dir, 'specforge.pause');
    requireThat(!existsSync(pause), 'Pause requested. Use resume after the current runner exits.');
    if (!state.tree) {
      requireThat(!git('status', '--porcelain', '--untracked-files=all', '--', '.',
        ':(exclude)specs/PRD.md', ':(exclude)specs/PRD.lock.json').trim(),
      'Start with a clean worktree except for the PRD and lock');
      state.tree = snapshot();
      state.head = head();
    }
    const tasks = plan.features.flatMap(f => f.tasks);
    const first = plan.features.find(f => state.features[f.id].status !== 'done');
    const scope = options.scope === 'current-feature' ? first?.id : options.scope;
    requireThat(scope === 'all-remaining' || scope === first?.id, 'Start at the first unfinished feature');
    if (state.state === 'blocked') {
      requireThat(options.retry && state.retryable, `Blocked: ${state.reason}`);
      if (state.active) state.tasks[state.active.id].status = 'in_progress';
    }
    if (state.active?.phase === 'committing' && head() !== state.head) {
      requireThat(git('rev-parse', 'HEAD^').trim() === state.head &&
        git('log', '-1', '--format=%B').includes(state.active.attempt) &&
        !differences(state.tree, snapshot()).length, 'Unexpected commit; reconcile manually');
      state.head = head();
      state.active.phase = 'committed';
    }
    requireThat(state.head === head() && !differences(state.tree, snapshot()).length,
      'Workspace changed since checkpoint. Inspect and restore the recorded tree before resuming.');
    if (state.state === 'completed') return state;
    if (state.active) requireThat(state.commit === options.commit, 'Cannot change commit policy mid-task');
    if (!worker) {
      const tool = selectedTool(dir);
      tool.check();
      tool.signedIn();
      worker = (request, limit, timeout) => runWorker(tool, request, limit, timeout);
    }
    state.scope = scope;
    state.commit = options.commit;
    state.run ??= randomUUID();
    state.remaining ??= options.minutes * 60000;
    if (state.deadline) state.remaining = Math.min(state.remaining, state.deadline - Date.now());
    state.dispatches ??= options.calls;
    state.credits ??= options.credits;
    state.state = 'running';
    delete state.reason;
    let last = Date.now();
    let saved = existsSync(progress) ? readFileSync(progress, 'utf8') : null;
    function save(event) {
      const now = Date.now();
      state.remaining -= now - last;
      last = now;
      if (state.state === 'running') state.deadline = now + state.remaining;
      else delete state.deadline;
      state.history.push({ at: new Date(now).toISOString(), run: state.run,
        task: state.active?.id, attempt: state.active?.attempt, event });
      saved = persist(dir, state, saved);
    }
    function guard(paths = []) {
      requireThat(loadPlan().sha256 === plan.sha256 && lockHash() === lock, 'Approval changed');
      requireThat(head() === state.head, 'Git state changed');
      cleanIndex();
      for (const path of paths) regularPath(path);
      const tree = snapshot();
      const changes = differences(state.tree, tree);
      requireThat(changes.every(path => paths.includes(path)), `Unexpected edits: ${changes.join(', ')}`);
      state.tree = tree;
      return changes;
    }
    function timeout() {
      const remaining = state.remaining - (Date.now() - last);
      requireThat(remaining > 0, 'Time budget exhausted');
      return remaining;
    }
    function checks(names, red = null, allowRecovery = true) {
      for (const name of new Set(names)) {
        guard();
        const check = plan.checks[name];
        save(`check started: ${name}`);
        const result = execute(check.argv, timeout());
        guard();
        const output = `${result.output}\n${result.diagnostic}`;
        const ok = red ? result.code !== 0 && output.includes(red)
          : result.code === 0 && output.includes(check.expect);
        const detail = redact(output.trim());
        save({ check: name, code: result.code, ok, red: Boolean(red), detail });
        if (!ok) {
          const recovery = check.recover;
          const key = `${state.active?.attempt ?? 'baseline'}:${name}`;
          if (!red && allowRecovery && recovery && result.code !== 0 &&
            output.includes(recovery.match) && !state.recoveries?.includes(key)) {
            state.recoveries ??= [];
            state.recoveries.push(key);
            save(`applying ${recovery.remedy} for ${name}`);
            const error = checks([recovery.remedy, name], null, false);
            if (!error) continue;
            throw new Error(`Recovery failed: ${error}`);
          }
          return `${name} (exit ${result.code}): ${detail}`;
        }
      }
    }
    function block(reason, retryable = false) {
      state.state = 'blocked';
      state.reason = reason;
      state.retryable = retryable;
      if (state.active) state.tasks[state.active.id].status = 'blocked';
      save(`blocked: ${reason}`);
      return state;
    }
    function dispatch(task, phase, paths) {
      guard();
      if (existsSync(pause)) {
        state.state = 'paused';
        save('paused before dispatch');
        return state;
      }
      requireThat(state.dispatches > 0, 'Worker call budget exhausted');
      const active = state.active;
      active.previousPhase = active.phase;
      active.phase = 'dispatching';
      active.attempt = randomUUID();
      state.dispatches--;
      save(`dispatch: ${phase}`);
      const report = worker({ task: task.id, phase, paths, sha256: plan.sha256,
        attempt: active.attempt, failure: active.failure }, state.credits, timeout());
      const changes = guard(paths);
      save({ status: report.status, summary: redact(report.summary), changes });
      if (report.status !== 'READY') {
        active.phase = active.previousPhase;
        return block(`${report.status}: ${redact(report.summary)}`, report.status === 'BLOCKED' && !changes.length);
      }
      requireThat(changes.length, 'Worker reported readiness without edits');
      active.phase = phase;
      save(`worker finished: ${phase}`);
    }
    save('run started or resumed');
    try {
      while (true) {
        guard();
        if (existsSync(pause)) {
          state.state = 'paused';
          save('paused');
          return state;
        }
        const step = next(plan, state);
        console.log(JSON.stringify(step));
        if (step.action === 'boundary') {
          state.state = 'idle';
          delete state.scope;
          save('feature boundary');
          return state;
        }
        if (step.action === 'blocked') return block(step.reason);
        if (step.action === 'accept' || step.action === 'final') {
          const feature = plan.features.find(f => f.id === step.id);
          const failure = checks(feature ? feature.acceptance : [...plan.regression, ...plan.final]);
          if (failure) {
            const id = feature ? feature.repair : plan.finalRepair;
            const record = state.tasks[id];
            if (!id || record.attempts >= 3 || record.lastGateFailure === failure || !record.red) {
              return block(`${step.id ?? 'Final'} verification failed: ${failure}`, !id);
            }
            record.lastGateFailure = failure;
            record.status = 'in_progress';
            record.attempts++;
            state.features[id.split('-')[0]] = { status: 'pending' };
            state.active = { id, base: state.tree, phase: 'ready', failure, gateRepair: true };
            save(`repair ${step.id ?? 'final'} verification`);
            continue;
          }
          if (feature) {
            state.features[feature.id] = { status: 'done', verified_at: new Date().toISOString() };
            save(`accepted ${feature.id}`);
            continue;
          }
          state.state = 'completed';
          save('completed');
          return state;
        }
        const task = tasks.find(t => t.id === step.id);
        const record = state.tasks[task.id];
        const verify = [...task.verify, ...plan.regression];
        if (step.action === 'reverify') {
          const failure = checks(verify);
          record.status = failure ? 'needs_rework' : 'done';
          save(`${task.id}: ${record.status}`);
          continue;
        }
        if (!state.active) {
          const bootstrap = task.bootstrap && !existsSync(task.bootstrap.harness);
          const failure = checks(bootstrap ? task.bootstrap.preflight : plan.regression);
          if (failure) return block(`Baseline failed: ${failure}`, true);
          state.active = { id: task.id, base: state.tree, phase: 'start' };
          record.attempts++;
          record.status = 'in_progress';
          save(`claimed ${task.id}`);
        }
        const active = state.active;
        if (active.phase === 'dispatching') {
          return block('Interrupted worker: inspect its session and release the task before reapproval');
        }
        if (active.phase === 'start') {
          if (dispatch(task, 'tests', task.tests)) return state;
        }
        if (active.phase === 'tests') {
          const failure = checks([task.red], task.failure);
          if (failure) return block(`Expected failing test not demonstrated: ${failure}`);
          record.red = true;
          active.phase = 'ready';
          save('red confirmed');
          continue;
        }
        if (active.phase === 'ready') {
          if (dispatch(task, 'implement', task.paths.filter(p => !task.tests.includes(p)))) return state;
        }
        const failure = checks(verify);
        if (failure) {
          requireThat(active.phase === 'implement', `Verification changed during commit: ${failure}`);
          const fingerprint = failure.replace(/\b\d+(\.\d+)?\s*(ms|s)\b/g, '').replace(/\s+/g, ' ');
          if (record.attempts >= 3 || active.fingerprint === fingerprint) {
            return block(`Repeated failure or attempts exhausted: ${failure}`);
          }
          active.failure = failure;
          active.fingerprint = fingerprint;
          active.phase = 'ready';
          record.attempts++;
          save('repair requested');
          continue;
        }
        const files = differences(active.base, state.tree);
        requireThat((active.gateRepair || files.some(path => task.tests.includes(path))) &&
          files.some(path => !task.tests.includes(path)), 'Missing test or implementation changes');
        if (state.commit && active.phase !== 'committed') {
          active.phase = 'committing';
          save('commit requested');
          git('add', '--', ...files);
          git('commit', '--only', '-m', `feat(${task.id}): implement approved task`,
            '-m', `SpecForge-Attempt: ${active.attempt}`, '--', ...files);
          state.head = head();
          active.phase = 'committed';
          guard();
        }
        record.status = 'done';
        record.files_changed = files;
        record.completed_at = new Date().toISOString();
        if (state.commit) record.commit = state.head;
        delete state.active;
        save(`verified ${task.id}`);
        console.log(JSON.stringify({ verified: task.id, remaining: Object.values(state.tasks)
          .filter(t => !['done', 'obsolete'].includes(t.status)).length, next: next(plan, state) }));
      }
    } catch (error) {
      if (error.message === 'Progress modified outside the runner') throw error;
      return block(redact(error.message));
    }
  });
}
