# Contributing

Thanks for helping. Most contributions are one of three things: support for another tool, a new card, or a fix to how something is counted.

## Setup

There is nothing to install. With Node 22.15 or newer:

```sh
git clone https://github.com/mohamedaminehamdi/agents-wrapped
cd agents-wrapped
npm test
node bin/agents-wrapped.js --no-open   # writes ~/agents-wrapped-<year>.html from your own logs
```

## Ground rules

These keep the project trustworthy for people running it on private logs.

- **Never commit real logs.** Test fixtures are made up by hand. No real prompts, paths, project names, or account ids.
- **No network calls with user data.** The tool reads files and writes one page. The page's only request is GitHub's public install count.
- **No runtime dependencies** without an issue discussing it first. Node's standard library covers JSONL, zstd and SQLite.
- **Share cards draw only from share-safe stats.** Project names never reach a downloaded card unless the user passes `--share-projects`; prompt text, file paths and raw commands never do.
- **Never present a guess as a fact.** Estimated tokens are marked `estimated`; prompt-only records are marked `partial`.

## Add a tool

A tool is one file in `src/parsers/` that reads that tool's logs and yields events. Everything else (stats, cards, `--json`) works from events, so you don't touch anything else.

1. Create `src/parsers/<tool>.js`:

   ```js
   // @ts-check
   // <Tool> keeps … in … . Say where the logs live and anything surprising about them.
   import { homedir } from 'node:os'
   import { join } from 'node:path'
   import { readJsonl, walk } from '../util.js'

   /** @type {import('../../index.js').Parser} */
   export default {
     id: 'my-tool',
     name: 'My Tool',
     // retentionNote: 'My Tool deletes sessions after N days by default.',
     root: () => process.env.MY_TOOL_HOME || join(homedir(), '.my-tool'),

     async *events(root) {
       for await (const file of walk(join(root, 'sessions'), rel => rel.endsWith('.jsonl'))) {
         for await (const line of readJsonl(file)) {
           const ts = Date.parse(line.timestamp)
           if (!Number.isFinite(ts)) continue
           if (line.role === 'user') yield { tool: 'my-tool', kind: 'prompt', ts, session: line.session, project: line.cwd }
           if (line.role === 'assistant') yield { tool: 'my-tool', kind: 'reply', ts, session: line.session, model: line.model }
         }
       }
     },
   }
   ```

2. Add made-up logs to `test/fixtures/<tool>/` that reproduce each quirk you handle, and a test in `test/parsers.test.js`.
3. Add the parser to the list in `src/parsers/index.js`.
4. Add a row to the table in `README.md`.

A missing folder must yield nothing, not throw: the user just doesn't have that tool.

### The event

| Field | Meaning |
|---|---|
| `tool` | Your parser's `id`. |
| `kind` | `prompt`: a message the human typed. `reply`: one model response. |
| `ts` | Epoch milliseconds. |
| `session` | Session id, if the tool has one. Used for counting sessions only. |
| `project` | Working directory. Private: shown only on the user's own page. |
| `model` | On replies. Leave it out for models the user didn't pick (built-in reviewers and the like). |
| `tokens` | On replies: `{ input, output, cacheRead, cacheWrite }`. `input` excludes cached tokens; `output` includes reasoning. |
| `estimated` | `true` when tokens were estimated (for example, characters ÷ 4) rather than read from the log. |
| `actions` | On replies: what the agent did, as `shell`, `edit`, `read`, `search`, `web`, `mcp`, `subagent` or `other`. |
| `partial` | `true` on prompt-only records whose full transcript is gone. |
| `text` | On prompts: what the person typed, without context the tool added (IDE selections and the like). Private: only the first prompt's text reaches the user's own page. |
| `files` | On replies: paths the agent edited or wrote. Private: stats keep only the language. |
| `commands` | On replies: shell commands the agent ran, as one string each. Private: stats keep only the program names. |

### Counting rules

- **A prompt is something a person typed.** Not tool results, not injected context, not notifications, not a parent agent's instructions to a subagent.
- **One reply per model response.** Many tools write a response across several lines or rewrite it; dedupe by the tool's message or response id.
- If the tool logs running totals, turn them into per-response numbers.

The research notes in the `help wanted` issues describe each tool's format and its quirks. They're a good place to start.

## Add a card

Cards live in `src/report.html`, in the `CARDS` list, which is also the story order. The page plays them like stories: each one animates in, then moves on after a few seconds. A card is:

