# Skills

Agent Skills in the [Agent Skills format](https://agentskills.io/specification).

| Skill                                             | What it does                                                   |
| ------------------------------------------------- | -------------------------------------------------------------- |
| [`android-unit-test`](android-unit-test/SKILL.md) | Write and verify local unit tests for Android and Kotlin code. |

Install them with `npx skills add huyvubui1609/android-agent-kit`.

## Layout

One directory per skill, directly under this directory:

```
skills/
└── <skill-name>/
    ├── SKILL.md       required
    └── references/    optional, longer material the agent loads on demand
```

## Rules for SKILL.md

`npm run validate:skills` checks these rules, and CI runs it on every push:

- The file starts with YAML frontmatter between `---` lines, followed by a non-empty Markdown body.
- `name` is required: at most 64 characters, lowercase letters, digits, and single hyphens, and
  equal to the directory name.
- `description` is required: at most 1024 characters. Say what the skill does and when to use it.
- `license`, `compatibility` (at most 500 characters), `metadata` (string keys and string values),
  and `allowed-tools` are optional. No other field is allowed.

Keep `SKILL.md` under 500 lines and move longer material to `references/`.
