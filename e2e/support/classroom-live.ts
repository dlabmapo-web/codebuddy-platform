import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const provider = 'http://127.0.0.1:4320';
export type Fixture = { id: string; academy: { id: string; slug: string } };
export async function fixture(request: APIRequestContext, role: string, parentFixtureId?: string, name?: string, initialTokenSeconds?: number, secondTokenSeconds?: number): Promise<Fixture> {
  const response = await request.post(provider + '/fixtures', { data: { role, parentFixtureId, name, initialTokenSeconds, secondTokenSeconds } });
  expect(response.ok()).toBe(true); return response.json();
}
export async function enter(page: Page, fixture: Fixture) {
  const response = await page.request.get('/sso/start', { maxRedirects: 0, timeout: 90_000 });
  const target = new URL(response.headers().location!); target.searchParams.set('fixture', fixture.id);
  await page.goto(provider + '/os/authorize?' + target.searchParams);
  await expect(page).toHaveURL(new RegExp('/academy/' + fixture.academy.slug + '/(?:classes|teach/classes|learn/classes)$'));
}
export async function visibleCode(page: Page, next?: string) {
  return page.evaluate(value => {
    const monaco = (window as unknown as { monaco?: { editor: { getEditors(): Array<{ getDomNode(): HTMLElement | null; getModel(): { getValue(): string; setValue(value: string): void } | null }> } } }).monaco;
    const model = monaco?.editor.getEditors().find(editor => editor.getDomNode()?.getClientRects().length && getComputedStyle(editor.getDomNode()!).visibility !== 'hidden')?.getModel();
    if (value !== undefined) model?.setValue(value);
    return model?.getValue();
  }, next);
}
