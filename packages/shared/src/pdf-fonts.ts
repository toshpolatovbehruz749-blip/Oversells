/**
 * The fonts of a book for InDesign and CorelDRAW. Scripts for the compile sandbox (they travel
 * with the job, so the TeX image needs no rebuild for them):
 *  - PDF_FONTS_SCRIPT: the fonts a PDF uses (pdffonts), their OpenType/TrueType files from the
 *    image (fontconfig, then the TeX tree); every font in the image has a free licence (OFL,
 *    GUST, Apache, Bitstream Vera), so they may travel with the book;
 *  - PDF_OUTLINE_SCRIPT: the same PDF with its text turned into curves (Ghostscript), which
 *    looks exactly like the book without any font installed.
 */

/** input.pdf in; a tar of out/ (fonts.txt: «PostScript name<TAB>file or -», fonts/*) on stdout. */
export const PDF_FONTS_SCRIPT = [
  'set -u',
  'cd /work || exit 2',
  'tar -x -f - --no-same-owner --no-same-permissions >&2 || exit 3',
  '[ -f input.pdf ] || { echo "fonts: input.pdf missing" >&2; exit 4; }',
  'mkdir -p out/fonts',
  'pdffonts input.pdf > /tmp/list.txt || exit 5',
  ': > out/fonts.txt',
  "tail -n +3 /tmp/list.txt | awk '{print $1}' | sed -e 's/^[A-Z][A-Z][A-Z][A-Z][A-Z][A-Z]+//' -e 's/-Identity-[HV]$//' | sort -u | while read -r name; do",
  '  [ -n "$name" ] || continue',
  `  file=$(fc-list -f '%{file}\\n' ":postscriptname=$name" | head -n 1)`,
  `  [ -n "$file" ] || file=$(kpsewhich "$(printf '%s' "$name" | tr 'A-Z' 'a-z').otf" 2>/dev/null)`,
  '  case "$file" in',
  '    *.otf|*.ttf|*.OTF|*.TTF) ;;',
  `    *) printf '%s\\t-\\n' "$name" >> out/fonts.txt; continue ;;`,
  '  esac',
  '  base=$(basename "$file")',
  '  [ -f "out/fonts/$base" ] || cp "$file" "out/fonts/$base" || continue',
  `  printf '%s\\t%s\\n' "$name" "$base" >> out/fonts.txt`,
  'done',
  'cd out && tar -c -f - .',
].join('\n');

/** input.pdf in; a tar of out/outlined.pdf (text as curves) on stdout; exit 7 without Ghostscript. */
export const PDF_OUTLINE_SCRIPT = [
  'set -u',
  'cd /work || exit 2',
  'tar -x -f - --no-same-owner --no-same-permissions >&2 || exit 3',
  '[ -f input.pdf ] || { echo "outline: input.pdf missing" >&2; exit 4; }',
  'command -v gs >/dev/null 2>&1 || { echo "outline: Ghostscript is not in the TeX image" >&2; exit 7; }',
  'mkdir -p out',
  'gs -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite -dNoOutputFonts -dCompatibilityLevel=1.6 -sOutputFile=out/outlined.pdf input.pdf >&2 || exit 6',
  'cd out && tar -c -f - outlined.pdf',
].join('\n');

export interface PdfFont {
  /** PostScript name without the subset prefix (NotoSerif-Bold). */
  name: string;
  /** The file in fonts/, null when the image has no OpenType/TrueType file for it. */
  file: string | null;
}

/** fonts.txt of PDF_FONTS_SCRIPT. */
export function parseFontList(text: string): PdfFont[] {
  return text
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((p) => p[0]?.trim())
    .map(([name, file]) => ({ name: name!.trim(), file: file && file.trim() !== '-' && /^[^/\\]+\.(otf|ttf)$/i.test(file.trim()) ? file.trim() : null }));
}

/** input.pdf in; a tar of out/p-<n>.pdf, one file per page (pdfseparate), on stdout. */
export const PDF_PAGES_SCRIPT = [
  'set -u',
  'cd /work || exit 2',
  'tar -x -f - --no-same-owner --no-same-permissions >&2 || exit 3',
  '[ -f input.pdf ] || { echo "pages: input.pdf missing" >&2; exit 4; }',
  'mkdir -p out',
  'pdfseparate input.pdf out/p-%d.pdf >&2 || exit 6',
  'cd out && tar -c -f - .',
].join('\n');

/**
 * input.pdf in; a tar of out/cmyk.pdf (every colour and picture in CMYK, for print) on stdout;
 * exit 7 without Ghostscript.
 */
export const PDF_CMYK_SCRIPT = [
  'set -u',
  'cd /work || exit 2',
  'tar -x -f - --no-same-owner --no-same-permissions >&2 || exit 3',
  '[ -f input.pdf ] || { echo "cmyk: input.pdf missing" >&2; exit 4; }',
  'command -v gs >/dev/null 2>&1 || { echo "cmyk: Ghostscript is not in the TeX image" >&2; exit 7; }',
  'mkdir -p out',
  'gs -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite -sColorConversionStrategy=CMYK -sProcessColorModel=DeviceCMYK -dAutoRotatePages=/None -dCompatibilityLevel=1.6 -sOutputFile=out/cmyk.pdf input.pdf >&2 || exit 6',
  'cd out && tar -c -f - cmyk.pdf',
].join('\n');
