import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type {
  CallToolResult,
  ServerNotification,
  ServerRequest,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CONVENTIONS_URI, readConventions, readConventionsForModule } from './conventions.js';
import { UserError } from './errors.js';
import { DEFAULT_COVERAGE_TIMEOUT_SECONDS, type KoverContext } from './gradle/kover.js';
import { listModules } from './gradle/modules.js';
import { createWrapperRunner, serialize, type GradleRunner } from './gradle/runner.js';
import { checkTests } from './tools/check-tests.js';
import { coverageDelta } from './tools/coverage-delta.js';
import {
  DEFAULT_LIMIT,
  DEFAULT_OFFSET,
  findUntested,
  MAX_LIMIT,
  MAX_OFFSET,
} from './tools/find-untested.js';
import {
  CLASS_NAME_PATTERN,
  DEFAULT_TIMEOUT_SECONDS,
  MAX_TIMEOUT_SECONDS,
  runTests,
  unitTestTaskName,
} from './tools/run-tests.js';
import {
  DEFAULT_MUTATION_CAP,
  DEFAULT_MUTATION_TIMEOUT_SECONDS,
  MAX_MUTATION_CAP,
  mutationCheck,
} from './tools/mutation-check.js';

interface PackageManifest {
  version: string;
}

// package.json sits one level above both `src/` and the compiled `dist/`.
const manifest = createRequire(import.meta.url)('../package.json') as PackageManifest;

export const SERVER_NAME = 'android-test';
export const SERVER_VERSION = manifest.version;

