---
title: SpecForge
description: Turn an idea into a plan you approve, then let GitHub Copilot or Claude Code implement and test one task at a time.
---

# SpecForge

Forge an idea into working software, one verified task at a time.

Spec-driven agents turn a project idea into an implementation through a reviewed
Product Requirements Document (PRD). Four custom agents divide the
work between specification, review, orchestration, and coding. You approve the
PRD before implementation begins and can pause or request changes as work
progresses.

The workflow is inspired by the [Ralph loop](https://github.com/snarktank/ralph)
and [Geoffrey Huntley's original Ralph technique](https://ghuntley.com/ralph/).
Each iteration picks up progress from files rather than relying on one long
conversation. SpecForge adapts that idea with an approved PRD, fresh workers
for individual tasks, and independent verification before moving on.

## Choose your guide

SpecForge works with **GitHub Copilot** and **Claude Code**, and the workflow is
the same. Pick the tool you use and follow its guide from installation to your
first finished feature:

| | GitHub Copilot | Claude Code |
| --- | --- | --- |
| **Start here** | **[Open the GitHub Copilot guide](docs/copilot.md)** | **[Open the Claude Code guide](docs/claude-code.md)** |
| Work in | VS Code chat or Copilot CLI | Claude Code in a terminal, including the one in VS Code |
| You need | GitHub Copilot access | Claude Code, signed in |
| Install with | `./install.ps1 -Tool Copilot` | `./install.ps1 -Tool Claude` |

Use both? Run `./install.ps1 -Tool Both`, then choose for each project.

## How it works

### What is a PRD?

A **Product Requirements Document** describes what to build, why it matters,
and how to tell whether it works. It makes the agreement between you and the
agents explicit instead of relying on conversational context.

In SpecForge, `specs/PRD.md` contains the project's goals, scope, sources,
open decisions and technical requirements. It also contains an ordered feature
roadmap. Each feature has acceptance criteria and a sequence of small tasks
with dependencies, a definition of done, tests and verification steps.

For example, a CSV import might have to reject an
empty row without saving any data. That's an acceptance criterion. The tasks
describe how to implement and test that behavior, including checking that valid
imports still work.

### Agents and workflow

| Agent | Responsibility | When to use it |
| --- | --- | --- |
| `spec-prd-writer` | Drafts or amends the PRD, then requests a review. | Start here with a new idea or a change to the plan. |
| `spec-reviewer` | Checks the PRD, helps resolve open decisions and records your approval. | Use it to review and finalize the plan. |
| `spec-implementer` | Selects tasks, verifies the work independently and saves progress. | Use it after approval to start or resume implementation. |
| `spec-task-worker` | Implements and tests one task in a fresh session, then returns a `TASK_REPORT`. | The implementer starts it automatically. |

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

### Guided or automated mode

Both guides cover two ways to implement the approved plan:

| | Guided mode | Automated mode |
| --- | --- | --- |
| Best for | First-time use, interactive decisions or manual checks | Tasks with command-based checks and explicit time and AI usage limits |
| After approval | Start `spec-implementer`. | Run `specforge run` and confirm the commands it shows you. |
| Task selection, checks, retries and progress | The agents follow the workflow instructions. | A local Node.js runner enforces the approved sequence, runs checks and limits retries. AI workers only edit files. |
| Where work happens | Your project folder | A separate Git working folder created by `specforge init` |
| When work stops | Scope complete, pause or a blocker | The same conditions, plus exhausted limits or unexpected edits |

## Contribute to SpecForge

| Path | Contents |
| --- | --- |
| [`templates/`](templates) | The single source for the agents and the two guides. **Edit these files.** |
| [`.github/agents/`](.github/agents), [`docs/copilot.md`](docs/copilot.md) | Generated for GitHub Copilot |
| [`.claude/agents/`](.claude/agents), [`docs/claude-code.md`](docs/claude-code.md) | Generated for Claude Code |
| [`runner/`](runner) | The `specforge` command. [`tools.mjs`](runner/tools.mjs) contains everything specific to one tool. |
| [`docs/runner-plan.md`](docs/runner-plan.md) | Plan format and technical notes for automated mode, shared by both tools |
| [`install.ps1`](install.ps1) | Installer for either tool or both |

After editing a template, run `node scripts/build.mjs`, then `node --test`
(PowerShell 7.4 required). The tests fail if a generated file is out of date.
They use scripted workers, so they need no account and cost nothing.
[CI](.github/workflows/runner.yml) runs them on Windows and Linux.
