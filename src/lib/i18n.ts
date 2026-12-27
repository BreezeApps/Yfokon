import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

import enTranslation from "./locales/en-US.json";
import frTranslation from "./locales/fr-FR.json";
import deTranslation from "./locales/de.json";
import esTranslation from "./locales/es.json";
import { setConfig } from "@platform/system";

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      "en-US": { translation: enTranslation },
      "fr-FR": { translation: frTranslation },
      de: { translation: deTranslation },
      es: { translation: esTranslation },
    },
    supportedLngs: ["fr-FR", "en-US", "de", "es"],
    load: "all",
    fallbackLng: "en-US",
    saveMissing: true,
    detection: {
      order: ["localStorage", "navigator", "htmlTag"],
      caches: ["localStorage"],
    },
    interpolation: { escapeValue: false },
  });

export function getCurrentLanguage() {
  return i18n.language;
}

export function getDate(date: Date) {
  date = new Date(date);
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
  };

  const formatteur = new Intl.DateTimeFormat(i18n.language, options);
  return formatteur.format(date);
}

export function getFormattedDate(date: Date | string | number): string {
  const validDate = date instanceof Date ? date : new Date(date);

  if (Number.isNaN(validDate.getTime())) {
    return "";
  }

  const normalizedLocale = i18n.language.replace("_", "-");
  const isMonthFirstAMPM = /^en(-US)?$/i.test(normalizedLocale);

  if (isMonthFirstAMPM) {
    const formatter = new Intl.DateTimeFormat(normalizedLocale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    const parts = formatter.formatToParts(validDate);
    const getPart = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value ?? "";

    const month = getPart("month");
    const day = getPart("day");
    const year = getPart("year");
    const hour = getPart("hour");
    const minute = getPart("minute");
    const dayPeriod = getPart("dayPeriod").toUpperCase();

    return `${month}/${day}/${year} ${hour}:${minute} ${dayPeriod}`.trim();
  }

  const formatter = new Intl.DateTimeFormat(normalizedLocale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(validDate);
  const getPart = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";

  const day = getPart("day");
  const month = getPart("month");
  const year = getPart("year");
  const hour = getPart("hour");
  const minute = getPart("minute");

  return `${day}/${month}/${year} ${hour}:${minute}`;
}

export function isMonthFirstLocale(): boolean {
  const normalizedLocale = i18n.language.replace("_", "-");
  return /^en(-US)?$/i.test(normalizedLocale);
}

export function getDateFormatPlaceholder(): string {
  return isMonthFirstLocale() ? "MM/DD/YYYY hh:mm AM/PM" : "DD/MM/YYYY hh:mm";
}

export function getRelativeTime(targetDate: Date) {
  const now = new Date();
  targetDate = new Date(targetDate);
  const diffMs = targetDate.getTime() - now.getTime();

  const seconds = Math.round(diffMs / 1000);
  const minutes = Math.round(diffMs / (1000 * 60));
  const hours = Math.round(diffMs / (1000 * 60 * 60));
  const days = Math.round(diffMs / (1000 * 60 * 60 * 24));

  const rtf = new Intl.RelativeTimeFormat(i18n.language, { numeric: "auto" });

  if (Math.abs(seconds) < 60) {
    return rtf.format(Math.round(seconds), "second");
  } else if (Math.abs(minutes) < 60) {
    return rtf.format(minutes, "minute");
  } else if (Math.abs(hours) < 24) {
    return rtf.format(hours, "hour");
  } else {
    return rtf.format(days, "day");
  }
}

export function getLanguages() {
  const languages = Object.keys(i18n.options.resources || {});
  const displayNames = new Intl.DisplayNames([i18n.language], {
    type: "language",
  });

  return languages.map((lang, index) => ({
    key: index + 1,
    value: lang,
    label: displayNames.of(lang) || lang,
  }));
}

export async function changeLanguage(language: string) {
  await i18n.changeLanguage(language);
  await setConfig("lang", language)
}

export default i18n;
