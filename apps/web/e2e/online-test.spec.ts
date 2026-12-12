import { expect, test } from '@playwright/test';
import { createFromTemplate, registerViaUi, uniqueEmail } from './helpers';

/**
 * Online test: the teacher makes one from bank questions, a student (another browser, no
 * account, a phone screen) solves an own variant and sees the score, the teacher sees it.
 */
test('online test from the bank: a student solves it on a phone, the teacher sees the score', async ({ page, browser }) => {
  await registerViaUi(page, uniqueEmail('online'));
  await createFromTemplate(page, 'textbook', `Onlayn ${Date.now()}`);
  await page.getByTestId('auto-compile').uncheck();

  await page.locator('.cm-line', { hasText: '\\section{Kvadrat tenglama}' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText(
    ['\\begin{savol}', 'Uchburchak burchaklari yigʻindisi?', '\\togri{$180^\\circ$}', '\\variant{$90^\\circ$}', '\\variant{$360^\\circ$}', '\\end{savol}', ''].join('\n'),
  );
  await page.getByTestId('bank-button').click();
  await page.getByTestId('bank-dialog').locator('.bank-save summary').click();
  await page.getByTestId('bank-save').click();
  await page.getByTestId('bank-item').first().locator('input[type=checkbox]').check();

  // Title and time limit, then the results page opens in a new window.
  const popup = page.waitForEvent('popup');
  await page.getByTestId('bank-online').click();
  await page.locator('#dialog-input').fill('Sinov nazorat');
  await page.locator('#dialog-input').press('Enter');
  await page.locator('#dialog-input').fill('10');
  await page.locator('#dialog-input').press('Enter');
  const teacher = await popup;
  const link = await teacher.getByTestId('online-link').first().innerText();
  expect(link).toMatch(/\/t\/[\w-]{16}$/);

  // The student: a new browser, a phone screen, no account.
  const phone = await browser.newContext({ viewport: { width: 375, height: 760 } });
  const student = await phone.newPage();
  await student.goto(link);
  await expect(student.getByText('1 ta savol. Vaqt: 10 daqiqa.')).toBeVisible();
  await student.getByTestId('student-name').fill('Ali Valiyev');
  await student.getByTestId('student-start').click();
  await expect(student.getByTestId('student-timer')).toContainText(/^⏱ (9|10):/);
  await student.getByTestId('student-option').filter({ hasText: '180' }).click();
  // A reload keeps the attempt and the chosen answer.
  await student.reload();
  await expect(student.getByTestId('student-option').filter({ hasText: '180' })).toHaveClass(/chosen/);
  await student.getByTestId('student-submit').click();
  await expect(student.getByTestId('student-result')).toContainText('1 / 1');
  await expect(student.getByTestId('student-option').filter({ hasText: '180' })).toHaveClass(/right/);
  await phone.close();

  await teacher.getByRole('button', { name: /Yangilash/ }).click();
  await expect(teacher.getByTestId('online-attempt')).toContainText('Ali Valiyev');
  await expect(teacher.getByTestId('online-attempt')).toContainText('1 / 1');
});
