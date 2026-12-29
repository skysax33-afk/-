// 通しテストで使う、画面操作の部品。
import assert from "node:assert/strict";
import path from "node:path";
import type { Page } from "playwright";

export const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
export const DESKTOP = { viewport: { width: 1280, height: 860 } };

export const row = (page: Page, id: string) => page.locator(`li[data-field-id="${id}"]`);
export const badge = (page: Page, id: string) => row(page, id).locator(".badge").innerText();
export const click = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
export const heading = (page: Page, name: string) => page.getByRole("heading", { name }).waitFor();
export const pick = (page: Page, name: string, mimeType: string, buffer: Buffer) =>
  page.getByTestId("file-input").setInputFiles({ name, mimeType, buffer });

export async function screenshot(page: Page, name: string, fullPage = false) {
  if (process.env.E2E_SCREENSHOTS) {
    await page.screenshot({ path: path.join(process.env.E2E_SCREENSHOTS, `${name}.png`), fullPage });
  }
}

export async function assertNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, "横にはみ出している");
}
