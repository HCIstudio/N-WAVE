import { chromium } from '@playwright/test';
const workflows = await (await fetch('http://localhost:5173/api/workflows')).json();
const workflow = workflows.find(item => !item._id.startsWith('builtin:'));
const browser = await chromium.launch({ headless: true, executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' });
const page = await browser.newPage();
await page.goto(`http://localhost:5173/workflow/${workflow._id}`);
await page.getByRole('button', { name: 'Open AI companion' }).click();
await page.getByRole('textbox', { name: 'Ask about this workflow' }).fill('Add a FastQC node after the file input and connect it.');
const pending = page.waitForResponse(response => response.url().includes('/api/assistant/messages'), { timeout: 180000 });
await page.getByRole('button', { name: 'Suggest change' }).click();
const response = await pending;
const body = await response.json();
await page.waitForTimeout(1000);
console.log(JSON.stringify({ status: response.status(), error: body.error, message: body.message,
  hasProposal: Boolean(body.proposal), operations: body.proposal?.operations?.map(item => item.type),
  applyVisible: await page.getByRole('button', { name: 'Apply proposal' }).isVisible().catch(() => false),
  alerts: await page.locator('[aria-label="AI companion"] [role="alert"]').allTextContents() }));
await browser.close();
