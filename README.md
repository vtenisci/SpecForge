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

## Contents

| I want to... | Go to |
| --- | --- |
| Get going in a few minutes | [Quick start](#quick-start) |
| Understand the PRD, the agents and the workflow | [How it works](#how-it-works) |
| Decide between guided and automated mode | [Choose how to work](#choose-how-to-work) |
| Install, upgrade or remove SpecForge | [Install SpecForge](#install-specforge) |
| Work with the agents in VS Code or a terminal | [Guided mode](#guided-mode) |
| Run a whole approved plan with one command | [Automated mode](#automated-mode) |
| Find the plan, approval and progress files | [Where your work is saved](#where-your-work-is-saved) |
| Fix a problem | [Troubleshooting](#troubleshooting) |
| Look up commands and the plan format | [Reference](#reference) |

## Quick start

1. In PowerShell 7, download SpecForge outside your project and install it:

   ```powershell
   git clone https://github.com/vtenisci/SpecForge.git
   Set-Location SpecForge
   ./install.ps1 -Edition Lite
   ```

2. Open **your project** in VS Code. Open the Chat view, start a new chat,
   choose **Copilot** as the session target and select **spec-prd-writer** from
   the agent dropdown. Describe what you want to build.
3. Start a new chat with **spec-reviewer**. Review the plan and approve it.
4. Start a new chat with **spec-implementer**. It builds and tests one task at a time.

Prefer the terminal, or want the whole plan to run unattended? See
[Choose how to work](#choose-how-to-work).

## How it works

### What is a PRD?

A **Product Requirements Document** describes what to build, why it matters,
and how to tell whether it works. It makes the agreement between you and the
agents explicit instead of relying on conversational context.

In SpecForge, `specs/PRD.md` contains the project's goals, scope, sources,
open decisions and technical requirements. It also contains an ordered feature
roadmap. Each feature has acceptance criteria and a sequence of small tasks
with dependencies, a definition of done, tests and verification steps.

For example, the [CSV import feature](#guided-mode) must reject an
empty row without saving any data. That's an acceptance criterion. The tasks
describe how to implement and test that behavior, including checking that valid
imports still work.

### Agents and workflow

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

[Back to contents](#contents)

## Choose how to work

In every case you describe the feature, review the PRD and approve it before
coding starts. You then make two choices.

### Guided or automated mode

Both modes can work through multiple tasks without asking you to start each
one. The difference is who controls the loop after approval.

| | Guided mode | Automated mode |
| --- | --- | --- |
| Best for | First-time use, interactive decisions or manual checks | Tasks with command-based checks and explicit time and AI usage limits |
| After approval | Start `spec-implementer`. | Run `specforge run` and confirm the commands it shows you. |
| Task selection, checks, retries and progress | Copilot agents follow the workflow instructions. | Node.js enforces the approved sequence, runs checks and limits retries. Copilot workers only edit files. |
| Where work happens | Your project folder | A separate Git working folder created by `specforge init` |
| When work stops | Scope complete, pause or a blocker | The same conditions, plus exhausted limits or unexpected edits |

Choose a mode **before drafting the plan**. The two modes use different progress
formats. Don't switch modes midway through a run.

### VS Code or terminal

| | VS Code | Terminal |
| --- | --- | --- |
| Guided mode | Select the agents in the [Chat view](#start-an-agent-in-vs-code) | Start the agents with [Copilot CLI](#start-an-agent-in-a-terminal) |
| Automated mode | Run `specforge` in the [integrated terminal](#use-automated-mode-in-vs-code) | Run `specforge` in any terminal |

In guided mode you can switch between VS Code and the terminal at any stage.
The agents pick up the plan and progress from the `specs` folder, not from the chat.

[Back to contents](#contents)

## Install SpecForge

### Requirements

| What you need | Guided mode | Automated mode |
| --- | --- | --- |
| GitHub Copilot access | Required | Required |
| [VS Code](https://code.visualstudio.com/) with GitHub Copilot | Required, unless you use Copilot CLI | Optional |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/install-copilot-cli) | Required, unless you use VS Code | Required, even inside VS Code |
| [Git](https://git-scm.com/downloads) | Recommended | Required |
| [Node.js](https://nodejs.org/) | Not required by SpecForge | Required, version 24 recommended (22.13 minimum) |
| [PowerShell](https://learn.microsoft.com/powershell/scripting/install/installing-powershell) 7.4 or later | For the install script only | For the install script only |

There is **no `npm install` step for SpecForge**, and you don't need its `test/`
folder. Your application still needs its own tools, dependencies and tests.

### Sign in to Copilot

* In VS Code, sign in with the GitHub account that has Copilot access.
* For Copilot CLI, start `copilot`, enter `/login` and follow the prompts. Use
  `/exit` to return to the terminal.

### Run the install script

Open PowerShell 7 (`pwsh`) and download SpecForge **outside your project**:

```powershell
git clone https://github.com/vtenisci/SpecForge.git
Set-Location SpecForge
```

Then run **one** of these commands:

```powershell
# Guided and automated mode
./install.ps1 -Edition Full -AddToPath
```

```powershell
# Guided mode only
./install.ps1 -Edition Lite
```

| Edition | What it installs |
| --- | --- |
| `Lite` | The four agents in `~/.copilot/agents/`, where both VS Code and Copilot CLI find them |
| `Full` | The same agents, plus the runner and the `specforge` command in `~/.specforge/` |

`-AddToPath` changes your Windows user PATH so `specforge` works in any new
terminal. On Linux or macOS, or if you omit it, add the `bin` folder printed by
the script to your PATH yourself. If you set `COPILOT_HOME`, the script installs
the agents there instead.

### Check the installation

* **VS Code:** run **Chat: Open Customizations** from the Command Palette and
  open the **Agents** tab. Look for the four `spec-` agents.
* **Copilot CLI:** start `copilot` in your project folder and enter `/agent`.
* **Full edition:** open a new terminal and run `specforge help`. Restart VS Code
  first if you use its integrated terminal.

You can select `spec-prd-writer`, `spec-reviewer` and `spec-implementer`.
`spec-task-worker` is hidden from the agent dropdown because it starts automatically.

### Upgrade or remove

To upgrade, wait for any active run to stop, run `git pull` in the SpecForge
folder and repeat the install command. If you customized an agent, the script
saves your version next to it as a `.bak` file before replacing it.

To remove SpecForge, delete the four `spec-*.agent.md` files from the agents
folder, the `~/.specforge` folder and its PATH entry.

<details>
<summary>Install the agents by hand, or share them with your team</summary>

Copy the four `.agent.md` files from [the agents folder](.github/agents) to
`~/.copilot/agents/` for all your projects. To share them with everyone who
works on a repository, copy them to `.github/agents/` in that project and
commit them. Avoid keeping both: in Copilot CLI, personal agents take
precedence over project agents.

</details>

[Back to contents](#contents)

## Guided mode

You work with one agent per stage: **writer**, **reviewer**, then
**implementer**. Start each one in a new chat or session, in VS Code or a terminal.

### Start an agent in VS Code

1. Open your project's root folder with **File > Open Folder**.
2. Open the Chat view and select **New Chat** (`+`).
3. Open the **Session Target** control and choose **Copilot**. Don't use
   **Local**, which VS Code is retiring and which doesn't use the same agents folder.
4. Choose the agent for the stage from the **Agent** dropdown.
5. Enter your request. When VS Code asks you to approve a command or edit, read
   it before you accept.

Keep all three stages in the **same folder**. If you start a session in a
separate worktree or in the cloud, it won't see plan files you haven't committed.

### Start an agent in a terminal

From your project's root folder, run the command for the stage. Enter `/exit`
when the stage is finished.

| Stage | Command |
| --- | --- |
| Plan | `copilot --agent spec-prd-writer` |
| Review | `copilot --agent spec-reviewer` |
| Implement | `copilot --agent spec-implementer` |

### Step 1: Describe what you want

Start **spec-prd-writer**. For example, in an existing app that imports CSV files:

> Use guided mode. When someone imports a CSV with an empty row, show the row
> number and reject the import without saving any rows. Keep valid imports
> working. Include tests for both cases.

Answer the writer's questions. It creates `specs/PRD.md`, which describes what
to build, what not to change, the order of tasks and how to tell whether each
one works. The writer also requests an initial review. That review is not your approval.

### Step 2: Review and approve the plan

Start **spec-reviewer**:

> Review the plan with me. Show me what happens when an import fails, how
> we'll test it and which decisions are still open.

In VS Code, open `specs/PRD.md` and press `Ctrl+Shift+V` to read it as a
formatted preview next to the chat.

Request changes if the behavior isn't right. When you're satisfied, explicitly
approve the roadmap. The reviewer marks the PRD `finalized` and creates
`specs/PRD.lock.json`. If the lock is missing, repeat this step before coding.

### Step 3: Implement one feature

Start **spec-implementer**:

> Start with the first unfinished feature. Stop after that feature, don't
> commit, and show me the changed files and test results.

The implementer starts a fresh worker for each task, checks the result
independently and saves progress. In VS Code, the workers appear as subagents
in the chat, and you can open them to see what they did.

It can retry a failed task up to three attempts **including the first**. If the
plan is ambiguous, it stops for guidance instead of guessing. Ask for
`all-remaining` if you want it to continue across features.

### Step 4: Check the result

Read the verification report and try the feature yourself. In the example,
import a valid CSV, then one with an empty row. Check the reported row number
and confirm that the failed import saved nothing.

Then review the changes. In VS Code, open the **Source Control** view, which
lists new files too. In a terminal, use `git status --short` and `git diff`,
and open new files separately.

### Pause, resume or change the plan

| What you want | What to tell the implementer |
| --- | --- |
| Check progress without pausing | "Show the completed tasks, next task and remaining count." |
| Stop before more work starts | "Pause and show me what I can test." |
| Continue later | Start `spec-implementer` in a new chat and say "Resume from saved progress." |
| Change a requirement | "Pause and amend the PRD so blank lines at the end are allowed." Review and approve the change before resuming. |

[Back to contents](#contents)

## Automated mode

This walkthrough adds customer management, search and CSV export to an existing
project in `C:\projects\customer\MyProject`. You need the
[Full edition](#install-specforge) and a Git project with at least one commit.

```powershell
specforge init      # create a separate working folder
specforge plan      # describe what you want to build
specforge review    # review and approve the plan
specforge run       # implement it
```

> [!IMPORTANT]
> Copilot workers can edit files but cannot run shell commands in this mode.
> The runner executes the commands you approve, including generated tests, with
> your operating-system permissions. A separate Git folder is not a sandbox.
> Use trusted code and read every command before you confirm.

### Automated step 1: Create the working folder

```powershell
Set-Location 'C:\projects\customer\MyProject'
specforge init
Set-Location ..\MyProject-build
```

`init` checks your tools, then creates `MyProject-build` next to your project on
a new branch named `specforge-build`. This is a Git **worktree**: a second
folder based on your latest commit. Your original folder isn't changed, and
uncommitted work isn't copied. To choose other names, use
`specforge init --branch=customers --path=..\MyProject-customers`.

Install your application's dependencies in the new folder if needed. Run all
the remaining commands there, and don't edit its files during a run.

### Automated step 2: Describe what you want to build

```powershell
specforge plan "Let users create, view, edit and delete customers, search and filter the list, and export it to CSV. Follow the existing architecture."
```

Copilot opens with the right agent and instructions. Answer its questions, then
enter `/exit`. SpecForge checks the draft in `specs/PRD.md` automatically. If it
reports an error, run `specforge plan` again and paste the message.

### Automated step 3: Review and approve the plan

```powershell
specforge review
```

Check the task order, files, commands and recovery actions. Ask for changes, or
explicitly approve the plan, then enter `/exit`. The reviewer records your
approval in `specs/PRD.lock.json`.

### Automated step 4: Start the implementation

```powershell
specforge run
```

SpecForge shows the approved commands, scope and limits, then asks `Start? [y/N]`.
After you confirm, it works through the tasks in order. You don't launch
`spec-implementer` or `spec-task-worker`.

| Option | Effect |
| --- | --- |
| `all-remaining` | Default. Continue through every feature and the final checks. |
| `current-feature` | Stop after the first unfinished feature passes its checks. |
| `--commit` | Create a local commit per task. By default, changes stay uncommitted. |
| `--minutes=60` | Time budget for the approved plan. |
| `--calls=12` | Worker session limit, including test writing and repairs. |
| `--credits=5` | Copilot AI credit limit **per call**, not a total cost estimate. |

Each new task needs at least two calls, one for tests and one for code, so raise
the limits for a larger plan **on the first run**:

```powershell
specforge run --minutes=120 --calls=50
```

Limits persist for the same approved plan. Resuming doesn't replenish them.
After a crash, downtime counts against the running deadline.

### Use automated mode in VS Code

The runner is a command-line program, so you run it in VS Code's integrated
terminal and use the editor to follow the work.

1. Open `MyProject` in VS Code, then open a terminal with **Terminal > New Terminal**.
2. Run `specforge init`, then open the new folder in its own window:

   ```powershell
   code ..\MyProject-build
   ```

3. In the **new window's** terminal, run `specforge plan`, `specforge review` and
   `specforge run`. Copilot CLI opens inside the terminal for the first two.
4. Follow the changes in the **Source Control** view. Open a second terminal for
   `specforge status` or `specforge pause`.

Don't edit or stage files in this window during a run, and turn off extensions
that change files automatically. The runner stops if it finds edits it didn't expect.

<details>
<summary>Plan and review in the Chat view instead</summary>

In the `MyProject-build` window, start **spec-prd-writer** in a
[Copilot chat](#start-an-agent-in-vs-code):

> Create a PRD that is compatible with the local runner in automated mode. Use
> the README in my `~/.specforge` folder as the reference for the `specforge`
> block in section 9. I want to export the customer list to CSV.

Run `specforge validate` in the terminal and give any error to the writer. Then
start **spec-reviewer** in a new chat to approve the plan, and run
`specforge run` in the terminal.

</details>

### What happens automatically

```mermaid
flowchart TD
    plan[Check approved PRD and progress] --> task[Select next task in dependency order]
    task --> baseline[Check baseline or approved preflight]
    baseline --> tests[Worker writes tests]
    tests --> red{Expected failure confirmed?}
    red -->|No| stop[Stop and report the blocker]
    red -->|Yes| code[Fresh worker implements or repairs the change]
    code --> verify{Task and regression checks pass?}
    verify -->|Retry allowed| code
    verify -->|Blocked or attempts exhausted| stop
    verify -->|Yes| save[Save verified task and report progress]
    save -->|More tasks in feature| task
    save -->|Feature finished| accept[Run feature acceptance checks]
    accept -->|Passed, next feature in scope| task
    accept -->|Passed, scope ends here| idle[Wait for your next run]
    accept -->|Passed, all features done| final[Run final checks]
    final -->|Passed| done[Completed]
    accept -->|Failed| repair{Approved repair available?}
    final -->|Failed| repair
    repair -->|Yes| code
    repair -->|No| stop
```

The runner can retry an implementation up to **three attempts in total**.
It stops early on a repeated failure. A known environment issue can trigger
an approved remedy, but the runner won't invent a missing business decision,
expand permissions or skip a blocked task. See [Troubleshooting](#troubleshooting)
if a check fails, the budget runs out or the runner detects unexpected edits.

### Monitor, pause and resume

In a **second terminal**, open the same working folder:

```powershell
Set-Location 'C:\projects\customer\MyProject-build'
specforge status
```

To stop before the next worker starts, run `specforge pause`. When the runner
has stopped, or after a crash or reboot, continue with:

```powershell
specforge resume
```

`resume` keeps the same scope and commit choice. After a crash, first confirm
the previous worker has exited. The runner doesn't restart itself.

### Review the results

```powershell
specforge status
git status --short
git diff --stat
```

`completed` means the final checks passed. `idle` means the selected feature
passed and more work remains. Review the changes, open new files separately
(`git diff` doesn't show untracked files, but VS Code's Source Control view does) and try the customer workflow yourself.
Commit what you want to keep on `specforge-build` and merge it through your
normal review process. SpecForge never pushes or merges.

[Back to contents](#contents)

## Where your work is saved

Look in the `specs` folder of **your project**, not the SpecForge installation.
In automated mode, look in the `-build` folder instead.

| File | What it tells you | Who updates it |
| --- | --- | --- |
| `specs/PRD.md` | Requirements, decisions, tasks and tests | Writer and reviewer |
| `specs/PRD.lock.json` | Which version and exact contents you approved | Reviewer |
| `specs/progress.json` | What's done, what failed and where to resume | Implementer or runner |

Don't edit the lock or progress file to unblock a task. Changes to the PRD
invalidate its approval. Ask the reviewer to finalize it again. Keep progress
local and untracked: it can contain excerpts from command output.

[Back to contents](#contents)

## Troubleshooting

### Agents and setup

| What you see | What to do |
| --- | --- |
| No `spec-` agents in VS Code | Choose **Copilot** as the session target, start a new chat, and check the **Agents** tab in **Chat: Open Customizations**. If the list is empty, run `install.ps1` again. |
| No `spec-` agents in Copilot CLI | Restart `copilot` and enter `/agent`. If they're missing, run `install.ps1` again. |
| An old version of an agent runs | Look for copies in both `~/.copilot/agents/` and your project's `.github/agents/`. Remove the one you don't want or update both. |
| You can't select `spec-task-worker` | That's expected. The implementer or runner starts it. |
| `specforge` isn't recognized | Open a new terminal, or restart VS Code. If it still fails, add the `bin` folder printed by `install.ps1` to your PATH. |
| Missing PRD or stale approval | Confirm you opened the right folder. Use the writer for a missing plan or the reviewer for a missing or outdated lock. |

### Automated runs

| What you see | What to do |
| --- | --- |
| Run from the root of a dedicated linked Git worktree | Run `specforge init` if you haven't, then change to the `-build` folder it created. |
| Expected one `specforge` block | Use guided mode for a traditional PRD, or ask the writer to prepare a runner plan before approval. |
| No terminal to confirm this plan | In a script or CI, review `specforge next`, then pass its `sha256` as `specforge run --approved=<sha256>`. |
| `idle` | The selected feature is finished. Review it, then use `specforge run` for the next feature. |
| `blocked` | Read the reason with `specforge status`. If it shows `"retryable": true`, resolve the prerequisite and run `specforge resume --retry`. Otherwise see the steps below. |
| Unexpected edits or staged changes | Preserve your changes separately. Compare the checkout with the recorded state before restoring anything. The runner never resets your files. |
| `completed` | Review the changes and test evidence in the worktree. Commit any outstanding work and integrate the branch yourself. |

### When a blocked task needs a new plan

1. Preserve partial work separately. If a task is active, restore its pre-task
   files and original Git revision before releasing it. Do not discard unrelated edits.
2. Run `specforge release F01-T01`, replacing the example with the active
   task ID. This checks the restored files and releases the task for amendment.
   Skip this step if no task is active.
3. Run `specforge plan` with the change you need. Ask the writer to increase
   `revision` on each task whose meaning changed. Then run `specforge review`.
4. Run `specforge run` and confirm the new plan. It gets a new budget. The
   runner rechecks completed work, reopens changed tasks and retires removed tasks.

[Back to contents](#contents)

## Reference

### specforge commands

| Command | What it does |
| --- | --- |
| `specforge init [--branch=<name>] [--path=<folder>]` | Create a separate working folder for this project |
| `specforge plan ["request"]` | Draft or amend the PRD with Copilot, then validate it |
| `specforge review` | Review and approve the PRD with Copilot |
| `specforge run [scope] [limits] [--commit]` | Implement the approved plan. See [the options](#automated-step-4-start-the-implementation). |
| `specforge status` | Show progress without interrupting a run |
| `specforge pause` | Stop before the next worker starts |
| `specforge resume [--retry]` | Continue with the saved scope and commit choice |
| `specforge validate` | Check a draft plan without running its commands |
| `specforge next` | Show the next action, approved commands and fingerprint |
| `specforge release <task ID>` | Release an interrupted task before amending the plan |

### Runner plan format

You only need this to check a plan's details. The writer prepares it for you.

<details>
<summary>Show the specforge block format and rules</summary>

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

</details>

### Technical notes

The [runner](runner/cli.mjs) uses the [worker instructions](.github/agents/spec-task-worker.agent.md)
from its own installation. It locks the worktree during execution and saves
progress by atomic replacement. The preceding snapshot is `specforge.previous.json`
in the worktree-specific Git directory. Git-ignored files aren't compared.
The `specforge` command is a small launcher. From a checkout, `node runner/cli.mjs <command>`
does the same without installing. Before a first run, the approved PRD's SHA-256
fingerprint is confirmed interactively or passed with `--approved=`.
Exit codes: `0` for a successful command, `2` for a newly blocked run, `1` for
invalid input or execution errors.

To test SpecForge itself, run `node --test` from the **SpecForge checkout**.
The [offline tests](test) need PowerShell 7.4 and use temporary worktrees and scripted
workers without consuming Copilot credits. [CI](.github/workflows/runner.yml)
runs them on Windows and Linux.

[Back to contents](#contents)
