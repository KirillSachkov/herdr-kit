---
name: visual
description: Draw interactive visuals inside your reply in the Herdr chat – charts, what-if calculators with sliders, maps of a system, timelines, steps, sortable tables, options to choose from. Use when the user asks to show, visualize, compare or explore something, and when an answer rests on numbers over time, parts of a whole, how pieces connect, or a choice between options. This chat shows only this format; HTML pages, artifacts and other inline-visual formats stay invisible here.
---

# Visuals in a Herdr chat

Write a fenced block with the language `visual` in your reply. Its body is one JSON object. The chat draws it natively in its own colours, at the width of your text.

```visual
{
  "title": "Club income",
  "inputs": [
    { "id": "price", "label": "Price", "min": 500, "max": 5000, "step": 100, "value": 1500, "unit": "₽" },
    { "id": "churn", "label": "Churn", "min": 1, "max": 40, "value": 8, "unit": "%" }
  ],
  "let": { "people": "= 40 * (1 - (1 - churn/100)^12) / (churn/100)" },
  "body": [
    { "type": "stats", "items": [
      { "label": "Members after a year", "value": "= round(people)" },
      { "label": "Income a month", "value": "= people * price", "unit": "₽" } ] },
    { "type": "chart", "kind": "area", "unit": "₽", "x": { "from": 1, "to": 12, "step": 1 },
      "series": [ { "name": "Income", "values": "= 40 * (1 - (1 - churn/100)^x) / (churn/100) * price" } ],
      "lines": [ { "at": 300000, "label": "Goal" } ] }
  ]
}
```

## Choosing

- Draw when seeing it answers faster than reading it. One number, a short list or a plain small table stays Markdown.
- One visual carries one idea. Pick the block by the question: change over time – `line`; amounts side by side – `bar`, with long names or a ranking – `rows`; parts of a whole – `share`; how two measures relate – `scatter`; what goes on when – `spans`; what talks to what – `flow`; which option – `cards`; what if – `inputs` with formulas.
- Use sequence, state, class and ER diagrams from a `mermaid` block; the chat draws those as well.
- Plot values you have measured, read or computed. An assumption is named as one in the visual itself.
- Put the conclusion in the text around the block; the block holds the evidence. Titles, labels and units are in the user's language.
- Two measures of different scale are two charts.

## The object

`title`, `inputs`, `let` and `body` (a list of blocks). Only `body` is required. A single block may be the whole object.

**Inputs** become names for formulas. Slider: `min`, `max`, `step`, `value`, `unit`. Choice: `options`: ["A", "B"], `value`. Switch: `value`: true or false. Each has an `id` (letters, digits, `_`) and a `label`. At most 8; add one only if moving it changes something the reader cares about.

**Formulas** are strings that start with `=`. They work in `let`, and wherever a number goes. They know the inputs, the names from `let` (counted in order), `+ - * / % ^`, comparisons, `&& || !`, `a ? b : c`, quoted words, and `min max abs sqrt exp ln log log2 sin cos tan floor ceil round(v, digits) pow sign clamp(v, lo, hi)`, `pi`, `e`.

In any text, `{name}` or `{formula}` is replaced by its value.

## Blocks

Every block has `type`, and may have `title` and `if` (a formula: the block shows only while it is true).

| type | fields |
| --- | --- |
| `text` | `text`: Markdown |
| `stats` | `items`: `label`, `value`, `unit`, `note`, `delta` (signed change), `delta_unit`, `good`: "up" or "down". 2–4 items |
| `chart` | `kind`: `line`, `area`, `bar`, `rows` or `scatter`; `x`: labels, or `{from, to, step, unit}`; `series`: `name`, `values`; `unit`; `stack`: true for parts that add up; `lines`: `{at, label}` limits and goals; `xname`, `yname`; `height` 120–360 |
| `share` | `items`: `label`, `value`; `unit` |
| `heat` | `x`, `y`: labels; `values`: one row per `y`; `unit` |
| `spans` | `items`: `label`, `from`, `to`, `status`, `group` (same colour), `note`; `unit` |
| `table` | `columns`: names or `{name, unit, bar: true}`; `rows`: lists of cells, numbers as numbers. The reader can sort it |
| `steps` | `items`: `title`, `text` (Markdown, unfolds), `status`, `time`, `open`: true |
| `flow` | `nodes`: `id`, `title`, `note` (one short line), `text` (Markdown, shown when pressed), `status`; `edges`: `[from, to, label]`, labels of one or two words. Best up to 15 nodes |
| `cards` | `items`: `title`, `badge`, `text`, `good`, `bad` (lists), `pick`: true for the one you recommend, `ask`: the message its button puts into the reader's field |
| `ask` | `items`: `label`, `text`: buttons that put `text` into the reader's field; `{name}` carries what they set |
| `tabs` | `items`: `title`, `body` (blocks). For views the reader looks at one at a time |
| `columns` | `items`: lists of blocks, side by side |

`status` is `done`, `now`, `bad` or `todo`.

- Chart `values` are a list as long as `x` (null is a gap) or one formula with `x` (the label if it is a number, else its index) and `i` (the index).
- `scatter` takes no `x`; its `values` are `[x, y, "name"]`, and up to 3 series.
- Up to 8 series, 400 points, 80 blocks and 100 KB in one visual.
- Links to project files in Markdown fields open in the chat: `[chat.rs](src/chat.rs:40)`.

Before sending, check that the JSON is strict: double quotes, no comments, no trailing commas, line breaks inside strings as `\n`.
