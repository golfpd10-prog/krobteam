#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
INDEX_PATH = PROJECT_ROOT / ".north" / "project-index.json"

SEARCHABLE_SUFFIXES = {
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".json",
    ".css",
    ".md",
    ".py",
    ".sql",
}

IGNORED_DIRECTORIES = {
    ".git",
    ".next",
    ".north",
    "node_modules",
}

MAX_FILE_SIZE_BYTES = 1_000_000


def load_index() -> dict[str, Any]:
    if not INDEX_PATH.exists():
        raise FileNotFoundError(
            "North index not found. Run: "
            "python3 scripts/build-north-index.py"
        )

    return json.loads(
        INDEX_PATH.read_text(encoding="utf-8")
    )


def should_ignore(path: Path) -> bool:
    relative = path.relative_to(PROJECT_ROOT)

    return any(
        part in IGNORED_DIRECTORIES
        for part in relative.parts
    )


def collect_searchable_files() -> list[Path]:
    files: list[Path] = []

    for path in PROJECT_ROOT.rglob("*"):
        if not path.is_file():
            continue

        if should_ignore(path):
            continue

        if path.suffix not in SEARCHABLE_SUFFIXES:
            continue

        if path.stat().st_size > MAX_FILE_SIZE_BYTES:
            continue

        files.append(path)

    return sorted(files)


def read_lines(path: Path) -> list[str]:
    try:
        return path.read_text(
            encoding="utf-8",
        ).splitlines()
    except UnicodeDecodeError:
        return path.read_text(
            encoding="utf-8",
            errors="replace",
        ).splitlines()


def relative_path(path: Path) -> str:
    return path.relative_to(PROJECT_ROOT).as_posix()


def normalize_text(value: str) -> str:
    return value.casefold()


def matches_query(
    text: str,
    query: str,
    regex: bool,
) -> bool:
    if regex:
        return bool(
            re.search(
                query,
                text,
                flags=re.IGNORECASE,
            )
        )

    return normalize_text(query) in normalize_text(text)


