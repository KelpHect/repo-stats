# DESIGN.md

## Subject

A repository is a record of two things: time, and authorship. This app reads that record
and reports it. The audience is engineers, engineering leads, and founders who need to know
what is actually happening in a codebase and how much of it a machine wrote.

The vernacular is the instrument, not the dashboard: seismographs, flight data recorders,
lab datasheets, plotter printouts. Readings with units, axes with baselines, margin
annotations. Not cards.

## Palette

Primitive layer. All values are deliberate; none are defaults.

| Token | Hex | Role |
|---|---|---|
| `--paper` | `#E9ECE3` | Ground. Pale sage, the colour of continuous-feed printer stock. Cool, never cream. |
| `--panel` | `#F2F4EC` | Raised reading surface. |
| `--ink` | `#141A16` | Primary ink. Green-black, not neutral. |
| `--ink-2` | `#566058` | Secondary text. |
| `--ink-3` | `#626C61` | Axis labels, tertiary. Meets 4.5:1 on paper. |
| `--rule` | `#C7CEBF` | Hairline. Structural only: axes, baselines, table rules. |
| `--rule-strong` | `#A8B2A2` | Emphasis rule. |
| `--human` | `#1B5E45` | Human authorship. Phosphor green. |
| `--ai` | `#B26A12` | Declared AI authorship. Amber phosphor. |
| `--ai-text` | `#8A4F0A` | Amber for small text (contrast-safe). |
| `--auto` | `#3D5A73` | Automation / bot accounts. Slate. |
| `--unknown` | `#9AA396` | Unattributed. |

The two-colour authorship opposition (green human / amber machine) is the spine of the
product. It appears in every chart, not as decoration but as the encoding.

## Type

- **Archivo** — display and UI. A sturdy grotesque with a tight, technical character at
  heavy weights. Not Geist, not Inter, not Space Grotesk.
- **IBM Plex Mono** — all data. Tabular figures. Its squared terminals read as instrument
  lettering rather than code-editor monospace.

Scale follows a 1.25 ratio from a 15px body. Line lengths stay under 80 characters. No
all-caps labels, no eyebrow labels above headings, no single accented word in a headline.

## Layout

Margin-annotated datasheet. A narrow left rail (22%) carries the reading's label, unit, and
method note; the wide right column carries the instrument. Left-aligned throughout. Equal
outer edges. Collapses to stacked at 768px with the label above the instrument.

```
┌──────────────────────────────────────────────────────────┐
│  masthead: owner / repo · one hard fact · picker         │
├──────────────────────────────────────────────────────────┤
│  commit river — full width, edge to edge, the hero       │
├────────────┬─────────────────────────────────────────────┤
│ ACTIVITY   │  contribution grid, cells split by author   │
│ 52 weeks   │                                             │
├────────────┼─────────────────────────────────────────────┤
│ LANGUAGES  │  stacked LOC bar + per-language table       │
│ by LOC     │                                             │
├────────────┼─────────────────────────────────────────────┤
│ AUTHORSHIP │  declared AI share + evidence list          │
│ method     │                                             │
├────────────┼─────────────────────────────────────────────┤
│ REPORT     │  readings table, each with an interpretation│
└────────────┴─────────────────────────────────────────────┘
```

## Principles

1. **The data is the decoration.** No gradient washes, no glow, no glass. Every visual
   element is a reading.
2. **Hairlines are structural.** They are axes, baselines and table rules. Never dividers
   added for rhythm.
3. **Authorship is encoded, not annotated.** Colour carries human / AI / automation
   everywhere, so a reader learns it once and reads the whole page with it.
4. **Numbers are set, not shouted.** Plex Mono, tabular, large, unit in the margin. Never a
   big number with a small label and a gradient accent.
5. **Motion answers an action.** Hover a week, the readout updates. Switch repo, the river
   redraws. One page-load moment: the river draws once, left to right. Nothing else moves
   unprompted.

## What this is not

- Not dark-mode-with-acid-green.
- Not cream-and-terracotta.
- Not identical rounded cards with one radius and one soft shadow.
- Not a hero of a big number, a small label, and a gradient bar.
