#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SCRIPT_DIRECTORY = path.dirname(SCRIPT_PATH);

const PROJECT_ROOT = path.resolve(
  SCRIPT_DIRECTORY,
  "..",
);

const NORTH_RUNNER_PATH = path.join(
  PROJECT_ROOT,
  "scripts",
  "north-run.mjs",
);

const COMMAND_VALIDATOR_PATH = path.join(
  PROJECT_ROOT,
  "scripts",
  "north-validate-commands.py",
);

const BASE_PROMPT_PATH = path.join(
  PROJECT_ROOT,
  ".north",
  "north-prompt.md",
);

const SAFE_PROMPT_PATH = path.join(
  PROJECT_ROOT,
  ".north",
  "north-prompt-safe.md",
);

const RESPONSE_PATH = path.join(
  PROJECT_ROOT,
  ".north",
  "north-response.md",
);

const DEFAULT_MAX_ATTEMPTS = 3;
const MAX_FEEDBACK_CHARACTERS = 10000;

function parseArguments(argv) {
  const options = {
    maxAttempts: DEFAULT_MAX_ATTEMPTS,
  };

  for (
    let index = 0;
    index < argv.length;
    index += 1
  ) {
    const argument = argv[index];

    if (argument === "--max-attempts") {
      const value = argv[index + 1];

      if (!value) {
        throw new Error(
          "--max-attempts requires a number",
        );
      }

      const parsedValue = Number.parseInt(
        value,
        10,
      );

      if (
        !Number.isInteger(parsedValue) ||
        parsedValue < 1 ||
        parsedValue > 5
      ) {
        throw new Error(
          "--max-attempts must be an integer from 1 to 5",
        );
      }

      options.maxAttempts = parsedValue;
      index += 1;
      continue;
    }

    if (
      argument === "--help" ||
      argument === "-h"
    ) {
      options.help = true;
      continue;
    }

    throw new Error(
      `Unknown argument: ${argument}`,
    );
  }

  return options;
}

function printHelp() {
  console.log(`
North Safe Runner

Usage:
  node scripts/north-safe-run.mjs

Options:
  --max-attempts <1-5>
  --help

Validation:
  1. Response format validator
  2. Command validator
`.trim());
}

function runCommand(
  executable,
  argumentsList,
) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      executable,
      argumentsList,
      {
        cwd: PROJECT_ROOT,
        stdio: [
          "ignore",
          "pipe",
          "pipe",
        ],
      },
    );

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      process.stdout.write(text);
    });

    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      stderr += text;
      process.stderr.write(text);
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("close", (code) => {
      resolve({
        code,
        passed: code === 0,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    });
  });
}

async function ensureRequiredFiles() {
  const requiredFiles = [
    NORTH_RUNNER_PATH,
    COMMAND_VALIDATOR_PATH,
    BASE_PROMPT_PATH,
  ];

  for (const filePath of requiredFiles) {
    try {
      await fs.access(filePath);
    } catch {
      throw new Error(
        `Required file not found: ${filePath}`,
      );
    }
  }
}

async function resetSafePrompt() {
  const basePrompt = await fs.readFile(
    BASE_PROMPT_PATH,
    "utf8",
  );

  const commandRules = `
## Verified Command Rules

- Read the actual \`package.json\` scripts from the supplied project context.
- Only provide npm scripts that actually exist.
- Current available npm scripts are:
  - \`npm run dev\`
  - \`npm run build\`
  - \`npm run start\`
  - \`npm run lint\`
- TypeScript validation may use \`npx tsc --noEmit\`.
- Do not output \`npm test\` because the project has no test script.
- Do not invent test, migration, lint, deployment, or Docker commands.
- If no automated test exists, state that no automated test script is configured.
`;

  await fs.writeFile(
    SAFE_PROMPT_PATH,
    `${basePrompt.trim()}\n\n${commandRules.trim()}\n`,
    "utf8",
  );
}

async function appendValidationFeedback(
  attempt,
  validationResult,
) {
  const feedback = [
    validationResult.stdout,
    validationResult.stderr,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(
      0,
      MAX_FEEDBACK_CHARACTERS,
    );

  const correction = `
## Command Validation Correction — Attempt ${attempt}

The previous response failed command validation.

Regenerate the complete response and fix every command violation below.

Mandatory corrections:

- Use only npm scripts that exist in package.json.
- Never output \`npm test\` unless a test script exists.
- Do not invent commands.
- If no automated tests exist, say so explicitly.
- Keep all other Goblin AI response rules unchanged.

Validator feedback:

\`\`\`text
${feedback}
\`\`\`
`;

  await fs.appendFile(
    SAFE_PROMPT_PATH,
    `\n${correction.trim()}\n`,
    "utf8",
  );
}

async function main() {
  const options = parseArguments(
    process.argv.slice(2),
  );

  if (options.help) {
    printHelp();
    return;
  }

  await ensureRequiredFiles();
  await resetSafePrompt();

  console.log("===== NORTH SAFE RUN =====");
  console.log(
    `Maximum attempts: ${options.maxAttempts}`,
  );

  for (
    let attempt = 1;
    attempt <= options.maxAttempts;
    attempt += 1
  ) {
    console.log();
    console.log(
      `===== SAFE ATTEMPT ${attempt}/${options.maxAttempts} =====`,
    );

    const northResult = await runCommand(
      "node",
      [
        NORTH_RUNNER_PATH,
        "--prompt",
        SAFE_PROMPT_PATH,
        "--output",
        RESPONSE_PATH,
        "--max-attempts",
        "3",
      ],
    );

    if (!northResult.passed) {
      throw new Error(
        "North response generation or format validation failed",
      );
    }

    console.log();
    console.log(
      "===== RUNNING COMMAND VALIDATOR =====",
    );

    const commandValidation =
      await runCommand(
        "python3",
        [
          COMMAND_VALIDATOR_PATH,
          RESPONSE_PATH,
        ],
      );

    if (commandValidation.passed) {
      console.log();
      console.log(
        "===== NORTH SAFE RESULT =====",
      );
      console.log(
        "Status: PASS",
      );
      console.log(
        "Response format validation: PASS",
      );
      console.log(
        "Command validation: PASS",
      );
      console.log(
        "North response is safe for human review.",
      );

      return;
    }

    if (attempt === options.maxAttempts) {
      throw new Error(
        `North command validation failed after ${options.maxAttempts} attempts`,
      );
    }

    await appendValidationFeedback(
      attempt,
      commandValidation,
    );

    console.log();
    console.log(
      "Command validation failed. Regenerating with validator feedback...",
    );
  }
}

main().catch((error) => {
  console.error();
  console.error("North Safe Runner failed:");

  console.error(
    error instanceof Error
      ? error.message
      : error,
  );

  process.exitCode = 1;
});