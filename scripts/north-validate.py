#!/usr/bin/env python3

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_RESPONSE_PATH = (
    PROJECT_ROOT / ".north" / "north-response.md"
)

FORBIDDEN_PATTERNS: tuple[
    tuple[str, re.Pattern[str]],
    ...,
] = (
    (
        "ellipsis placeholder",
        re.compile(
            r"(^|\n)\s*(?:\.\.\.|…)\s*"
            r"(?:rest|remaining|unchanged|code|file)?",
            re.IGNORECASE,
        ),
    ),
    (
        "rest of file unchanged",
        re.compile(
            r"rest\s+of\s+(?:the\s+)?file"
            r"\s+(?:remains?\s+)?unchanged",
            re.IGNORECASE,
        ),
    ),
    (
        "only replace instruction",
        re.compile(
            r"only\s+replace\s+",
            re.IGNORECASE,
        ),
    ),
    (
        "remove local definition instruction",
        re.compile(
            r"remove\s+(?:the\s+)?local\s+"
            r"(?:definition|definitions|type|types)",
            re.IGNORECASE,
        ),
    ),
    (
        "example usage instead of implementation",
        re.compile(
            r"example\s+usage",
            re.IGNORECASE,
        ),
    ),
    (
        "todo placeholder",
        re.compile(
            r"\bTODO\b",
            re.IGNORECASE,
        ),
    ),
    (
        "implementation omitted",
        re.compile(
            r"(?:implementation|content|code)"
            r"\s+(?:is\s+)?omitted",
            re.IGNORECASE,
        ),
    ),
    (
        "same as existing file",
        re.compile(
            r"same\s+as\s+(?:the\s+)?"
            r"(?:existing|current)\s+file",
            re.IGNORECASE,
        ),
    ),
)

FILE_SECTION_PATTERN = re.compile(
    r"^####?\s+`?([^`\n]+?)`?"
    r"\s+\((NEW|REPLACE|MODIFY)\)\s*$",
    re.IGNORECASE | re.MULTILINE,
)

CODE_BLOCK_PATTERN = re.compile(
    r"```(?:typescript|tsx|javascript|jsx|python|"
    r"sql|bash|shell|text)?\s*\n"
    r"([\s\S]*?)\n```",
    re.IGNORECASE,
)

PATH_PATTERN = re.compile(
    r"(?:^|[\s`])"
    r"((?:src|scripts|docker|migrations|workflows)"
    r"/[A-Za-z0-9_./\-\[\]]+"
    r"\.[A-Za-z0-9]+)"
)

MINIMUM_COMPLETE_FILE_LINES = 8


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Validate a North response against "
            "Goblin AI development rules"
        ),
    )

    parser.add_argument(
        "response",
        nargs="?",
        default=str(DEFAULT_RESPONSE_PATH),
        help=(
            "North Markdown response to validate. "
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


def find_forbidden_content(
    content: str,
) -> list[str]:
    violations: list[str] = []

    for label, pattern in FORBIDDEN_PATTERNS:
        match = pattern.search(content)

        if not match:
            continue

        line_number = (
            content.count(
                "\n",
                0,
                match.start(),
            )
            + 1
        )

        matched_text = (
            match.group(0)
            .strip()
            .replace("\n", " ")
        )

        violations.append(
            f"{label} at line {line_number}: "
            f"{matched_text[:160]}"
        )

    return violations


def contains_file_edit_intent(
    content: str,
) -> bool:
    edit_words = re.search(
        r"\b(?:NEW|REPLACE|MODIFY|CREATE|EDIT)\b",
        content,
        flags=re.IGNORECASE,
    )

    source_paths = PATH_PATTERN.findall(content)

    return bool(edit_words and source_paths)


def validate_file_sections(
    content: str,
) -> list[str]:
    violations: list[str] = []

    if not contains_file_edit_intent(content):
        return violations

    file_sections = list(
        FILE_SECTION_PATTERN.finditer(content),
    )

    if not file_sections:
        violations.append(
            "Response proposes file changes but does "
            "not use explicit file headers in the form "
            "`#### path (NEW|REPLACE|MODIFY)`."
        )

        return violations

    for index, section in enumerate(file_sections):
        file_path = section.group(1).strip()
        action = section.group(2).upper()

        section_start = section.end()

        if index + 1 < len(file_sections):
            section_end = file_sections[
                index + 1
            ].start()
        else:
            section_end = len(content)

        section_content = content[
            section_start:section_end
        ]

        code_blocks = CODE_BLOCK_PATTERN.findall(
            section_content,
        )

        if not code_blocks:
            violations.append(
                f"{file_path} ({action}) has no "
                "complete code block."
            )

            continue

        largest_code_block = max(
            code_blocks,
            key=len,
        )

        code_line_count = len(
            [
                line
                for line in largest_code_block.splitlines()
                if line.strip()
            ],
        )

        if (
            action in {"NEW", "REPLACE"}
            and code_line_count
            < MINIMUM_COMPLETE_FILE_LINES
        ):
            violations.append(
                f"{file_path} ({action}) contains only "
                f"{code_line_count} non-empty code lines; "
                "the complete file is likely missing."
            )

        for label, pattern in FORBIDDEN_PATTERNS:
            if pattern.search(largest_code_block):
                violations.append(
                    f"{file_path} ({action}) contains "
                    f"forbidden placeholder: {label}."
                )

    return violations


def validate_required_sections(
    content: str,
) -> list[str]:
    required_headings = (
        "### 1. Decision",
        "### 2. Files",
        "### 3. Commands",
        "### 4. Expected Result",
        "### 5. Risks and Approval",
    )

    violations: list[str] = []

    for heading in required_headings:
        if heading.casefold() not in content.casefold():
            violations.append(
                f"Missing required section: {heading}"
            )

    return violations


def main() -> int:
    arguments = parse_arguments()
    response_path = resolve_path(arguments.response)

    if not response_path.exists():
        print(
            f"Response file not found: {response_path}",
            file=sys.stderr,
        )

        return 2

    content = read_text(response_path)

    if not content.strip():
        print(
            "North response is empty.",
            file=sys.stderr,
        )

        return 2

    violations = [
        *validate_required_sections(content),
        *find_forbidden_content(content),
        *validate_file_sections(content),
    ]

    print("===== NORTH RESPONSE VALIDATION =====")
    print(f"File: {response_path}")
    print(
        f"Size: {len(content):,} characters",
    )

    if not violations:
        print("Status: PASS")
        print(
            "North response follows the current "
            "execution-format rules."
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
        "Do not apply code from this response. "
        "Regenerate it with complete files."
    )

    return 1


if __name__ == "__main__":
    raise SystemExit(main())