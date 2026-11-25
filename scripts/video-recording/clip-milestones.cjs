const { launch, assemble, sleep, BASE, waitIdle, ROOT, seed } = require('./rec.cjs');
(async () => {
  const s = seed();
  const { browser, page, rec, h } = await launch({ who: 'amara' });
  await page.goto(BASE + `/app/contracts/${s.billingContract}`);
  await waitIdle(page, { ms: 1200 });
  await h.place(960, 330);
  await rec.begin(ROOT + '/frames/milestones');
  await rec.go();
  await sleep(900);
  await h.move(760, 560, 600);
  await h.wheel(420, 1200);
  await sleep(700);
  const m2 = page.locator('h3', { hasText: 'Invoice and statement views' });
  await h.moveTo(m2, { fx: 0.4 });
  await h.smoothScrollTo(m2, { block: 'start', ms: 1000 });
  await sleep(300);
  const summary = page.locator('summary', { hasText: 'submission version' }).nth(1);
  await h.click(summary, { fx: 0.2 });
  await sleep(1100);
  const approve = page.locator('button[data-state="approved"]');
  await h.smoothScrollTo(approve, { ms: 800 });
  await h.click(approve, { post: 60 });
  await page.waitForSelector('[data-stripe="release"]', { timeout: 10000 }).catch(() => console.log('no release button'));
  await sleep(500);
  const release = page.locator('[data-stripe="release"]').first();
  if (await release.count()) {
    await h.smoothScrollTo(release, { ms: 800 });
    await sleep(500);
    await h.click(release, { post: 100 });
    await sleep(700);
    const confirm = page.getByText('Release payment', { exact: true }).last();
    if (await confirm.count()) await h.moveTo(confirm, { fx: 0.82, dy: 12 }).catch(() => {});
  }
  await rec.end(1800);
  await page.screenshot({ path: ROOT + '/shots/milestones-end.png' });
  await browser.close();
  assemble(rec, 'milestones', { width: 1600, height: 1000, speed: 1.15, posterAt: 0.5 });
})();
