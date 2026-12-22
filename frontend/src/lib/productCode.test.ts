import { expect, it } from "vitest";
import { prefixProblem, suggestPrefix } from "./productCode";

const used = new Map([["QUI", "Química"], ["HEM", "Hematología"], ["HEMA", "Hemocultivo"]]);

it.each([
  ["Hormonas", "HOR"],
  ["Química especial", "QUE"],
  ["Órganos y tejidos", "ORG"],
  ["Hemostasia", "HEMO"],
  ["", ""],
])("suggests a free prefix for %s", (nombre, expected) => {
  expect(suggestPrefix(nombre, used)).toBe(expected);
});

it("explains why a prefix cannot be used", () => {
  expect(prefixProblem(" hem ", used)).toBe("Ya lo usa Hematología.");
  expect(prefixProblem("HOR1", used)).toContain("No puede terminar en número");
  expect(prefixProblem("HOR", used)).toBeNull();
});
