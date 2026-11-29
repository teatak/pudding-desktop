import assert from "node:assert/strict";
import { test } from "node:test";
import { EditAnimation } from "../src/components/markdown/crepe/editAnimation.ts";

test("an edit locates, erases, then types even when the entire response arrives at once", () => {
  const a = new EditAnimation("Original", 0);
  assert.equal(a.advance(50), undefined, "thinking has no ticking timer");
  a.receive("New text🙂. More text.", 50);
  a.committed = true;
  assert.equal(a.advance(50), 130);
  a.advance(180); assert.equal(a.phase, "fading"); assert.equal(a.text, "");
  a.advance(400); assert.equal(a.phase, "typing"); assert.equal(a.text, "");
  a.advance(460); assert.ok(a.text.length > 0 && a.text.length < a.target!.length);
  for (let t = 490; t < 2000; t += 30) {
    a.advance(t); assert.doesNotMatch(a.text, /[\uD800-\uDBFF]$/);
  }
  assert.equal(a.phase, "done"); assert.equal(a.text, a.target);
});

test("insertions skip erasing; paused streams sleep and resume typing in small steps", () => {
  const a = new EditAnimation("", 0);
  a.receive("Hello", 0); a.advance(180); assert.equal(a.phase, "typing");
  for (let t = 210; t <= 400; t += 30) a.advance(t);
  assert.equal(a.advance(500), undefined);
  a.receive("Hello more text", 10_000); a.advance(10_000);
  assert.equal(a.text, "Hello", "a pause must not turn the next chunk into a jump");
  a.advance(10_030); assert.ok(a.text.length > 5 && a.text.length < a.target!.length);
});

test("reduced motion is immediate and a large reply catches up within a bounded time", () => {
  const reduced = new EditAnimation("Old", 0, true);
  reduced.receive("New", 0); reduced.committed = true; reduced.advance(0);
  assert.equal(reduced.phase, "done"); assert.equal(reduced.text, "New");
  const a = new EditAnimation("Old", 0);
  a.receive("字".repeat(10000), 0); a.committed = true;
  for (let t = 0; t < 4000; t += 30) a.advance(t);
  assert.equal(a.phase, "done");
});
