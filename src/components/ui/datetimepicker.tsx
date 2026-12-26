"use client";

import { DateTimePicker12h } from "./datetimepicker12h";
import { isMonthFirstLocale } from "@/lib/i18n";
import { DateTimePicker24h } from "./datetimepicker24h";

export function DateTimePicker({
  value,
  onChange,
}: {
  value: Date | null;
  onChange: (e: Date | null) => void;
}) {
  if (isMonthFirstLocale()) {
    return <DateTimePicker12h value={value} onChange={onChange} />;
  }
  return <DateTimePicker24h value={value} onChange={onChange} />;
}
