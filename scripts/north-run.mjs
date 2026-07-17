#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import OpenAI from "openai";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SCRIPT_DIRECTORY = path.dirname(SCRIPT_PATH);
const PROJECT_ROOT = path.resolve(
  SCRIPT_DIRECTORY,
  "..",
);

const DEFAULT_PROMPT_PATH = path.join(
  PROJECT_ROOT,
  ".north",
  "north-prompt.md",
);

const DEFAULT_OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  ".north",
  "north-response.md",
);

const VALIDATOR_PATH = path.join(
  PROJECT_ROOT,
  "scripts",
  "north-validate.py",
);

const DEFAULT_MODEL = "gpt-4.1";
const DEFAULT_MAX_ATTEMPTS = 3;
const MAX_PROMPT_CHARACTERS = 120000;
const MAX_VALIDATION_FEEDBACK_CHARACTERS = 12000;

function parseArguments(argv) {
  const options = {
    promptPath: DEFAULT_PROMPT_PATH,
    outputPath: DEFAULT_OUTPUT_PATH,
    model: null,
    maxAttempts: DEFAULT_MAX_ATTEMPTS,
    skipValidation: false,
  };

  for (
    let index = 0;
    index < argv.length;
    index += 1
  ) {
    const argument = argv[index];

    if (argument === "--prompt") {
      const value = argv[index + 1];

      if (!value) {
        throw new Error(
          "--prompt requires a file path",
        );
      }

      options.promptPath = path.resolve(
        PROJECT_ROOT,
        value,
      );

      index += 1;
      continue;
    }

    if (argument === "--output") {
      const value = argv[index + 1];

      if (!value) {
        throw new Error(
          "--output requires a file path",
        );
      }

      options.outputPath = path.resolve(
        PROJECT_ROOT,
        value,
      );

      index += 1;
      continue;
    }

    if (argument === "--model") {
      const value = argv[index + 1];

      if (!value) {
        throw new Error(
          "--model requires a model name",
        );
      }

      options.model = value.trim();
      index += 1;
      continue;
    }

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

    if (argument === "--skip-validation") {
      options.skipValidation = true;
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
North Development AI Runner

Usage:
  node scripts/north-run.mjs

Options:
  --prompt <path>        Prompt file
  --output <path>        Response output file
  --model <name>         OpenAI model
  --max-attempts <1-5>   Maximum regeneration attempts
  --skip-validation      Skip response validation
  --help                 Show help

Default prompt:
  .north/north-prompt.md

Default output:
  .north/north-response.md
`.trim());
}

async function loadEnvironmentFile(filePath) {
  try {
    const content = await fs.readFile(
      filePath,
      "utf8",
    );

    for (const rawLine of content.split(/\r?\n/u)) {
      const line = rawLine.trim();

      if (
        !line ||
        line.startsWith("#")
      ) {
        continue;
      }

      const separatorIndex = line.indexOf("=");

      if (separatorIndex <= 0) {
        continue;
      }

      const key = line
        .slice(0, separatorIndex)
        .trim();

      let value = line
        .slice(separatorIndex + 1)
        .trim();

      if (
        (value.startsWith('"') &&
          value.endsWith('"')) ||
        (value.startsWith("'") &&
          value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (
        key &&
        process.env[key] === undefined
      ) {
        process.env[key] = value;
      }
    }
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return;
    }

    throw error;
  }
}

async function loadEnvironment() {
  await loadEnvironmentFile(
    path.join(
      PROJECT_ROOT,
      ".env.local",
    ),
  );

  await loadEnvironmentFile(
    path.join(
      PROJECT_ROOT,
      ".env",
    ),
  );
}

async function readPrompt(promptPath) {
  const prompt = await fs.readFile(
    promptPath,
    "utf8",
  );

  const normalizedPrompt = prompt.trim();

  if (!normalizedPrompt) {
    throw new Error(
      `Prompt file is empty: ${promptPath}`,
    );
  }

  if (
    normalizedPrompt.length >
    MAX_PROMPT_CHARACTERS
  ) {
    throw new Error(
      `Prompt is too large: ${normalizedPrompt.length} characters. Maximum is ${MAX_PROMPT_CHARACTERS}.`,
    );
  }

  return normalizedPrompt;
}

async function writeResponse(
  outputPath,
  content,
) {
  await fs.mkdir(
    path.dirname(outputPath),
    {
      recursive: true,
    },
  );

  await fs.writeFile(
    outputPath,
    `${content.trim()}\n`,
    "utf8",
  );
}

function runValidator(responsePath) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "python3",
      [
        VALIDATOR_PATH,
        responsePath,
      ],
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

    child.stdout.on(
      "data",
      (chunk) => {
        stdout += chunk.toString();
      },
    );

    child.stderr.on(
      "data",
      (chunk) => {
        stderr += chunk.toString();
      },
    );

    child.on(
      "error",
      (error) => {
        reject(error);
      },
    );

    child.on(
      "close",
      (code) => {
        resolve({
          passed: code === 0,
          code,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
        });
      },
    );
  });
}

function buildSystemPrompt() {
  return [
    "You are North, the Internal Development AI and Development Tech Lead of Goblin AI.",
    "Follow every mandatory rule in the supplied development prompt.",
    "Do not invent missing files, APIs, schemas, tables, columns, dependencies, or architecture.",
    "Prioritize implementation, verification, build, and testing over explanation.",
    "Production deployment and database schema changes require CEO approval.",
    "When proposing NEW or REPLACE files, always return the complete file content.",
    "Never use placeholders such as ellipsis, TODO, rest unchanged, same as existing, example only, or partial snippets.",
    "If a change is not worth doing under Revenue First, say no code changes are required.",
  ].join("\n");
}

function buildCorrectionMessage(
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
      MAX_VALIDATION_FEEDBACK_CHARACTERS,
    );

  return [
    "Your previous response failed the Goblin AI response validator.",
    "",
    "Regenerate the entire response from scratch.",
    "Do not explain the validation failure.",
    "Follow the required response format exactly.",
    "For every NEW or REPLACE file, include the full file content.",
    "Do not use placeholders, ellipsis, partial patches, or instructions such as 'remove this' or 'rest unchanged'.",
    "If no implementation should be made because Revenue ROI is insufficient, clearly state that no file changes are required and provide verification commands only.",
    "",
    "Validator feedback:",
    feedback,
  ].join("\n");
}

async function requestNorthResponse(
  openai,
  model,
  messages,
) {
  const completion =
    await openai.chat.completions.create({
      model,
      temperature: 0.1,
      messages,
    });

  const response =
    completion.choices[0]?.message?.content?.trim();

  if (!response) {
    throw new Error(
      "North did not return a response",
    );
  }

  return {
    response,
    usage: completion.usage,
    model: completion.model,
  };
}

async function main() {
  const options = parseArguments(
    process.argv.slice(2),
  );

  if (options.help) {
    printHelp();
    return;
  }

  await loadEnvironment();

  const apiKey =
    process.env.OPENAI_API_KEY?.trim();

  if (!apiKey) {
    throw new Error(
      "OPENAI_API_KEY is not configured",
    );
  }

  if (
    !options.skipValidation
  ) {
    try {
      await fs.access(VALIDATOR_PATH);
    } catch {
      throw new Error(
        `Validator not found: ${VALIDATOR_PATH}`,
      );
    }
  }

  const prompt = await readPrompt(
    options.promptPath,
  );

  const model =
    options.model ||
    process.env.NORTH_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const openai = new OpenAI({
    apiKey,
  });

  const messages = [
    {
      role: "system",
      content: buildSystemPrompt(),
    },
    {
      role: "user",
      content: prompt,
    },
  ];

  console.log("===== NORTH RUN =====");
  console.log(`Model: ${model}`);
  console.log(
    `Prompt: ${path.relative(
      PROJECT_ROOT,
      options.promptPath,
    )}`,
  );
  console.log(
    `Prompt size: ${prompt.length.toLocaleString()} characters`,
  );

  const overallStartedAt = Date.now();
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;

  for (
    let attempt = 1;
    attempt <= options.maxAttempts;
    attempt += 1
  ) {
    console.log(
      `Attempt ${attempt}/${options.maxAttempts}`,
    );

    console.log(
      "North is analyzing...",
    );

    const attemptStartedAt = Date.now();

    const result =
      await requestNorthResponse(
        openai,
        model,
        messages,
      );

    await writeResponse(
      options.outputPath,
      result.response,
    );

    totalPromptTokens +=
      result.usage?.prompt_tokens ?? 0;

    totalCompletionTokens +=
      result.usage?.completion_tokens ?? 0;

    totalTokens +=
      result.usage?.total_tokens ?? 0;

    console.log(
      `Response size: ${result.response.length.toLocaleString()} characters`,
    );

    console.log(
      `Attempt time: ${(Date.now() - attemptStartedAt).toLocaleString()} ms`,
    );

    if (options.skipValidation) {
      console.log(
        "Validation skipped.",
      );

      break;
    }

    const validationResult =
      await runValidator(
        options.outputPath,
      );

    if (validationResult.stdout) {
      console.log(
        validationResult.stdout,
      );
    }

    if (validationResult.stderr) {
      console.error(
        validationResult.stderr,
      );
    }

    if (validationResult.passed) {
      console.log(
        "North response validation passed.",
      );

      break;
    }

    if (
      attempt === options.maxAttempts
    ) {
      throw new Error(
        `North response failed validation after ${options.maxAttempts} attempts`,
      );
    }

    messages.push(
      {
        role: "assistant",
        content: result.response,
      },
      {
        role: "user",
        content: buildCorrectionMessage(
          validationResult,
        ),
      },
    );

    console.log(
      "Validation failed. Regenerating...",
    );
  }

  console.log(
    `Created: ${path.relative(
      PROJECT_ROOT,
      options.outputPath,
    )}`,
  );

  console.log(
    `Processing time: ${(Date.now() - overallStartedAt).toLocaleString()} ms`,
  );

  console.log(
    `Prompt tokens: ${totalPromptTokens}`,
  );

  console.log(
    `Completion tokens: ${totalCompletionTokens}`,
  );

  console.log(
    `Total tokens: ${totalTokens}`,
  );
}

main().catch((error) => {
  console.error("North failed:");

  console.error(
    error instanceof Error
      ? error.message
      : error,
  );

  process.exitCode = 1;
});