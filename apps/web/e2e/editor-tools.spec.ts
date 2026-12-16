import { expect, test } from '@playwright/test';
import { createFromTemplate, registerViaUi, uniqueEmail } from './helpers';

/**
 * Stage 1 writing aids: the outline jumps to a section, the symbol palette opens a formula
 * around what it puts in text, the table wizard builds a determinant, the formula under the
 * cursor is drawn, \ref{ offers the document's labels, and the dark theme switches.
 */
test('outline, symbols, table wizard, formula preview, \\ref completion and dark theme', async ({ page }) => {
  await registerViaUi(page, uniqueEmail('tools'));
  await createFromTemplate(page, 'textbook', `Asboblar ${Date.now()}`);
  await page.getByTestId('auto-compile').uncheck();

  // Outline: the template's sections, a click jumps to one and marks it.
  const outline = page.getByTestId('outline-list');
  await expect(outline).toContainText('Kvadrat tenglama');
  await expect(page.getByTestId('outline-stats')).toContainText(/\d+/);
  await outline.getByRole('button', { name: 'Kvadrat tenglama' }).click();
  await expect(page.locator('.cm-activeLine')).toContainText('\\section{Kvadrat tenglama}');
  await expect(outline.locator('.outline-item.current')).toHaveText('Kvadrat tenglama');

  // Symbols: in text, √ comes inside $…$ and the cursor waits in the root.
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.getByTestId('palette-button').click();
  await expect(page.getByTestId('symbol-palette')).toBeVisible();
  await page.getByTestId('palette-symbol').filter({ hasText: /^√$/ }).click();
  await page.keyboard.type('x+1');
  await expect(page.locator('.cm-activeLine')).toHaveText('$\\sqrt{x+1}$');

  // The formula under the cursor is drawn by KaTeX.
  await expect(page.locator('.cm-math-preview .katex')).toBeVisible();

  // Table wizard: a 2×2 determinant goes in as a display formula.
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.getByTestId('table-button').click();
  await page.getByTestId('table-kind').selectOption('vmatrix');
  await page.getByTestId('table-rows').fill('2');
  await page.getByTestId('table-cols').fill('2');
  await expect(page.getByTestId('table-code')).toHaveText('\\begin{vmatrix}\n  a_{11} & a_{12} \\\\\n  a_{21} & a_{22}\n\\end{vmatrix}');
  await page.getByTestId('table-insert').click();
  await expect(page.locator('.cm-content')).toContainText('\\begin{vmatrix}');
  await page.keyboard.press('Escape');

  // \ref{ offers the template's own label and closes the brace.
  await page.locator('.cm-line', { hasText: '\\end{vmatrix}' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Qarang: \\eqref{');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('eq:ildiz');
  // CodeMirror ignores Enter for a moment after the list opens (no accidental picks).
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await expect(page.locator('.cm-activeLine')).toHaveText('Qarang: \\eqref{eq:ildiz}');

  // Dark theme, kept after a reload.
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
