#!/usr/bin/env python3

from __future__ import annotations

import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SOURCE_ROOT = PROJECT_ROOT / "src"
NORTH_ROOT = PROJECT_ROOT / ".north"

IGNORED_DIRECTORIES = {
    ".git",
    ".next",
    ".north",
    "node_modules",
}

SOURCE_SUFFIXES = {
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".json",
    ".css",
    ".mjs",
}

TABLE_PATTERN = re.compile(
    r"\b(?:FROM|JOIN|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"
    r"([a-zA-Z_][a-zA-Z0-9_]*)",
    re.IGNORECASE,
)

IMPORT_PATTERN = re.compile(
    r"(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?[\"']([^\"']+)[\"']"
)

EXPORT_FUNCTION_PATTERN = re.compile(
    r"export\s+(?:default\s+)?(?:async\s+)?function\s+"
    r"([A-Za-z_$][A-Za-z0-9_$]*)"
)

EXPORT_CONST_PATTERN = re.compile(
    r"export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)"
)

ENV_PATTERN = re.compile(
    r"process\.env\.([A-Za-z_][A-Za-z0-9_]*)"
)

HTTP_METHOD_PATTERN = re.compile(
    r"export\s+async\s+function\s+"
    r"(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\("
)

ROUTE_GROUP_PATTERN = re.compile(r"^\((.+)\)$")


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


