# Runner plan format

Reference for automated mode with either tool. The writer agent prepares this
block for you, so you only need this page to check a plan's details.

Back to the guides: [GitHub Copilot](copilot.md) | [Claude Code](claude-code.md)

## Example

This example assumes an existing Node.js project with a passing test suite.
The JSON belongs in exactly one `specforge` block in PRD section 9.

```specforge
{
  "schema": 1,
  "checks": {
    "suite": { "argv": ["node", "--test"], "expect": "fail 0" },
    "parser": { "argv": ["node", "--test", "test/parser.test.mjs"], "expect": "rejects empty rows" },
    "import": { "argv": ["node", "--test", "test/import.test.mjs"], "expect": "import rejects empty rows" }
  },
  "regression": ["suite"],
  "final": ["import"],
  "features": [{
    "id": "F01",
    "depends": [],
    "acceptance": ["import"],
    "repair": "F01-T01",
    "tasks": [{
      "id": "F01-T01",
      "revision": 1,
      "depends": [],
      "requirements": ["FR-F01-01"],
      "criteria": ["AC-F01-01"],
      "paths": ["src/parser.mjs", "test/parser.test.mjs", "test/import.test.mjs"],
      "tests": ["test/parser.test.mjs", "test/import.test.mjs"],
      "red": "parser",
      "failure": "Missing expected exception",
      "verify": ["parser", "import"]
    }]
  }]
}
```

## Rules

* Match section 7 headings (`### F01 ...`, `#### F01-T01 ...`) in order.
  Include the requirement and acceptance IDs in the prose. Dependencies must
  point backward. Mark removed headings `[removed]` and omit them from the block.
* Use exact project-relative paths with `/`, not directories or globs.
  `tests` lists the files the test worker can edit. The implementation worker
  gets the remaining `paths`. Exclude `.github`, `.git`, `specs` and ignored files.
* Use noninteractive executable argument arrays, not shell strings or Windows
  `.cmd` shims. Checks must not change source files. Success requires a zero
  exit code and the literal `expect` text in output. The `red` check must
  initially fail with the specified `failure` text, not an unrelated error.
* For a missing test harness in a new project, only the first F00 task can use
  `"bootstrap":{"harness":"test/parser.test.mjs","preflight":["toolchain"]}`.
  Include the harness in `tests` and define `toolchain` in `checks`, for example
  `{"argv":["node","--version"],"expect":"v24."}`. Preflight replaces only the
  initial baseline while the harness is absent.
* A feature's `repair` or the plan's `finalRepair` can reopen only its last
  task. Authorize it only if that task owns the failing check. Repairs share
  the three-attempt task limit.
* To handle a known environment failure, add
  `"recover":{"match":"dependency cache missing","remedy":"restore"}` to a
  check. Define `restore` as a separate approved, repeat-safe check. A matching
  failure triggers the remedy and one retry per attempt, or once per plan
  outside a worker attempt. No nested remedies or red-test recovery.

## Technical notes

The [runner](../runner/cli.mjs) uses the worker instructions from its own
installation. It locks the worktree during execution and saves progress by atomic
replacement. The preceding snapshot is `specforge.previous.json` in the
worktree-specific Git directory, next to `specforge.tool`, which records the tool
chosen with `specforge init`. Git-ignored files aren't compared.

From a checkout, `node runner/cli.mjs <command>` does the same as `specforge`
without installing. Before a first run, the approved PRD's SHA-256 fingerprint is
confirmed interactively or passed with `--approved=`. Exit codes: `0` for a
successful command, `2` for a newly blocked run, `1` for invalid input or
execution errors.

How each tool's workers are limited to editing the approved files:

| Tool | Restrictions |
| --- | --- |
| GitHub Copilot | File tools only, `shell` denied, one write permission per approved file, custom instructions and built-in MCP servers off |
| Claude Code | `--restricted` with file tools only, `dontAsk` permissions, one `Edit` rule per approved file, MCP servers off. User and project settings files are ignored. |

In both cases the runner also compares the files on disk with the approved paths
after every worker call and stops if anything else changed.
