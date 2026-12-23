# Examples catalog

Every runnable example on vhdlcodes lives here — **one folder per
example**, code files + `metadata.json`. The same catalog feeds the
HDL Lab bubbles and searchable list, the Home gallery, Learn, and
`llms.txt`. Add a folder and it appears everywhere after the next
build; no page code changes needed for a Lab example.

```
examples/
  led-counter/          ← folder name = example id (kebab-case)
    metadata.json
    led_counter.v       ← the actual code that runs in the Lab
  blink/
    metadata.json
    sketch.ino          ← Maker sketch (circuit lives in src/maker/examples.ts)
```

## metadata.json fields

| Field | Meaning |
|---|---|
| `id` | Must equal the folder name. Used in URLs: `/lab/?example=<id>`, `/maker/#example=<id>` |
| `title` / `label` | Short title; label is what the Lab picker/bubbles show (include the honest engine suffix, e.g. `· real sim`) |
| `surface` | `lab` or `maker` |
| `language` | `verilog`, `systemverilog`, `vhdl`, or `arduino` |
| `board` | Board it targets, e.g. `Zybo / DE1`, `uno`, `esp32`, `giga` |
| `difficulty` | `beginner` \| `intermediate` \| `advanced` |
| `tags` | Searchable keywords, e.g. `["uart", "serial"]` |
| `protocol` | `UART`, `Wi-Fi`, `Bluetooth LE`, … or `null` |
| `description` | One-two sentences; shown in search results and llms.txt |
| `expectedOutput` | What the visitor should see when it runs |
| `engine` | Lab: `real` (compiles+simulates in browser), `translated` (curated VHDL translated ahead of time, labelled), `demo` (roadmap placeholder). Maker: `solver` |
| `topModule` | Lab top module/entity name; `null` for Maker |
| `files` | Code files in this folder, in editor-tab order |
| `translatedFile` | For `translated` VHDL examples: the ahead-of-time translated Verilog file, else `null` |
| `href` | Deep link that opens it running |
| `order` | Sort order (Lab 1–99, Maker 100+) |

## Add a Lab example (Verilog / SystemVerilog)

1. `mkdir examples/my-example`, write `my_example.v` (top module
   ports should match a bench board: `clk`, `SW`, `BTN`, `LD`, … —
   copy `led-counter/` as a template).
2. Write `metadata.json` with `"engine": "real"`.
3. `npm run build` — the index regenerates
   (`scripts/build-examples-index.mjs` validates metadata + files),
   and the Lab glob loader picks the folder up. Done: bubbles,
   search, Home, Learn, llms all include it.

VHDL examples: only curated, ahead-of-time translated examples run
today (in-browser VHDL is in preview; edited VHDL is refused
honestly, never faked). Add the `.vhd`, the translated `.v`, set
`"engine": "translated"` and `translatedFile`. See
`docs/vhdl-spike.md` for the translation recipe and provenance rules.

## Add a Maker example

Maker circuits (components + nodes) live in `src/maker/examples.ts`
because they are typed structures, not just code. Add the example
there (id, title, board, teach note, sketch, comps), then add the
catalog folder here with `sketch.ino` mirroring the sketch and
`"engine": "solver"`. `npm run test:catalog` fails if a Maker
example and its catalog folder drift apart (id or sketch mismatch).

## Update / expand

- Edit the code file in the folder — that is the file the Lab runs.
- Edit metadata for title/tags/difficulty; rebuild regenerates
  `src/data/examples-index.json` (committed, so check/dev work
  without a pre-step).
- Never rename an `id` casually: deep links (`?example=<id>`) are
  public URLs. Add a new example instead.
