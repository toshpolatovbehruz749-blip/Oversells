import { expect, test } from '@playwright/test';
import { createFromTemplate, registerViaUi, uniqueEmail } from './helpers';

/**
 * Stage 4 teacher tools: the questions of a file go into the personal question bank (with a
 * question whose numbers change per variant), the bank makes a test of picked questions, and
 * the graph wizard puts a chart into the document with its package.
 */
test('question bank, a test from it with changing numbers, and the graph wizard', async ({ page }) => {
  await registerViaUi(page, uniqueEmail('bank'));
  await createFromTemplate(page, 'textbook', `Bank ${Date.now()}`);
  await page.getByTestId('auto-compile').uncheck();

  // Questions written into the open file.
  await page.locator('.cm-line', { hasText: '\\section{Kvadrat tenglama}' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText(
    [
      '\\begin{savol}[mavzu={Koʻpaytirish}, sinf=5, qiyinlik=1]',
      '\\parametrlar{a = 2..9, b = 11..19, c = a*b}',
      '$\\son{a} \\cdot \\son{b}$ = ?',
      '\\togri{$\\son{c}$}',
      '\\variant{$\\son{c+a}$}',
      '\\variant{$\\son{c-b}$}',
      '\\end{savol}',
      '\\begin{savol}',
      'Uchburchak burchaklari yigʻindisi?',
      '\\togri{$180^\\circ$}',
      '\\variant{$90^\\circ$}',
      '\\end{savol}',
      '',
    ].join('\n'),
  );

  // Save them to the bank: the first keeps its own meta, the other gets the typed topic.
  await page.getByTestId('bank-button').click();
  const dialog = page.getByTestId('bank-dialog');
  await expect(dialog).toContainText('Bank hozircha boʻsh');
  await dialog.locator('.bank-save summary').click();
  await page.getByTestId('bank-save-topic').fill('Geometriya');
  await page.getByTestId('bank-save').click();
  const items = page.getByTestId('bank-item');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('Geometriya');
  await expect(items.nth(1)).toContainText('5-sinf');
  await expect(items.nth(1).locator('.katex').first()).toBeVisible();

  // Filter by topic, pick at random, make a test of it.
  await page.getByTestId('bank-topic').selectOption('Koʻpaytirish');
  await expect(items).toHaveCount(1);
  await page.getByTestId('bank-random').click();
  await expect(page.getByTestId('bank-test')).toContainText('(1)');
  await page.getByTestId('bank-test').click();
  await expect(page.getByRole('dialog')).toContainText('Test variantlarini');
  await page.getByRole('dialog').getByRole('button', { name: 'Yaratish' }).click();
  await expect(page.getByText(/Test tayyor: 1 ta savol/)).toBeVisible({ timeout: 30_000 });
  await page.locator('.tree-row', { hasText: /^test\.tex/ }).click();
  await expect(page.locator('.cm-content')).toContainText('\\testjavob{A}');
  await expect(page.locator('.cm-content')).not.toContainText('\\son{');

  // Graph wizard on test.tex's preamble cursor: the chart goes after \begin{document}, the package before it.
  await page.getByTestId('graph-button').click();
  await page.getByTestId('graph-kind-bar').click();
  await page.getByTestId('graph-data').fill('5-A; 28\n5-B; 31');
  await expect(page.getByTestId('graph-code')).toContainText('coordinates {(1,28) (2,31)}');
  await page.getByTestId('graph-insert').click();
  const text = await page.locator('.cm-content').innerText();
  expect(text.indexOf('\\usepackage{pgfplots}')).toBeGreaterThan(-1);
  expect(text.indexOf('\\usepackage{pgfplots}')).toBeLessThan(text.indexOf('\\begin{document}'));
  expect(text.indexOf('\\begin{axis}')).toBeGreaterThan(text.indexOf('\\begin{document}'));
});
