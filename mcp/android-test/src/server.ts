import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type {
  CallToolResult,
  ServerNotification,
  ServerRequest,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CONVENTIONS_URI, readConventions } from './conventions.js';
import { UserError } from './errors.js';
import { DEFAULT_COVERAGE_TIMEOUT_SECONDS, type KoverContext } from './gradle/kover.js';
import { listModules } from './gradle/modules.js';
import { createWrapperRunner, serialize, type GradleRunner } from './gradle/runner.js';
import { coverageDelta } from './tools/coverage-delta.js';
import { DEFAULT_LIMIT, findUntested, MAX_LIMIT } from './tools/find-untested.js';
import {
  DEFAULT_TIMEOUT_SECONDS,
  MAX_TIMEOUT_SECONDS,
  runTests,
  unitTestTaskName,
} from './tools/run-tests.js';

interface PackageManifest {
  version: string;
}

// package.json sits one level above both `src/` and the compiled `dist/`.
const manifest = createRequire(import.meta.url)('../package.json') as PackageManifest;

export const SERVER_NAME = 'android-test';
export const SERVER_VERSION = manifest.version;

const INSTRUCTIONS = `Tools for writing and verifying Android unit tests in one Gradle project.
1. Call test_conventions once before you write tests.
2. Call list_modules to get the module paths.
3. Call find_untested to choose what to test, and coverage_delta once to record the starting coverage.
4. After you write or change a test, call run_tests with the module and a tests filter for the class you changed. Read the failures, fix the test or report a bug in the code under test, and run again.
5. When the tests pass, call coverage_delta again to see what the new tests added.
Never weaken or delete an assertion only to make a test pass.`;

const PROGRESS_INTERVAL_MS = 10_000;

export interface ServerOptions {
  /** Root of the Gradle project. Tools read and run nothing outside it. */
  projectDir: string;
  /** Environment for Gradle. Defaults to the environment of this process. */
  env?: NodeJS.ProcessEnv;
  /** Replaces the Gradle wrapper, for tests. */
  runGradle?: GradleRunner;
}

type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

const moduleInput = z
  .string()
  .describe('Gradle module path from list_modules, such as ":app" or ":feature:login".');

const variantInput = z
  .string()
  .optional()
  .describe(
    'Android build variant, such as "debug" or "demoDebug". Defaults to "debug" for Android modules. Leave it out for JVM modules.',
  );

function timeoutInput(defaultSeconds: number) {
  return z
    .number()
    .int()
    .min(10)
    .max(MAX_TIMEOUT_SECONDS)
    .optional()
    .describe(`Stops Gradle after this many seconds. Defaults to ${defaultSeconds}.`);
}

const moduleSchema = z.object({
  path: z.string().describe('Gradle project path, such as ":app". Pass it to run_tests.'),
  dir: z.string().describe('Directory relative to the project root.'),
  buildFile: z.string().nullable(),
  kind: z
    .enum(['android', 'jvm', 'unknown'])
    .describe('Best guess from the build file. Convention plugins can hide the real kind.'),
  sourceSets: z
    .array(z.string())
    .describe('Directories under src/, such as main, test, androidTest.'),
  unitTestTask: z.string().describe('Task that run_tests starts when no variant is given.'),
});

const listModulesOutput = {
  rootProjectName: z.string().nullable(),
  settingsFile: z.string(),
  modules: z.array(moduleSchema),
  skipped: z
    .array(z.object({ path: z.string(), reason: z.string() }))
    .describe('Modules named in the settings file that cannot be used.'),
};

const runTestsOutput = {
  task: z.string(),
  status: z.enum(['passed', 'failed', 'no_tests', 'build_failed', 'timed_out', 'cancelled']),
  detail: z.string(),
  durationSeconds: z.number(),
  totals: z
    .object({ tests: z.number(), passed: z.number(), failed: z.number(), skipped: z.number() })
    .nullable(),
  failures: z.array(
    z.object({
      className: z.string(),
      testName: z.string(),
      type: z.string().nullable(),
      message: z.string(),
      stack: z.array(z.string()),
    }),
  ),
  omittedFailures: z.number(),
  skippedTests: z.array(z.string()).describe('Skipped tests as `Class.test name`.'),
  buildErrors: z.array(z.string()),
  outputTail: z.string(),
};

