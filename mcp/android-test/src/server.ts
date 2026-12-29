import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CONVENTIONS_URI, readConventions } from './conventions.js';
import { UserError } from './errors.js';
import { listModules } from './gradle/modules.js';
import { createWrapperRunner, serialize, type GradleRunner } from './gradle/runner.js';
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
3. After you write or change a test, call run_tests with the module and a tests filter for the class you changed. Read the failures, fix the test or report a bug in the code under test, and run again.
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
  buildErrors: z.array(z.string()),
  outputTail: z.string(),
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
 * Creates the android-test MCP server. The caller connects it to a transport.
 */
export function createServer(options: ServerOptions): McpServer {
  const { projectDir } = options;
  const runGradle = serialize(
    options.runGradle ?? createWrapperRunner(projectDir, options.env ?? process.env),
  );
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    'list_modules',
    {
      title: 'List Gradle modules',
      description:
        "Lists the modules of the Gradle project from its settings file, with each module's directory, kind (android or jvm), source sets, and unit-test task. Call it first to get the module path that run_tests needs.",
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
        module: z
          .string()
          .describe('Gradle module path from list_modules, such as ":app" or ":feature:login".'),
        variant: z
          .string()
          .optional()
          .describe(
            'Android build variant, such as "debug" or "demoDebug". Defaults to "debug" for Android modules. Leave it out for JVM modules.',
          ),
        tests: z
          .string()
          .optional()
          .describe(
            'Gradle --tests filter: a class ("com.example.LoginViewModelTest"), a method ("com.example.LoginViewModelTest.emits an error"), or a wildcard ("com.example.login.*"). Leave it out to run every test in the module.',
          ),
        timeoutSeconds: z
          .number()
          .int()
          .min(10)
          .max(MAX_TIMEOUT_SECONDS)
          .optional()
          .describe(
            `Stops Gradle after this many seconds. Defaults to ${DEFAULT_TIMEOUT_SECONDS}.`,
          ),
      },
      outputSchema: runTestsOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (input, extra) =>
      reportUserErrors(async () => {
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
          return structured(await runTests({ projectDir, runGradle, signal: extra.signal }, input));
        } finally {
          clearInterval(heartbeat);
        }
      }),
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
