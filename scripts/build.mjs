// Generates the agents and guides for each supported tool from templates/.
// Run `node scripts/build.mjs` after editing a template, or add --check to verify the output.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const targets = {
  copilot: {
    agent: name => `.github/agents/${name}.agent.md`,
    guide: 'docs/copilot.md',
    values: {
      product: 'GitHub Copilot',
      cli: 'Copilot CLI',
      command: 'copilot',
      askUser: 'ask_user',
      webFetch: 'web_fetch',
      webSearch: 'web_search',
      agentsHome: '~/.copilot/agents',
      agentsProject: '.github/agents',
      agentExtension: '.agent.md'
    }
  },
  claude: {
    agent: name => `.claude/agents/${name}.md`,
    guide: 'docs/claude-code.md',
    values: {
      product: 'Claude Code',
      cli: 'Claude Code',
      command: 'claude',
      askUser: 'AskUserQuestion',
      webFetch: 'WebFetch',
      webSearch: 'WebSearch',
      agentsHome: '~/.claude/agents',
      agentsProject: '.claude/agents',
      agentExtension: '.md'
    }
  }
};

export function render(template, tool) {
  const { values } = targets[tool];
  return template
    .replace(/^\{\{#(\w+)\}\}\n([\s\S]*?)^\{\{\/\1\}\}\n/gm, (_, name, body) => name === tool ? body : '')
    .replace(/\{\{#(\w+)\}\}(.*?)\{\{\/\1\}\}/g, (_, name, body) => name === tool ? body : '')
    .replace(/\{\{(\S+?)\}\}/g, (match, name) => {
      if (!Object.hasOwn(values, name)) throw new Error(`Unknown placeholder ${match}`);
      return values[name];
    });
}

const read = path => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');

export function outputs() {
  const files = {};
  for (const [tool, target] of Object.entries(targets)) {
    for (const file of readdirSync(join(root, 'templates/agents'))) {
      files[target.agent(file.replace(/\.md$/, ''))] = render(read(`templates/agents/${file}`), tool);
    }
    files[target.guide] = render(read('templates/guide.md'), tool);
  }
  return files;
}

export function outdated() {
  return Object.entries(outputs())
    .filter(([path, content]) => !existsSync(join(root, path)) || read(path) !== content)
    .map(([path]) => path);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const stale = outdated();
    if (stale.length) {
      console.error(`Run node scripts/build.mjs to update: ${stale.join(', ')}`);
      process.exitCode = 1;
    }
  } else {
    for (const [path, content] of Object.entries(outputs())) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
  }
}
