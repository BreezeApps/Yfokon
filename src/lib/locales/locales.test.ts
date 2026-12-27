import { expect, test } from "vitest";
import de from "./de.json";
import en from "./en-US.json";
import es from "./es.json";
import fr from "./fr-FR.json";

test("every language has the same texts for the sync and the web version", () => {
  const keys = (texts: object) => Object.keys(texts).filter((key) => /^(Sync|Share_|Web_|No_Tab|First_Tab|Create_First)/.test(key)).sort();
  expect(keys(fr).length).toBeGreaterThan(30);
  for (const texts of [en, de, es]) expect(keys(texts)).toEqual(keys(fr));
});
