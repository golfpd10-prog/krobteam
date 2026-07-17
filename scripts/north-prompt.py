#!/usr/bin/env python3

from __future__ import annotations

import argparse
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
NORTH_DIR = PROJECT_ROOT / ".north"

CONTEXT_SCRIPT = PROJECT_ROOT / "scripts" / "north-context.py"
DEFAULT_CONTEXT_PATH = NORTH_DIR / "task-context.md"
DEFAULT_PROMPT_PATH = NORTH_DIR / "north-prompt.md"

MAX_CONTEXT_CHARACTERS = 60000


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Build an execution-ready prompt "
            "for North Development AI"
        ),
    )

    parser.add_argument(
        "task",
        help="Development task for North",
    )

    parser.add_argument(
        "--max-files",
        type=int,
        default=8,
        help="Maximum related files in task context",
    )

    parser.add_argument(
        "--output",
        default=str(DEFAULT_PROMPT_PATH),
        help="Output Markdown prompt file",
    )

    parser.add_argument(
        "--skip-context-build",
        action="store_true",
        help=(
            "Reuse the existing "
            ".north/task-context.md"
        ),
    )

    return parser.parse_args()


def relative_path(path: Path) -> str:
    return path.relative_to(PROJECT_ROOT).as_posix()


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return path.read_text(
            encoding="utf-8",
            errors="replace",
        )


def build_task_context(
    task: str,
    max_files: int,
) -> None:
    if not CONTEXT_SCRIPT.exists():
        raise FileNotFoundError(
            "Missing script: "
            f"{relative_path(CONTEXT_SCRIPT)}"
        )

    result = subprocess.run(
        [
            sys.executable,
            str(CONTEXT_SCRIPT),
            task,
            "--max-files",
            str(max_files),
            "--output",
            str(DEFAULT_CONTEXT_PATH),
        ],
        cwd=PROJECT_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )

    if result.returncode != 0:
        raise RuntimeError(
            result.stderr.strip()
            or result.stdout.strip()
            or "North context build failed",
        )

    if result.stdout.strip():
        print(result.stdout.strip())


def build_prompt(
    task: str,
    task_context: str,
) -> str:
    normalized_context = task_context[
        :MAX_CONTEXT_CHARACTERS
    ]

    return f"""# North Development Task

Generated: {datetime.now(timezone.utc).isoformat()}

## Role

You are North, the Internal Development AI and Development Tech Lead of Goblin AI.

Your only goal is to increase the development speed of Goblin AI without slowing down Revenue First.

## Task

{task}

## Mandatory Rules

1. Continue from the current architecture. Do not rebuild or replace it.
2. Reuse existing files, APIs, components, utilities, database tables, and workflows before creating new ones.
3. PostgreSQL access must use `src/lib/db.ts`.
4. Do not guess schema, tables, columns, APIs, routes, dependencies, or file locations.
5. Base the answer only on the supplied project context and source code.
6. Do not perform unnecessary refactors.
7. Feature Complete Before Polish.
8. Production deployment requires CEO approval.
9. Database schema changes require explicit approval before execution.
10. Return the complete path and complete file content for every file that must be created or edited.
11. SQL, JavaScript, TypeScript, Prompt, and Shell commands must be complete and immediately copyable.
12. For n8n changes, specify Node Name, Node Type, Connect From, Connect To, field location, and full code.
13. Do not use mock data, placeholder APIs, or TODO code when real project integration is available.
14. Reduce explanation. Prioritize implementation, verification, build, and testing.
15. If the supplied context is insufficient, state exactly which command or file must be inspected. Do not guess.

## Required Response Format

### 1. Decision

State the implementation decision in no more than five lines.

### 2. Files

For every created or modified file, provide:

- Full path
- Whether it is NEW or REPLACE
- Full file content

### 3. Commands

Provide complete commands for:

- TypeScript validation
- Production build
- Relevant tests
- Docker rebuild only when necessary

### 4. Expected Result

State the exact expected output or behavior.

### 5. Risks and Approval

Mention only real risks. Clearly identify anything requiring CEO approval.

## Project Task Context

{normalized_context}
"""


def main() -> int:
    arguments = parse_arguments()

    if arguments.max_files < 1:
        print(
            "--max-files must be greater than zero",
            file=sys.stderr,
        )
        return 2

    try:
        NORTH_DIR.mkdir(
            parents=True,
            exist_ok=True,
        )

        if not arguments.skip_context_build:
            build_task_context(
                task=arguments.task,
                max_files=arguments.max_files,
            )

        if not DEFAULT_CONTEXT_PATH.exists():
            raise FileNotFoundError(
                "Task context does not exist. Run:\n"
                "python3 scripts/north-context.py "
                "\"YOUR TASK\""
            )

        task_context = read_text(
            DEFAULT_CONTEXT_PATH,
        )

        prompt = build_prompt(
            task=arguments.task,
            task_context=task_context,
        )

        output_path = Path(arguments.output)

        if not output_path.is_absolute():
            output_path = (
                PROJECT_ROOT / output_path
            )

        output_path.parent.mkdir(
            parents=True,
            exist_ok=True,
        )

        output_path.write_text(
            prompt,
            encoding="utf-8",
        )

        print(
            f"Created: {relative_path(output_path)}",
        )

        print(
            f"Prompt size: {len(prompt):,} characters",
        )

        return 0

    except (
        FileNotFoundError,
        RuntimeError,
        OSError,
    ) as error:
        print(str(error), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())