def run_command(command: list[str]) -> str | None:
    try:
        result = subprocess.run(
            command,
            cwd=PROJECT_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError:
        return None

    if result.returncode != 0:
        return None

    return result.stdout.strip()


def should_ignore(path: Path) -> bool:
    return any(
        part in IGNORED_DIRECTORIES
        for part in path.parts
    )


def collect_project_files() -> list[Path]:
    files: list[Path] = []

    root_file_names = {
        "Dockerfile",
        "package.json",
        "package-lock.json",
        "next.config.ts",
        "tsconfig.json",
        "postcss.config.mjs",
        "eslint.config.mjs",
        "docker-compose.yml",
        "docker-compose.yaml",
        "compose.yml",
        "compose.yaml",
    }

    for path in PROJECT_ROOT.rglob("*"):
        if not path.is_file():
            continue

        relative = path.relative_to(PROJECT_ROOT)

        if should_ignore(relative):
            continue

        if (
            path.suffix in SOURCE_SUFFIXES
            or relative.as_posix() in root_file_names
        ):
            files.append(path)

    return sorted(files)


def route_path_from_file(path: Path) -> str:
    relative = path.relative_to(
        SOURCE_ROOT / "app",
    )

    route_parts: list[str] = []

    for part in relative.parts[:-1]:
        if ROUTE_GROUP_PATTERN.match(part):
            continue

        route_parts.append(part)

    if not route_parts:
        return "/"

    return "/" + "/".join(route_parts)


def detect_database_tables(
    content: str,
) -> list[str]:
    ignored_words = {
        "select",
        "set",
        "values",
    }

    return sorted(
        {
            match.group(1).lower()
            for match in TABLE_PATTERN.finditer(content)
            if match.group(1).lower()
            not in ignored_words
        }
    )


def inspect_source_file(
    path: Path,
) -> dict[str, Any]:
    content = read_text(path)

    return {
        "path": relative_path(path),
        "sizeBytes": path.stat().st_size,
        "lineCount": len(content.splitlines()),
        "imports": sorted(
            set(IMPORT_PATTERN.findall(content)),
        ),
        "exportedFunctions": sorted(
            set(
                EXPORT_FUNCTION_PATTERN.findall(
                    content,
                )
            ),
        ),
        "exportedConstants": sorted(
            set(
                EXPORT_CONST_PATTERN.findall(
                    content,
                )
            ),
        ),
        "environmentVariables": sorted(
            set(ENV_PATTERN.findall(content)),
        ),
        "databaseTables":
            detect_database_tables(content),
    }


def collect_api_routes(
    files: list[Path],
) -> list[dict[str, Any]]:
    api_root = SOURCE_ROOT / "app" / "api"
    routes: list[dict[str, Any]] = []

    for path in files:
        if path.name != "route.ts":
            continue

        try:
            path.relative_to(api_root)
        except ValueError:
            continue

        content = read_text(path)

        routes.append(
            {
                "route": route_path_from_file(path),
                "file": relative_path(path),
                "methods": sorted(
                    set(
                        HTTP_METHOD_PATTERN.findall(
                            content,
                        )
                    ),
                ),
                "databaseTables":
                    detect_database_tables(content),
            }
        )

    return sorted(
        routes,
        key=lambda item: item["route"],
    )


def collect_pages(
    files: list[Path],
) -> list[dict[str, str]]:
    app_root = SOURCE_ROOT / "app"
    pages: list[dict[str, str]] = []

    for path in files:
        if path.name != "page.tsx":
            continue

        try:
            path.relative_to(app_root)
        except ValueError:
            continue

        pages.append(
            {
                "route": route_path_from_file(path),
                "file": relative_path(path),
            }
        )

    return sorted(
        pages,
        key=lambda item: item["route"],
    )


def collect_components(
    files: list[Path],
) -> list[dict[str, Any]]:
    components_root = SOURCE_ROOT / "components"
    components: list[dict[str, Any]] = []

    for path in files:
        try:
            path.relative_to(components_root)
        except ValueError:
            continue

        if path.suffix not in {".ts", ".tsx"}:
            continue

        details = inspect_source_file(path)

        components.append(
            {
                "file": details["path"],
                "exportedFunctions":
                    details["exportedFunctions"],
                "imports": details["imports"],
            }
        )

    return sorted(
        components,
        key=lambda item: item["file"],
    )


def load_package_json() -> dict[str, Any]:
    package_path = PROJECT_ROOT / "package.json"

    if not package_path.exists():
        return {}

    return json.loads(read_text(package_path))


def build_markdown(
    index: dict[str, Any],
) -> str:
    lines: list[str] = [
        "# North Project Context",
        "",
        f"Generated: {index['generatedAt']}",
        f"Project: {index['project']['name']}",
        f"Version: {index['project']['version']}",
        "",
        "## Architecture",
        "",
        "- Framework: Next.js 16",
        "- UI: React 19 + TypeScript + TailwindCSS",
        "- Database: PostgreSQL + pgvector",
        "- Database access: src/lib/db.ts",
        "- Automation: n8n",
        "- Runtime: Docker",
        "- AI: OpenAI",
        "",
        "## North Rules",
        "",
        "- Do not replace the current architecture.",
        "- Reuse existing code before creating new code.",
        "- Database access must use src/lib/db.ts.",
        "- Production deployment requires CEO approval.",
        "- Revenue First.",
        "- Feature Complete Before Polish.",
        "",
        "## Application Pages",
        "",
    ]

    for page in index["pages"]:
        lines.append(
            f"- `{page['route']}` → `{page['file']}`"
        )

    lines.extend(
        [
            "",
            "## API Routes",
            "",
        ]
    )

    for route in index["apiRoutes"]:
        methods = (
            ", ".join(route["methods"])
            or "Unknown"
        )

        tables = (
            ", ".join(route["databaseTables"])
            or "None detected"
        )

        lines.append(
            f"- `{methods} {route['route']}` "
            f"→ `{route['file']}` "
            f"(tables: {tables})"
        )

    lines.extend(
        [
            "",
            "## Components",
            "",
        ]
    )

    for component in index["components"]:
        exports = (
            ", ".join(
                component["exportedFunctions"],
            )
            or "No named export detected"
        )

        lines.append(
            f"- `{component['file']}` "
            f"(exports: {exports})"
        )

    lines.extend(
        [
            "",
            "## Database Tables Detected",
            "",
        ]
    )

    for table in index["databaseTables"]:
        lines.append(f"- `{table}`")

    lines.extend(
        [
            "",
            "## Environment Variables",
            "",
        ]
    )

    for variable in index["environmentVariables"]:
        lines.append(f"- `{variable}`")

    lines.extend(
        [
            "",
            "## Core Libraries",
            "",
        ]
    )

    for library in index["coreLibraries"]:
        lines.append(f"- `{library}`")

    lines.extend(
        [
            "",
            "## Dependencies",
            "",
        ]
    )

    for name, version in sorted(
        index["project"]["dependencies"].items()
    ):
        lines.append(
            f"- `{name}`: `{version}`"
        )

    lines.extend(
        [
            "",
            "## Git",
            "",
            "- Repository detected: "
            + (
                "yes"
                if index["git"]["available"]
                else "no"
            ),
        ]
    )

    if index["git"]["available"]:
        lines.append(
            f"- Branch: "
            f"`{index['git']['branch'] or 'unknown'}`"
        )

        lines.extend(
            [
                "- Status:",
                "",
                "```text",
                index["git"]["status"]
                or "Clean",
                "```",
            ]
        )

    return "\n".join(lines).strip() + "\n"


def main() -> None:
    NORTH_ROOT.mkdir(
        parents=True,
        exist_ok=True,
    )

    package = load_package_json()
    files = collect_project_files()

    source_files = [
        path
        for path in files
        if path.suffix
        in {
            ".ts",
            ".tsx",
            ".js",
            ".jsx",
            ".mjs",
        }
    ]

    inspected_files = [
        inspect_source_file(path)
        for path in source_files
    ]

    database_tables = sorted(
        {
            table
            for details in inspected_files
            for table in details["databaseTables"]
        }
    )

    environment_variables = sorted(
        {
            variable
            for details in inspected_files
            for variable
            in details["environmentVariables"]
        }
    )

    pages = collect_pages(files)
    api_routes = collect_api_routes(files)
    components = collect_components(files)

    git_branch = run_command(
        [
            "git",
            "branch",
            "--show-current",
        ]
    )

    git_status = run_command(
        [
            "git",
            "status",
            "--short",
        ]
    )

    git_available = (
        git_branch is not None
        or git_status is not None
    )

    core_libraries = sorted(
        relative_path(path)
        for path in files
        if (
            SOURCE_ROOT / "lib"
        )
        in path.parents
    )

    index: dict[str, Any] = {
        "schemaVersion": 1,
        "generatedAt": datetime.now(
            timezone.utc,
        ).isoformat(),
        "project": {
            "name": package.get(
                "name",
                PROJECT_ROOT.name,
            ),
            "version": package.get(
                "version",
                "unknown",
            ),
            "dependencies": package.get(
                "dependencies",
                {},
            ),
            "devDependencies": package.get(
                "devDependencies",
                {},
            ),
            "scripts": package.get(
                "scripts",
                {},
            ),
        },
        "summary": {
            "projectFileCount": len(files),
            "sourceFileCount":
                len(inspected_files),
            "pageCount": len(pages),
            "apiRouteCount":
                len(api_routes),
            "componentCount":
                len(components),
            "databaseTableCount":
                len(database_tables),
        },
        "pages": pages,
        "apiRoutes": api_routes,
        "components": components,
        "coreLibraries": core_libraries,
        "databaseTables": database_tables,
        "environmentVariables":
            environment_variables,
        "files": inspected_files,
        "git": {
            "available": git_available,
            "branch": git_branch,
            "status": git_status,
        },
    }

    json_path = (
        NORTH_ROOT / "project-index.json"
    )

    markdown_path = (
        NORTH_ROOT / "project-context.md"
    )

    json_path.write_text(
        json.dumps(
            index,
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    markdown_path.write_text(
        build_markdown(index),
        encoding="utf-8",
    )

    print(
        f"Created: {relative_path(json_path)}"
    )

    print(
        f"Created: {relative_path(markdown_path)}"
    )

    print(
        f"Pages: "
        f"{index['summary']['pageCount']}"
    )

    print(
        f"API routes: "
        f"{index['summary']['apiRouteCount']}"
    )

    print(
        f"Components: "
        f"{index['summary']['componentCount']}"
    )

    print(
        f"Database tables: "
        f"{index['summary']['databaseTableCount']}"
    )


if __name__ == "__main__":
    main()