const counterSchema = z.object({
  covered: z.number(),
  missed: z.number(),
  percent: z
    .number()
    .nullable()
    .describe('Covered share in percent. Null when nothing can be covered.'),
});

const coverageSchema = z.object({ lines: counterSchema, branches: counterSchema });

const koverOutput = {
  task: z.string(),
  status: z.enum(['ok', 'tests_failed', 'build_failed', 'timed_out', 'cancelled']),
  detail: z.string(),
  durationSeconds: z.number(),
  koverSource: z
    .enum(['project', 'injected'])
    .nullable()
    .describe(
      '"project" when the module applies Kover itself, "injected" when the server applied it for this build only.',
    ),
  buildErrors: z.array(z.string()),
  outputTail: z.string(),
};

const coverageDeltaOutput = {
  ...koverOutput,
  coverage: coverageSchema.nullable(),
  previous: coverageSchema
    .extend({ measuredAt: z.string() })
    .nullable()
    .describe('The previous successful measurement of the same task. Null on the first call.'),
  delta: z
    .object({
      linePercent: z.number().nullable().describe('Change in percentage points.'),
      branchPercent: z.number().nullable().describe('Change in percentage points.'),
      coveredLines: z.number(),
      coveredBranches: z.number(),
    })
    .nullable(),
};

const findUntestedOutput = {
  ...koverOutput,
  coverage: coverageSchema.nullable().describe('Coverage of the whole module.'),
  totalClasses: z.number().describe('Classes in the report, without generated classes.'),
  classesWithMissedLines: z.number(),
  classes: z.array(
    z.object({
      className: z.string(),
      priority: z
        .enum(['viewmodel', 'usecase', 'other', 'ui'])
        .describe('ui marks activities, fragments, and Compose files. They are listed last.'),
      sourceFile: z.string().nullable().describe('Relative to the project root.'),
      lines: counterSchema,
      branches: counterSchema,
      testFile: z
        .string()
        .nullable()
        .describe('The existing test file <Class>Test, or null when the class has none.'),
      untestedMethods: z
        .array(z.string())
        .describe('Methods in which no line is covered. They can be private.'),
      missedLines: z
        .string()
        .describe('Lines of the source file without coverage, as ranges such as `13-16, 40`.'),
    }),
  ),
};

function structured(result: object): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    structuredContent: { ...result },
  };
}

/** Turns a UserError into a tool error that the agent can read. Other errors propagate. */
async function reportUserErrors(action: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof UserError) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
    throw error;
  }
}

/**
 * Runs a Gradle-backed action. While it runs, the client gets a progress
 * notification every few seconds, if it asked for progress, so that it does
 * not give up on a long build.
 */
async function withProgress(
  extra: ToolExtra,
  action: () => Promise<object>,
): Promise<CallToolResult> {
  const progressToken = extra._meta?.progressToken;
  const startedAt = Date.now();
  const heartbeat =
    progressToken === undefined
      ? undefined
      : setInterval(() => {
          const seconds = Math.round((Date.now() - startedAt) / 1000);
          void extra
            .sendNotification({
              method: 'notifications/progress',
              params: {
                progressToken,
                progress: seconds,
                message: `Gradle is running (${seconds} s)`,
              },
            })
            .catch(() => undefined);
        }, PROGRESS_INTERVAL_MS);
  try {
    return structured(await action());
  } finally {
    clearInterval(heartbeat);
  }
}

/**
 * Creates the android-test MCP server. The caller connects it to a transport.
 */
