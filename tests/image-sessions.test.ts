import { expect, test } from "vitest";
import { ImageSessions, sessionKey } from "../src/app/image-sessions.ts";

const mine = sessionKey("mine"), claude = sessionKey("claude");

test("a suggested draft starts from the user's image but never changes it", () => {
  const s = new ImageSessions<string>(mine);
  expect(s.switchTo(claude, "my image")).toBe("my image");
  expect(s.switchTo(mine, "draft image")).toBe("my image");
  expect(s.find(claude)).toBe("draft image");
});

test("adopting a draft brings its image along from either view", () => {
  const s = new ImageSessions<string>(mine);
  s.switchTo(claude, "my image");
  expect(s.adopt(claude, "draft image")).toBe("draft image");
  expect(s.key).toBe(mine);

  const t = new ImageSessions<string>(mine);
  t.switchTo(claude, "my image");
  t.switchTo(mine, "draft image");
  expect(t.adopt(claude, "my image")).toBe("draft image");
});

test("a draft with different artwork starts without the user's image", () => {
  const s = new ImageSessions<string>(mine);
  expect(s.switchTo(sessionKey("claude", "other art"), "my image")).toBeUndefined();
});

test("a discarded draft's image is forgotten", () => {
  const s = new ImageSessions<string>(mine);
  s.switchTo(claude, "my image");
  s.switchTo(mine, "old draft image");
  s.keepOnly([mine]);
  expect(s.switchTo(claude, "my image")).toBe("my image");
});
