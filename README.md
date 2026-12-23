---
title: SpecForge
description: A four-agent workflow for turning a product idea into a reviewed specification and verified implementation.
---

# SpecForge

Forge an idea into working software, one verified task at a time.

Spec-driven agents turn a project idea into an implementation through a reviewed
Product Requirements Document (PRD). Four GitHub Copilot custom agents divide the
work between specification, review, orchestration, and coding. You approve the
PRD before implementation begins and can pause or request changes as work
progresses.

The workflow is also inspired by the [Ralph loop](https://github.com/snarktank/ralph)
and [Geoffrey Huntley's original Ralph technique](https://ghuntley.com/ralph/):
repeated agent iterations carry progress through files rather than relying on
one long conversation. This project adapts that idea with an approved PRD,
task-specific workers, and independent verification.

## What is a PRD?

A **Product Requirements Document** describes what to build, why it matters,
and how to tell whether it works. It makes the agreement between you and the
agents explicit instead of relying on conversational context.

In this workflow, `specs/PRD.md` contains the project's vision and scope,
sources, open decisions, technical context, and measurable requirements. It
also contains an ordered feature roadmap. Each feature has acceptance criteria
and a sequence of small tasks with dependencies, a definition of done, tests,
and verification steps.

For example, a feature might require a user to create an account. Its acceptance
criteria describe the observable result, while its tasks specify the individual
changes and checks needed to deliver it. Requirements are linked to their
acceptance criteria, tasks, and verification so that the implementation can
be checked against the original intent.

## Agent architecture

The agents are instruction files in [`.github/agents`](.github/agents). They
have separate responsibilities and communicate through project files and
structured reports:

| Agent | Responsibility | How it is used |
| --- | --- | --- |
| [`spec-prd-writer`](.github/agents/spec-prd-writer.agent.md) | Creates or amends the PRD, then requests a review. It does not write product code. | Select it for a new idea or a PRD change. |
| [`spec-reviewer`](.github/agents/spec-reviewer.agent.md) | Checks the PRD, fixes objective issues, guides you through open decisions, and finalizes it only with your approval. | Select it to review and approve the PRD. The writer also calls it for a review pass. |
| [`spec-implementer`](.github/agents/spec-implementer.agent.md) | Orchestrates the task loop, independently verifies work, and records progress. | Select it after the PRD is finalized. |
| [`spec-task-worker`](.github/agents/spec-task-worker.agent.md) | Implements and tests exactly one task, then returns a `TASK_REPORT`. | Started by the implementer in a fresh subagent session; not selected directly. |

```mermaid
flowchart TD
    subgraph Define["1. Define and approve"]
        direction TB
        idea(["Your idea"]) --> writer["PRD writer<br/>Drafts or amends the PRD"]
        writer -->|PRD| reviewer["Reviewer<br/>Reviews and resolves open decisions"]
        reviewer --> approval{"You approve<br/>the PRD?"}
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
        verify -->|Pass| continue{"Continue?"}
        continue -->|Next task| implementer
        continue -->|Pause or stop| paused(["Pause / stop"])
        verify -->|"Fail: retry (up to 3 attempts)"| worker
        verify -->|"Blocked or attempts exhausted"| guidance["Ask for guidance"]
        guidance --> paused
    end

    classDef start fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e,stroke-width:2px
    classDef agent fill:#eef2ff,stroke:#6366f1,color:#312e81
    classDef decision fill:#fff7ed,stroke:#f97316,color:#7c2d12,stroke-width:2px
    classDef artifact fill:#f3e8ff,stroke:#9333ea,color:#581c87
    classDef verify fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef warning fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
    classDef stop fill:#f1f5f9,stroke:#64748b,color:#1e293b

    class idea start
    class writer,reviewer,implementer,worker agent
    class approval,continue decision
    class finalized,progress,report artifact
    class verify verify
    class guidance warning
    class paused stop
```

The fresh worker session limits the context carried from previous tasks. The
worker receives the PRD, task ID, read-only progress file, and relevant attempt
information; it also inspects the code on disk. The implementer does not treat
the worker's report as proof: it checks the work itself before recording
completion.

## Workflow

### 1. Create and review the PRD

Start `spec-prd-writer` and describe the problem, users, and desired outcome.
The writer inspects the project, asks about material gaps, verifies external
dependencies where possible, and creates `specs/PRD.md`. Unknowns are recorded
as open questions, unverified items, or explicitly identified assumptions
rather than presented as facts. The writer then asks the reviewer for a review
pass.

Select `spec-reviewer` to finalize the PRD. It reviews the document, explains
outstanding decisions and trade-offs, and records your answers. It presents
the final roadmap and asks for explicit approval. Only then does it mark the
PRD finalized and create or update the lock file.

### 2. Run the implementation loop

Select `spec-implementer` after finalization. On the first run, it asks where to
start, whether to work on the current feature or all remaining features, and,
in a Git repository, whether you want a commit per task. It does not commit
without your opt-in.

For each task, the implementer follows this loop:

1. Check that the PRD is finalized and matches its approval lock. Load progress
   and select the next unfinished task whose dependencies are complete.
2. Record that the task is in progress, then start a fresh worker session for
   that task.
3. The worker checks the PRD lock, runs the baseline, writes the required tests,
   implements the task, runs its verification and regression checks, and
   returns a `TASK_REPORT`.
4. The implementer independently runs the task and regression checks, checks
   the definition of done and changed files, and looks for stubs or invalid
   changes to workflow files.
5. If verification succeeds, record the evidence and mark the task done.
   Otherwise, retry in a fresh session with the failure evidence, up to three
   attempts. An insufficient or contradictory PRD blocks the task instead of
   being guessed around. After each completed task, report the next eligible
   task and its objectives, plus the number of tasks still unfinished across
   the full PRD.
6. When a feature is complete, verify its acceptance criteria. Continue to the
   next feature if the selected scope permits it; otherwise stop at the feature
   boundary. When all features are complete, run the full verification again.

The loop stops when the selected scope is complete, you pause it, or a task is
blocked. A blocked task requires your guidance, a PRD change, or a decision to
stop; it is not silently skipped.

### 3. Pause, resume, or change direction

Ask the implementer to pause, stop, show status, or show what is implemented.
It stops starting new tasks and builds a report from the files on disk, including
completed work, verification results, and remaining work. You can continue,
request a PRD change, or stop.

Progress is saved after status changes. On resume, the implementer reads
`specs/progress.json` and checks the actual project state if a task was
interrupted; an in-flight task is not assumed to be complete.

If requirements change, the writer amends the PRD, the reviewer reviews it,
and you approve it again. The implementer checks the new lock and reconciles
progress: added tasks become pending, completed tasks affected by changes need
rework, and removed tasks become obsolete while their history is retained.

## Project files and safeguards

These files are created in the root of the project being built, not in this
agent repository unless it is also your target project.

| File | Owner | Purpose |
| --- | --- | --- |
| `specs/PRD.md` | Writer and reviewer | Requirements, decisions, ordered features and tasks, verification, and change history. |
| `specs/PRD.lock.json` | Reviewer | Approved PRD version, SHA-256 hash, and approval evidence. |
| `specs/progress.json` | Implementer | Task and feature status, verification evidence, settings, and resume history. |

The implementer checks the finalized status, version, and SHA-256 hash against
the lock before running; the worker also checks finalized status and hash.
Editing the PRD invalidates the hash. A missing or stale lock requires reviewer
finalization and explicit approval of the current document, even if the PRD
already says it is finalized. Do not create or refresh the lock manually to
bypass that review.

These safeguards are instructions followed by the agents, not a substitute for
reviewing the resulting code and verification evidence yourself.

## Install

Use the four files in `.github/agents/` as project-level agents. To use them
across projects, copy them to `~/.copilot/agents/`; a user-level agent with the
same ID overrides the project-level agent.

## Get started

From the root of the project you want to build, launch the agents in order:

```text
copilot --agent spec-prd-writer
copilot --agent spec-reviewer
copilot --agent spec-implementer
```

Describe your idea to the writer, review and approve the PRD with the reviewer,
then choose the implementation scope with the implementer. The implementer
starts workers as needed; you do not launch `spec-task-worker` yourself.

When the reviewer runs as a subagent and needs your input, it returns questions
to its caller to relay to you. Select the reviewer directly for interactive
finalization.
