import { getConfig } from "@platform/system";
import { applyFontSize, toFontSize } from "./fontSize";
import i18n from "./i18n";
import { applyTheme, toTheme } from "./theme";

export async function applySavedPreferences() {
  applyTheme(toTheme(await getConfig("theme")));
  applyFontSize(toFontSize(await getConfig("fontSize")));
  const lang = await getConfig("lang");
  if (typeof lang === "string" && lang !== "") {
    await i18n.changeLanguage(lang);
  }
}
