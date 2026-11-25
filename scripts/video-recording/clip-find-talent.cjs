const { launch, assemble, sleep, BASE, waitIdle, ROOT } = require('./rec.cjs');
(async () => {
  const { browser, page, rec, h } = await launch({ who: 'amara' });
  await page.goto(BASE + '/find-talent');
  await waitIdle(page, { ms: 1200 });
  await h.place(1150, 250);
  await rec.begin(ROOT + '/frames/find-talent');
  await rec.go();
  await sleep(500);
  const q = page.locator('#wt-query');
  await h.click(q, { fx: 0.15 });
  await h.type('Figma');
  await page.keyboard.press('Enter');
  await sleep(300);
  await waitIdle(page, { ms: 700 });
  // hover across the result cards
  const card = (slug) => page.locator(`a.talent-card-primary[data-route="/find-talent/${slug}"]`).locator('xpath=ancestor::article[1]');
  const name = (slug) => page.locator(`a[data-route="/find-talent/${slug}"]:not(.talent-card-primary)`).first();
  for (const s of ['oliver-bennett', 'mateo-rossi']) {
    const n = name(s);
    if (await n.count()) { await h.moveTo(n, { fx: 0.4, fy: 2.2 }); await sleep(550); }
  }
  const leilani = name('leilani-kahale');
  await h.moveTo(leilani, { fx: 0.4, fy: 2.2 });
  await sleep(500);
  await h.click(leilani, { fx: 0.35, post: 40 });
  rec.cut();
  await page.waitForURL(/leilani-kahale/, { timeout: 10000 });
  await waitIdle(page, { ms: 800 });
  await rec.go();
  await sleep(1100);
  await h.move(1000, 560, 600);
  await h.wheel(520, 1400);
  await sleep(900);
  await h.wheel(300, 1000);
  await rec.end(1400);
  await page.screenshot({ path: ROOT + '/shots/find-talent-end.png' });
  await browser.close();
  assemble(rec, 'find-talent', { width: 1600, height: 1000, speed: 1.15, posterAt: 0.3 });
})();
