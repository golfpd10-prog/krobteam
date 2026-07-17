#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import re
import shlex
import sys
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
PACKAGE_JSON_PATH = PROJECT_ROOT / "package.json"
DEFAULT_RESPONSE_PATH = (
    PROJECT_ROOT / ".north" / "north-response.md"
)

SHELL_BLOCK_PATTERN = re.compile(
    r"```(?:bash|sh|shell)\s*\n([\s\S]*?)\n```",
    re.IGNORECASE,
)

NPM_RUN_PATTERN = re.compile(
    r"(?:^|[;&|]\s*)npm\s+run\s+([A-Za-z0-9:_-]+)",
)

NPM_DIRECT_PATTERN = re.compile(
    r"(?:^|[;&|]\s*)npm\s+([A-Za-z0-9:_-]+)",
)

IGNORED_NPM_COMMANDS = {
    "install",
    "i",
    "ci",
    "init",
    "exec",
    "help",
    "version",
    "view",
    "list",
    "ls",
    "outdated",
    "audit",
    "cache",
    "config",
    "publish",
    "pack",
    "link",
    "unlink",
}


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Validate commands in a North response "
            "against the actual Goblin AI project"
        ),
    )

    parser.add_argument(
        "response",
        nargs="?",
        default=str(DEFAULT_RESPONSE_PATH),
        help=(
            "North response Markdown file. "
            "Default: .north/north-response.md"
        ),
    )

    return parser.parse_args()


def resolve_path(value: str) -> Path:
    path = Path(value)

    if not path.is_absolute():
        path = PROJECT_ROOT / path

    return path


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return path.read_text(
            encoding="utf-8",
            errors="replace",
        )


def load_package_json() -> dict[str, Any]:
    if not PACKAGE_JSON_PATH.exists():
        raise FileNotFoundError(
            f"Missing package.json: {PACKAGE_JSON_PATH}",
        )

    return json.loads(
        PACKAGE_JSON_PATH.read_text(
            encoding="utf-8",
        ),
    )


def extract_shell_commands(
    content: str,
) -> list[tuple[int, str]]:
    commands: list[tuple[int, str]] = []

    for block_match in SHELL_BLOCK_PATTERN.finditer(
        content,
    ):
        block_start_line = (
            content.count(
                "\n",
                0,
                block_match.start(),
            )
            + 1
        )

        block = block_match.group(1)
        current_command: list[str] = []
        command_start_line: int | None = None

        for offset, raw_line in enumerate(
            block.splitlines(),
            start=1,
        ):
            stripped_line = raw_line.strip()

            if (
                not stripped_line
                or stripped_line.startswith("#")
            ):
                continue

            if command_start_line is None:
                command_start_line = (
                    block_start_line + offset
                )

            if stripped_line.endswith("\\"):
                current_command.append(
                    stripped_line[:-1].rstrip(),
                )

                continue

            current_command.append(stripped_line)

            commands.append(
                (
                    command_start_line,
                    " ".join(current_command),
                ),
            )

            current_command = []
            command_start_line = None

        if current_command:
            commands.append(
                (
                    command_start_line
                    or block_start_line,
                    " ".join(current_command),
                ),
            )

    return commands


def validate_npm_commands(
    commands: list[tuple[int, str]],
    package_scripts: set[str],
) -> list[str]:
    violations: list[str] = []

    for line_number, command in commands:
        for script_name in NPM_RUN_PATTERN.findall(
            command,
        ):
            if script_name not in package_scripts:
                violations.append(
                    f'Unknown npm script "{script_name}" '
                    f"at response line {line_number}. "
                    f"Available scripts: "
                    f"{', '.join(sorted(package_scripts))}",
                )

        direct_matches = NPM_DIRECT_PATTERN.findall(
            command,
        )

        for direct_command in direct_matches:
            normalized_command = (
                direct_command.strip().casefold()
            )

            if normalized_command == "run":
                continue

            if normalized_command in IGNORED_NPM_COMMANDS:
                continue

            if normalized_command in package_scripts:
                continue

            violations.append(
                f'Unsupported direct npm command '
                f'"npm {direct_command}" '
                f"at response line {line_number}. "
                f'Use "npm run <script>" only when the '
                f"script exists in package.json.",
            )

    return violations


def validate_command_syntax(
    commands: list[tuple[int, str]],
) -> list[str]:
    violations: list[str] = []

    for line_number, command in commands:
        try:
            shlex.split(command)
        except ValueError as error:
            violations.append(
                f"Invalid shell syntax at response "
                f"line {line_number}: {error}",
            )

    return violations


def main() -> int:
    arguments = parse_arguments()
    response_path = resolve_path(
        arguments.response,
    )

    if not response_path.exists():
        print(
            f"Response file not found: {response_path}",
            file=sys.stderr,
        )

        return 2

    try:
        package_json = load_package_json()
    except (
        FileNotFoundError,
        json.JSONDecodeError,
    ) as error:
        print(str(error), file=sys.stderr)
        return 2

    package_scripts = set(
        package_json.get("scripts", {}).keys(),
    )

    content = read_text(response_path)
    commands = extract_shell_commands(content)

    violations = [
        *validate_command_syntax(commands),
        *validate_npm_commands(
            commands,
            package_scripts,
        ),
    ]

    print(
        "===== NORTH COMMAND VALIDATION =====",
    )

    print(f"File: {response_path}")
    print(f"Commands detected: {len(commands)}")
    print(
        "Available npm scripts: "
        + ", ".join(
            sorted(package_scripts),
        ),
    )

    if not violations:
        print("Status: PASS")
        print(
            "All detected commands match the "
            "current project configuration.",
        )

        return 0

    print("Status: FAIL")
    print(f"Violations: {len(violations)}")
    print()

    for index, violation in enumerate(
        violations,
        start=1,
    ):
        print(f"{index}. {violation}")

    print()
    print(
        "Do not execute commands from this response.",
    )

    return 1


if __name__ == "__main__":
    raise SystemExit(main())