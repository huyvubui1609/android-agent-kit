import path from 'node:path';
import { parseArgs } from 'node:util';

/** Environment variable that sets the project directory when `--project-dir` is absent. */
export const PROJECT_DIR_ENV = 'ANDROID_TEST_MCP_PROJECT_DIR';

export const USAGE = `Usage: android-test-mcp [--project-dir <path>]

Starts an MCP server over stdio that runs Android unit tests with Gradle.

Options:
  --project-dir <path>  Root of the Gradle project, the directory that holds
                        settings.gradle(.kts). Defaults to the environment
                        variable ${PROJECT_DIR_ENV}, then to the current directory.
  --version             Print the version and exit.
  --help                Print this help and exit.
`;

export type CliCommand =
  { kind: 'serve'; projectDir: string } | { kind: 'help' } | { kind: 'version' };

/**
 * Turns the command line into a command.
 *
 * @param argv arguments after the script name
 * @param env environment of the process
 * @param cwd current working directory, used to resolve a relative project directory
 * @throws TypeError on an unknown option or a missing option value
 */
export function parseCli(argv: readonly string[], env: NodeJS.ProcessEnv, cwd: string): CliCommand {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      'project-dir': { type: 'string' },
      help: { type: 'boolean' },
      version: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help === true) {
    return { kind: 'help' };
  }
  if (values.version === true) {
    return { kind: 'version' };
  }
  const fromEnv = env[PROJECT_DIR_ENV];
  const configured = values['project-dir'] ?? (fromEnv === '' ? undefined : fromEnv);
  return { kind: 'serve', projectDir: path.resolve(cwd, configured ?? '.') };
}
