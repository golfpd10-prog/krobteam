#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
NORTH_DIR = PROJECT_ROOT / ".north"

PROJECT_INDEX_PATH = NORTH_DIR / "project-index.json"
PROJECT_CONTEXT_PATH = NORTH_DIR / "project-context.md"
SEARCH_SCRIPT_PATH = PROJECT_ROOT / "scripts" / "north-search.py"

DEFAULT_OUTPUT_PATH = NORTH_DIR / "task-context.md"

MAX_FILES = 8
MAX_LINES_PER_FILE = 240
MAX_TOTAL_CHARACTERS = 60000

STOP_WORDS = {
    "the",
    "and",
    "or",
    "of",
    "to",
    "in",
    "for",
    "with",
    "from",
    "that",
    "this",
    "which",
    "what",
    "where",
    "how",
    "ตรวจสอบ",
    "ว่า",
    "ใช้",
    "และ",
    "บันทึก",
    "ที่",
    "ไฟล์",
    "ใด",
    "บ้าง",
    "ของ",
    "ใน",
    "จาก",
    "ให้",
    "คือ",
    "มี",
    "ทำงาน",
}

TECHNICAL_PHRASES = [
    "company brain",
    "semantic search",
    "message_logs",
    "knowledge assistant",
    "knowledge base",
    "company-brain",
    "semanticSearch",
    "src/lib/db.ts",
    "sessions",
    "openai",
    "pgvector",
    "next.js",
    "postgresql",
]


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Build focused project context "
            "for a North development task"
        ),
    )

    parser.add_argument(
        "task",
        help="Development task or question for North",
    )

    parser.add_argument(
        "--max-files",
        type=int,
        default=MAX_FILES,
        help="Maximum number of source files to include",
    )

    parser.add_argument(
        "--output",
        default=str(DEFAULT_OUTPUT_PATH),
        help="Output Markdown file",
    )

    return parser.parse_args()


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return path.read_text(
            encoding="utf-8",
            errors="replace",
        )


def relative_path(path: Path) -> str:
    return path.relative_to(PROJECT_ROOT).as_posix()


def validate_environment() -> None:
    required_paths = [
        PROJECT_INDEX_PATH,
        PROJECT_CONTEXT_PATH,
        SEARCH_SCRIPT_PATH,
    ]

    missing_paths = [
        path
        for path in required_paths
        if not path.exists()
    ]

    if missing_paths:
        missing_text = "\n".join(
            f"- {relative_path(path)}"
            for path in missing_paths
        )

        raise FileNotFoundError(
            "Required North files are missing:\n"
            f"{missing_text}\n\n"
            "Run:\n"
            "python3 scripts/build-north-index.py"
        )


def build_search_queries(task: str) -> list[str]:
    normalized_task = task.strip()
    normalized_lower = normalized_task.casefold()

    queries: list[str] = []

    for phrase in TECHNICAL_PHRASES:
        if phrase.casefold() in normalized_lower:
            queries.append(phrase)

    tokens = re.findall(
        r"[A-Za-z_][A-Za-z0-9_.\-/]*|[\u0E00-\u0E7F]+",
        normalized_task,
    )

    for token in tokens:
        normalized_token = token.strip()

        if len(normalized_token) < 3:
            continue

        if normalized_token.casefold() in STOP_WORDS:
            continue

        queries.append(normalized_token)

    queries.append(normalized_task)

    unique_queries: list[str] = []
    seen: set[str] = set()

    for query in queries:
        key = query.casefold()

        if key in seen:
            continue

        seen.add(key)
        unique_queries.append(query)

    return unique_queries[:12]


def run_single_search(query: str) -> dict[str, Any]:
    result = subprocess.run(
        [
            sys.executable,
            str(SEARCH_SCRIPT_PATH),
            query,
            "--json",
            "--context",
            "4",
            "--limit",
            "50",
        ],
        cwd=PROJECT_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )

    if result.returncode != 0:
        raise RuntimeError(
            result.stderr.strip()
            or f'North search failed for query: "{query}"',
        )

    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError as error:
        raise RuntimeError(
            f'North search returned invalid JSON for query: "{query}"',
        ) from error


def merge_unique_items(
    items: list[dict[str, Any]],
    key_fields: tuple[str, ...],
) -> list[dict[str, Any]]:
    merged: list[dict[str, Any]] = []
    seen: set[tuple[Any, ...]] = set()

    for item in items:
        key = tuple(
            item.get(field)
            for field in key_fields
        )

        if key in seen:
            continue

        seen.add(key)
        merged.append(item)

    return merged


