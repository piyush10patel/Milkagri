const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** Digits only, Hindi converted to English, so two readings can be compared by value ("०५" → "5"). */
export function digitValue(text: string): string {
  return [...text]
    .map((ch) => {
      const i = DEVANAGARI_DIGITS.indexOf(ch);
      return i >= 0 ? String(i) : ch;
    })
    .join('')
    .replace(/\s+/g, '')
    .replace(/^0+(?=\d)/, '');
}

/** English digits written as Hindi digits ("7" → "७"); other characters unchanged. */
export function toDevanagariDigits(text: string): string {
  return text.replace(/[0-9]/g, (d) => DEVANAGARI_DIGITS[Number(d)]);
}
