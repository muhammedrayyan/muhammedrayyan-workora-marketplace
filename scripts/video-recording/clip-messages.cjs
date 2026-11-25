const { launch, assemble, sleep, BASE, waitIdle, ROOT, seed } = require('./rec.cjs');
const mobile = process.argv[2] === 'mobile';
const slug = mobile ? 'mobile-messages' : 'messages';
(async () => {
  const s = seed();
  const { browser, page, rec, h } = await launch({ who: 'amara', mobile });
  await page.goto(BASE + '/app/messages');
  await waitIdle(page, { ms: 1000 });
  if (!mobile) {
    const other = await page.locator('a.conversation-row-link').nth(1).getAttribute('data-route');
    await page.goto(BASE + other);
    await waitIdle(page, { ms: 1200 });
    await h.place(1250, 420);
  } else {
    await h.place(300, 640);
  }
  await rec.begin(ROOT + '/frames/' + slug);
  await rec.go();
  await sleep(mobile ? 700 : 900);
  const row = page.locator(`a.conversation-row-link[data-route="/app/messages/${s.conversation}"]`);
  await h.click(row, { fx: 0.45, post: 40 });
  const before = page.url();
  await sleep(150);
  rec.cut();
  await page.waitForURL(new RegExp(s.conversation), { timeout: 10000 }).catch(() => {});
  await waitIdle(page, { ms: 900 });
  await rec.go();
  await sleep(mobile ? 600 : 1300);
  const box = page.locator('textarea').last();
  await h.click(box, { fx: 0.3, fy: 0.45 });
  const text = mobile ? 'Approved! Kick off Monday?' : 'Thanks Maya, approved on my side. Shall we kick off payment methods on Monday?';
  await h.type(text, mobile ? { min: 55, max: 85 } : {});
  await sleep(350);
  const send = page.getByRole('button', { name: /send/i }).last();
  await h.click(send, { post: 60 });
  await sleep(mobile ? 900 : 1400);
  await h.move(mobile ? 330 : 1250, mobile ? 520 : 560, 700);
  await rec.end(mobile ? 1000 : 1600);
  await page.screenshot({ path: ROOT + `/shots/${slug}-end.png` });
  await browser.close();
  void before;
  assemble(rec, slug, mobile
    ? { width: 780, height: 1688, speed: 1.0, posterAt: 0.93, crf: 25 }
    : { width: 1600, height: 1000, speed: 1.2, posterAt: 0.92 });
})();
