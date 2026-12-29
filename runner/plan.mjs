import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

const text = value => typeof value === 'string' && value.trim() && !value.includes('\0');

function list(values, label, empty = false) {
  requireThat(Array.isArray(values) && (empty || values.length) &&
    values.every(text) && new Set(values).size === values.length, `Invalid or duplicate ${label}`);
  return values;
}

export function loadPlan(draft = false) {
  requireThat(existsSync('specs/PRD.md'), 'No specs/PRD.md here. Create it with: specforge plan');
  const bytes = readFileSync('specs/PRD.md');
  const source = bytes.toString().replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const header = /^---\n([\s\S]*?)\n---$/m.exec(source);
  requireThat(header?.index === 0, 'Missing PRD front matter');
  function field(name) {
    const lines = header[1].split('\n').filter(line => line.startsWith(`${name}:`));
    requireThat(lines.length === 1, `Expected one ${name}`);
    return lines[0].slice(name.length + 1).replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  const version = field('version');
  requireThat(/^\d+\.\d+$/.test(version), 'Expected a major.minor PRD version');
  const sha256 = digest(bytes);
  if (!draft) {
    requireThat(existsSync('specs/PRD.lock.json'), 'The PRD is not approved yet. Use: specforge review');
    const lock = JSON.parse(readFileSync('specs/PRD.lock.json', 'utf8'));
    requireThat(field('status') === 'finalized' && lock.version === version &&
      lock.sha256?.toLowerCase() === sha256 && lock.approved_by === 'user' &&
      text(lock.approval_evidence), 'Missing or stale approval. Run spec-reviewer.');
  }
  const blocks = [...source.matchAll(/^```specforge\n([\s\S]*?)\n```$/gm)];
  requireThat(blocks.length === 1, 'Expected one specforge block. Use guided mode for legacy PRDs.');
  const plan = JSON.parse(blocks[0][1]);
  const body = source.replace(blocks[0][0], '');
  const { checks, features } = plan;
  requireThat(plan.schema === 1 && checks && Array.isArray(features) && features.length,
    'Expected schema 1, checks and ordered features');
  for (const [name, check] of Object.entries(checks)) {
    requireThat(/^[\w-]+$/.test(name) && Array.isArray(check.argv) &&
      check.argv.length && check.argv.every(text) && text(check.expect),
      `Invalid argv or expected output for ${name}`);
    if (check.recover) {
      const { match, remedy } = check.recover;
      requireThat(text(match) && Object.hasOwn(checks, remedy) && !checks[remedy]?.recover,
        `${name}: recovery requires a diagnostic and a non-recursive approved remedy`);
    }
  }
  function checkNames(names, id) {
    for (const name of list(names, `${id} checks`)) {
      requireThat(Object.hasOwn(checks, name), `${id}: unknown check ${name}`);
    }
  }
  checkNames(plan.regression, 'regression');
  checkNames(plan.final, 'final');
  const seenFeatures = new Set();
  const seenTasks = new Set();
  const covered = new Set();
  const ordered = [];
  for (const feature of features) {
    const { id, tasks } = feature;
    requireThat(/^F\d{2,}$/.test(id) && !seenFeatures.has(id) && Array.isArray(tasks) &&
      tasks.length, `Invalid, duplicate or empty feature ${id}`);
    ordered.push(id);
    for (const dep of list(feature.depends, `${id} dependencies`, true)) {
      requireThat(seenFeatures.has(dep), `${id}: missing or forward feature ${dep}`);
    }
    checkNames(feature.acceptance, id);
    for (const task of tasks) {
      const key = task.id;
      requireThat(new RegExp(`^${id}-T\\d{2,}$`).test(key) && !seenTasks.has(key),
        `Invalid or duplicate task ${key}`);
      ordered.push(key);
      for (const dep of list(task.depends, `${key} dependencies`, true)) {
        requireThat(seenTasks.has(dep), `${key}: missing or forward dependency ${dep}`);
      }
      for (const [field, prefix] of [['requirements', 'FR'], ['criteria', 'AC']]) {
        for (const ref of list(task[field], `${key} ${field}`)) {
          covered.add(ref);
          requireThat(new RegExp(`^${prefix}-${id}-\\d+$`).test(ref) &&
            new RegExp(`\\b${ref}\\b`).test(body), `${key}: unknown ${ref}`);
        }
      }
      for (const path of list(task.paths, `${key} paths`)) {
        requireThat(/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(path) &&
          !path.split('/').some(p => ['.', '..', '.git', 'specs', '.github'].includes(p.toLowerCase())),
        `${key}: unsafe path ${path}`);
      }
      for (const test of list(task.tests, `${key} test paths`)) {
        requireThat(task.paths.includes(test), `${key}: test outside allowed paths`);
      }
      requireThat(task.paths.length > task.tests.length, `${key}: missing implementation path`);
      checkNames(task.verify, key);
      requireThat(task.verify.includes(task.red) && text(task.failure), `${key}: missing red test contract`);
      if (task.bootstrap) {
        requireThat(!seenTasks.size && id === 'F00' && task.tests.includes(task.bootstrap.harness),
          `${key}: only the first F00 task may bootstrap a named harness`);
        checkNames(task.bootstrap.preflight, key);
      }
      seenTasks.add(key);
    }
    if (feature.repair) requireThat(feature.repair === tasks.at(-1).id,
      `${id}: acceptance repair must target the last task`);
    seenFeatures.add(id);
  }
  if (plan.finalRepair) requireThat(plan.finalRepair === features.at(-1).tasks.at(-1).id,
    'Final repair must target the last task');
  const headings = [...body.matchAll(/^#{3,4} (F\d+(?:-T\d+)?)\b(.*)$/gm)]
    .filter(match => !match[2].includes('[removed]')).map(match => match[1]);
  requireThat(headings.join() === ordered.join(), 'Active PRD headings and plan IDs/order differ');
  for (const ref of body.match(/\b(?:FR|AC)-F\d+-\d+\b/g) ?? []) {
    if (seenFeatures.has(ref.split('-')[1])) requireThat(covered.has(ref), `Uncovered ${ref}`);
  }
  return { ...plan, version, sha256 };
}

export function reconcile(plan, previous) {
  requireThat(!previous || previous.schema === 2, 'Legacy progress: continue in guided mode');
  if (previous?.prd.sha256 === plan.sha256) return previous;
  requireThat(!previous?.active, 'Resolve interrupted work with release before amending the PRD');
  const tasks = structuredClone(previous?.tasks ?? {});
  const features = {};
  const old = new Set(Object.keys(tasks));
  for (const feature of plan.features) {
    features[feature.id] = { status: 'pending' };
    for (const task of feature.tasks) {
      old.delete(task.id);
      const prior = tasks[task.id];
      const signature = digest(JSON.stringify(task));
      requireThat(prior?.status !== 'obsolete', `Cannot reuse removed ID ${task.id}`);
      const modified = prior && prior.signature !== signature;
      tasks[task.id] = {
        signature, attempts: 0,
        status: !prior ? 'pending' : modified || prior.status !== 'done' ? 'needs_rework' : 'stale'
      };
    }
  }
  for (const id of old) tasks[id].status = 'obsolete';
  return {
    schema: 2, prd: { version: plan.version, sha256: plan.sha256 },
    state: 'idle', tasks, features, history: previous?.history ?? [],
    tree: previous?.tree, head: previous?.head
  };
}

export function next(plan, state) {
  if (['paused', 'blocked', 'completed'].includes(state.state)) {
    return { action: state.state, reason: state.reason };
  }
  if (state.active) return { action: 'recover', id: state.active.id };
  for (const feature of plan.features) {
    if (state.features[feature.id].status === 'done') continue;
    if (state.scope && state.scope !== 'all-remaining' && state.scope !== feature.id) {
      return { action: 'boundary', id: feature.id };
    }
    for (const dep of feature.depends) {
      requireThat(state.features[dep].status === 'done', `Waiting for ${dep}`);
    }
    for (const task of feature.tasks) {
      const entry = state.tasks[task.id];
      if (entry.status === 'done') continue;
      if (!['pending', 'needs_rework', 'stale'].includes(entry.status) || entry.attempts >= 3) {
        return { action: 'blocked', id: task.id, reason: 'Task unavailable or attempts exhausted' };
      }
      for (const dep of task.depends) {
        requireThat(state.tasks[dep].status === 'done', `${task.id} requires ${dep}`);
      }
      return { action: entry.status === 'stale' ? 'reverify' : 'implement', id: task.id };
    }
    return { action: 'accept', id: feature.id };
  }
  return { action: 'final' };
}
