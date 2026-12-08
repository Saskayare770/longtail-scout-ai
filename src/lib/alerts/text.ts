/**
 * Plain-text cleaning for anything a user saved that ends up in a
 * notification or device label: control characters, zero-width and bidi
 * formatting characters are removed (they can hide or reorder text), markup
 * characters are dropped and whitespace is collapsed.
 */

function isInvisible(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x2028 && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x206f) ||
    code === 0xfeff
  );
}

export function cleanPlainText(value: string, max: number): string {
  let out = "";
  for (const char of value) out += isInvisible(char.codePointAt(0) ?? 0) ? " " : char;
  return out
    .replace(/[<>{}[\]`\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}
