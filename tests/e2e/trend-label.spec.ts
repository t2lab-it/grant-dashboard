import { expect, test } from "@playwright/test";

for (const month of ["05", "12"]) {
  test(`progress and ideal delta stay inside the trend label in 2026-${month}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(`2026-${month}-17T03:00:00Z`));
    await page.goto("/?year=2026");
    await page.getByRole("button", { name: "今回は始めない" }).click();
    await page.getByRole("group", { name: "年度全体の指標" }).getByRole("button", { name: /^消化額 / }).click();
    const chart = page.getByRole("group", { name: "消化額の月次推移グラフ" });
    const labels = chart.locator(".overview-context-trend-today-label");
    await expect(labels).toHaveCount(2);
    const frame = await chart.locator(".overview-context-trend-today-label-surface").boundingBox();
    expect(frame).not.toBeNull();
    for (const label of await labels.all()) {
      const box = await label.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThan(frame!.x);
      expect(box!.x + box!.width).toBeLessThan(frame!.x + frame!.width);
      expect(box!.y).toBeGreaterThan(frame!.y);
      expect(box!.y + box!.height).toBeLessThan(frame!.y + frame!.height);
    }
  });
}