```js
const myCard = {
  id: 'my-card',
  skip: d => !d.totals.sessions,               // optional: hide the card when it has nothing to say
  alt: d => `Agents Wrapped ${d.year}: …`,    // what the card says, for screen readers and the gallery
  draw(ctx, d, s) {                            // s = seconds since the card appeared
    bg(ctx, P.orange)
    star(ctx, 900, 1500, 300 * pop(s, 0.3), 150 * pop(s, 0.3), 10, s * 0.3, P.violet) // pops in, keeps turning
    rise(ctx, 'You opened', 80, 400, F.black, 110, P.black, at(s, 0.15))              // slides up into place
    if (s > 0.5) text(ctx, num(count(d.totals.sessions, s, 0.5)), 80, 820, F.cond, 420, P.cream, { shadow: P.black })
    sticker(ctx, `${num(d.totals.activeDays)} days with agents`, 80, 1000, P.lime, P.black, pop(s, 2))
    brand(ctx, d, P.black)                     // name and year on top, the command at the bottom
  },
}
```

- `ctx` is a 1080×1920 canvas. `d` is the share-safe stats described in [docs/schema.md](docs/schema.md).
- Everything is drawn from `s`. `at(s, start, dur)` eases from 0 to 1, `pop` does the same with a little overshoot, and `count` counts a number up. The card must be finished by `FINAL` (10 seconds): saved PNGs and reduced motion draw that moment. Anything that keeps moving after that, like a turning star, is fine; anything that shows data must have settled.
- `dur` (seconds on screen, default 7) is optional. `private: true` makes a card draw from the full stats, project names included, and blocks saving it unless the user passed `--share-projects`. Only the top-projects card should need it.
- Shapes: `blob`, `star`, `circle`, `equalizer` (one bar per day). Text: `text` shrinks to fit, `rise` slides a line up, `wrap` breaks lines, `sticker` slaps a fact on a tilted pill.
- **Colours come from `P` only, never a hex code.** Each persona has its own look (`LOOKS` in `src/report.html`): it swaps the seven colours in `P`, reshapes `star`, and lays a pattern over `bg`. Light slots (`lime`, `pink`, `orange`, `cream`) take dark text; dark slots (`violet`, `blue`, `black`) take light text. Add `?look=night-shift` to the address to preview a look.
- **Cards can join in.** `tap(x, y, s)` gets taps in canvas pixels and returns true when it used one. `drag(dx, dy, phase, s)` gets swipes, sideways or, with `axis: 'y'`, up and down; `scroll: true` adds the mouse wheel. `enter()` resets the card each time it's shown, `wait: true` holds the story until the card is used, and `ready()` returning false skips it for now. Keep state on the card (`this.opened`). The `FINAL` frame must show the card fully revealed, whatever the person did. See the pack, the model swipe, the command list and the ticket.
- `private: 'always'` is for a card that can never be saved, like the first prompt.
- Open `src/report.html` straight in a browser to see your card with demo data. Add `#3` to the address to jump to the third card. Space pauses.
- Check the card with small numbers, huge numbers, and an empty year.

### How cards look

- **Loud.** Big shapes that move, clashing colours from `P`, heavy type that overlaps things. A card that looks like a dashboard is wrong.
- **A different background from the cards next to yours.** Dark text on lime, orange and pink; light text on blue, violet and black.
- **One idea per card.** One big number or name, a line above it, at most one or two stickers.
- **Nothing under 32px.** Cards are read on phones, where 32px on the canvas is about 11pt.
- **Compare only with the user's own numbers.** "5.7 for every prompt you typed" is fine. "More than you ordered coffee" isn't: we don't know that.
- **Say what's estimated.** Estimated numbers stay separate from measured ones.
- **Each card stands alone.** Someone seeing just your card should understand it. Add `countedFrom(ctx, d, color)` if your number depends on how far back the logs go.
- **No smooth gradients or noise in the saved card.** They make the PNG several MB. Use solid colours or hard bands (see the persona card); the grain you see on screen isn't saved.
- **No Spotify branding.** Their logo, name, green and artwork stay out.

## Personas

The personas are in `ARCHETYPES` in `src/stats.js`. The first rule that matches wins. The thresholds are guesses, so if yours feels wrong, open an issue with your `--json` output.

## Pull requests

Keep them small and focused, and fill in the checklist in the template. CI runs the tests on Linux, macOS and Windows.