def run_search(task: str) -> dict[str, Any]:
    queries = build_search_queries(task)

    page_results: list[dict[str, Any]] = []
    api_route_results: list[dict[str, Any]] = []
    component_results: list[dict[str, Any]] = []
    indexed_file_results: list[dict[str, Any]] = []
    source_results: list[dict[str, Any]] = []

    query_summaries: list[dict[str, Any]] = []

    for query in queries:
        result = run_single_search(query)
        index_result = result.get("index", {})

        page_results.extend(
            index_result.get("pages", []),
        )

        api_route_results.extend(
            index_result.get("apiRoutes", []),
        )

        component_results.extend(
            index_result.get("components", []),
        )

        indexed_file_results.extend(
            index_result.get("files", []),
        )

        source_results.extend(
            result.get("source", []),
        )

        query_summaries.append(
            {
                "query": query,
                "summary": result.get("summary", {}),
            },
        )

    pages = merge_unique_items(
        page_results,
        ("route", "file"),
    )

    api_routes = merge_unique_items(
        api_route_results,
        ("route", "file"),
    )

    components = merge_unique_items(
        component_results,
        ("file",),
    )

    indexed_files = merge_unique_items(
        indexed_file_results,
        ("path",),
    )

    sources = merge_unique_items(
        source_results,
        ("file", "line"),
    )

    return {
        "query": task,
        "queries": queries,
        "summary": {
            "pageMatches": len(pages),
            "apiRouteMatches": len(api_routes),
            "componentMatches": len(components),
            "indexedFileMatches": len(indexed_files),
            "sourceMatches": len(sources),
        },
        "querySummaries": query_summaries,
        "index": {
            "pages": pages,
            "apiRoutes": api_routes,
            "components": components,
            "files": indexed_files,
        },
        "source": sources,
    }


def collect_candidate_files(
    search_result: dict[str, Any],
) -> list[str]:
    scores: dict[str, int] = {}

    def add_file(
        path: str | None,
        score: int,
    ) -> None:
        if not path:
            return

        scores[path] = scores.get(path, 0) + score

    index_result = search_result.get("index", {})

    for page in index_result.get("pages", []):
        add_file(page.get("file"), 8)

    for route in index_result.get("apiRoutes", []):
        add_file(route.get("file"), 10)

    for component in index_result.get(
        "components",
        [],
    ):
        add_file(component.get("file"), 9)

    for file_details in index_result.get(
        "files",
        [],
    ):
        add_file(file_details.get("path"), 6)

    for source_match in search_result.get(
        "source",
        [],
    ):
        add_file(source_match.get("file"), 4)

    source_scores = {
        path: score
        for path, score in scores.items()
        if path.startswith("src/")
    }

    effective_scores = (
        source_scores
        if source_scores
        else scores
    )

    ranked_files = sorted(
        effective_scores.items(),
        key=lambda item: (
            -item[1],
            item[0],
        ),
    )

    return [
        path
        for path, _score in ranked_files
        if not path.endswith("package-lock.json")
    ]


def build_line_ranges(
    search_result: dict[str, Any],
) -> dict[str, list[tuple[int, int]]]:
    ranges: dict[str, list[tuple[int, int]]] = {}

    for source_match in search_result.get(
        "source",
        [],
    ):
        file_path = source_match.get("file")
        line_number = source_match.get("line")

        if (
            not file_path
            or not isinstance(line_number, int)
        ):
            continue

        start_line = max(
            1,
            line_number - 30,
        )

        end_line = line_number + 60

        ranges.setdefault(
            file_path,
            [],
        ).append(
            (start_line, end_line),
        )

    return ranges


def merge_ranges(
    ranges: list[tuple[int, int]],
) -> list[tuple[int, int]]:
    if not ranges:
        return []

    ordered_ranges = sorted(ranges)
    merged: list[tuple[int, int]] = [
        ordered_ranges[0],
    ]

    for start_line, end_line in ordered_ranges[1:]:
        previous_start, previous_end = merged[-1]

        if start_line <= previous_end + 10:
            merged[-1] = (
                previous_start,
                max(previous_end, end_line),
            )
        else:
            merged.append(
                (start_line, end_line),
            )

    return merged


