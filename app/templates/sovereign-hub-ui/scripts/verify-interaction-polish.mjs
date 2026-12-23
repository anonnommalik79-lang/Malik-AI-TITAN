import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const css = readFileSync(new URL("../app/malik-interaction-polish.css", import.meta.url), "utf8");
const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
test("global interaction layer loads after legacy styles", () => {
  assert.ok(layout.indexOf('import "./malik-interaction-polish.css"') > layout.indexOf('import "./chat-monochrome-final.css"'));
  assert.equal(layout.match(/import "\.\/malik-interaction-polish\.css"/g)?.length, 1);
});
test("press feedback includes native, ARIA and portal controls", () => {
  for (const token of ["button", "a[href]", "summary", '[role="tab"]', '[role="switch"]', '[role="menuitem"]', "body *", ":active", ":focus-visible", "[aria-disabled=", ":disabled"]) assert.ok(css.includes(token), token);
});
test("motion respects accessibility and retains guarded UI timing", () => {
  for (const token of ["prefers-reduced-motion: no-preference", "prefers-reduced-motion: reduce", "transition-duration: 0ms", "malik-low-motion-runtime", "animation-name: enter", "animation-name: exit", "--malik-ui-sheet", ".malik-sidebar-profile-menu"]) assert.ok(css.includes(token), token);
});
test("does not intercept clicks or disable scrolling", () => {
  assert.doesNotMatch(css, /pointer-events\s*:|touch-action\s*:|scroll-behavior\s*:/);
});
