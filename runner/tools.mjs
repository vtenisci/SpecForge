import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireThat } from './plan.mjs';
import { execute, regularPath } from './host.mjs';

export const forge = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');

const statuses = ['READY', 'BLOCKED', 'BLOCKED_PRD', 'FAILED'];
const reportSchema = {
  type: 'object',
  properties: {
    ...Object.fromEntries(['task', 'attempt', 'phase', 'sha256', 'summary'].map(name => [name, { type: 'string' }])),
    status: { type: 'string', enum: statuses }
  },
  required: ['task', 'attempt', 'phase', 'sha256', 'summary', 'status']
};

function workerPrompt(tool, request) {
  const instructions = readFileSync(join(forge, tool.agents, `spec-task-worker${tool.extension}`), 'utf8');
  const protocol = instructions.split('## Runner mode')[1]?.split('\n## ')[0].trim();
  requireThat(protocol, 'Missing compatible runner worker instructions');
  return `${protocol}\n${JSON.stringify(request)}`;
}

function requireFlags(tool, flags) {
  let help;
  try {
    help = execute([tool.command, '--help'], 30000);
  } catch {
    throw new Error(`Cannot start ${tool.name}. Install its native executable and make sure "${tool.command}" is on your PATH.`);
  }
  for (const flag of flags) {
    requireThat(help.code === 0 && help.output.includes(flag),
      `This version of ${tool.name} does not support ${flag}. Update it, or use guided mode.`);
  }
}

const copilot = {
  id: 'copilot',
  name: 'GitHub Copilot CLI',
  command: 'copilot',
  agents: '.github/agents',
  extension: '.agent.md',
  home: () => process.env.COPILOT_HOME || join(homedir(), '.copilot'),
  limit: 'credits',
  unit: 'AI credits',
  check() {
    requireFlags(copilot, ['--available-tools', '--max-ai-credits', '--deny-tool', '--silent',
      '--allow-tool', '--disable-builtin-mcps', '--no-custom-instructions', '--stream']);
  },
  signedIn() {},
  sessionArgs: (agent, prompt) => ['--add-dir', forge, '--agent', agent, '-i', prompt],
  workerArgs(request, limit) {
    const paths = request.paths.map(path => {
      regularPath(path);
      const absolute = resolve(path);
      requireThat(!/[*?()[\]{}]/.test(absolute), `Unsupported permission path: ${absolute}`);
      return `--allow-tool=write(${absolute})`;
    });
    return ['copilot', '--silent', '--stream', 'off', '--no-custom-instructions',
      '--disable-builtin-mcps', '--available-tools', 'view', 'glob', 'rg', 'edit', 'create', 'apply_patch',
      '--deny-tool=shell', '--deny-tool=write(specs/**)', '--deny-tool=write(.git/**)',
      ...paths, '--max-ai-credits', String(limit), '-p', workerPrompt(copilot, request)];
  },
  parse(result) {
    requireThat(result.code === 0, `Copilot failed (exit ${result.code}); inspect CLI access and budget`);
    return JSON.parse(result.output);
  }
};

const claude = {
  id: 'claude',
  name: 'Claude Code',
  command: 'claude',
  agents: '.claude/agents',
  extension: '.md',
  home: () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
  limit: 'usd',
  unit: 'USD (estimated)',
  check() {
    requireFlags(claude, ['--restricted', '--tools', '--allowedTools', '--disallowedTools', '--permission-mode',
      '--strict-mcp-config', '--json-schema', '--max-budget-usd', '--no-session-persistence']);
  },
  signedIn() {
    requireThat(execute(['claude', 'auth', 'status'], 30000).code === 0,
      'Claude Code is not signed in. Run: claude auth login');
  },
  sessionArgs: (agent, prompt) => ['--add-dir', forge, '--agent', agent, prompt],
  workerArgs(request, limit) {
    const paths = request.paths.map(path => {
      regularPath(path);
      return `Edit(/${path})`;
    });
    // Restricted mode ignores user and project settings, so their hooks and allow rules cannot widen access.
    return ['claude', '-p', '--output-format', 'json', '--restricted', '--strict-mcp-config',
      '--tools', 'Read,Glob,Grep,Edit,Write', '--permission-mode', 'dontAsk',
      '--allowedTools', ...paths, '--disallowedTools', 'Edit(/specs/**)', 'Edit(/.git/**)', 'mcp__*',
      '--no-session-persistence', '--json-schema', JSON.stringify(reportSchema),
      '--max-budget-usd', String(limit), workerPrompt(claude, request)];
  },
  parse(result) {
    let output;
    try {
      output = JSON.parse(result.output);
    } catch {
      throw new Error(`Claude Code failed (exit ${result.code}) without a result: ${result.diagnostic}`);
    }
    requireThat(result.code === 0 && !output.is_error,
      `Claude Code failed (exit ${result.code}): ${output.result ?? output.errors?.join('; ') ?? output.subtype}`);
    return output.structured_output ?? JSON.parse(output.result);
  }
};

export const tools = { copilot, claude };

export function runWorker(tool, request, limit, timeout) {
  const report = tool.parse(execute(tool.workerArgs(request, limit), timeout));
  requireThat(report?.attempt === request.attempt && report.task === request.task &&
    report.sha256 === request.sha256 && report.phase === request.phase && statuses.includes(report.status) &&
    typeof report.summary === 'string' && report.summary.trim(), 'Invalid or stale worker report');
  return report;
}

export const choiceFile = dir => join(dir, 'specforge.tool');

// Worktrees created before Claude Code support have no saved choice and always used Copilot.
export function selectedTool(dir) {
  const path = choiceFile(dir);
  const id = existsSync(path) ? readFileSync(path, 'utf8').trim() : 'copilot';
  requireThat(Object.hasOwn(tools, id), `Unknown tool "${id}" in ${path}`);
  return tools[id];
}

export function installedTool(folder = forge) {
  const path = join(folder, 'config.json');
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).tool : undefined;
}
