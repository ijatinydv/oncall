import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { Pool } from 'pg';
import { createDomain, migrate, seed } from '../../packages/domain';

// browser coverage requires a disposable database and an explicitly configured operator
const databaseUrl = process.env.DATABASE_URL;
// a local operator secret is supplied by the test environment rather than the repository
const password = process.env.OPERATOR_PASSWORD;

// an isolated synthetic draft lets the browser exercise a real durable review transition
async function createDraft() {
  if (!databaseUrl) throw new Error('DATABASE_URL must point to a disposable test database');
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    await migrate(pool);
    await seed(pool);
    const marker = `Browser verification ${randomUUID()}`;
    const proposal = await createDomain({ pool }).proposeIncidentAction({
      incidentId: 'inc-checkout-001', actionType: 'increase_monitoring',
      arguments: { scope: 'checkout-service', note: marker }, rationale: marker,
      evidenceIds: ['ev-checkout-alert-001'], idempotencyKey: randomUUID(),
    });
    return { marker, id: proposal.id };
  } finally {
    await pool.end();
  }
}

// unauthenticated visitors must not receive incident data
test('sign-in protects incident data and creates a session', async ({ page, request }) => {
  if (!password) throw new Error('OPERATOR_PASSWORD is required for browser tests');
  const response = await request.get('/api/incidents');
  expect(response.status()).toBe(401);
  await page.goto('/');
  await page.getByLabel('Operator password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'checkout-service incident' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Evidence', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
});

// approved simulated actions and their audit history must survive a browser refresh
test('an operator can approve a simulated action once and see its audit history', async ({ page }) => {
  if (!password) throw new Error('OPERATOR_PASSWORD is required for browser tests');
  const { marker } = await createDraft();
  await page.goto('/');
  await page.getByLabel('Operator password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
  const proposal = page.locator('article').filter({ hasText: marker });
  await expect(proposal).toBeVisible();
  await proposal.getByRole('button', { name: 'Approve' }).click();
  await expect(proposal).toContainText(/approved/i);
  await page.reload();
  await expect(proposal).toContainText(/approved/i);
  await expect(page.getByText('proposal_approved').first()).toBeVisible();
});

// rejection records a decision without executing even a simulated action
test('an operator can reject a proposed action', async ({ page }) => {
  if (!password) throw new Error('OPERATOR_PASSWORD is required for browser tests');
  const { marker } = await createDraft();
  await page.goto('/');
  await page.getByLabel('Operator password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
  const proposal = page.locator('article').filter({ hasText: marker });
  await expect(proposal).toBeVisible();
  await proposal.getByRole('button', { name: 'Reject' }).click();
  await expect(proposal).toContainText(/rejected/i);
  await page.reload();
  await expect(proposal).toContainText(/rejected/i);
  await expect(page.getByText('proposal_rejected').first()).toBeVisible();
});

// the room refreshes persistent proposals after an investigation without requiring navigation
test('a completed investigation refreshes newly created proposals', async ({ page }) => {
  if (!password) throw new Error('OPERATOR_PASSWORD is required for browser tests');
  await page.goto('/');
  await page.getByLabel('Operator password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'checkout-service incident' })).toBeVisible();
  const { marker } = await createDraft();
  await page.route('**/api/incidents/*/investigate', async (route) => {
    await route.fulfill({ json: { answer: 'A reviewable draft was created.', toolCalls: [{ name: 'proposeIncidentAction', status: 'completed' }] } });
  });
  await page.getByLabel('Ask a question about this incident').fill('What should we do next?');
  await page.getByRole('button', { name: 'Investigate' }).click();
  await expect(page.getByText('A reviewable draft was created.')).toBeVisible();
  await expect(page.locator('article').filter({ hasText: marker })).toBeVisible();
});
