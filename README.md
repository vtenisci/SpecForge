---
title: SpecForge
description: Install SpecForge, turn an idea into a plan you approve, and use GitHub Copilot to implement and test one task at a time.
---

# SpecForge

Forge an idea into working software, one verified task at a time.

Spec-driven agents turn a project idea into an implementation through a reviewed
Product Requirements Document (PRD). Four GitHub Copilot custom agents divide the
work between specification, review, orchestration, and coding. You approve the
PRD before implementation begins and can pause or request changes as work
progresses.

The workflow is inspired by the [Ralph loop](https://github.com/snarktank/ralph)
and [Geoffrey Huntley's original Ralph technique](https://ghuntley.com/ralph/).
Each iteration picks up progress from files rather than relying on one long
conversation. SpecForge adapts that idea with an approved PRD, fresh workers
for individual tasks, and independent verification before moving on.

**First time here?** [Guided mode](#guided-mode-install-the-four-agents) needs
only GitHub Copilot CLI and four agent files. For command-driven verification
and execution limits, choose [automated mode](#automated-mode-keep-the-runner-and-agents-together).
Neither mode requires SpecForge's own test suite.

## What is a PRD?

A **Product Requirements Document** describes what to build, why it matters,
and how to tell whether it works. It makes the agreement between you and the
agents explicit instead of relying on conversational context.

In SpecForge, `specs/PRD.md` contains the project's goals, scope, sources,
open decisions and technical requirements. It also contains an ordered feature
roadmap. Each feature has acceptance criteria and a sequence of small tasks
with dependencies, a definition of done, tests and verification steps.

For example, the [CSV import feature](#build-your-first-feature) must reject an
empty row without saving any data. That's an acceptance criterion. The tasks
describe how to implement and test that behavior, including checking that valid
imports still work.

## Agent architecture

The four [agents](.github/agents) communicate through project files and
structured reports. Here's how they work together in guided mode:

| Agent | Responsibility | When to use it |
| --- | --- | --- |
| [spec-prd-writer](.github/agents/spec-prd-writer.agent.md) | Drafts or amends the PRD, then requests a review. | Start here with a new idea or a change to the plan. |
| [spec-reviewer](.github/agents/spec-reviewer.agent.md) | Checks the PRD, helps resolve open decisions and records your approval. | Select it to review and finalize the plan. |
| [spec-implementer](.github/agents/spec-implementer.agent.md) | Selects tasks, verifies the work independently and saves progress. | Select it after approval to start or resume implementation. |
| [spec-task-worker](.github/agents/spec-task-worker.agent.md) | Implements and tests one task in a fresh session, then returns a `TASK_REPORT`. | The implementer starts it automatically. |

```mermaid
flowchart TD
    subgraph Define["1. Define and approve"]
        direction TB
        idea(["Your idea"]) --> writer["PRD writer<br/>Drafts or amends the PRD"]
        writer -->|PRD| reviewer["Reviewer<br/>Reviews and resolves open decisions"]
        reviewer --> approval{"Do you approve<br/>the PRD?"}
        approval -->|Request changes| writer
        approval -->|Approve| finalized["Finalized PRD<br/>+ approval lock"]
    end

    subgraph Build["2. Implement and verify"]
        direction TB
        finalized --> implementer["Implementer<br/>Selects one task"]
        implementer <--> progress[("Progress file")]
        implementer --> worker["Fresh task worker<br/>Implements one task"]
        worker --> report["TASK_REPORT"]
        report --> verify["Implementer independently<br/>verifies the work"]
        verify -->|Pass| proceed{"Continue?"}
        proceed -->|Next task| implementer
        proceed -->|Pause or stop| paused(["Pause / stop"])
        proceed -->|All checks passed| done(["Implementation complete"])
        verify -->|"Retryable failure: 3 attempts total"| worker
        verify -->|"Blocked or attempts exhausted"| guidance["Ask for guidance"]
        guidance --> paused
    end

    classDef start fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:2px
    classDef agent fill:#eef2ff,stroke:#6366f1,color:#312e81
    classDef decision fill:#fff7ed,stroke:#f97316,color:#7c2d12,stroke-width:2px
    classDef artifact fill:#f3e8ff,stroke:#9333ea,color:#581c87
    classDef verified fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef warning fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
    classDef stop fill:#f1f5f9,stroke:#64748b,color:#1e293b

    class idea start
    class writer,reviewer,implementer,worker agent
    class approval,proceed decision
    class finalized,progress,report artifact
    class verify,done verified
    class guidance warning
    class paused stop
```

Each worker starts with the PRD, task ID, read-only progress file and relevant
attempt details. It inspects the code on disk instead of inheriting the previous
conversation. The implementer checks the actual changes and reruns the tests
before recording completion.

## Choose your mode

In both modes, you describe the feature, review the PRD and approve it before
coding starts. **Both can work through multiple tasks without asking you to
start each one.** The difference is who controls the loop after approval.

| | Guided mode | Automated mode (local runner) |
| --- | --- | --- |
| Best for | First-time use, interactive decisions or manual checks | Tasks with command-based checks and explicit time and AI usage limits |
| After approval | Start `spec-implementer` in Copilot. | Run `node $runner run` with the approved fingerprint and scope. |
| Task selection, checks, retries and progress | Copilot agents follow the workflow instructions. | Node.js enforces the approved sequence, runs checks and limits retries. Copilot workers only edit files. |
| Where work happens | Your project folder | A dedicated linked Git worktree |
| When work stops | Scope complete, pause or a blocker | The same conditions, plus exhausted limits or unexpected edits |

Choose a mode **before drafting the plan**. The two modes use different progress
formats. Don't switch modes midway through a run.

## Install SpecForge

| What you need | Guided mode | Automated mode |
| --- | --- | --- |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/install-copilot-cli) with Copilot access | Required | Required |
| Four files in [`.github/agents/`](.github/agents) | Required | Required |
| [Git](https://git-scm.com/downloads) | Recommended, not required for a manual install | Required |
| [Node.js](https://nodejs.org/) | Not required by SpecForge | Required, version 24 recommended |
| [`runner/`](runner) | Not needed | Required, runs directly with Node.js |
| SpecForge's [`test/`](test) and [`.github/workflows/`](.github/workflows) | Not needed | Not needed |

There is **no `npm install` step for SpecForge**. Its `test/` folder tests the
framework itself. You don't need to copy or run it. Your application still
needs its own development tools, dependencies and tests.

### Sign in to Copilot

```powershell
copilot --version
```

The examples use PowerShell. If you haven't signed in, start `copilot`,
enter `/login` and follow the prompts. Use `/exit` to return to PowerShell.
Then follow **one** installation path below.

### Guided mode: install the four agents

Download the four `.agent.md` files from [the agents folder](.github/agents).
Save the files themselves, not the GitHub web pages. Keep their original names:

```text
spec-prd-writer.agent.md
spec-reviewer.agent.md
spec-implementer.agent.md
spec-task-worker.agent.md
```

Copy all four to **one** location. Create the folder if needed.

| Where you want the agents | Destination |
| --- | --- |
| Only this project | `.github/agents/` in your project |
| All your projects | `~/.copilot/agents/` or `$COPILOT_HOME/agents/` if configured |

Open your project folder and start Copilot:

```powershell
Set-Location 'C:\Projects\MyApp'
copilot
```

Enter `/agent`. Look for `spec-prd-writer`, `spec-reviewer` and
`spec-implementer`. The fourth agent, `spec-task-worker`, runs automatically.
Enter `/exit`, then [build your first feature](#build-your-first-feature).
You can skip the entire automated setup.

### Automated mode: keep the runner and agents together

Clone SpecForge once **outside your project**. This keeps the runner and its
matching agent definitions together. You don't need to install the agents
separately or copy any framework files into your application.

```powershell
git --version
node --version
$forge = Join-Path $HOME 'SpecForge'
git clone https://github.com/vtenisci/SpecForge.git $forge
Set-Location 'C:\Projects\MyApp'
```

Already have the repository? Skip the clone and set `$forge` to its existing
location instead, for example `$forge = 'C:\GitCopilotApp\SpecForge'`.
Replace `C:\Projects\MyApp` with your project's root folder.

Continue to [Local runner](#local-runner) **before drafting the PRD**.
The commands there use `--add-dir "$forge"` to load agents from the trusted
SpecForge checkout for that session. Set `$forge` again in each new terminal.
The clone includes framework tests and CI files, but the runner doesn't use them.

## Build your first feature

These steps use **guided mode** with the four agents installed. Start in your
project's root folder. Run **one command at a time**. Each opens
an interactive Copilot session. Finish the step and enter `/exit` before running
the next PowerShell command.

### 1. Describe what you want

```powershell
copilot --agent spec-prd-writer
```

For example, in an existing app that imports CSV files, try:

> Use guided mode. When someone imports a CSV with an empty row, show the row
> number and reject the import without saving any rows. Keep valid imports
> working. Include tests for both cases.

Answer the writer's questions. It creates `specs/PRD.md`, the **Product
Requirements Document** (PRD). This is your plan: what to build, what not to
change, the order of tasks and how to tell whether each one works.
The writer requests an initial review. That review is not your approval.

### 2. Review and approve the plan

```powershell
copilot --agent spec-reviewer
```

> Review the plan with me. Show me what happens when an import fails, how
> we'll test it and which decisions are still open.

Request changes if the behavior isn't right. When you're satisfied, explicitly
approve the roadmap. The reviewer marks the PRD `finalized` and creates
`specs/PRD.lock.json`. If the lock is missing, repeat this step before coding.

### 3. Implement one feature

```powershell
copilot --agent spec-implementer
```

> Start with the first unfinished feature. Stop after that feature, don't
> commit, and show me the changed files and test results.

The implementer starts a fresh worker for each task, checks the result
independently and saves progress. It can retry a failed task up to three
attempts **including the first**. If the plan is ambiguous, it stops for
guidance instead of guessing. Choose `all-remaining` if you want it to
continue across features.

### 4. Review the result

Read the verification report and try the feature yourself. In the example,
import a valid CSV, then one with an empty row. Check the reported row number
and confirm that the failed import saved nothing. In a Git project, inspect
`git status --short` and `git diff` as well. Open new, untracked files separately.

| While using guided mode | What to tell the implementer |
| --- | --- |
| Check progress without pausing | "Show the completed tasks, next task and remaining count." |
| Stop before more work starts | "Pause and show me what I can test." |
| Continue in a new session | Start `spec-implementer` again and say "Resume from saved progress." |
| Change a requirement | "Pause and amend the PRD so blank lines at the end are allowed." Review and approve the change before resuming. |

## Where your work is saved

Look in the `specs` folder of **your project**, not the SpecForge installation.
In runner mode, look in the dedicated working folder instead.

| File | What it tells you | Who updates it |
| --- | --- | --- |
| `specs/PRD.md` | Requirements, decisions, tasks and tests | Writer and reviewer |
| `specs/PRD.lock.json` | Which version and exact contents you approved | Reviewer |
| `specs/progress.json` | What's done, what failed and where to resume | Implementer or runner |

Don't edit the lock or progress file to unblock a task. Changes to the PRD
invalidate its approval. Ask the reviewer to finalize it again. Keep progress
local and untracked: it can contain excerpts from command output.

## Local runner

In **automated mode**, follow these steps instead of the guided walkthrough.
You still use the writer and reviewer. After approval, start the runner
instead of launching `spec-implementer` yourself.

> [!IMPORTANT]
> Copilot workers can edit files but cannot run shell commands in runner mode.
> The runner executes approved commands, including generated tests, with your
> operating-system permissions. A separate Git folder is not a sandbox.
> Use trusted code and review every command before approval.

### 1. Prepare a separate working folder

Complete [installation](#install-specforge). Also install [Node.js](https://nodejs.org/)
24 or a compatible version with `node:sqlite` (22.13+). Start in a Git project
with at least one commit. Check that the runner exists and Copilot lists both flags:

```powershell
$runner = Join-Path $forge 'runner\cli.mjs'
Test-Path $runner
node --version
copilot --help | Select-String 'available-tools|max-ai-credits'
```

If `Test-Path` prints `False`, check `$forge` and make sure your copy includes
the runner. If either CLI flag is missing, update Copilot CLI or use guided mode.
A Node.js experimental SQLite warning alone is not a failure.

Create a **worktree**, a second folder containing a separate branch of your
project. The example creates the branch `specforge-build` and a sibling folder
named `project-build`. Choose unused names.

```powershell
git worktree add -b specforge-build ..\project-build HEAD
Set-Location ..\project-build
git status --short
```

Only committed files carry over. Install your project's dependencies here.
Start with a clean checkout except for the PRD and lock. Keep this folder
exclusively for the runner, and run all remaining commands from it.

### 2. Create a plan the runner can execute

```powershell
copilot --add-dir "$forge" --agent spec-prd-writer
```

> Create a runner-compatible PRD for the CSV import change. Include the
> `specforge` block in section 9, exact files, test commands, expected
> results and task dependencies. Use the example in the SpecForge README.

Replace the example feature with yours. Exit Copilot, then check the draft:

```powershell
node $runner validate
```

`validate` checks the plan without executing its commands. If it reports an
error, give the message to the writer. Once validation passes, start the reviewer:

```powershell
copilot --add-dir "$forge" --agent spec-reviewer
```

Review the file paths, commands, expected results and any automatic repairs.
Approve only if they match your intent. Exit Copilot, then inspect the first task:

```powershell
node $runner next
```

`next` checks approval and prints the checks, next action and `sha256`, a
fingerprint of the approved PRD. It doesn't modify progress. For a new plan,
expect `implement` and the first task ID.

### 3. Start with one feature

Copy the `sha256` value from `next` without quotes. Paste it when prompted:

```powershell
$approved = Read-Host 'Approved SHA-256'
node $runner run $approved current-feature
```

The runner first checks that the project works before any changes. One worker
writes tests. The runner confirms they fail for the expected reason, then asks
another worker to implement the change. It checks the edited files, runs the
tests and reports the remaining task count. Repeated failures, unresolved
decisions or exhausted limits stop the run.

| Option | Effect |
| --- | --- |
| `current-feature` | Stop after the first unfinished feature passes its checks. |
| `all-remaining` | Continue in order through every remaining feature and final verification. |
| `--commit` | Create local task commits. Omit it to leave changes uncommitted. Nothing pushes or merges automatically. |
| `--minutes=60` | Default time budget for the approved plan. |
| `--calls=12` | Default worker session limit, including test writing and repairs. |
| `--credits=5` | Default Copilot AI credit limit **per call**, not a total cost estimate. |

For example, to run all remaining features with explicit limits from the outset:

```powershell
node $runner run $approved all-remaining --minutes=60 --calls=12 --credits=5
```

Limits persist for the same approved plan. Resuming doesn't replenish them.
After a crash, downtime counts against the running deadline.

### 4. Check progress, pause or resume

In a second PowerShell terminal, open the same worktree and set `$runner`
again. Run `status` to inspect progress. Run `pause` only if you want to stop.

```powershell
node $runner status
```

```powershell
node $runner pause
```

Wait for the original process to stop. In the original terminal, resume with
the same approval fingerprint and scope. Repeat `--commit` if the interrupted
task started with it.

```powershell
node $runner resume $approved current-feature
```

After a reboot, reopen the worktree, set `$forge` and `$runner` again, and
use `next` to check the fingerprint before setting `$approved`. Confirm the
previous worker has exited. The runner doesn't restart itself.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| An agent is missing or outdated | Check your project folder and restart Copilot. Enter `/agent`. Personal copies override project copies, which override `--add-dir`. Update copied files or check `$forge` if using the checkout. |
| Missing PRD or stale approval | Confirm you're in the project or worktree root. Use the writer for a missing plan or the reviewer for a missing or outdated lock. |
| Expected one `specforge` block | Use guided mode for a traditional PRD, or ask the writer to prepare a runner plan before approval. |
| Runner requires a linked worktree | Change to `project-build`, not your original checkout or the SpecForge folder. |
| `idle` | The selected feature is finished. Review it, then use `run` for the next feature. |
| `blocked` | Read the reason with `status`. If `specs/progress.json` says `retryable: true`, resolve the prerequisite and run `node $runner resume $approved current-feature --retry`. |
| Unexpected edits or staged changes | Preserve your changes separately. Compare the checkout with the recorded state before restoring anything. The runner never resets your files. |
| `completed` | Review the changes and test evidence in the worktree. Commit any outstanding work and integrate the branch yourself. |

### When a blocked task needs a new plan

1. Preserve partial work separately. If a task is active, restore its pre-task
   files and original Git revision before releasing it. Do not discard unrelated edits.
2. Run `node $runner release F01-T01`, replacing the example with the active
   task ID. This checks the restored files and releases the task for amendment.
   Skip this step if no task is active.
3. Ask the writer to amend the PRD and increase `revision` on each task whose
   meaning changed. Validate the draft and approve it with the reviewer again.
4. Run `next`, review the new fingerprint and start with the new `$approved`
   value. A new approved plan gets a new budget. The runner rechecks completed
   work, reopens changed tasks and retires removed tasks.

## Runner plan reference

The writer normally prepares this for you. Use this example to review its
output. It assumes an existing Node.js project with a passing test suite.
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

The [runner](runner/cli.mjs) uses the [worker instructions](.github/agents/spec-task-worker.agent.md)
from its own installation. It locks the worktree during execution and saves
progress by atomic replacement. The preceding snapshot is `specforge.previous.json`
in the worktree-specific Git directory. Git-ignored files aren't compared.
Exit codes: `0` for a successful command, `2` for a newly blocked run, `1` for
invalid input or execution errors.

To test SpecForge itself, run `node --test` from the **SpecForge checkout**.
The [offline tests](test/runner.test.mjs) use temporary worktrees and scripted
workers without consuming Copilot credits. [CI](.github/workflows/runner.yml)
runs them on Windows and Linux.
