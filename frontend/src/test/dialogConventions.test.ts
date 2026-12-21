import { describe, expect, it } from "vitest";

const sources = import.meta.glob<string>(
  ["../pages/**/*.tsx", "../components/**/*.tsx", "!../components/ui/**"],
  { query: "?raw", import: "default", eager: true },
);

describe("dialog design system conventions", () => {
  it("checks the application sources", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(0);
  });

  for (const [path, source] of Object.entries(sources)) {
    it(`${path} uses shared titles, descriptions, footer buttons and textareas`, () => {
      expect(source).not.toMatch(/<textarea\b/);
      expect(source).not.toMatch(/<Dialog\.(?:Title|Description)\b/);
      for (const footer of source.matchAll(/<ModalFooter\b[^>]*>([\s\S]*?)<\/ModalFooter\s*>/g)) {
        expect(footer[1]).not.toMatch(/<button\b/);
      }
    });

    it(`${path} takes its status chips from StatusChip`, () => {
      // A tinted, fully rounded label written by hand drifts away from the other screens.
      for (const [classes] of source.matchAll(/(["`])(?:(?!\1)[^\n])*rounded-full(?:(?!\1)[^\n])*\1/g)) {
        expect(classes).not.toMatch(/(?<!hover:)bg-[a-z]+-(?:50|100)\b/);
      }
    });
  }
});
