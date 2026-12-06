# Stats schema (version 1)

`agents-wrapped --json` prints this object. The library's `buildStats()` returns the same object plus `projects` and the text of `firstPrompt`. `shareable()` removes both.

`schemaVersion` changes only when a field is removed or changes meaning. New fields can appear in any release.

Dates are local-time `YYYY-MM-DD` strings. Counts are numbers.

A machine-readable JSON Schema (draft 2020-12) for the `--json` object: [schema.json](schema.json).

```jsonc
{
  "schemaVersion": 1,
  "year": 2026,
  "generatedAt": "2026-12-04T15:37:57.456Z",
  "name": "Ada",          // --name, else user.name from ~/.gitconfig, else the login name; null with --name ""

  "totals": {
    "prompts": 5779,      // messages a person typed, across every tool
    "replies": 47238,     // model responses
    "sessions": 158,
    "activeDays": 160,    // days with at least one prompt
    "projects": 31        // distinct working directories with a prompt (the names stay private)
  },

  "tokens": {
    "measured":  { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 },  // read from logs
    "estimated": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 }   // estimated where a tool doesn't log them
  },

  "tools": [
    {
      "id": "claude-code",
      "name": "Claude Code",
      "prompts": 5730,
      "replies": 47129,
      "sessions": 110,
      "from": "2026-04-07",        // first activity found this year
      "to": "2026-12-04",          // last activity found
      "detailFrom": "2026-05-06",  // first day with full detail (before it: prompts only), or null
      "note": "Claude Code deletes transcripts after 30 days by default. …"  // set when detail starts later than from
    }
  ],

  "models": [ { "name": "claude-opus-5-5", "replies": 14008, "tokens": 4019156502 } ],  // top 8 by replies

  "rhythm": {
    "hours": [/* 24 numbers: prompts per hour of day, 0 = midnight */],
    "weekdays": [/* 7 numbers: prompts per weekday, 0 = Sunday */],
    "peakHour": 12,                 // or null
    "busiestWeekday": "Monday"      // or null
  },

  "days": {
    "perDay": { "2026-08-06": 132 },                                       // prompts per active day
    "biggest": { "date": "2026-08-06", "prompts": 132 },                   // or null
    "longestStreak": { "days": 13, "from": "2026-07-05", "to": "2026-07-17" }
  },

  "longestSitting": { "minutes": 295, "date": "2026-09-24", "startHour": 11, "prompts": 54 },  // prompts with no break over 30 min, or null

  "actions": { "shell": 0, "edit": 0, "read": 0, "search": 0, "web": 0, "mcp": 0, "subagent": 0, "other": 0 },

  // The earliest prompt this year that has text (history-only prompts count), or null.
  // ts is epoch ms. `text` is whitespace-collapsed and cut to 280 characters plus "…".
  // shareable() and --json keep only { ts, tool }: the text is only on the user's own page.
  "firstPrompt": { "ts": 1767520800000, "tool": "claude-code", "text": "set up a new project" },

  "promptStyle": { "medianWords": 14, "prompts": 5702 },  // median words per typed prompt with text (null if none), and how many had text

  // Files the agents edited or wrote, by language (from the file extension; unknown ones are left out). Never paths.
  "languages": [ { "name": "TypeScript", "edits": 1840 }, { "name": "Markdown", "edits": 312 } ],

  // Programs the agents ran in a shell, top 10. Just the program name: `FOO=1 npm test && git push` counts npm and git.
  // Scripts of the user's own (paths, or names ending in .sh, .py, .js, .ts, .rb, .mjs) all count as "your own scripts".
  "commands": [ { "name": "git", "count": 2210 }, { "name": "npm", "count": 980 }, { "name": "your own scripts", "count": 40 } ],

  "archetype": { "id": "marathoner", "name": "The Marathoner", "blurb": "Once you start, you don’t stop." },

  "projects": [ { "name": "my-app", "prompts": 812 } ]  // top 9 by prompts. Only with --share-projects, or from buildStats()
}
```

Archetype ids: `conductor`, `polyglot`, `night-shift`, `early-commit`, `marathoner`, `steady-hand`.
