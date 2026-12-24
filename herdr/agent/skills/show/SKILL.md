---
name: show
description: Open a file, folder, HTML file, video or PDF for the user in the Herdr window with `kit show <path>`. Use when the user asks to open or show something («открой», «покажи»), and in place of `open`, `code`, `cursor` or `xdg-open`.
---

# Show it in Herdr

The user reads this chat in Herdr and wants everything you made to open there, beside the conversation.

- `kit show report.html` opens any kind of file, `kit show src/app.ts:40` at a line. One thing at a time.
- A site or a dev server opens in the user's own browser: write its address in your answer, or run `open <address>` when they asked to open it.
- Every path in your answer is already a link that opens in Herdr. Write it as `path/to/file.md:12` or a Markdown link; that is enough when the user didn't ask to open it.
- When `kit show` says that another thread is on screen, put the link in your answer.
- When the user names a program («открой в Figma»), start that one: `open -a Figma file`.
