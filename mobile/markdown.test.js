import test from "node:test";
import assert from "node:assert/strict";
import MarkdownIt from "markdown-it";
import { createRenderer } from "./markdown.js";

const md = createRenderer(MarkdownIt);

test("replies render blocks and unfinished fenced code",()=>{
  const html = md.render("# Shop\n\n1. **one**\n   - *two*\n\n> note\n\nA|B\n---|---\n1|2\n\n~~~js\na < b");
  for (const tag of ["h1","ol","strong","ul","em","blockquote","table","td","pre","code"])
    assert.match(html,new RegExp("<"+tag+"[ >]"));
  assert.match(html,/a &lt; b/);
});

test("only web links can open and replies cannot embed active content",()=>{
  const html = md.render('<img src=x> ![a](https://shop.example/a) [x](javascript:alert(1)) [file](/local) [shop](https://shop.example)');
  assert.doesNotMatch(html,/<img|href="(?:javascript:|\/)/);
  assert.match(html,/href="https:\/\/shop.example" target="_blank" rel="noopener noreferrer"/);
});