const INSTRUCTIONS = `Tools for writing and verifying Android unit tests in one Gradle project.
1. Call list_modules if you do not know the module path, then test_conventions with module once.
2. Call find_untested to record starting coverage and choose classes.
3. For each class, write its tests and call run_tests with module, tests (the test class), and classUnderTest. Fix failures, printedExceptions, and testFindings, then review classCoverage.
4. Call run_tests with module only at the end to verify all tests and get final coverage and delta.
When strong tests are requested or time allows, call mutation_check once per chosen class after tests pass.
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

const moduleInput = z.string().describe('Gradle module path, e.g. ":app".');

const variantInput = z
  .string()
  .optional()
  .describe('Android variant, e.g. "demoDebug". Defaults to "debug".');

const classNameInput = z
  .string()
  .regex(CLASS_NAME_PATTERN, 'Letters, digits, dots, `_`, and `$` only.')
  .max(300)
  .optional();

function timeoutInput(defaultSeconds: number) {
  return z
    .number()
    .int()
    .min(10)
    .max(MAX_TIMEOUT_SECONDS)
    .optional()
    .describe(`Timeout in seconds (default ${defaultSeconds}).`);
}

const moduleSchema = z.object({
  path: z.string(),
  dir: z.string(),
  buildFile: z.string().optional(),
  kind: z.enum(['android', 'jvm', 'unknown']),
  sourceSets: z.array(z.string()),
  unitTestTask: z.string(),
});

const listModulesOutput = {
  rootProjectName: z.string().optional(),
  settingsFile: z.string(),
  modules: z.array(moduleSchema),
  skipped: z.array(z.object({ path: z.string(), reason: z.string() })).optional(),
};

const testFindingSchema = z.object({
  kind: z.enum(['no_assertion', 'reflection', 'swallowed_exception', 'constant_assertion']),
  file: z.string(),
  line: z.number(),
  testName: z.string().optional(),
  message: z.string(),
});

const counterSchema = z.object({ covered: z.number(), missed: z.number() });
const percentCounterSchema = counterSchema.extend({ percent: z.number().nullable() });
const coverageSchema = z.object({ lines: percentCounterSchema, branches: percentCounterSchema });
const deltaSchema = z.object({
  linePercent: z.number().nullable(),
  branchPercent: z.number().nullable(),
  coveredLines: z.number(),
  coveredBranches: z.number(),
});

const untestedClassSchema = z.object({
  className: z.string(),
  kind: z.enum(['viewmodel', 'usecase', 'ui']).optional(),
  sourceFile: z.string().optional(),
  testFile: z.string().optional(),
  otherTestFiles: z.array(z.string()).optional(),
  lines: counterSchema,
  branches: counterSchema.optional(),
  untestedMethods: z.array(z.string()).optional(),
  missedLines: z.string().optional(),
  partlyCoveredLines: z.string().optional(),
  missedLinesNote: z.string().optional(),
  unreachableReason: z.string().optional(),
});

const runTestsOutput = {
  task: z.string(),
  status: z.enum(['passed', 'failed', 'no_tests', 'build_failed', 'timed_out', 'cancelled']),
  detail: z.string(),
  durationSeconds: z.number(),
  totals: z
    .object({ tests: z.number(), passed: z.number(), failed: z.number(), skipped: z.number() })
    .optional(),
  failures: z
    .array(
      z.object({
        className: z.string(),
        testName: z.string(),
        type: z.string().nullable(),
        message: z.string(),
        stack: z.array(z.string()),
      }),
    )
    .optional(),
  omittedFailures: z.number().optional(),
  skippedTests: z.array(z.string()).optional(),
  printedExceptions: z
    .array(
      z.object({
        className: z.string(),
        stream: z.enum(['system-out', 'system-err']),
        type: z.string(),
        message: z.string(),
        stack: z.array(z.string()),
        causes: z.array(z.string()),
      }),
    )
    .optional(),
  omittedPrintedExceptions: z.number().optional(),
  testFindings: z.array(testFindingSchema).optional(),
  omittedTestFindings: z.number().optional(),
  classCoverage: untestedClassSchema.optional(),
  coverage: coverageSchema.optional(),
  delta: deltaSchema.optional(),
  coverageNote: z.string().optional(),
  buildErrors: z.array(z.string()).optional(),
  outputTail: z.string().optional(),
};

const checkTestsOutput = {
  module: z.string(),
  filesChecked: z.number(),
  omittedFiles: z.number().optional(),
  findings: z.array(testFindingSchema).optional(),
  omittedFindings: z.number().optional(),
};

const koverOutput = {
  task: z.string(),
  status: z.enum(['ok', 'tests_failed', 'build_failed', 'timed_out', 'cancelled']),
  detail: z.string().optional(),
  durationSeconds: z.number(),
  koverSource: z.enum(['project', 'injected']).optional(),
  buildErrors: z.array(z.string()).optional(),
  outputTail: z.string().optional(),
};

const coverageDeltaOutput = {
  ...koverOutput,
  coverage: coverageSchema.optional(),
  previous: coverageSchema.extend({ measuredAt: z.string() }).optional(),
  delta: deltaSchema.optional(),
};

const findUntestedOutput = {
  ...koverOutput,
  coverage: coverageSchema.optional(),
  totalClasses: z.number(),
  classesWithMissedLines: z.number(),
  omittedGenerated: z.number().optional(),
  omittedDiModules: z.number().optional(),
  classes: z.array(untestedClassSchema),
  offset: z.number(),
  nextOffset: z.number().optional(),
};

const mutationCheckOutput = {
  task: z.string(),
  status: z.enum(['passed', 'timed_out', 'cancelled', 'no_tests', 'failed', 'build_failed']),
  detail: z.string(),
  durationSeconds: z.number(),
  candidateCount: z.number(),
  chosenCount: z.number(),
  selection: z.string(),
  killed: z.number(),
  survived: z.number(),
  invalid: z.number(),
  survivors: z.array(
    z.object({
      file: z.string(),
      line: z.number(),
      original: z.string(),
      mutated: z.string(),
      status: z.enum(['killed', 'survived', 'invalid']),
      reason: z.string().optional(),
    }),
  ),
  buildErrors: z.array(z.string()).optional(),
};

function structured(result: object): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(result) }],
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
  let mutationRunning = false;

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    'list_modules',
    {
      title: 'List Gradle modules',
      description:
        'Lists Gradle modules from settings.gradle(.kts) with path, dir, kind, sourceSets, and default unitTestTask.',
      outputSchema: listModulesOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      reportUserErrors(async () => {
        const project = await listModules(projectDir);
        return structured({
          ...(project.rootProjectName === null ? {} : { rootProjectName: project.rootProjectName }),
          settingsFile: project.settingsFile,
          modules: project.modules.map(({ buildFile, ...module }) => ({
            ...module,
            ...(buildFile === null ? {} : { buildFile }),
            unitTestTask: `${module.path === ':' ? '' : module.path}:${unitTestTaskName(module.kind, undefined)}`,
          })),
          ...(project.skipped.length === 0 ? {} : { skipped: project.skipped }),
        });
      }),
  );

  server.registerTool(
    'run_tests',
    {
      title: 'Run unit tests',
      description:
        'Runs unit tests for a module. Reports status, counts, failures, printedExceptions (advisory), and on filtered runs testFindings. Passing runs return classCoverage with classUnderTest, or module coverage and delta without tests.',
      inputSchema: {
        module: moduleInput,
        variant: variantInput,
        tests: z
          .string()
          .optional()
          .describe('Gradle --tests filter. Omit to run the whole module.'),
        classUnderTest: classNameInput.describe(
          'Class FQN or simple name. Runs all module tests in one Kover build, reports those in tests, and returns coverage of this class.',
        ),
        timeoutSeconds: timeoutInput(DEFAULT_TIMEOUT_SECONDS),
      },
      outputSchema: runTestsOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (input, extra) =>
      reportUserErrors(() =>
        withProgress(extra, () =>
          runTests({ projectDir, runGradle, signal: extra.signal, modulesWithoutKover }, input),
        ),
      ),
  );

  server.registerTool(
    'check_tests',
    {
      title: 'Check unit test sources',
      description:
        'Static checks on src/test* sources without running Gradle: no_assertion, reflection, swallowed_exception, constant_assertion.',
      inputSchema: {
        module: moduleInput,
        tests: z.string().optional().describe('Optional Gradle-style filter.'),
      },
      outputSchema: checkTestsOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => reportUserErrors(async () => structured(await checkTests(projectDir, input))),
  );

  server.registerTool(
    'find_untested',
    {
      title: 'Find untested classes',
      description:
        'Runs Kover and lists classes with missed lines, leaving out generated and @Module classes. Classes that need an Android runtime and have no test runtime/mock support rank last. Use offset to page after the list. Kover branch totals can grow when suspend or previously unexecuted methods run; compare covered branch counts.',
      inputSchema: {
        module: moduleInput,
        variant: variantInput,
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIMIT)
          .optional()
          .describe(`Max classes (default ${DEFAULT_LIMIT}).`),
        offset: z
          .number()
          .int()
          .min(0)
          .max(MAX_OFFSET)
          .optional()
          .describe(`First candidate offset (default ${DEFAULT_OFFSET}).`),
        className: classNameInput.describe(
          'Return only this class (FQN or simple name) with all line ranges.',
        ),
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
        'Runs Kover and returns module line/branch coverage and delta since the previous measurement.',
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
    'mutation_check',
    {
      title: 'Check tests with source mutants',
      description:
        'Decides Kotlin/Java mutants from JUnit XML: failures kill, passes survive, compile/build failures stop or are invalid.',
      inputSchema: {
        module: moduleInput,
        variant: variantInput,
        classUnderTest: z
          .string()
          .regex(CLASS_NAME_PATTERN, 'Letters, digits, dots, `_`, and `$` only.')
          .max(300),
        tests: z
          .string()
          .min(1)
          .max(500)
          .describe('Gradle test filter for the test class or classes.'),
        cap: z
          .number()
          .int()
          .min(1)
          .max(MAX_MUTATION_CAP)
          .optional()
          .describe(
            `Maximum mutants to get a killed/survived result (default ${DEFAULT_MUTATION_CAP}).`,
          ),
        timeoutSeconds: timeoutInput(DEFAULT_MUTATION_TIMEOUT_SECONDS),
      },
      outputSchema: mutationCheckOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (input, extra) =>
      reportUserErrors(() =>
        withProgress(extra, async () => {
          return mutationCheck(
            {
              projectDir,
              runGradle,
              signal: extra.signal,
              isRunning: () => mutationRunning,
              begin: () => {
                mutationRunning = true;
              },
              end: () => {
                mutationRunning = false;
              },
            },
            input,
          );
        }),
      ),
  );

  server.registerTool(
    'test_conventions',
    {
      title: 'Android unit test conventions',
      description:
        'Returns the unit-testing guide. Pass module to detect its test libraries and return only relevant sections.',
      inputSchema: {
        module: moduleInput.optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) =>
      reportUserErrors(async () => ({
        content: [{ type: 'text', text: await readConventionsForModule(projectDir, input.module) }],
      })),
  );

  server.registerResource(
    'test-conventions',
    CONVENTIONS_URI,
    {
      title: 'Android unit test conventions',
      description: 'The full guide returned by test_conventions.',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: await readConventions() }],
    }),
  );

  return server;
}
