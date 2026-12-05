---
name: wrapped
description: Makes the user's Agents Wrapped, a Wrapped-style story of their year with AI coding agents (Claude Code, Codex), from the logs on this computer. Use when they ask for their Agents Wrapped, their year in review with Claude Code or AI agents, or how much they used their agents this year. Also use when they ask to keep their agent logs for next year.
allowed-tools: Bash(npx -y https://github.com/mohamedaminehamdi/agents-wrapped/releases/latest/download/agents-wrapped.tgz)
---

# Agents Wrapped

Agents Wrapped reads the logs Claude Code and Codex keep on this computer and opens the person's year as a story of cards in their browser. Nothing from their logs leaves the machine. The story page asks GitHub for one public number, the install count.

## Make the story

Run exactly:

```sh
npx -y https://github.com/mohamedaminehamdi/agents-wrapped/releases/latest/download/agents-wrapped.tgz
```

It writes `~/agents-wrapped-<year>.html`, opens it in the browser, and prints a short summary. With a lot of logs it can take a minute, longer if the logs sit in iCloud and have to download first.

Then tell the person, in a few short lines:

- Their story is open in the browser. Give the file path it printed, in case no tab appeared.
- Two or three highlights from the printed summary, ending with their persona.
- They can tap through the cards and press **Save card** to keep any card as an image to share.
- Share saved cards, not the HTML file: the file includes their project names.

Never copy project names, prompts or file paths from their logs anywhere outside this conversation.

Options go at the end of the command:

- `--year 2025` for another year.
- `--share-projects` only if they ask to put project names on cards they can save.
- `--json` prints the stats instead of making the page.

## If it fails

- `npx: command not found`, or `node --version` is older than 22.15: Agents Wrapped needs Node 22.15 or newer. Say so, and offer to install the current Node LTS the way their system usually does (Homebrew on macOS, the installer from nodejs.org, and so on). Don't install anything without a yes.
- It finds no logs: they haven't used Claude Code or Codex on this computer this year, or the logs are somewhere else (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`).

## Keep next year's logs

Claude Code deletes transcripts after 30 days by default, so a recap can miss most of the year. When the person asks to keep their logs, or the story's last card says part of the year was deleted and they want to fix that:

1. Run the command with `keep-logs` at the end. Run this way, it only prints what it would change (which settings files, and the disk space it may use) and changes nothing.
2. Show them that plan and ask whether to apply it.
3. Only after a clear yes, run it again with `keep-logs --yes`. It backs up each settings file before changing it.