export function createServer(options: ServerOptions): McpServer {
  const { projectDir } = options;
  const runGradle = serialize(
    options.runGradle ?? createWrapperRunner(projectDir, options.env ?? process.env),
  );
  const modulesWithoutKover = new Set<string>();
  const koverContext = (extra: ToolExtra): KoverContext => ({
    projectDir,
    runGradle,
    signal: extra.signal,
    modulesWithoutKover,
  });

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    'list_modules',
    {
      title: 'List Gradle modules',
      description:
        "Lists the modules of the Gradle project from its settings file, with each module's directory, kind (android or jvm), source sets, and unit-test task. Call it first to get the module path that the other tools need.",
      outputSchema: listModulesOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      reportUserErrors(async () => {
        const project = await listModules(projectDir);
        return structured({
          ...project,
          modules: project.modules.map((module) => ({
            ...module,
            unitTestTask: `${module.path === ':' ? '' : module.path}:${unitTestTaskName(module.kind, undefined)}`,
          })),
        });
      }),
  );

  server.registerTool(
    'run_tests',
    {
      title: 'Run unit tests',
      description:
        'Runs the local unit tests of one module with Gradle and returns a summary: status, counts, and for each failed test its message and the stack frames from your code. When the code does not compile, status is build_failed and buildErrors holds the compiler errors. Runs can take minutes, because Gradle compiles the module first.',
      inputSchema: {
        module: moduleInput,
        variant: variantInput,
        tests: z
          .string()
          .optional()
          .describe(
            'Gradle --tests filter: a class ("com.example.LoginViewModelTest"), a method ("com.example.LoginViewModelTest.emits an error"), or a wildcard ("com.example.login.*"). Leave it out to run every test in the module.',
          ),
        timeoutSeconds: timeoutInput(DEFAULT_TIMEOUT_SECONDS),
      },
      outputSchema: runTestsOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (input, extra) =>
      reportUserErrors(() =>
        withProgress(extra, () => runTests({ projectDir, runGradle, signal: extra.signal }, input)),
      ),
  );

  server.registerTool(
    'find_untested',
    {
      title: 'Find untested classes',
      description:
        'Runs the unit tests of one module with Kover and lists the classes that have lines without coverage. View models come first, then use cases, then other classes, and user-interface classes last; within a group, the class with the most missed lines comes first. Each entry has the source file, the existing test file if there is one, the methods that no test reaches, and the line numbers without coverage. If the module does not apply Kover, the server applies it for this build only, without changing a file.',
      inputSchema: {
        module: moduleInput,
        variant: variantInput,
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIMIT)
          .optional()
          .describe(`Largest number of classes to return. Defaults to ${DEFAULT_LIMIT}.`),
        timeoutSeconds: timeoutInput(DEFAULT_COVERAGE_TIMEOUT_SECONDS),
      },
      outputSchema: findUntestedOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    (input, extra) =>
      reportUserErrors(() => withProgress(extra, () => findUntested(koverContext(extra), input))),
  );

  server.registerTool(
    'coverage_delta',
    {
      title: 'Measure coverage and its change',
      description:
        'Runs the unit tests of one module with Kover and returns its line and branch coverage, plus the change since the previous successful call for the same module and variant. Call it once before you write tests and again after they pass. Every test of the module must pass for coverage to be measured.',
      inputSchema: {
        module: moduleInput,
        variant: variantInput,
        timeoutSeconds: timeoutInput(DEFAULT_COVERAGE_TIMEOUT_SECONDS),
      },
      outputSchema: coverageDeltaOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    (input, extra) =>
      reportUserErrors(() => withProgress(extra, () => coverageDelta(koverContext(extra), input))),
  );

  server.registerTool(
    'test_conventions',
    {
      title: 'Android unit test conventions',
      description:
        'Returns a short guide to writing Android unit tests: JUnit 5, MockK, Turbine, coroutine test dispatchers, and naming. Read it once before you write tests.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => ({ content: [{ type: 'text', text: await readConventions() }] }),
  );

  server.registerResource(
    'test-conventions',
    CONVENTIONS_URI,
    {
      title: 'Android unit test conventions',
      description: 'The guide that the test_conventions tool returns, as a resource.',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: await readConventions() }],
    }),
  );

  return server;
}
