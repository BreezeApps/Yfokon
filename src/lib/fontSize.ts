export const FONT_SIZES = {
  small: "87.5%",
  medium: "100%",
  large: "112.5%",
  xlarge: "125%",
} as const;

export type FontSize = keyof typeof FONT_SIZES;

export const DEFAULT_FONT_SIZE: FontSize = "medium";

/**
 * Validates a value read from the configuration, falling back to the default size when it is missing
 * or unknown.
 */
export function toFontSize(value: unknown): FontSize {
  return typeof value === "string" && Object.keys(FONT_SIZES).includes(value)
    ? (value as FontSize)
    : DEFAULT_FONT_SIZE;
}

/**
 * Applies the font size to the root element. Tailwind sizes are in `rem`, so the whole interface
 * scales with it.
 */
export function applyFontSize(size: FontSize) {
  document.documentElement.style.fontSize = FONT_SIZES[size];
}
