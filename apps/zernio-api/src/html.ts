/**
 * Postiz editor content is HTML (Tiptap). Zernio / social networks want plain text.
 * Keep line breaks; decode a small set of common entities. No DOM / parse5 dependency
 * (Workers-friendly).
 */
export function htmlToPlainText(input: string): string {
  if (!input) return '';

  let s = input;
  // Block / break tags → newlines before stripping
  s = s.replace(/<\s*br\s*\/?\s*>/gi, '\n');
  s = s.replace(/<\s*\/\s*p\s*>/gi, '\n');
  s = s.replace(/<\s*\/\s*div\s*>/gi, '\n');
  s = s.replace(/<\s*\/\s*li\s*>/gi, '\n');
  s = s.replace(/<\s*\/\s*h[1-6]\s*>/gi, '\n');
  // Drop remaining tags
  s = s.replace(/<[^>]+>/g, '');
  // Entities
  s = s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
      String.fromCharCode(parseInt(h, 16))
    );

  // Collapse excessive blank lines; trim edges
  s = s.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n');
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  return s;
}