def search_source(
    query: str,
    regex: bool,
    context_lines: int,
    limit: int,
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []

    for path in collect_searchable_files():
        lines = read_lines(path)

        for line_index, line in enumerate(lines):
            if not matches_query(
                line,
                query,
                regex,
            ):
                continue

            start_index = max(
                0,
                line_index - context_lines,
            )

            end_index = min(
                len(lines),
                line_index + context_lines + 1,
            )

            results.append(
                {
                    "file": relative_path(path),
                    "line": line_index + 1,
                    "match": line.strip(),
                    "contextStartLine": start_index + 1,
                    "context": lines[
                        start_index:end_index
                    ],
                }
            )

            if len(results) >= limit:
                return results

    return results


def search_index(
    index: dict[str, Any],
    query: str,
    regex: bool,
) -> dict[str, list[dict[str, Any]]]:
    matched_pages: list[dict[str, Any]] = []
    matched_routes: list[dict[str, Any]] = []
    matched_components: list[dict[str, Any]] = []
    matched_files: list[dict[str, Any]] = []

    for page in index.get("pages", []):
        haystack = " ".join(
            [
                page.get("route", ""),
                page.get("file", ""),
            ]
        )

        if matches_query(haystack, query, regex):
            matched_pages.append(page)

    for route in index.get("apiRoutes", []):
        haystack = " ".join(
            [
                route.get("route", ""),
                route.get("file", ""),
                " ".join(
                    route.get("methods", [])
                ),
                " ".join(
                    route.get(
                        "databaseTables",
                        [],
                    )
                ),
            ]
        )

        if matches_query(haystack, query, regex):
            matched_routes.append(route)

    for component in index.get(
        "components",
        [],
    ):
        haystack = " ".join(
            [
                component.get("file", ""),
                " ".join(
                    component.get(
                        "exportedFunctions",
                        [],
                    )
                ),
                " ".join(
                    component.get(
                        "imports",
                        [],
                    )
                ),
            ]
        )

        if matches_query(haystack, query, regex):
            matched_components.append(component)

    for file_details in index.get("files", []):
        haystack = " ".join(
            [
                file_details.get("path", ""),
                " ".join(
                    file_details.get(
                        "imports",
                        [],
                    )
                ),
                " ".join(
                    file_details.get(
                        "exportedFunctions",
                        [],
                    )
                ),
                " ".join(
                    file_details.get(
                        "exportedConstants",
                        [],
                    )
                ),
                " ".join(
                    file_details.get(
                        "environmentVariables",
                        [],
                    )
                ),
                " ".join(
                    file_details.get(
                        "databaseTables",
                        [],
                    )
                ),
            ]
        )

        if matches_query(haystack, query, regex):
            matched_files.append(file_details)

    return {
        "pages": matched_pages,
        "apiRoutes": matched_routes,
        "components": matched_components,
        "files": matched_files,
    }


def print_index_results(
    results: dict[str, list[dict[str, Any]]],
) -> None:
    if results["pages"]:
        print("===== PAGES =====")

        for page in results["pages"]:
            print(
                f"- {page['route']} -> {page['file']}"
            )

        print()

    if results["apiRoutes"]:
        print("===== API ROUTES =====")

        for route in results["apiRoutes"]:
            methods = ", ".join(
                route.get("methods", [])
            ) or "Unknown"

            print(
                f"- {methods} {route['route']} "
                f"-> {route['file']}"
            )

        print()

    if results["components"]:
        print("===== COMPONENTS =====")

        for component in results["components"]:
            exports = ", ".join(
                component.get(
                    "exportedFunctions",
                    [],
                )
            ) or "Unknown"

            print(
                f"- {component['file']} "
                f"(exports: {exports})"
            )

        print()

    if results["files"]:
        print("===== INDEXED FILES =====")

        for file_details in results["files"]:
            print(
                f"- {file_details['path']} "
                f"({file_details['lineCount']} lines)"
            )

        print()


def print_source_results(
    results: list[dict[str, Any]],
) -> None:
    if not results:
        return

    print("===== SOURCE MATCHES =====")

    for result in results:
        print()
        print(
            f"{result['file']}:{result['line']}"
        )

        for offset, line in enumerate(
            result["context"],
        ):
            line_number = (
                result["contextStartLine"]
                + offset
            )

            marker = (
                ">"
                if line_number == result["line"]
                else " "
            )

            print(
                f"{marker} {line_number:4d} | {line}"
            )


def build_json_output(
    query: str,
    index_results: dict[
        str,
        list[dict[str, Any]],
    ],
    source_results: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "query": query,
        "summary": {
            "pageMatches": len(
                index_results["pages"]
            ),
            "apiRouteMatches": len(
                index_results["apiRoutes"]
            ),
            "componentMatches": len(
                index_results["components"]
            ),
            "indexedFileMatches": len(
                index_results["files"]
            ),
            "sourceMatches": len(
                source_results
            ),
        },
        "index": index_results,
        "source": source_results,
    }


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Search North project index "
            "and Goblin AI source code"
        )
    )

    parser.add_argument(
        "query",
        help=(
            "Text or regular expression "
            "to search for"
        ),
    )

    parser.add_argument(
        "--regex",
        action="store_true",
        help="Treat query as a regular expression",
    )

    parser.add_argument(
        "--context",
        type=int,
        default=2,
        help=(
            "Number of context lines around "
            "each source match"
        ),
    )

    parser.add_argument(
        "--limit",
        type=int,
        default=30,
        help="Maximum number of source matches",
    )

    parser.add_argument(
        "--json",
        action="store_true",
        help="Output JSON instead of text",
    )

    return parser.parse_args()


def main() -> int:
    arguments = parse_arguments()

    if arguments.context < 0:
        print(
            "--context must be zero or greater",
            file=sys.stderr,
        )
        return 2

    if arguments.limit < 1:
        print(
            "--limit must be greater than zero",
            file=sys.stderr,
        )
        return 2

    try:
        index = load_index()
    except (
        FileNotFoundError,
        json.JSONDecodeError,
    ) as error:
        print(str(error), file=sys.stderr)
        return 1

    try:
        index_results = search_index(
            index=index,
            query=arguments.query,
            regex=arguments.regex,
        )

        source_results = search_source(
            query=arguments.query,
            regex=arguments.regex,
            context_lines=arguments.context,
            limit=arguments.limit,
        )
    except re.error as error:
        print(
            f"Invalid regular expression: {error}",
            file=sys.stderr,
        )
        return 2

    if arguments.json:
        print(
            json.dumps(
                build_json_output(
                    query=arguments.query,
                    index_results=index_results,
                    source_results=source_results,
                ),
                ensure_ascii=False,
                indent=2,
            )
        )

        return 0

    print(
        f'NORTH SEARCH: "{arguments.query}"'
    )
    print()

    print_index_results(index_results)
    print_source_results(source_results)

    total_matches = (
        len(index_results["pages"])
        + len(index_results["apiRoutes"])
        + len(index_results["components"])
        + len(index_results["files"])
        + len(source_results)
    )

    if total_matches == 0:
        print("No matches found.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())