def extract_file_content(
    path: Path,
    requested_ranges: list[tuple[int, int]],
) -> str:
    lines = read_text(path).splitlines()

    if not requested_ranges:
        selected_lines = lines[
            :MAX_LINES_PER_FILE
        ]

        return "\n".join(
            f"{index + 1:4d} | {line}"
            for index, line in enumerate(
                selected_lines,
            )
        )

    merged_ranges = merge_ranges(
        requested_ranges,
    )

    output_lines: list[str] = []
    included_line_count = 0

    for start_line, end_line in merged_ranges:
        if (
            included_line_count
            >= MAX_LINES_PER_FILE
        ):
            break

        normalized_start = max(
            1,
            start_line,
        )

        normalized_end = min(
            len(lines),
            end_line,
        )

        remaining_lines = (
            MAX_LINES_PER_FILE
            - included_line_count
        )

        normalized_end = min(
            normalized_end,
            normalized_start
            + remaining_lines
            - 1,
        )

        if output_lines:
            output_lines.append("...")

        for line_number in range(
            normalized_start,
            normalized_end + 1,
        ):
            output_lines.append(
                f"{line_number:4d} | "
                f"{lines[line_number - 1]}",
            )

            included_line_count += 1

    return "\n".join(output_lines)


def build_context(
    task: str,
    search_result: dict[str, Any],
    max_files: int,
) -> str:
    project_context = read_text(
        PROJECT_CONTEXT_PATH,
    )

    candidate_files = collect_candidate_files(
        search_result,
    )

    line_ranges = build_line_ranges(
        search_result,
    )

    selected_files = candidate_files[
        :max_files
    ]

    sections: list[str] = [
        "# North Task Context",
        "",
        (
            "Generated: "
            f"{datetime.now(timezone.utc).isoformat()}"
        ),
        "",
        "## Task",
        "",
        task,
        "",
        "## Search Queries",
        "",
    ]

    for query in search_result.get(
        "queries",
        [],
    ):
        sections.append(f"- `{query}`")

    sections.extend(
        [
            "",
            "## Instructions",
            "",
            (
                "- Analyze the task using only "
                "the project context and source "
                "files below."
            ),
            (
                "- Do not guess database schema, "
                "APIs, columns, or project structure."
            ),
            (
                "- Reuse existing code before "
                "creating new code."
            ),
            (
                "- Database access must use "
                "`src/lib/db.ts`."
            ),
            (
                "- Do not change the main "
                "architecture."
            ),
            (
                "- Production deployment requires "
                "CEO approval."
            ),
            (
                "- Return complete file paths and "
                "complete file contents when "
                "editing code."
            ),
            "",
            "## Project Context",
            "",
            project_context.strip(),
            "",
            "## Selected Files",
            "",
        ],
    )

    total_characters = sum(
        len(section)
        for section in sections
    )

    if not selected_files:
        sections.extend(
            [
                (
                    "No directly related files "
                    "were found."
                ),
                "",
            ],
        )

    for file_path in selected_files:
        absolute_path = (
            PROJECT_ROOT / file_path
        )

        if not absolute_path.exists():
            continue

        extracted_content = extract_file_content(
            absolute_path,
            line_ranges.get(
                file_path,
                [],
            ),
        )

        file_section = "\n".join(
            [
                f"### `{file_path}`",
                "",
                "```text",
                extracted_content,
                "```",
                "",
            ],
        )

        if (
            total_characters
            + len(file_section)
            > MAX_TOTAL_CHARACTERS
        ):
            break

        sections.append(file_section)
        total_characters += len(
            file_section,
        )

    sections.extend(
        [
            "## Search Summary",
            "",
            "```json",
            json.dumps(
                search_result.get(
                    "summary",
                    {},
                ),
                ensure_ascii=False,
                indent=2,
            ),
            "```",
            "",
        ],
    )

    return "\n".join(sections)


def main() -> int:
    arguments = parse_arguments()

    if arguments.max_files < 1:
        print(
            (
                "--max-files must be "
                "greater than zero"
            ),
            file=sys.stderr,
        )

        return 2

    try:
        validate_environment()

        search_result = run_search(
            arguments.task,
        )

        context = build_context(
            task=arguments.task,
            search_result=search_result,
            max_files=arguments.max_files,
        )

        output_path = Path(
            arguments.output,
        )

        if not output_path.is_absolute():
            output_path = (
                PROJECT_ROOT / output_path
            )

        output_path.parent.mkdir(
            parents=True,
            exist_ok=True,
        )

        output_path.write_text(
            context,
            encoding="utf-8",
        )

        candidate_files = (
            collect_candidate_files(
                search_result,
            )
        )

        print(
            f"Created: "
            f"{relative_path(output_path)}",
        )

        print(
            "Search queries: "
            f"{len(search_result['queries'])}",
        )

        print(
            "Selected files: "
            f"{min(len(candidate_files), arguments.max_files)}",
        )

        print(
            f"Context size: "
            f"{len(context):,} characters",
        )

        return 0

    except (
        FileNotFoundError,
        RuntimeError,
        OSError,
    ) as error:
        print(
            str(error),
            file=sys.stderr,
        )

        return 1


if __name__ == "__main__":
    raise SystemExit(main())