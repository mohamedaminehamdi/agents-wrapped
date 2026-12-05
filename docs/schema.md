# Stats schema (version 1)

`agents-wrapped --json` prints this object. The library's `buildStats()` returns the same object plus `projects`. `shareable()` removes `projects`.

`schemaVersion` changes only when a field is removed or changes meaning. New fields can appear in any release.

Dates are local-time `YYYY-MM-DD` strings. Counts are numbers.

```jsonc
{
  "schemaVersion": 1,
  "year": 2026,
  "generatedAt": "2026-12-04T15:37:57.456Z",

  "totals": {
    "prompts": 5779,      // messages a person typed, across every tool
    "replies": 47238,     // model responses
    "sessions": 158,
    "activeDays": 160     // days with at least one prompt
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

  "archetype": { "id": "marathoner", "name": "The Marathoner", "blurb": "Once you start, you don’t stop." },

  "projects": [ { "name": "my-app", "prompts": 812 } ]  // top 5 by prompts. Only with --share-projects, or from buildStats()
}
```

Archetype ids: `conductor`, `polyglot`, `night-shift`, `early-commit`, `marathoner`, `steady-hand`.
