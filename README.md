# agents-wrapped

Your year with AI coding agents, as a story you can share.

Paste this into Claude Code or a terminal:

```sh
npx -y https://github.com/mohamedaminehamdi/agents-wrapped/releases/latest/download/agents-wrapped.tgz
```

Or see it first: **[mohamedaminehamdi.github.io/agents-wrapped](https://mohamedaminehamdi.github.io/agents-wrapped)**

It reads the logs your agents already keep on your machine, opens a story of cards in your browser, and lets you save any card as an image. Nothing is uploaded. Needs Node 22.15 or newer.

**In Claude Code**, you can install it as a skill instead:

```text
/plugin install agents-wrapped --marketplace mohamedaminehamdi/agents-wrapped
```

Then ask Claude for your Agents Wrapped, or type `/agents-wrapped:wrapped`.

## What it reads

| Tool | Where | How far back |
|---|---|---|
| Claude Code | `~/.claude/projects`, `~/.claude/history.jsonl` | Full detail for the last 30 days (Claude Code deletes older transcripts by default). Prompts typed in the CLI go back further. |
| Codex | `~/.codex/sessions`, `~/.codex/archived_sessions` | Everything; old logs are compressed, not deleted. |

Coming next, and open for contributors: Cursor, GitHub Copilot, Gemini CLI. See the [help wanted issues](https://github.com/mohamedaminehamdi/agents-wrapped/issues?q=is%3Aopen+label%3A%22help+wanted%22).

Cards say where the counting starts ("Counted from Apr 7"), and the last card says what a tool deleted and how to keep next year whole, so a recap of 30 days is never passed off as a year.

## Keep next year's logs

```sh
npx -y https://github.com/mohamedaminehamdi/agents-wrapped/releases/latest/download/agents-wrapped.tgz keep-logs
```

This stops Claude Code (and Gemini CLI, if you use it) from deleting old session logs, so next year's recap covers the whole year. It shows each change and the disk space it may take, backs up the settings file, and only applies it when you say yes. The default keeps 400 days; pass `--days` to choose.

## Privacy

- Reads files only. No account, no telemetry, nothing from your logs is sent anywhere.
- The story page makes one request, to GitHub's public API, for the install count it shows. Offline, that card is skipped.
- Prompt text is read to count prompts and their length. Only your first prompt of the year is kept, and only in the page on your machine.
- Project names appear only in the page on your machine. Saved cards and `--json` output leave them out unless you pass `--share-projects`.
- Your name (from `--name`, or `user.name` in your git config) appears on the cards. `--name ""` leaves it off. `--json` never includes it.
- The story page is a single file that includes your project names and first prompt. Share the cards, not the file.

## Options

```
--year <YYYY>       Year to recap (default: this year; last year in January)
--json              Print the stats as JSON instead of making the story page
--out <file>        Where to write the story page (default: ~/agents-wrapped-<year>.html)
--no-open           Write the page but don't open it
--share-projects    Allow project names on share cards and in --json
```

## Build on it

`--json` prints a documented, versioned stats object: see [docs/schema.md](docs/schema.md) and the machine-readable [docs/schema.json](docs/schema.json) (JSON Schema, draft 2020-12). The package also works as a library:

```js
// npm install github:mohamedaminehamdi/agents-wrapped
import { parseAll, buildStats, shareable, yearRange, parsers } from 'agentswrapped'

const [from, to] = yearRange(2026)
const stats = buildStats(await parseAll({ from, to }), { year: 2026, tools: parsers })
console.log(shareable(stats).totals)
```

## Contribute

Adding a tool is one parser file plus made-up test logs. Adding a card is one drawing function. [CONTRIBUTING.md](CONTRIBUTING.md) walks through both. There are no dependencies to install: clone, then `npm test`.

## Gallery

Made a card you like? [Post it to the gallery](https://github.com/mohamedaminehamdi/agents-wrapped/issues/new?template=gallery-submission.yml). Approved cards appear at [mohamedaminehamdi.github.io/agents-wrapped](https://mohamedaminehamdi.github.io/agents-wrapped/).

## Credits

- Log formats and their quirks were worked out with the help of [codeburn](https://github.com/getagentseal/codeburn) (MIT), the best tool for tracking what your agents cost.
- Cards are set in [Archivo](https://github.com/Omnibus-Type/Archivo) (SIL Open Font License).
- "Wrapped" is used here as the name of a genre. This project isn't affiliated with Spotify, Anthropic, OpenAI, or any tool it reads.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
