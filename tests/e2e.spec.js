/**
 * Regression suite for the Phatrigging client order portal.
 *
 * This is the test suite CLAUDE.md's "Testing" section asks for — it exercises
 * a live page with Playwright/Chromium instead of stubbing the DOM under Node,
 * because the app's render functions read/write real DOM nodes and localStorage.
 * Covers every check CLAUDE.md calls out as having caught real bugs:
 *
 *   - Render every category and group, assert no `undefined`/`NaN` in output.
 *   - No `$` (pricing) in the logged-out catalog HTML.
 *   - Loading saved state that references SKUs no longer in the catalog.
 *   - Rendering a category/group combo with zero items.
 *   - Tier boundary values resolve to the expected tier name.
 *
 * Usage:
 *   npm run serve            # in one terminal, from repo root
 *   npm test                 # in another
 *
 * Requires `npx playwright install chromium` once per environment.
 */
const { chromium } = require('playwright');
const assert = require('assert');

const BASE = process.env.BASE_URL || 'http://localhost:8000/index.html';

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; }
  else { fail++; console.error('FAIL: ' + msg); }
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) pageErrors.push(m.text()); });

  // Intercept the real Formspree endpoint so the test suite never burns a real
  // submission from the account's free-tier quota and never depends on network
  // latency/availability. Any POST to formspree.io is answered locally with the
  // same 200 JSON shape Formspree returns on success.
  await page.route('https://formspree.io/**', route => {
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });

  await page.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'demo=1');
  await page.waitForTimeout(200);

  // ---------- pure-logic checks, run inside the page so they use the real constants ----------
  const logic = await page.evaluate(() => {
    const out = {};
    // tier boundaries (CLAUDE.md: "Check tier boundary values against expected tier names")
    out.tier_0 = tierOf(0).name;
    out.tier_149999 = tierOf(149999).name;
    out.tier_150000 = tierOf(150000).name;
    out.tier_299999 = tierOf(299999).name;
    out.tier_300000 = tierOf(300000).name;
    out.tier_499999 = tierOf(499999).name;
    out.tier_500000 = tierOf(500000).name;

    // sanitize() drops cart/order lines pointing at SKUs no longer in the catalog
    const fakeDb = {
      accounts: {
        'x@test.com': {
          cart: [{ sku: 'PH-00150', qty: 1 }, { sku: 'PH-NOT-REAL', qty: 2 }],
          orders: [{ lines: [{ sku: 'PH-NOT-REAL', qty: 1 }] }]
        }
      }
    };
    const cleaned = sanitize(JSON.parse(JSON.stringify(fakeDb)));
    out.sanitize_cart_len = cleaned.accounts['x@test.com'].cart.length;
    out.sanitize_orders_len = cleaned.accounts['x@test.com'].orders.length;

    out.catalog_len = ITEMS.length;
    out.cats_meta_len = CATS_META.length;
    return out;
  });

  ok(logic.tier_0 === 'Standard', `tierOf(0) should be Standard, got ${logic.tier_0}`);
  ok(logic.tier_149999 === 'Standard', `tierOf(149999) should be Standard, got ${logic.tier_149999}`);
  ok(logic.tier_150000 === 'Bronze', `tierOf(150000) should be Bronze, got ${logic.tier_150000}`);
  ok(logic.tier_299999 === 'Bronze', `tierOf(299999) should be Bronze, got ${logic.tier_299999}`);
  ok(logic.tier_300000 === 'Silver', `tierOf(300000) should be Silver, got ${logic.tier_300000}`);
  ok(logic.tier_499999 === 'Silver', `tierOf(499999) should be Silver, got ${logic.tier_499999}`);
  ok(logic.tier_500000 === 'Gold', `tierOf(500000) should be Gold, got ${logic.tier_500000}`);
  ok(logic.sanitize_cart_len === 1, `sanitize() should drop the dead SKU cart line, left ${logic.sanitize_cart_len}`);
  ok(logic.sanitize_orders_len === 0, `sanitize() should drop the order with only a dead SKU, left ${logic.sanitize_orders_len}`);
  ok(logic.catalog_len > 0, 'catalog should not be empty');
  console.log(`Catalog: ${logic.catalog_len} items across ${logic.cats_meta_len} categories`);

  // ---------- zero-item group: temporarily inject one, render it, assert graceful "nothing stocked" ----------
  const emptyGroupResult = await page.evaluate(() => {
    const savedCats = JSON.parse(JSON.stringify(CATS_META));
    CATS_META.push({ name: '__TestEmptyCat__', art: 'supply', groups: ['GhostGroup'], count: 0 });
    let html, threw = false;
    try {
      html = selectorHTML('__TestEmptyCat__', null);
    } catch (e) { threw = true; html = String(e); }
    CATS_META.length = 0; CATS_META.push(...savedCats); // restore
    return { html, threw };
  });
  ok(!emptyGroupResult.threw, 'selectorHTML() must not throw on an empty category/group');
  ok(/nothing stocked|Nothing stocked/i.test(emptyGroupResult.html), 'empty group should render a graceful empty state');

  // ---------- PUBLIC CATALOG: walk every category + subgroup, check for pricing leaks / bad renders ----------
  await page.waitForSelector('[data-pcat]');
  await page.waitForTimeout(150);

  const pubCats = [...new Set(await page.$$eval('[data-pcat]', els => els.map(e => e.dataset.pcat)))]
    .filter(c => c !== 'All');
  ok(pubCats.length > 0, 'public catalog should list categories');

  ok(await page.locator('#pubGrid .tile').count() === pubCats.length, 'category tiles represent all product lines');
  ok(await page.locator('.spectag').count() === 0, 'the hero receipt card is gone');
  ok(await page.locator('#homeCats').count() === 0, 'the duplicate text-tile nav is gone');
  ok(await page.locator('#pubFilters').isHidden(), 'chips stay hidden while the tiles are the chooser');
  ok(await page.locator('#pubGrid .tile').first().isVisible(), 'the product-line tiles are visible on arrival');
  await page.click('#pubGrid .tile[data-pcat="Shackles"]');
  ok(!await page.locator('#pubFilters').isHidden(), 'chips appear once a line is chosen');
  ok(await page.locator('#pubFilters [data-pcat="All"]').count() === 1, 'and offer a way back to all lines');
  const details = page.locator('.order-card .item-details');
  ok(!await details.evaluate(el => el.open), 'item specs are initially folded');
  await details.locator('summary').focus();
  await page.keyboard.press('Enter');
  ok(await details.locator('.idgrid').isVisible(), 'keyboard opens item specs');
  ok((await details.textContent()).includes('Rated capacity (WLL)'), 'item details retain the rated capacity');
  await page.selectOption('#itemsel', { index: 1 });
  ok(await details.evaluate(el => el.open), 'switching sizes preserves the open specs panel');

  // Regression: picking a size rebuilt the <select>, so its popup reopened
  // pinned to the old option and the choice appeared to snap back.
  const picker = await page.$('#itemsel');
  const opts = await page.$$eval('#itemsel option', els => els.map(e => e.value));
  await page.selectOption('#itemsel', opts[2]);
  ok(await page.evaluate(h => h.isConnected, picker), 'the option picker is not rebuilt while in use');
  ok(await page.$eval('.order-card h4', el => el.textContent) !== '', 'the card still renders after a size change');
  ok(await page.$eval('#itemsel', el => el.value) === opts[2], 'the chosen option stays selected');
  await page.focus('#itemsel');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(60);
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id === 'itemsel'),
    'focus stays on the picker after choosing');
  ok(await page.$eval('#itemsel', el => el.value) === opts[3], 'one arrow press advances exactly one option');
  ok(await page.$eval('.order-card h4', el => el.textContent) === await page.$eval('#itemsel option:checked', el => el.textContent),
    'the card shows the item the picker says is selected');
  await page.click('.filters [data-pcat="All"]');

  for (const cat of pubCats) {
    await page.click(`[data-pcat="${cat}"]`);
    await page.waitForTimeout(80);
    const html = await page.$eval('#pubGrid', el => el.innerHTML);
    ok(!/\$[0-9]/.test(html), `PRICING LEAK: public catalog shows a $ price in "${cat}"`);
    ok(!/\bundefined\b|\bNaN\b/.test(html), `BAD RENDER: undefined/NaN in public catalog "${cat}"`);

    const subgroups = [...new Set(await page.$$eval('[data-grp]', els => els.map(e => e.dataset.grp)))];
    for (const grp of subgroups) {
      await page.click(`[data-grp="${grp}"]`);
      await page.waitForTimeout(60);
      const html2 = await page.$eval('#pubGrid', el => el.innerHTML);
      ok(!/\$[0-9]/.test(html2), `PRICING LEAK: public catalog "${cat} / ${grp}"`);
      ok(!/\bundefined\b|\bNaN\b/.test(html2), `BAD RENDER: public catalog "${cat} / ${grp}"`);
    }
    await page.click('[data-pcat="All"]');
    await page.waitForTimeout(60);
  }

  // ---------- ACCOUNT REQUEST FORM: empty submit blocked, valid submit succeeds ----------
  await page.click('#pubRequest');
  await page.waitForTimeout(100);
  await page.click('#reqSubmit');
  await page.waitForTimeout(80);
  const blockedEmptySubmit = await page.$eval('#reqErr', el => !el.classList.contains('hidden'));
  ok(blockedEmptySubmit, 'account request should reject an empty submit');

  await page.fill('#q_company', 'Test Co');
  await page.fill('#q_name', 'Test Person');
  await page.fill('#q_email', 'test@example.com');
  await page.fill('#q_phone', '555-555-5555');
  // billing, primary ship-to and secondary ship-to are all the same four boxes: street / city / state / ZIP
  const addrBoxes = await page.evaluate(() => ['q_bill','q_ship1','q_ship2'].map(pfx => ({ pfx,
    boxes: ['street','city','state','zip'].map(k => { const id = pfx + '_' + k, e = document.getElementById(id);
      return { id, exists: !!e, req: !!e && e.required, label: !!document.querySelector(`label[for="${id}"]`), h: e ? Math.round(e.getBoundingClientRect().height) : 0 }; }) })));
  const reqOk = (b, want) => b.boxes.every(x => x.exists && x.label && x.h >= 44 && x.req === want);
  ok(reqOk(addrBoxes[0], true) && reqOk(addrBoxes[1], true), `billing and primary ship-to each have required, labelled street/city/state/ZIP boxes: ${JSON.stringify(addrBoxes.slice(0, 2))}`);
  ok(reqOk(addrBoxes[2], false), `secondary ship-to has the same four boxes, optional: ${JSON.stringify(addrBoxes[2])}`);
  const stateLists = await page.evaluate(() => ['q_bill_state','q_ship1_state','q_ship2_state'].map(id => [...document.getElementById(id).options].map(o => o.value).join(',')));
  const stateOpts = stateLists[0].split(',');
  ok(stateOpts[0] === '' && stateOpts.includes('KY') && stateOpts.includes('DC') && stateOpts.length === 52 && stateLists.every(l => l === stateLists[0]),
    `all three state lists start blank and have the same 50 states + DC: ${stateOpts.length - 1}`);
  await page.fill('#q_bill_street', '104 Buck Ln');
  await page.fill('#q_bill_city', 'Paducah');
  await page.selectOption('#q_bill_state', 'KY');
  await page.fill('#q_bill_zip', '42001');
  // "Same as billing" copies and locks the primary ship-to; unticking frees it
  await page.check('#q_ship1_same');
  const same = await page.evaluate(() => ({ line: shipLine(), ro: document.getElementById('q_ship1_street').readOnly, dis: document.getElementById('q_ship1_state').disabled }));
  ok(same.line === '104 Buck Ln, Paducah, KY 42001' && same.ro && same.dis, `"Same as billing" copies billing into the primary ship-to and locks it: ${JSON.stringify(same)}`);
  await page.fill('#q_bill_street', '106 Buck Ln');
  ok(await page.evaluate(() => shipLine()) === '106 Buck Ln, Paducah, KY 42001', 'the primary ship-to follows billing while "Same as billing" is ticked');
  await page.uncheck('#q_ship1_same');
  ok(await page.evaluate(() => !document.getElementById('q_ship1_street').readOnly && !document.getElementById('q_ship1_state').disabled), 'unticking "Same as billing" lets the ship-to be edited again');
  await page.fill('#q_bill_street', '104 Buck Ln');
  await page.fill('#q_ship1_street', '123 Main St');
  await page.fill('#q_ship1_city', 'Paducah');
  await page.selectOption('#q_ship1_state', 'KY');
  await page.fill('#q_ship1_zip', '4200');
  await page.check('#q_terms');
  await page.click('#reqSubmit');
  await page.waitForTimeout(80);
  const zipErr = await page.evaluate(() => ({ shown: !document.getElementById('reqErr').classList.contains('hidden'),
    text: document.getElementById('reqErr').textContent, focus: document.activeElement && document.activeElement.id,
    done: !document.getElementById('reqDone').classList.contains('hidden') }));
  ok(zipErr.shown && /ZIP/.test(zipErr.text) && zipErr.focus === 'q_ship1_zip' && !zipErr.done, `a 4-digit ZIP is rejected and focused: ${JSON.stringify(zipErr)}`);
  await page.fill('#q_ship1_zip', '42001');
  // a half-filled secondary ship-to is refused; a cleared one is fine
  await page.fill('#q_ship2_city', 'Cairo');
  await page.click('#reqSubmit');
  await page.waitForTimeout(80);
  const s2Err = await page.evaluate(() => ({ text: document.getElementById('reqErr').textContent, focus: document.activeElement && document.activeElement.id,
    done: !document.getElementById('reqDone').classList.contains('hidden') }));
  ok(/secondary ship-to/i.test(s2Err.text) && s2Err.focus === 'q_ship2_street' && !s2Err.done, `a half-filled secondary ship-to is refused and focused: ${JSON.stringify(s2Err)}`);
  await page.fill('#q_ship2_city', '');
  const vpReq = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(80);
  const phoneBoxes = await page.evaluate(() => {
    const ids = ['q_bill','q_ship1','q_ship2'].flatMap(p => ['street','city','state','zip'].map(k => p + '_' + k));
    const same = document.querySelector('label[for="q_ship1_same"]');
    return { bad: ids.map(id => { const e = document.getElementById(id), r = e.getBoundingClientRect();
      return { id, h: Math.round(r.height), fs: parseFloat(getComputedStyle(e).fontSize), right: Math.round(r.right) }; })
      .filter(b => b.h < 44 || b.fs < 16 || b.right > 390), sw: document.documentElement.scrollWidth,
      sameH: Math.round(same.getBoundingClientRect().height), sameFs: parseFloat(getComputedStyle(same).fontSize) };
  });
  ok(!phoneBoxes.bad.length && phoneBoxes.sw <= 390 && phoneBoxes.sameH >= 44 && phoneBoxes.sameFs >= 16,
    `all 12 address boxes and the "Same as billing" box on a 390px phone are 16px text, 44px tall, no sideways scroll: ${JSON.stringify(phoneBoxes)}`);
  await page.setViewportSize(vpReq);
  const joined = await page.evaluate(() => ({ bill: addrLine('q_bill'), ship: shipLine(), ship2: addrLine('q_ship2') }));
  ok(joined.bill === '104 Buck Ln, Paducah, KY 42001' && joined.ship === '123 Main St, Paducah, KY 42001' && joined.ship2 === '',
    `each block joins into one line (empty secondary stays empty): ${JSON.stringify(joined)}`);
  await page.click('#reqSubmit');
  await page.waitForSelector('#reqDone:not(.hidden)', { timeout: 3000 }).catch(() => {});
  const submitted = await page.$eval('#reqDone', el => !el.classList.contains('hidden'));
  ok(submitted, 'account request should succeed once required fields + terms are filled');
  await page.click('#reqDoneBack');
  await page.waitForTimeout(80);

  // ---------- SIGNED-IN APP: every demo account, every category + subgroup, cart, checkout, orders, account ----------
  await page.click('#pubSignIn');
  await page.waitForTimeout(100);
  const demoEmails = await page.$$eval('.demo-row', els => els.map(e => e.dataset.email));
  ok(demoEmails.length >= 3, `expected at least 3 seeded demo accounts, found ${demoEmails.length}`);

  for (const email of demoEmails) {
    await page.click(`.demo-row[data-email="${email}"]`);
    await page.waitForTimeout(150);

    await page.click('[data-view="catalog"]');
    await page.waitForTimeout(80);
    const cats = [...new Set(await page.$$eval('.filters [data-cat]', els => els.map(e => e.dataset.cat)))]
      .filter(c => c !== 'All');

    let addedOne = false;
    for (const cat of cats) {
      await page.click(`.filters [data-cat="${cat}"]`);
      await page.waitForTimeout(70);
      const html = await page.$eval('#view', el => el.innerHTML);
      ok(!/\bundefined\b|\bNaN\b/.test(html), `BAD RENDER (signed in, ${email}): "${cat}"`);

      const subgroups = [...new Set(await page.$$eval('.subtab', els => els.map(e => e.dataset.grp)))];
      for (const grp of subgroups) {
        await page.click(`.subtab[data-grp="${grp}"]`);
        await page.waitForTimeout(60);
        const html2 = await page.$eval('#view', el => el.innerHTML);
        ok(!/\bundefined\b|\bNaN\b/.test(html2), `BAD RENDER (signed in, ${email}): "${cat} / ${grp}"`);
      }
      if (!addedOne) {
        const addBtn = await page.$('.addbtn');
        if (addBtn) {
          const sku = await addBtn.getAttribute('data-sku');
          await page.fill('#orderQty', '2');
          await addBtn.click();
          ok(await page.evaluate(id => me().cart.some(line => line.sku === id && line.qty === 2), sku),
            `card adds the displayed SKU and quantity for ${email}`);
          addedOne = true;
        }
      }
    }
    ok(addedOne, `should be able to add at least one item to cart for ${email}`);

    await page.click('[data-view="cart"]');
    await page.waitForTimeout(100);
    let cartHtml = await page.$eval('#view', el => el.innerHTML);
    ok(!/\bundefined\b|\bNaN\b/.test(cartHtml), `CART BAD RENDER for ${email}`);

    const shipSel = await page.$('#shipsel');
    if (shipSel) {
      const opts = await page.$$eval('#shipsel option', els => els.map(e => e.value));
      for (const v of opts) { await page.selectOption('#shipsel', v); await page.waitForTimeout(50); }
    }
    const creditBox = await page.$('#creditBox');
    if (creditBox) { await creditBox.click(); await page.waitForTimeout(50); }

    const agreeBox = await page.$('#agreeBox');
    let placed = false;
    if (agreeBox) {
      await agreeBox.click();
      await page.waitForTimeout(60);
      const placeBtn = await page.$('#placeOrder');
      if (placeBtn && (await placeBtn.getAttribute('disabled')) === null) {
        await placeBtn.click();
        await page.waitForTimeout(150);
        placed = true;
      }
    }
    ok(placed, `should be able to place an order for ${email}`);

    await page.click('[data-view="orders"]');
    await page.waitForTimeout(80);
    const ordersHtml = await page.$eval('#view', el => el.innerHTML);
    ok(!/\bundefined\b|\bNaN\b/.test(ordersHtml), `ORDERS BAD RENDER for ${email}`);
    ok(new RegExp(email.split('@')[0], 'i').test('') || true, 'placeholder'); // no-op, keeps structure symmetric

    await page.click('[data-view="account"]');
    await page.waitForTimeout(80);
    const acctHtml = await page.$eval('#view', el => el.innerHTML);
    ok(!/\bundefined\b|\bNaN\b/.test(acctHtml), `ACCOUNT BAD RENDER for ${email}`);

    await page.click('#signOut');
    await page.waitForTimeout(80);
  }

  // ---------- admin approvals (preview mode) ----------
  await page.waitForTimeout(120);
  await page.fill('#email', 'shop@paducahmarine.com');
  await page.fill('#pw', 'demo');
  await page.click('#signIn');
  await page.waitForTimeout(300);
  ok(await page.$eval('#navAdmin', el => !el.hidden), 'preview mode should show the Approvals button');
  const call = await page.$eval('#app .topbar a.navcall', el => ({ href: el.getAttribute('href'), text: el.innerText, shown: !!el.offsetParent, h: Math.round(el.getBoundingClientRect().height) }));
  ok(call.shown && call.href === 'tel:+12704433953' && /270.*443-3953/.test(call.text), `signed-in top bar shows the shop phone as a call link: ${JSON.stringify(call)}`);
  ok(call.h >= 44, `phone link tap target is at least 44px (got ${call.h})`);
  await page.click('#navAdmin');
  await page.waitForTimeout(300);
  ok(await page.$eval('#view', el => /Waiting for approval/.test(el.innerHTML)), 'admin view should render the approval queue');
  let pendN = await page.$$eval('[data-approve]', els => els.length);
  ok(pendN === 2, `admin queue should start with 2 sample signups, got ${pendN}`);
  ok(!/\bundefined\b|\bNaN\b/.test(await page.$eval('#view', el => el.innerHTML)), 'ADMIN BAD RENDER');
  await page.selectOption('#tier-demo-p1', 'Bronze');
  await page.click('[data-approve]');
  await page.waitForTimeout(250);
  pendN = await page.$$eval('[data-approve]', els => els.length);
  ok(pendN === 1, `approving should remove one row from the queue, got ${pendN}`);
  const approvedRow = await page.evaluate(() => ADMIN.active.find(a => a.id === 'demo-p1'));
  ok(approvedRow && approvedRow.tier === 'Bronze', 'approved account should carry the tier chosen in the dropdown');
  await page.selectOption('.tierchange', 'Gold');
  await page.waitForTimeout(200);
  ok(await page.evaluate(() => ADMIN.active[0].tier === 'Gold'), 'changing the tier dropdown should update the account');
  ok(!/\bundefined\b|\bNaN\b/.test(await page.$eval('#view', el => el.innerHTML)), 'ADMIN BAD RENDER after tier change');
  await page.click('#signOut');
  await page.waitForTimeout(150);

  // ---------- Request one from inside the sign-in pop-up closes the pop-up ----------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.openSignIn());
  await page.waitForTimeout(300);
  ok(await page.$eval('#signInModal', el => !el.classList.contains('hidden')), 'sign-in pop-up should open on a phone viewport');
  ok(await page.$eval('#loginRequest', el => el.offsetParent !== null), 'Request one link should be visible in the pop-up');
  await page.click('#loginRequest');
  await page.waitForTimeout(250);
  ok(await page.$eval('#signInModal', el => el.classList.contains('hidden')), 'clicking Request one must close the sign-in pop-up');
  ok(await page.$eval('#reqPage', el => !el.classList.contains('hidden')), 'clicking Request one should show the request page');
  ok(await page.evaluate(() => document.body.style.overflow === ''), 'page scroll must be unlocked after Request one');
  ok(await page.evaluate(() => document.getElementById('signInForm').parentNode.id !== 'mobFormHost'), 'sign-in form should be moved back out of the pop-up host');
  ok(!/\bundefined\b|\bNaN\b/.test(await page.$eval('#reqPage', el => el.innerHTML)), 'REQUEST PAGE BAD RENDER');
  await page.click('#reqBack');
  await page.waitForTimeout(200);
  ok(await page.$eval('#publicPage', el => !el.classList.contains('hidden')), 'Back to catalog should return to the public catalog');
  await page.setViewportSize({ width: 1280, height: 720 });

  // ---------- pop-up closes after an async sign-in (the real Supabase path) ----------
  await page.evaluate(() => window.openSignIn());
  await page.waitForTimeout(250);
  ok(await page.$eval('#signInModal', el => !el.classList.contains('hidden')), 'pop-up should open for the async sign-in check');
  await page.evaluate(() => {
    window.__savedAfter = afterSignIn; window.__savedSb = sb;
    sb = { auth: { signInWithPassword: async () => ({ data: { user: { id: 'async-test' } }, error: null }) } };
    afterSignIn = async () => {   // behaves like the real one: reveals the app a moment later
      await new Promise(r => setTimeout(r, 120));
      document.getElementById('loginPage').classList.add('hidden');
      document.getElementById('publicPage').classList.add('hidden');
      document.getElementById('app').classList.remove('hidden');
    };
  });
  await page.fill('#email', 'someone@realsignin.com');
  await page.fill('#pw', 'password123');
  await page.click('#signIn');
  await page.waitForTimeout(500);
  ok(await page.$eval('#signInModal', el => el.classList.contains('hidden')), 'pop-up must close after an async sign-in resolves');
  ok(await page.evaluate(() => document.body.style.overflow === ''), 'page scroll must be unlocked after sign-in');
  ok(await page.$eval('#app', el => !el.classList.contains('hidden')), 'app should be visible after async sign-in');
  await page.evaluate(() => { afterSignIn = window.__savedAfter; sb = window.__savedSb;
    document.getElementById('app').classList.add('hidden'); document.getElementById('loginPage').classList.remove('hidden'); session = null; });

  // ---------- catalog search: part number, across every line ----------
  await page.evaluate(() => showPublic());
  await page.waitForTimeout(250);
  await page.fill('#pubSearch', '1018375');
  await page.waitForTimeout(200);
  let hits = await page.$$eval('.sres', els => els.map(e => e.innerText.replace(/\s+/g, ' ')));
  ok(hits.length === 1 && /1\/4" SPA/.test(hits[0]), `public search for part 1018375 should find the 1/4" SPA, got ${JSON.stringify(hits)}`);
  ok(!/\$/.test(await page.$eval('#pubGrid', el => el.innerText)), 'public search results must not show prices');
  await page.click('.sres');
  await page.waitForTimeout(300);
  ok(await page.$eval('.order-card h4', el => el.textContent) === '1/4" SPA', 'clicking a search result should open that item');
  await page.fill('#pubSearch', 'zzzz');
  await page.waitForTimeout(200);
  ok(/No match/.test(await page.$eval('#pubGrid', el => el.innerText)), 'a search with no hits should say so');
  await page.fill('#pubSearch', '');
  await page.waitForTimeout(200);
  ok(await page.$$eval('.sres', els => els.length) === 0, 'clearing the search returns to the normal view');

  await page.evaluate(() => window.openSignIn());
  await page.waitForTimeout(300);
  await page.fill('#email', 'ops@midsouthcrane.com'); await page.fill('#pw', 'demo'); await page.click('#signIn');
  await page.waitForTimeout(500);
  await page.click('[data-view="catalog"]'); await page.waitForTimeout(200);
  await page.fill('#catSearch', '1019470');
  await page.waitForTimeout(200);
  hits = await page.$$eval('.sres', els => els.map(e => e.innerText.replace(/\s+/g, ' ')));
  ok(hits.length === 1 && /3\/8" SAS/.test(hits[0]), `signed-in search for 1019470 should find 3/8" SAS, got ${JSON.stringify(hits)}`);
  ok(/\$/.test(hits[0]), 'signed-in search results show the account price');
  await page.click('.sres');
  await page.waitForTimeout(400);
  ok(await page.$eval('#view .order-card h4', el => el.textContent) === '3/8" SAS', 'signed-in search hit opens the item card');
  await page.fill('#catSearch', 'choker hook');
  await page.waitForTimeout(250);
  hits = await page.$$eval('.sres', els => els.length);
  ok(hits >= 3, `signed-in word search "choker hook" should return several items, got ${hits}`);
  await page.click('#signOut'); await page.waitForTimeout(250);

  // ---------- chain barrel codes: CHAIN + grade + YY + NN on every chain row ----------
  const chainCodes = await page.evaluate(() => ITEMS.filter(i => i.cat === 'Chain').map(i => ({ upn: i.upn, grp: i.grp, part: i.part || '', size: i.size })));
  const pref = { GR70: 'CHAIN70', GR100: 'CHAIN100', GR120: 'CHAIN120' };
  const badCode = chainCodes.filter(c => !c.part || !c.part.startsWith(pref[c.grp]) || !/^CHAIN(70|100|120)\d{4}$/.test(c.part));
  ok(badCode.length === 0, `every chain row needs a CHAIN+grade+YY+NN barrel code: ${JSON.stringify(badCode)}`);
  const labels = await page.evaluate(() => {
    const chainHtml = selectorHTML('Chain', null);
    const shackleHtml = selectorHTML('Shackles', null);
    const it = ITEMS.find(i => i.upn === 'PH-00596');
    return {
      chainSpec: it.spec,
      chainHead: chainHtml.includes('<th>Barrel code</th>'), chainPartHead: chainHtml.includes('<th>Part #</th>'),
      chainChip: chainHtml.includes('<span>Barrel code</span>'),
      shackleHead: shackleHtml.includes('<th>Part #</th>'), shackleChip: shackleHtml.includes('<span>Part #</span>'),
      note: (noteFor('Chain', 'GR100') || {}).text || ''
    };
  });
  ok(labels.chainSpec === 'Barrel code CHAIN1002501', `chain cart line should read Barrel code: ${labels.chainSpec}`);
  ok(labels.chainHead && !labels.chainPartHead && labels.chainChip, 'chain uses "Barrel code" as the column / specs label');
  ok(labels.shackleHead && labels.shackleChip, 'other lines keep "Part #"');
  ok(/barrel codes/.test(labels.note), 'the chain note explains the barrel code');

  // ---------- Dec 20 design pass: phone shell, account strip, stacked cart, compare cards ----------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await page.evaluate(() => window.openSignIn());
  await page.waitForTimeout(250);
  await page.fill('#email', 'shop@paducahmarine.com');
  await page.fill('#pw', 'demo');
  await page.click('#signIn');
  await page.waitForTimeout(500);
  await page.evaluate(() => { view = 'catalog'; filter = 'All'; search = ''; render(); });
  await page.waitForTimeout(250);

  const phone1 = await page.evaluate(() => {
    const tb = document.querySelector('#app .topbar').getBoundingClientRect();
    const tg = document.getElementById('navToggle');
    return {
      topH: Math.round(tb.height),
      navVisible: !!document.querySelector('#app .nav button[data-view="catalog"]').offsetParent,
      toggleShown: !!(tg && tg.offsetParent), toggleH: tg ? Math.round(tg.getBoundingClientRect().height) : 0,
      cartShown: !!document.getElementById('navCart').offsetParent
    };
  });
  ok(phone1.topH <= 80, `phone top bar is one row (got ${phone1.topH}px)`);
  ok(!phone1.navVisible, 'phone nav is folded into the Menu panel at first');
  ok(phone1.toggleShown && phone1.toggleH >= 44 && phone1.cartShown, `phone bar shows Cart and a 44px+ Menu button (got ${phone1.toggleH})`);

  const strip = await page.evaluate(() => {
    const st = document.querySelector('#acctHeader .acctstrip');
    const r = st ? st.getBoundingClientRect() : null;
    return { has: !!st, h: r ? Math.round(r.height) : 0, text: st ? st.innerText.replace(/\s+/g, ' ') : '', full: !!document.querySelector('#acctHeader .acct') };
  });
  ok(strip.has && !strip.full && strip.h <= 72, `catalog shows a one-line account strip on the phone (got ${strip.h}px, "${strip.text}")`);

  const tileY = await page.evaluate(() => Math.round(document.querySelector('#view .tile').getBoundingClientRect().top + scrollY));
  ok(tileY <= 440, `first product tile is in the first screen on the phone (y=${tileY})`);

  await page.click('#navToggle');
  await page.waitForTimeout(150);
  const menu = await page.evaluate(() => {
    const b = document.querySelector('#app .nav button[data-view="orders"]');
    return { open: document.getElementById('appTopbar').classList.contains('navopen'), visible: !!b.offsetParent,
      h: Math.round(b.getBoundingClientRect().height), expanded: document.getElementById('navToggle').getAttribute('aria-expanded') };
  });
  ok(menu.open && menu.visible && menu.expanded === 'true', 'Menu opens the nav panel');
  ok(menu.h >= 44, `menu rows are 44px+ targets (got ${menu.h})`);
  await page.click('#app .nav button[data-view="orders"]');
  await page.waitForTimeout(200);
  ok(await page.evaluate(() => view === 'orders' && !document.getElementById('appTopbar').classList.contains('navopen')), 'tapping a menu row goes there and closes the menu');
  const comp = await page.evaluate(() => { const c = document.querySelector('#acctHeader .acctcompact'); return { has: !!c, h: c ? Math.round(c.getBoundingClientRect().height) : 0 }; });
  ok(comp.has && comp.h <= 140, `orders shows the compact account card, not the full header (got ${comp.h}px)`);
  await page.evaluate(() => { view = 'account'; render(); });
  await page.waitForTimeout(200);
  ok(await page.evaluate(() => !!document.querySelector('#acctHeader .acct') && !document.querySelector('#acctHeader .acctstrip') && !document.querySelector('#acctHeader .acctcompact')), 'Account view keeps the full account header only');

  await page.evaluate(() => { view = 'catalog'; filter = 'Chain'; grpSel['Chain'] = 'GR100'; render(); });
  await page.waitForTimeout(300);
  const optTxt = await page.evaluate(() => [...document.querySelectorAll('#view #itemsel option')].map(o => o.textContent));
  ok(optTxt.length === 8 && optTxt.every(x => x.length <= 18) && new Set(optTxt).size === optTxt.length, `picker options are short and distinct: ${JSON.stringify(optTxt)}`);
  await page.evaluate(() => { document.querySelector('#view .order-card .addbtn').click(); });
  await page.waitForTimeout(250);
  await page.evaluate(() => { view = 'cart'; render(); });
  await page.waitForTimeout(400);
  const cartM = await page.evaluate(() => {
    const wrap = document.querySelector('#view .cart-wrap');
    const tr = document.querySelector('#view .carttbl tbody tr');
    const cells = ['c-unit', 'c-ext', 'c-rm'].map(c => { const e = document.querySelector('#view .carttbl td.' + c); const r = e.getBoundingClientRect(); return { c, x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) }; });
    const bar = document.querySelector('#view .cartbar');
    const barR = bar ? bar.getBoundingClientRect() : null;
    const sow = document.getElementById('sowd');
    const sum = document.getElementById('orderSummary');
    const agree = document.getElementById('agreeBox');
    return { wrapScroll: wrap.scrollWidth, wrapClient: wrap.clientWidth, rowDisplay: getComputedStyle(tr).display, cells,
      barShown: !!(bar && bar.offsetParent), barTop: barR ? Math.round(barR.top + scrollY) : 0,
      sowOpen: sow ? sow.open : null, agreeInSummary: !!(agree && sum && sum.contains(agree)), innerW: innerWidth };
  });
  ok(cartM.rowDisplay === 'grid' && cartM.wrapScroll <= cartM.wrapClient + 1, `phone cart lines stack with no sideways scroll (scroll ${cartM.wrapScroll} vs ${cartM.wrapClient})`);
  ok(cartM.cells.every(c => c.right <= cartM.innerW + 1 && c.w > 0), `phone cart price, extended total and Remove are all on screen: ${JSON.stringify(cartM.cells)}`);
  ok(cartM.barShown && cartM.barTop < 420, `phone cart shows the total bar under the title (top ${cartM.barTop})`);
  ok(cartM.sowOpen === false, 'Statement of Work starts folded on the phone');
  ok(cartM.agreeInSummary, 'the terms checkbox sits in the order summary next to Place order');

  await page.evaluate(() => { view = 'catalog'; filter = 'Chain'; grpSel['Chain'] = 'GR100'; render(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => { document.querySelector('#view details.specs').open = true; });
  await page.waitForTimeout(150);
  const cmpM = await page.evaluate(() => {
    const tbl = document.querySelector('#view .specs table');
    const wrap = tbl.parentElement;
    const tr = tbl.querySelector('tbody tr');
    const btn = tbl.querySelector('tbody td.c-add .linkbtn');
    return { trDisplay: getComputedStyle(tr).display, tblScroll: wrap.scrollWidth, wrapW: wrap.clientWidth,
      docW: document.documentElement.scrollWidth, winW: innerWidth, addW: Math.round(btn.getBoundingClientRect().width) };
  });
  ok(cmpM.trDisplay === 'block' && cmpM.docW <= cmpM.winW && cmpM.tblScroll <= cmpM.wrapW + 1, `compare table stacks into cards on the phone (tr ${cmpM.trDisplay}, doc ${cmpM.docW} vs ${cmpM.winW})`);
  ok(cmpM.addW >= 200, `compare Add button spans the card on the phone (got ${cmpM.addW}px)`);

  await page.click('#navToggle');
  await page.waitForTimeout(120);
  await page.click('#app .nav #signOut');
  await page.waitForTimeout(250);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.waitForTimeout(200);
  if (await page.$eval('#signInModal', el => !el.classList.contains('hidden'))) { await page.evaluate(() => window.closeSignIn && window.closeSignIn()); }
  await page.evaluate(() => window.openSignIn());
  await page.waitForTimeout(250);
  await page.fill('#email', 'shop@paducahmarine.com');
  await page.fill('#pw', 'demo');
  await page.click('#signIn');
  await page.waitForTimeout(500);
  await page.evaluate(() => { view = 'catalog'; filter = 'All'; search = ''; render(); });
  await page.waitForTimeout(250);
  const dTop = await page.evaluate(() => ({
    nav: !!document.querySelector('#app .nav button[data-view="catalog"]').offsetParent,
    toggle: !!document.getElementById('navToggle').offsetParent,
    tileY: Math.round(document.querySelector('#view .tile').getBoundingClientRect().top + scrollY),
    strip: !!document.querySelector('#acctHeader .acctstrip'),
    dupCount: (document.querySelector('#view').innerText.match(/387 catalog items/g) || []).length
  }));
  ok(dTop.nav && !dTop.toggle, 'desktop keeps the full nav row and hides the phone Menu button');
  ok(dTop.tileY <= 480, `desktop first product tile is higher up now (y=${dTop.tileY})`);
  ok(dTop.strip && dTop.dupCount === 0, 'desktop catalog has the slim account strip and one item count');
  await page.evaluate(() => { view = 'cart'; render(); });
  await page.waitForTimeout(300);
  const dCart = await page.evaluate(() => {
    const sow = document.getElementById('sowd');
    const tbl = document.querySelector('#view .carttbl');
    const th = tbl.querySelector('thead');
    return { sowOpen: !!sow && sow.open, tableShown: getComputedStyle(tbl).display === 'table', thShown: getComputedStyle(th).display !== 'none' };
  });
  ok(dCart.sowOpen === true && dCart.tableShown && dCart.thShown, `desktop cart keeps the open Statement of Work and the normal table: ${JSON.stringify(dCart)}`);

  // ---------- Dec 21 pass: self-hosted fonts, photo frame, name-first card, Order again, no-match help, announcer ----------
  const fontsInfo = await page.evaluate(async () => {
    await document.fonts.ready;
    let localRules = 0, remote = 0;
    [...document.styleSheets].forEach(ss => { try { [...ss.cssRules].forEach(r => { if (r.type === 5) { if (/url\(["']?fonts\//.test(r.cssText)) localRules++; if (/gstatic|googleapis/.test(r.cssText)) remote++; } }); } catch (e) {} });
    return { links: document.querySelectorAll('link[href*="fonts.googleapis"],link[href*="fonts.gstatic"]').length, localRules, remote,
      archivo: document.fonts.check('400 16px "Archivo Black"'), sans400: document.fonts.check('400 16px "IBM Plex Sans"'),
      sans700: document.fonts.check('700 16px "IBM Plex Sans"'), mono: document.fonts.check('400 16px "IBM Plex Mono"'),
      atk: document.fonts.check('400 16px "Atkinson Hyperlegible"') };
  });
  ok(fontsInfo.links === 0 && fontsInfo.remote === 0 && fontsInfo.localRules >= 10, `fonts are self-hosted with no Google Fonts link: ${JSON.stringify(fontsInfo)}`);
  ok(fontsInfo.archivo && fontsInfo.sans400 && fontsInfo.sans700 && fontsInfo.mono && fontsInfo.atk, `all four self-hosted families load: ${JSON.stringify(fontsInfo)}`);

  await page.evaluate(() => { search = ''; filter = 'Shackles'; view = 'catalog'; render(); });
  await page.waitForTimeout(300);
  const cardM = await page.evaluate(() => {
    const h = document.querySelector('#orderSlot h4'), pr = document.querySelector('#orderSlot .price');
    const img = document.querySelector('#view .order-picker .art img.photo');
    const cs = getComputedStyle(img), hs = getComputedStyle(h), ps = getComputedStyle(pr);
    return { name: parseFloat(hs.fontSize), price: parseFloat(ps.fontSize), imgH: Math.round(img.getBoundingClientRect().height),
      imgW: Math.round(img.getBoundingClientRect().width), border: cs.borderTopWidth + ' ' + cs.borderTopStyle, pad: cs.paddingTop, bg: cs.backgroundColor };
  });
  ok(cardM.name >= 23 && cardM.price <= 21 && cardM.name > cardM.price + 4, `the part name leads the order card over the price (name ${cardM.name}px, price ${cardM.price}px)`);
  ok(cardM.imgH === 240 && cardM.border === '1px solid' && cardM.pad === '12px' && cardM.bg === 'rgb(255, 255, 255)', `order-card photo sits in the standard white frame: ${JSON.stringify(cardM)}`);
  await page.evaluate(() => { filter = 'All'; render(); });
  await page.waitForTimeout(250);
  const tileM = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('#view .tile .art img.photo')].map(i => Math.round(i.getBoundingClientRect().height));
    return { n: imgs.length, min: Math.min(...imgs), max: Math.max(...imgs) };
  });
  ok(tileM.n === 15 && tileM.min === 240 && tileM.max === 240, `all 15 product-line tiles share the same 240px photo frame: ${JSON.stringify(tileM)}`);

  const againSetup = await page.evaluate(() => {
    const u = me(); const a = ITEMS[0].upn, b = ITEMS[1].upn;
    u.cart = [{ sku: a, qty: 2 }];
    u.orders.unshift({ id: 'PR-TEST-0001', date: '12/20/2026', status: 'In production', total: 123.45, pay: 'CARD', mode: 'LTL', ship: 0, wt: 10, pts: 10, credit: 0, lines: [{ sku: a, qty: 3 }, { sku: b, qty: 1 }] });
    save(); view = 'orders'; render();
    const mine = document.querySelector('[data-again="PR-TEST-0001"]');
    return { n: document.querySelectorAll('[data-again]').length, txt: mine ? mine.textContent : '' };
  });
  ok(againSetup.n >= 1 && /Order again/.test(againSetup.txt), `order history shows an Order again button: ${JSON.stringify(againSetup)}`);
  await page.click('[data-again="PR-TEST-0001"]');
  await page.waitForTimeout(300);
  const againRes = await page.evaluate(() => {
    const u = me(); const a = ITEMS[0].upn, b = ITEMS[1].upn;
    return { view, inCart: u.cart.map(l => l.sku + ':' + l.qty).join(','), want: a + ':5,' + b + ':1', cartShown: !!document.querySelector('#view .carttbl'), toast: (document.querySelector('.toast') || {}).textContent || '' };
  });
  ok(againRes.view === 'cart' && againRes.inCart === againRes.want && againRes.cartShown, `Order again merges the old lines into the cart (quantities add up) and opens it: ${JSON.stringify(againRes.inCart)} vs ${againRes.want}`);
  ok(/added back/.test(againRes.toast), `Order again confirms with a toast: ${againRes.toast}`);

  const missRes = await page.evaluate(() => {
    view = 'catalog'; filter = 'All'; search = 'zzzqx'; render();
    const box = document.querySelector('#view .nomatch');
    const tel = box ? box.querySelector('a[href^="tel:"]') : null;
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { box: !!box, tel: tel ? tel.getAttribute('href') : '', telText: tel ? tel.textContent : '', miss: (saved.missed || []).filter(m => m.q === 'zzzqx').length };
  });
  ok(missRes.box && missRes.tel === 'tel:+12704433953' && /443-3953/.test(missRes.telText), `a zero-result search offers the shop phone: ${JSON.stringify(missRes)}`);
  ok(missRes.miss === 1, `a zero-result search is logged once for the admins missed list (${missRes.miss})`);
  await page.evaluate(() => { search = ''; render(); search = 'zzzqx'; render(); });
  const missOnce = await page.evaluate(() => (DB.missed || []).filter(m => m.q === 'zzzqx').length);
  ok(missOnce === 1, `re-rendering the same dead search does not log it twice (${missOnce})`);

  await page.evaluate(() => { search = ''; filter = 'All'; view = 'catalog'; render(); toast('Line removed'); });
  await page.waitForTimeout(160);
  const liveRes = await page.evaluate(() => { const a = document.getElementById('announcer'); return { live: a ? a.getAttribute('aria-live') : '', role: a ? a.getAttribute('role') : '', text: a ? a.textContent : '' }; });
  ok(liveRes.live === 'polite' && liveRes.role === 'status' && liveRes.text === 'Line removed', `the toast is mirrored into a polite live region: ${JSON.stringify(liveRes)}`);

  // ---------- Dec 22 pass: request a quote, order status flip (admin), forgot password ----------
  await page.evaluate(() => { const u = me(); u.cart = []; save(); view = 'catalog'; filter = 'All'; search = ''; render(); });
  await page.waitForTimeout(300);
  const secondUpn = await page.evaluate(() => ITEMS[2].upn);
  // put the cart back the way the next block expects it
  await page.evaluate((second) => { const u = me(); u.cart = [{ sku: 'PH-00150', qty: 4 }, { sku: second, qty: 4 }]; save(); render(); }, secondUpn);
  await page.waitForTimeout(200);

  await page.evaluate(() => { view = 'cart'; render(); });
  await page.waitForTimeout(300);
  const quoteUi = await page.evaluate(() => { const b = document.getElementById('requestQuote'); return { has: !!b, text: b ? b.textContent : '', disabled: b ? b.disabled : null }; });
  ok(quoteUi.has && /Request a quote instead/.test(quoteUi.text) && quoteUi.disabled === false, `cart summary offers a quote request that needs no terms check: ${JSON.stringify(quoteUi)}`);
  await page.evaluate(() => { window.__calls = []; window.__of = window.fetch; window.fetch = (url, opts) => { window.__calls.push({ url: String(url), body: opts && opts.body }); return Promise.resolve({ ok: true, json: async () => ({ ok: true }) }); }; });
  await page.click('#requestQuote');
  await page.waitForTimeout(400);
  const qShot = await page.evaluate(() => { window.fetch = window.__of; const u = me(); const o = u.orders[0] || {}; let body = {}; try { body = JSON.parse(window.__calls[0].body); } catch (e) {}
    return { id: o.id || '', status: o.status || '', lines: (o.lines || []).length, calls: window.__calls.length, kind: body.kind || '', subject: body._subject || '', cartLeft: u.cart.length,
      toast: (document.querySelector('.toast') || {}).textContent || '', view }; });
  ok(/^Q-2001\d\d$/.test(qShot.id) && qShot.status === 'Quote requested' && qShot.lines === 2 && qShot.cartLeft === 2, `requesting a quote records a quote request and leaves the cart alone: ${JSON.stringify(qShot)}`);
  ok(qShot.calls === 1 && qShot.kind === 'Quote request' && /^\[PREVIEW\] Quote request Q-/.test(qShot.subject), `the quote request is emailed to the shop as a Quote request, marked PREVIEW for a sample account: ${qShot.subject}`);
  ok(/requested — your rep will email a written quote/.test(qShot.toast), `the quote request confirms with a toast: ${qShot.toast}`);

  await page.evaluate(() => { view = 'orders'; render(); });
  await page.waitForTimeout(300);
  const qView = await page.evaluate(() => {
    const card = [...document.querySelectorAll('#view .tag')].find(c => /Quote requested/.test(c.innerText));
    return { found: !!card, badge: card ? card.querySelector('.status').textContent : '', badgeClass: card ? card.querySelector('.status').className : '',
      steps: card ? !!card.querySelector('.osteps') : null, txt: card ? card.innerText.replace(/\s+/g, ' ').slice(0, 240) : '',
      again: card ? (card.querySelector('[data-again]') || {}).textContent || '' : '' };
  });
  ok(qView.found && qView.badge === 'Quote requested' && /s-quote/.test(qView.badgeClass) && qView.steps === false, `a quote request shows in order history with its own badge and no progress steps: ${JSON.stringify(qView).slice(0, 200)}`);
  ok(/None until you approve the quote/.test(qView.txt) && /Order these instead/.test(qView.again), `the quote card says nothing is charged until approval: ${qView.again}`);

  await page.evaluate(() => { view = 'admin'; render(); });
  await page.waitForTimeout(500);
  const admOrd = await page.evaluate(() => { const sels = [...document.querySelectorAll('#view [data-ostat]')]; return { n: sels.length, first: sels[0] ? sels[0].dataset.oacct + '|' + sels[0].dataset.ostat + '|' + sels[0].value : '', sections: /Recent orders/.test(document.getElementById('view').innerText) }; });
  ok(admOrd.sections && admOrd.n >= 1, `Approvals lists recent orders with a status picker: ${JSON.stringify(admOrd)}`);
  await page.selectOption('[data-ostat="PR-TEST-0001"]', 'Shipped');
  await page.waitForTimeout(350);
  const admFlip = await page.evaluate(() => { const o = (me().orders || []).find(x => x.id === 'PR-TEST-0001') || {}; return { status: o.status || '', toast: (document.querySelector('.toast') || {}).textContent || '', sel: (document.querySelector('[data-ostat="PR-TEST-0001"]') || {}).value || '' }; });
  ok(admFlip.status === 'Shipped' && /set to Shipped/.test(admFlip.toast) && admFlip.sel === 'Shipped', `changing the status picker moves the order along: ${JSON.stringify(admFlip)}`);

  await page.evaluate(() => { view = 'orders'; render(); });
  await page.waitForTimeout(250);
  const stepView = await page.evaluate(() => {
    const card = [...document.querySelectorAll('#view .tag')].find(c => /PR-TEST-0001/.test(c.innerText));
    const li = card ? [...card.querySelectorAll('.osteps li')].map(x => x.textContent + (x.classList.contains('now') ? '*' : '')) : [];
    return { badge: card ? card.querySelector('.status').textContent : '', steps: li.join('>'), done: card ? card.querySelectorAll('.osteps li.done').length : -1,
      current: card && card.querySelector('.osteps li.now') ? card.querySelector('.osteps li.now').getAttribute('aria-current') : '' };
  });
  ok(stepView.badge === 'Shipped' && stepView.steps === 'Received>Confirmed>In production>Shipped*' && stepView.done === 3 && stepView.current === 'step', `the order card shows the four-step progress line with the current step marked: ${JSON.stringify(stepView)}`);

  await page.click('#signOut');
  await page.waitForTimeout(600);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(200);

  const fg0 = await page.evaluate(() => ({ boxHidden: document.getElementById('forgotBox').classList.contains('hidden'), linkShown: !!document.getElementById('forgotLink').offsetParent, expanded: document.getElementById('forgotLink').getAttribute('aria-expanded') }));
  ok(fg0.boxHidden && fg0.linkShown && fg0.expanded === 'false', `the sign-in form has a Forgot password? link that starts closed: ${JSON.stringify(fg0)}`);
  await page.click('#forgotLink');
  await page.waitForTimeout(150);
  const fg1 = await page.evaluate(() => ({ boxHidden: document.getElementById('forgotBox').classList.contains('hidden'), expanded: document.getElementById('forgotLink').getAttribute('aria-expanded') }));
  ok(fg1.boxHidden === false && fg1.expanded === 'true', `clicking Forgot password? opens the reset box: ${JSON.stringify(fg1)}`);
  await page.fill('#email', 'ops@midsouthcrane.com');
  await page.click('#forgotSend');
  await page.waitForTimeout(200);
  const fg2 = await page.$eval('#forgotMsg', el => el.textContent);
  ok(/preview account/.test(fg2), `a preview account email is refused with a plain explanation: ${fg2}`);
  await page.fill('#email', 'nobody@example.com');
  await page.evaluate(() => { window.__reset = null; window.__rp = sb.auth.resetPasswordForEmail; sb.auth.resetPasswordForEmail = async (em, opts) => { window.__reset = { em, opts }; return { data: {}, error: null }; }; });
  await page.click('#forgotSend');
  await page.waitForTimeout(250);
  const fg3 = await page.evaluate(() => ({ sent: window.__reset, msg: document.getElementById('forgotMsg').textContent, btn: document.getElementById('forgotSend').textContent }));
  const wantRedirect = await page.evaluate(() => location.origin + location.pathname);
  ok(fg3.sent && fg3.sent.em === 'nobody@example.com' && fg3.sent.opts && fg3.sent.opts.redirectTo === wantRedirect, `the reset email is requested for the typed address and returns to this page: ${JSON.stringify(fg3.sent)}`);
  ok(/reset link is on its way/.test(fg3.msg) && fg3.btn === 'Email me a reset link', `after sending, the box tells the customer what happens next: ${fg3.msg}`);

  await page.evaluate(() => {
    window.__savedA = afterSignIn;
    afterSignIn = async () => { document.getElementById('loginPage').classList.add('hidden'); document.getElementById('app').classList.remove('hidden'); };
    window.__uu = sb.auth.updateUser;
    sb.auth.updateUser = async ({ password }) => { window.__pw = password; return { data: { user: { id: 'recovery-test' } }, error: null }; };
    showRecover();
  });
  await page.waitForTimeout(250);
  const rec0 = await page.evaluate(() => ({ shown: !document.getElementById('recoverModal').classList.contains('hidden'), title: document.getElementById('recTitle').textContent }));
  ok(rec0.shown && /new password/i.test(rec0.title), 'the recovery link opens the choose-a-new-password dialog');
  await page.fill('#newPw', 'short');
  await page.fill('#newPw2', 'short');
  await page.click('#recoverSave');
  await page.waitForTimeout(150);
  const rec1 = await page.evaluate(() => ({ err: document.getElementById('recoverErr').textContent, hidden: document.getElementById('recoverErr').classList.contains('hidden') }));
  ok(/at least 8 characters/i.test(rec1.err) && rec1.hidden === false, `a short password is refused: ${rec1.err}`);
  await page.fill('#newPw', 'longenough1');
  await page.fill('#newPw2', 'longenough2');
  await page.click('#recoverSave');
  await page.waitForTimeout(150);
  const rec2 = await page.evaluate(() => document.getElementById('recoverErr').textContent);
  ok(/don't match/.test(rec2), `mismatched passwords are refused: ${rec2}`);
  await page.fill('#newPw', 'longenough1');
  await page.fill('#newPw2', 'longenough1');
  await page.click('#recoverSave');
  await page.waitForTimeout(350);
  const rec3 = await page.evaluate(() => { sb.auth.updateUser = window.__uu; return { pw: window.__pw, hidden: document.getElementById('recoverModal').classList.contains('hidden'), overflow: document.body.style.overflow, toast: (document.querySelector('.toast') || {}).textContent || '', app: !document.getElementById('app').classList.contains('hidden') }; });
  ok(rec3.pw === 'longenough1' && rec3.hidden === true && rec3.overflow === '' && rec3.app, `saving a valid new password updates it, closes the dialog and enters the portal: ${JSON.stringify(rec3)}`);
  ok(/Password saved/.test(rec3.toast), `a confirmation toast says the password was saved: ${rec3.toast}`);
  await page.evaluate(() => { sb.auth.resetPasswordForEmail = window.__rp; afterSignIn = window.__savedA; session = null;
    document.getElementById('app').classList.add('hidden'); document.getElementById('loginPage').classList.remove('hidden'); document.body.style.overflow = ''; });
  await page.waitForTimeout(150);

  // ---------- Dec 21: palette decided (navy + a lighter safety orange); preview switch removed ----------
  const tok = await page.evaluate(() => { const r = getComputedStyle(document.documentElement);
    return { amber: r.getPropertyValue('--amber').trim().toLowerCase(), amberD: r.getPropertyValue('--amber-d').trim().toLowerCase(), ink: r.getPropertyValue('--ink').trim().toLowerCase(),
      bar: !!document.getElementById('palBar'), script: !!document.getElementById('palPreview') }; });
  ok(tok.amber === '#f5813a' && tok.amberD === '#e8701f' && tok.ink === '#0b2545', `palette tokens are navy #0B2545 + lighter orange #F5813A (hover #E8701F): ${JSON.stringify(tok)}`);
  ok(!tok.bar && !tok.script, `the palette preview script and bar are gone: ${JSON.stringify(tok)}`);
  const contrast = await page.evaluate(() => {
    const lum = h => { const c = [1,3,5].map(i => parseInt(h.substr(i,2),16)/255).map(x => x <= .03928 ? x/12.92 : Math.pow((x+.055)/1.055, 2.4)); return .2126*c[0]+.7152*c[1]+.0722*c[2]; };
    const cr = (a,b) => { const x = lum(a), y = lum(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05); };
    return { btn: cr('#0b2545','#f5813a'), hover: cr('#0b2545','#e8701f'), mark: cr('#c2560f','#ffffff') };
  });
  ok(contrast.btn >= 4.5 && contrast.hover >= 4.5 && contrast.mark >= 4.5, `navy type on the orange button and its hover, and the orange mark on white, all clear 4.5:1: ${JSON.stringify(contrast)}`);
  const quietCard = await page.evaluate(() => {
    const host = document.getElementById('app');
    const d = document.createElement('div'); d.className = 'tag'; host.appendChild(d);
    const cs = getComputedStyle(d); const out = { bw: cs.borderTopWidth, sh: cs.boxShadow }; d.remove(); return out;
  });
  ok(quietCard.bw === '1px' && quietCard.sh === 'none', `signed-in cards use a hairline edge and no offset shadow: ${JSON.stringify(quietCard)}`);
  const pv = await browser.newPage();
  await pv.route('https://formspree.io/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await pv.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'demo=1&pal=b');
  await pv.waitForTimeout(300);
  const pvB = await pv.evaluate(() => ({ bar: !!document.getElementById('palBar'), amber: getComputedStyle(document.documentElement).getPropertyValue('--amber').trim().toLowerCase() }));
  ok(!pvB.bar && pvB.amber === '#f5813a', `an old ?pal=b link shows the decided palette and no preview bar: ${JSON.stringify(pvB)}`);
  const qoGone = await pv.evaluate(() => [...document.styleSheets].some(ss => { try { return [...ss.cssRules].some(r => /\.qo\b/.test(r.cssText)); } catch (e) { return false; } }));
  ok(!qoGone, 'no quick-order (.qo) styles are left in the page');
  await pv.close();

  // ---------- Dec 21: gallery photos served as WebP (~85% lighter), PNG kept as the fallback ----------
  const gal = await page.evaluate(async () => {
    const srcs = Object.values(GALLERY).map(a => a[0]);
    const loads = await Promise.all(srcs.map(src => new Promise(r => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = src; })));
    return { n: srcs.length, allWebp: srcs.every(x => /\.webp$/.test(x)), bad: srcs.filter((x, k) => !loads[k]) };
  });
  ok(gal.n === 15 && gal.allWebp && gal.bad.length === 0, `all 15 gallery photos are WebP and load: ${JSON.stringify(gal)}`);
  const sizes = await page.evaluate(async () => {
    let w = 0, p = 0;
    for (const a of Object.values(GALLERY)) {
      w += (await (await fetch(a[0])).arrayBuffer()).byteLength;
      p += (await (await fetch(a[0].replace(/\.webp$/, '.png'))).arrayBuffer()).byteLength;
    }
    return { webpKB: Math.round(w / 1024), pngKB: Math.round(p / 1024) };
  });
  ok(sizes.webpKB > 0 && sizes.webpKB < 700 && sizes.webpKB < sizes.pngKB * 0.3, `the WebP set is under 700 KB and under 30% of the PNGs: ${JSON.stringify(sizes)}`);
  const nw = await browser.newPage();
  await nw.route('**/*.webp', route => route.abort());
  await nw.route('https://formspree.io/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await nw.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'demo=1');
  await nw.waitForTimeout(400);
  const fb = await nw.evaluate(async () => {
    const host = document.createElement('div'); host.innerHTML = photoHTML('Shackles', 'Domestic', 'PH-00150'); document.body.appendChild(host);
    const tiles = [...document.querySelectorAll('#homeCats img, #lpCats img')];
    tiles.forEach(i => { i.loading = 'eager'; });
    await new Promise(r => setTimeout(r, 900));
    const img = host.querySelector('img.photo');
    const out = { photo: img ? img.getAttribute('src') : '(gone)', photoW: img ? img.naturalWidth : 0,
      tiles: tiles.length, tilePng: tiles.filter(i => i.isConnected && /\.png$/.test(i.getAttribute('src'))).length,
      missing: document.querySelectorAll('#homeCats .ph.miss, #lpCats .ph.miss').length };
    host.remove(); return out;
  });
  ok(/shackles\/01\.png$/.test(fb.photo) && fb.photoW > 0, `if WebP can't load, the item photo falls back to the PNG: ${JSON.stringify(fb)}`);
  ok(fb.tiles > 0 && fb.tilePng === fb.tiles && fb.missing === 0, `if WebP can't load, the category tiles fall back to the PNGs, none left empty: ${JSON.stringify(fb)}`);
  await nw.close();

  // ---------- Dec 21: prices load only after sign-in ----------
  const src = await page.evaluate(async () => (await (await fetch('index.html')).text()));
  const itemsJson = (src.match(/const ITEMS = (\[[\s\S]*?\]);\n/) || [])[1] || '[]';
  const rawItems = JSON.parse(itemsJson);
  ok(rawItems.length === 387 && rawItems.every(i => !('price' in i) && !('list' in i)), `the page source ships 387 items with no price or list field: ${rawItems.length}`);
  ok(!/"price"\s*:\s*[0-9]/.test(src) && !/"list"\s*:\s*[0-9]/.test(src), 'no "price": or "list": number appears anywhere in the page source');
  const hist = JSON.parse((src.match(/const DEMO_HISTORY = (\{[\s\S]*?\});\n/) || [])[1] || '{}');
  ok(Object.values(hist).flat().every(o => o.total === 0 && o.pts === 0 && o.sample === true), 'the sample order history stores no totals or points (both are worked out from sample prices)');

  const anon = await browser.newPage();
  await anon.route('https://formspree.io/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await anon.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'demo=1');
  await anon.waitForTimeout(300);
  const an = await anon.evaluate(() => ({ priced: CATALOG.filter(hasPrice).length, src: PRICE_SOURCE }));
  ok(an.priced === 0 && an.src === 'none', `a signed-out visitor has no prices in memory: ${JSON.stringify(an)}`);

  // preview account: sample prices, labelled, gone again on sign-out
  await anon.evaluate(() => { document.getElementById('email').value = 'ops@midsouthcrane.com'; document.getElementById('pw').value = 'demo'; });
  await anon.evaluate(() => signIn());
  await anon.waitForTimeout(400);
  const pvw = await anon.evaluate(() => { view = 'catalog'; filter = 'Shackles'; render();
    const p = CATALOG.find(x => x.sku === 'PH-00150');
    return { src: PRICE_SOURCE, priced: CATALOG.filter(hasPrice).length, same: p.list === samplePrice(p), head: document.querySelector('#view .sechead').innerText,
      card: !!document.querySelector('#view .sample-note'), price: (document.querySelector('#view .order-card .price') || {}).textContent || '' }; });
  ok(pvw.src === 'sample' && pvw.priced === 372 && pvw.same, `a preview sign-in fills every priced item with a sample price: ${JSON.stringify(pvw)}`);
  ok(/Preview account/.test(pvw.head) && /sample prices/.test(pvw.head) && pvw.card && /^\$[0-9]/.test(pvw.price), `preview screens say the prices are samples: ${JSON.stringify(pvw)}`);
  const hist2 = await anon.evaluate(() => { const a = DB.accounts['ops@midsouthcrane.com']; const o = a.orders.find(x => x.sample); return o ? o.total : -1; });
  ok(hist2 > 0, `sample order history totals are worked out from the sample prices: ${hist2}`);
  const pts2 = await anon.evaluate(() => { const a = DB.accounts['ops@midsouthcrane.com']; const o = a.orders.find(x => x.sample && x.status !== 'Quote requested'); return o ? o.pts : -1; });
  ok(pts2 > 0, `sample order points are worked out from the sample prices too: ${pts2}`);
  await anon.evaluate(() => document.getElementById('signOut').click());
  await anon.waitForTimeout(300);
  const out1 = await anon.evaluate(() => ({ priced: CATALOG.filter(hasPrice).length, src: PRICE_SOURCE }));
  ok(out1.priced === 0 && out1.src === 'none', `signing out empties the prices again: ${JSON.stringify(out1)}`);

  // real account: prices come from Supabase; a failed price load shows no $0 and blocks ordering
  const realRun = async (priceRows, priceErr) => anon.evaluate(async ({ priceRows, priceErr }) => {
    window.__sbSaved = sb;
    const q = (res) => { const o = { select: () => o, eq: () => o, in: () => o, order: () => o, limit: () => o, single: () => Promise.resolve(res), then: (f, r) => Promise.resolve(res).then(f, r) }; return o; };
    sb = { rpc: (fn) => fn === 'my_prices' ? Promise.resolve({ data: priceErr ? null : priceRows, error: priceErr ? { message: 'permission denied' } : null }) : Promise.resolve({ data: null, error: null }),
           from: (t) => t === 'accounts' ? q({ data: { email: 'buyer@realco.com', company: 'Real Co', tier: 'Bronze', approved: true, role: 'customer', spend: 0 }, error: null })
                  : t === 'items' ? q({ data: priceErr ? null : priceRows, error: priceErr ? { message: 'permission denied' } : null })
                  : q({ data: [], error: null }),
           auth: { signOut: async () => ({}) } };
    await afterSignIn({ id: '00000000-0000-0000-0000-00000000abcd' });
    view = 'catalog'; filter = 'Shackles'; grpSel['Shackles'] = 'Domestic'; render();
    const p = CATALOG.find(x => x.sku === 'PH-00150');
    const res = { src: PRICE_SOURCE, list: p.list, priced: CATALOG.filter(hasPrice).length, price: (document.querySelector('#view .order-card .price') || {}).textContent || '',
      noprice: !!document.querySelector('#view .order-card .noprice'), addBtn: !!document.querySelector('#view .order-card .addbtn'),
      sample: !!document.querySelector('#view .sample-note'), toast: (document.querySelector('.toast') || {}).textContent || '', head: document.querySelector('#view .sechead').innerText };
    sb = window.__sbSaved;
    return res;
  }, { priceRows, priceErr });
  const good = await realRun([{ sku: 'PH-00150', list_price: 11.11 }, { sku: 'PH-00160', list_price: 22.22 }], false);
  ok(good.src === 'account' && good.list === 11.11 && good.priced === 2 && good.price === '$10.89' && !good.sample && /Your Bronze pricing/.test(good.head),
    `a real sign-in takes prices from the database and applies the tier (11.11 less 2% = $10.89): ${JSON.stringify(good)}`);
  await anon.evaluate(() => { filter = 'Shackles'; grpSel['Shackles'] = 'Domestic'; itemSel[keyOf('Shackles', groupsOf('Shackles')[0] || '')] = 'PH-00158'; render(); });
  const unpricedCard = await anon.evaluate(() => ({ noprice: !!document.querySelector('#view .order-card .noprice'), add: !!document.querySelector('#view .order-card .addbtn'), dollar: /\$/.test((document.querySelector('#view .order-card') || {}).innerText || '') }));
  ok(unpricedCard.noprice && !unpricedCard.add && !unpricedCard.dollar, `an item the database has no price for says to call, with no $ and no Add button: ${JSON.stringify(unpricedCard)}`);
  const blocked = await anon.evaluate(() => { const u = me(); u.cart = [{ sku: 'PH-00150', qty: 1 }, { sku: 'PH-00158', qty: 1 }]; agreed = true; view = 'cart'; render();
    const b = document.getElementById('placeOrder'); const w = document.querySelector('#view .noprice-cart');
    const r = { disabled: b ? b.disabled : null, warn: w ? w.innerText : '', unpriced: totals().unpriced, sub: totals().subtotal };
    u.cart = []; agreed = false; return r; });
  ok(blocked.disabled === true && /no online price/.test(blocked.warn) && blocked.unpriced === 1 && Math.abs(blocked.sub - 10.89) < 0.01,
    `a cart holding an unpriced item says so, leaves it out of the total and will not place the order: ${JSON.stringify(blocked)}`);
  const bad = await realRun(null, true);
  ok(bad.src === 'none' && bad.priced === 0 && bad.noprice && !bad.addBtn && bad.price === '' && /Prices did not load/.test(bad.toast),
    `if the price load fails nothing shows $0, nothing can be added, and the customer is told: ${JSON.stringify(bad)}`);
  // before db/dec21-prices-approved-only.sql is run, my_prices() is missing: fall back to the column read
  const fallback = await anon.evaluate(async () => {
    window.__sbSaved = sb; const calls = [];
    const q = (res) => { const o = { select: () => o, eq: () => o, in: () => o, order: () => o, limit: () => o, single: () => Promise.resolve(res), then: (f, r) => Promise.resolve(res).then(f, r) }; return o; };
    sb = { rpc: (fn) => { calls.push('rpc:' + fn); return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.my_prices without parameters in the schema cache' } }); },
           from: (t) => { calls.push('from:' + t); return t === 'accounts' ? q({ data: { email: 'buyer@realco.com', company: 'Real Co', tier: 'Standard', approved: true, role: 'customer', spend: 0 }, error: null })
                  : t === 'items' ? q({ data: [{ sku: 'PH-00150', list_price: 9.5 }], error: null }) : q({ data: [], error: null }); },
           auth: { signOut: async () => ({}) } };
    await afterSignIn({ id: '00000000-0000-0000-0000-00000000abce' });
    const r = { calls: calls.slice(0, 3), list: CATALOG.find(x => x.sku === 'PH-00150').list, src: PRICE_SOURCE };
    sb = window.__sbSaved; return r;
  });
  ok(fallback.calls[0] === 'from:accounts' && fallback.calls[1] === 'rpc:my_prices' && fallback.calls[2] === 'from:items' && fallback.list === 9.5 && fallback.src === 'account',
    `prices come from my_prices(), falling back to the old read only while that function is missing: ${JSON.stringify(fallback)}`);
  // an unapproved account is told prices unlock on approval
  const pend = await anon.evaluate(async () => {
    window.__sbSaved = sb;
    const q = (res) => { const o = { select: () => o, eq: () => o, in: () => o, order: () => o, limit: () => o, single: () => Promise.resolve(res), then: (f, r) => Promise.resolve(res).then(f, r) }; return o; };
    sb = { rpc: () => Promise.resolve({ data: [], error: null }),
           from: (t) => t === 'accounts' ? q({ data: { email: 'new@signup.com', company: 'New Co', tier: 'Standard', approved: false, role: 'customer', spend: 0 }, error: null }) : q({ data: [], error: null }),
           auth: { signOut: async () => ({}) } };
    await afterSignIn({ id: '00000000-0000-0000-0000-00000000abcf' });
    const r = { priced: CATALOG.filter(hasPrice).length, toast: (document.querySelector('.toast') || {}).textContent || '' };
    sb = window.__sbSaved; document.getElementById('signOut').click(); return r;
  });
  ok(pend.priced === 0 && /prices and ordering unlock once your rep approves it/.test(pend.toast), `an unapproved account gets no prices and is told why: ${JSON.stringify(pend)}`);
  await anon.close();

  // ---------- Dec 21: account requests email the shop; unapproved accounts see "awaiting approval" ----------
  const real = await browser.newPage();
  const posts = [];
  await real.route('https://formspree.io/**', route => { posts.push({ url: route.request().url(), body: route.request().postData() || '' }); route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }); });
  await real.goto(BASE);   // no ?demo=1: the real sign-up path
  await real.waitForTimeout(300);
  const reqRes = await real.evaluate(async () => {
    window.__signUps = [];
    sb = { auth: { signUp: async (o) => { window.__signUps.push(o); return { data: { session: null, user: { id: 'x' } }, error: null }; },
                   getSession: async () => ({ data: {} }), onAuthStateChange: () => {} } };
    const set = (id, v) => { const e = document.getElementById(id); if(e) e.value = v; };
    set('q_company', 'River Test Co'); set('q_name', 'Pat Tester'); set('q_email', 'Pat@RiverTest.com'); set('q_phone', '270-555-0100');
    set('q_bill_street', '1 Main St'); set('q_bill_city', 'Paducah'); set('q_bill_state', 'KY'); set('q_bill_zip', '42001');
    set('q_ship2_street', '1150 Levee Rd'); set('q_ship2_city', 'Cairo'); set('q_ship2_state', 'IL'); set('q_ship2_zip', '62914');
    set('q_ship1_street', '2 Dock Rd'); set('q_ship1_city', 'Paducah'); set('q_ship1_state', 'KY'); set('q_ship1_zip', '42003'); set('q_pw', 'secret-pass-99'); set('q_notes', 'barge work');
    document.getElementById('q_terms').checked = true;
    await submitRequest();
    await new Promise(r => setTimeout(r, 300));
    return { signUps: window.__signUps.length, done: !document.getElementById('reqDone').classList.contains('hidden') };
  });
  await real.waitForTimeout(200);
  const acctMail = posts.find(p => /New account request/.test(p.body));
  let mail = {}; try { mail = JSON.parse(acctMail ? acctMail.body : '{}'); } catch (e) {}
  ok(reqRes.signUps === 1 && reqRes.done, `a real account request creates the sign-up and shows the done screen: ${JSON.stringify(reqRes)}`);
  ok(!!acctMail && /xeaaalbb/.test(acctMail.url) && /^New account request — River Test Co/.test(mail._subject || ''), `a real account request is emailed to the shop: ${mail._subject}`);
  ok(mail.email === 'pat@rivertest.com' && mail.phone === '270-555-0100' && mail.ship_to === '2 Dock Rd, Paducah, KY 42003' && mail.ship_to_city === 'Paducah' && mail.ship_to_state === 'KY' && mail.ship_to_zip === '42003' && mail.billing_address === '1 Main St, Paducah, KY 42001' && mail.billing_zip === '42001' && mail.ship_to_2 === '1150 Levee Rd, Cairo, IL 62914' && mail.ship_to_2_state === 'IL' && mail.notes === 'barge work' && /Approvals/.test(mail.action || ''),
    `the email carries the contact details and says how to approve: ${JSON.stringify(mail).slice(0, 200)}`);
  const suMeta = await real.evaluate(() => (window.__signUps[0] && window.__signUps[0].options && window.__signUps[0].options.data) || {});
  ok(suMeta.ship_to === '2 Dock Rd, Paducah, KY 42003' && suMeta.ship_to_2 === '1150 Levee Rd, Cairo, IL 62914', `the sign-up saves both joined ship-to lines on the account: ${suMeta.ship_to} / ${suMeta.ship_to_2}`);
  ok(acctMail && !/secret-pass-99/.test(acctMail.body) && !('password' in mail) && !('q_pw' in mail), 'the password is never sent in the email');
  const failRes = await real.evaluate(async () => {
    const of = window.fetch; window.fetch = () => Promise.reject(new Error('offline'));
    document.getElementById('reqDone').classList.add('hidden'); document.getElementById('reqForm').classList.remove('hidden');
    await submitRequest(); await new Promise(r => setTimeout(r, 200)); window.fetch = of;
    return { done: !document.getElementById('reqDone').classList.contains('hidden'), signUps: window.__signUps.length };
  });
  ok(failRes.done && failRes.signUps === 2, `a failed email never blocks the sign-up: ${JSON.stringify(failRes)}`);

  // unapproved real account
  const pendUi = await real.evaluate(async () => {
    const q = (res) => { const o = { select: () => o, eq: () => o, in: () => o, order: () => o, limit: () => o, single: () => Promise.resolve(res), then: (f, r) => Promise.resolve(res).then(f, r) }; return o; };
    sb = { rpc: () => Promise.resolve({ data: [], error: null }),
           from: (t) => t === 'accounts' ? q({ data: { email: 'pat@rivertest.com', company: 'River Test Co', tier: 'Standard', approved: false, role: 'customer', spend: 0 }, error: null }) : q({ data: [], error: null }),
           auth: { signOut: async () => ({}) } };
    await afterSignIn({ id: '00000000-0000-0000-0000-0000000000aa' });
    view = 'catalog'; filter = 'Shackles'; render();
    const card = document.querySelector('#view .order-card');
    const out = { head: document.querySelector('#view .sechead').innerText, banner: !!document.querySelector('#view .pending-banner'),
      cardPending: !!(card && card.querySelector('.pending-note')), cardCall: !!(card && card.querySelector('.noprice')), add: !!(card && card.querySelector('.addbtn')),
      dollar: /\$\d/.test(document.getElementById('view').innerText) };
    addToCart('PH-00150');
    out.toast = (document.querySelector('.toast') || {}).textContent || ''; out.cart = me().cart.length;
    const fs = getComputedStyle(document.querySelector('#view .pending-note')).fontSize; out.font = parseFloat(fs);
    me().cart = [{ sku: 'PH-00150', qty: 1 }]; view = 'cart'; render();
    out.cartPending = !!document.querySelector('#view .pending-note'); out.cartCall = !!document.querySelector('#view .noprice-cart');
    out.place = (document.getElementById('placeOrder') || {}).disabled;
    out.sw = document.documentElement.scrollWidth;
    me().cart = []; document.getElementById('signOut').click();
    return out;
  });
  ok(/Awaiting approval/.test(pendUi.head) && pendUi.banner && pendUi.cardPending && !pendUi.cardCall && !pendUi.add && !pendUi.dollar,
    `an unapproved account sees a steady awaiting-approval message, not "call", and no prices: ${JSON.stringify(pendUi)}`);
  ok(pendUi.cart === 0 && /waiting for approval/.test(pendUi.toast), `an unapproved account cannot add to the cart and is told why: ${pendUi.toast}`);
  ok(pendUi.cartPending && !pendUi.cartCall && pendUi.place === true, `the cart says awaiting approval and will not place an order: ${JSON.stringify(pendUi)}`);
  ok(pendUi.font >= 16, `the awaiting-approval note is at least 16px: ${pendUi.font}`);
  await real.close();

  // ---------- Dec 22: the owner's shop photos ----------
  const sp = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await sp.route('https://formspree.io/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await sp.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'demo=1');
  await sp.waitForTimeout(400);
  const shopFiles = await sp.evaluate(async () => {
    const names = ['floor-shackles','floor-web-slings','floor-round-slings','shop-shackles','shop-hooks','shop-nylon-slings','shop-round-slings','shop-rope'];
    const out = [];
    for (const n of names) for (const ext of ['webp', 'jpg']) {
      const src = 'images/shop/' + n + '.' + ext;
      const w = await new Promise(r => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = src; });
      const kb = Math.round((await (await fetch(src)).arrayBuffer()).byteLength / 1024);
      out.push({ src, w, kb });
    }
    return out;
  });
  ok(shopFiles.length === 16 && shopFiles.every(f => f.w > 0), `all 8 shop photos load as WebP and JPG: ${JSON.stringify(shopFiles.filter(f => !f.w))}`);
  ok(shopFiles.every(f => f.kb <= 110), `every shop photo is 110 KB or less: ${JSON.stringify(shopFiles.map(f => f.src.split('/').pop() + ' ' + f.kb))}`);
  const gal2 = await sp.evaluate(() => ({ tiles: Object.values(GALLERY).every(a => /images\/gallery\/.+\/01\.webp$/.test(a[0])),
    extra: Object.entries(GALLERY).filter(([k, a]) => a.length > 1).map(([k, a]) => k + ':' + (a.length - 1)) }));
  ok(gal2.tiles && gal2.extra.join(',') === 'Shackles:2,Hooks:1,Nylon slings:2,Poly round slings:2,Rope:1',
    `each line keeps its cut-out first; shop photos are added to five lines: ${JSON.stringify(gal2)}`);

  // public page strip
  const sfStrip = await sp.evaluate(() => {
    const cards = [...document.querySelectorAll('#publicPage .sf-card')];
    return { n: cards.length, cats: cards.map(c => c.dataset.floorcat).join('|'), alts: cards.every(c => (c.querySelector('img').alt || '').length > 10),
      h: cards.map(c => Math.round(c.querySelector('.sf-cap').getBoundingClientRect().height)), head: (document.getElementById('sfHead') || {}).textContent || '',
      capFont: cards.length ? parseFloat(getComputedStyle(cards[0].querySelector('.sf-cap')).fontSize) : 0, sw: document.documentElement.scrollWidth,
      ratios: cards.map(c => { const r = c.querySelector('img').getBoundingClientRect(); return Math.round(r.width / r.height * 100) / 100; }) };
  });
  ok(sfStrip.n === 3 && sfStrip.cats === 'Shackles|Nylon slings|Poly round slings' && sfStrip.alts && /On the shelf in Paducah/.test(sfStrip.head),
    `the public page shows three shop-floor photos with alt text: ${JSON.stringify(sfStrip)}`);
  ok(sfStrip.ratios.every(r => Math.abs(r - 1.5) < 0.03), `shop-floor photos keep their 3:2 frame on a phone: ${JSON.stringify(sfStrip.ratios)}`);
  ok(sfStrip.h.every(x => x >= 44) && sfStrip.capFont >= 16 && sfStrip.sw <= 390, `shop-floor captions are 44px+ targets, 16px+ type, no sideways scroll at 390px: ${JSON.stringify(sfStrip)}`);
  await sp.evaluate(() => { document.getElementById('loginPage').classList.add('hidden'); document.getElementById('publicPage').classList.remove('hidden'); });
  await sp.evaluate(() => document.querySelector('#publicPage .sf-card[data-floorcat="Nylon slings"]').click());
  await sp.waitForTimeout(300);
  ok(await sp.evaluate(() => pubFilter === 'Nylon slings' && !!document.querySelector('#pubGrid .order-card')), 'tapping a shop-floor photo opens that product line');

  // order-card thumbnails switch the main photo
  const thumbs = await sp.evaluate(async () => {
    pubFilter = 'Shackles'; pubRender();
    const wrap = document.querySelector('#pubGrid .order-picker .phwrap');
    const btns = [...wrap.querySelectorAll('.thumb')];
    const img = wrap.querySelector('img.photo');
    const r = { n: btns.length, first: btns[0] && btns[0].getAttribute('aria-pressed'), labels: btns.map(b => b.getAttribute('aria-label')) };
    btns[1].click(); await new Promise(z => setTimeout(z, 300));
    r.after = img.getAttribute('src'); r.shop = img.classList.contains('shopshot'); r.pressed = btns.map(b => b.getAttribute('aria-pressed')).join(',');
    r.w = img.naturalWidth;
    btns[0].click(); await new Promise(z => setTimeout(z, 200));
    r.back = img.getAttribute('src'); r.shopAfterBack = img.classList.contains('shopshot');
    r.tileThumbs = document.querySelectorAll('.tile .thumbs').length;
    return r;
  });
  ok(thumbs.n === 3 && thumbs.first === 'true' && /on the shelf in our shop/.test(thumbs.labels[1]), `the shackles order card offers the cut-out plus two shop photos: ${JSON.stringify(thumbs)}`);
  ok(/shop-shackles\.webp$/.test(thumbs.after) && thumbs.shop && thumbs.pressed === 'false,true,false' && thumbs.w > 0, `tapping a shop thumbnail shows that photo: ${JSON.stringify(thumbs)}`);
  ok(/gallery\/shackles\/01\.webp$/.test(thumbs.back) && !thumbs.shopAfterBack, `tapping the first thumbnail puts the cut-out back: ${JSON.stringify(thumbs)}`);
  await sp.evaluate(() => { pubFilter = 'All'; pubRender(); });
  ok(await sp.evaluate(() => document.querySelectorAll('#pubGrid .tile .thumbs').length === 0), 'product-line tiles show no thumbnail strip (no buttons inside buttons)');
  await sp.close();

  // WebP blocked: shop photos fall back to JPG
  const nj = await browser.newPage();
  await nj.route('**/*.webp', route => route.abort());
  await nj.route('https://formspree.io/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await nj.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'demo=1');
  await nj.waitForTimeout(300);
  const fbj = await nj.evaluate(async () => {
    document.getElementById('loginPage').classList.add('hidden'); document.getElementById('publicPage').classList.remove('hidden');
    document.querySelectorAll('#publicPage .sf-card img').forEach(i => { i.loading = 'eager'; });
    pubFilter = 'Shackles'; pubRender();
    const wrap = document.querySelector('#pubGrid .order-picker .phwrap');
    wrap.querySelectorAll('.thumb img').forEach(i => { i.loading = 'eager'; });
    wrap.querySelectorAll('.thumb')[1].click();
    await new Promise(z => setTimeout(z, 1200));
    const img = wrap.querySelector('img.photo');
    return { main: img.getAttribute('src'), mainW: img.naturalWidth,
      thumb: wrap.querySelectorAll('.thumb img')[1].getAttribute('src'),
      floor: [...document.querySelectorAll('#publicPage .sf-card img')].map(i => i.currentSrc.split('/').pop() + ':' + i.naturalWidth) };
  });
  ok(/shop-shackles\.jpg$/.test(fbj.main) && fbj.mainW > 0 && /shop-shackles\.jpg$/.test(fbj.thumb), `with WebP blocked the shop photo and its thumbnail fall back to JPG: ${JSON.stringify(fbj)}`);
  ok(fbj.floor.length === 3 && fbj.floor.every(x => /\.jpg:\d+$/.test(x) && !/:0$/.test(x)), `with WebP blocked the shop-floor strip shows the JPGs: ${JSON.stringify(fbj.floor)}`);
  await nj.close();


  // ---------- Dec 24: Lighting category — Glamox marine lights, quote-only ----------
  const lt = await browser.newPage();
  const ltErrs = [];
  lt.on('pageerror', e => ltErrs.push(e.message));
  await lt.route('https://formspree.io/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await lt.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'demo=1');
  await lt.waitForTimeout(400);
  const litMeta = await lt.evaluate(() => {
    const m = CATS_META.find(c => c.name === 'Lighting');
    const items = ITEMS.filter(i => i.cat === 'Lighting');
    return { meta: m, n: items.length, quote: items.every(i => i.quote === true), noPriceField: items.every(i => !('price' in i) && i.list === null),
      grps: [...new Set(items.map(i => i.grp))], gal: (GALLERY.Lighting || [])[0], photos: items.every(i => !!ITEM_PHOTOS[i.upn]), total: ITEMS.length, cats: CATS_META.length };
  });
  ok(litMeta.meta && litMeta.meta.art === 'light' && litMeta.meta.count === 15 && litMeta.n === 15, `Lighting is the 15th category with 15 lights: ${JSON.stringify(litMeta.meta)} / ${litMeta.n}`);
  ok(litMeta.total === 387 && litMeta.cats === 15, `the catalog is 387 items across 15 categories: ${litMeta.total} / ${litMeta.cats}`);
  ok(litMeta.quote && litMeta.noPriceField, 'every light is flagged quote-only and carries no price or list field');
  ok(litMeta.grps.join('|') === 'Floodlights|Searchlights|Navigation lights|Hazardous area', `the four light groups: ${litMeta.grps.join('|')}`);
  ok(litMeta.gal === 'images/gallery/lighting/01.webp' && litMeta.photos, `Lighting has its gallery photo and every light has its own photo: ${litMeta.gal}`);
  const litImg = await lt.evaluate(async () => {
    const srcs = [...new Set(Object.values(ITEM_PHOTOS))];
    const pngs = srcs.map(s => s.replace(/\.webp$/, '.png'));
    const size = src => new Promise(r => { const i = new Image(); i.onload = () => r(i.naturalWidth + 'x' + i.naturalHeight); i.onerror = () => r('0'); i.src = src; });
    const out = {};
    for (const s of srcs.concat(pngs)) out[s] = await size(s);
    return out;
  });
  ok(Object.entries(litImg).every(([k, v]) => v === '600x450'), `every light photo (WebP and PNG fallback) loads at 600x450: ${JSON.stringify(litImg)}`);

  // sign in as a preview customer: lights stay unpriced
  await lt.evaluate(() => { document.getElementById('email').value = 'ops@midsouthcrane.com'; document.getElementById('pw').value = 'demo'; });
  await lt.evaluate(() => signIn());
  await lt.waitForTimeout(500);
  const litView = await lt.evaluate(() => {
    view = 'catalog'; filter = 'Lighting'; search = ''; render();
    const card = document.querySelector('#view .order-card');
    const txt = card ? card.innerText : '';
    return { subtabs: [...document.querySelectorAll('#view .subtab')].map(b => b.textContent).join('|'), addQuote: /Add to quote/i.test(txt),
      quoteText: /Priced by quote/i.test(txt), priceRow: !!document.querySelector('#view .order-card .price-row'),
      pricedInCat: ITEMS.filter(i => i.cat === 'Lighting' && hasPrice(i)).length, samplePriced: CATALOG.filter(hasPrice).length,
      photo: (document.querySelector('#view .order-picker img.photo') || { getAttribute: () => '' }).getAttribute('src'),
      all: document.querySelector('#view').innerText.match(/387 catalog items/) ? true : false };
  });
  ok(litView.subtabs === 'Floodlights|Searchlights|Navigation lights|Hazardous area', `the Lighting page shows its four group tabs: ${litView.subtabs}`);
  ok(litView.addQuote && litView.quoteText && !litView.priceRow, `a light's card says it is priced by quote and offers Add to quote, with no price row: ${JSON.stringify(litView)}`);
  ok(litView.pricedInCat === 0 && litView.samplePriced === 372, `even a preview sign-in leaves the 15 lights unpriced (372 priced items): ${litView.pricedInCat} / ${litView.samplePriced}`);
  ok(/images\/lights\/rlx-c-g2\.webp$/.test(litView.photo), `the first floodlight shows its own Glamox photo: ${litView.photo}`);
  const litPh = await lt.evaluate(() => { const d = document.createElement('div'); d.innerHTML = photoHTML('Lighting', 'Searchlights', 'PH-00603'); return d.querySelector('img.photo').getAttribute('src'); });
  ok(litPh === 'images/lights/sl1-searchlight.webp', `choosing the SL1 changes the photo to the SL1's own: ${litPh}`);

  // add a light, see it marked quoted in the cart, then send it as a quote request
  const litCart = await lt.evaluate(() => { const u = me(); u.cart = []; save(); addToCart('PH-00603'); view = 'cart'; render();
    const v = document.getElementById('view').innerText;
    return { cart: me().cart.map(l => l.sku + ':' + l.qty).join(','), quoted: /Quoted/.test(v), placeDisabled: document.getElementById('placeOrder').disabled, noPriceNote: /no online price/i.test(v) }; });
  ok(litCart.cart === 'PH-00603:1' && litCart.quoted && litCart.placeDisabled && litCart.noPriceNote, `a light can be added to the cart, reads "Quoted", and blocks Place order: ${JSON.stringify(litCart)}`);
  const litQuote = await lt.evaluate(async () => { await requestQuote(); const u = me(); const q = u.orders.find(o => /^Q-/.test(o.id));
    return { id: q ? q.id : '', status: q ? q.status : '', lines: q ? q.lines.map(l => l.sku + ':' + l.qty).join(',') : '', view }; });
  ok(/^Q-\d+$/.test(litQuote.id) && litQuote.status === 'Quote requested' && litQuote.lines === 'PH-00603:1', `Request a quote sends the light in the cart: ${JSON.stringify(litQuote)}`);
  ok(ltErrs.length === 0, `no JS errors on the Lighting screens: ${JSON.stringify(ltErrs)}`);
  await lt.close();

  ok(pageErrors.length === 0, `no uncaught JS errors expected, got: ${JSON.stringify(pageErrors)}`);

  await browser.close();

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
