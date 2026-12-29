# Decisions

Each entry records what was decided, why, and what it costs. Add new entries at the end.

## 1. One repository, scoped npm packages

Date: 2026-12-29

Skills, rules, workflows, and MCP servers live in one repository named `android-agent-kit`, so
that evaluations, CI, and documentation are shared. npm packages are published under the
`@huyvubui1609` scope, because the unscoped name `android-agent-kit` is taken on npm. Each package
is versioned and tagged on its own, for example `android-test-mcp-v0.1.0`. A tool that outgrows the
repository can be moved out with `git subtree split`, which keeps its history.

## 2. MCP servers are written in TypeScript

Date: 2026-12-29

The `android-test` server uses TypeScript on Node.js with the official `@modelcontextprotocol/sdk`
(1.32.3 when this was decided).

The alternative was the official Kotlin SDK (0.17.0 at the time). Kotlin matches the language of
the projects the server works on and could call the Gradle Tooling API directly. It lost on
distribution: a JVM server ships as a JAR or a native binary that each user downloads and points
to, while an npm package starts with one `npx` line in any agent's configuration. The server only
runs the Gradle wrapper and reads its output files, so it does not need to run inside the JVM.

Cost: contributors need Node.js as well as the Android toolchain.

## 3. stdio transport first

Date: 2026-12-29

The server speaks MCP over stdio. It works on a local checkout and runs local Gradle builds, so a
network transport adds nothing yet. Every supported agent can start a stdio server.

## 4. Apache-2.0

Date: 2026-12-29

The whole repository is licensed under Apache-2.0. Every `package.json` and every `SKILL.md`
declares it. Before a package is published, copy the root `LICENSE` and `NOTICE` into the package
directory, because npm only packs files that are inside it.

## 5. Supported Node.js versions

Date: 2026-12-29

Published packages support Node.js 22 and newer. Node.js 20 reached end of life on 2026-04-30.
CI runs Node.js 22, 24, and 26 on Ubuntu, and Node.js 24 on Windows, because the Gradle wrapper is
started differently there.

Working on the repository itself needs Node.js 22.18 or newer. The scripts in `scripts/` are
TypeScript files that Node.js runs directly by stripping the types, which is on by default from
that version. For this reason the scripts use only erasable TypeScript syntax, enforced by
`erasableSyntaxOnly` in the root `tsconfig.json`.

## 6. Tooling

Date: 2026-12-29

- npm workspaces. The workspace list is `mcp/*`.
- TypeScript 6.0, not 7. typescript-eslint 8 supports TypeScript below 6.1.
- ESLint 10 with the type-checked `strict` preset of typescript-eslint. Prettier formats.
- Vitest for unit tests. Each package owns its tests. The root suite covers `scripts/`.
- Development tools are installed once, at the root. Packages declare only runtime dependencies.

## 7. Skill format and validation

Date: 2026-12-29

Skills follow the Agent Skills specification and live in `skills/<name>/SKILL.md`, a location the
`skills` CLI discovers without configuration. The repository has no root `SKILL.md`, because it
holds more than one skill.

`scripts/validate-skills.ts` enforces the specification's frontmatter rules and rejects fields
outside it, so that every skill stays portable across agents. Cost: agent-specific frontmatter
fields cannot be used.

## 8. Packages stay private until the owner approves a release

Date: 2026-12-29

Every `package.json` has `"private": true`, which makes `npm publish` fail. Remove the flag from a
package only when its first release is approved.

## 9. GitHub Actions are pinned to commit SHAs

Date: 2026-12-29

Workflows reference each action by full commit SHA, with the version in a comment. A tag can be
moved to different code. A commit SHA cannot. Use action versions that run on the `node24` runtime
(`actions/checkout` and `actions/setup-node` from v5 on); older versions run on `node20`.
