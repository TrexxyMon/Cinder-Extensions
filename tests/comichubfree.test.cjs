const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const base = "https://comichubfree.com";
const source = fs.readFileSync(path.join(__dirname, "../comichubfree.js"), "utf8");
const series = "/comic/sample-2026";
const issue = n => "/sample-2026/issue-" + n;
const anchor = (id, title) => '<li><a class="m-chapters__link" href="' + id + '">' +
  '<span class="m-chapters__title">' + title + '</span><time datetime="2026-12-31">Yesterday</time></a></li>';
const list = (items, count, next) => '<span class="m-stats__label">Issues</span><strong>' + count + '</strong>' +
  '<ul class="m-chapters" id="chapter-list">' + items + '</ul>' +
  (next ? '<ul class="pagination"><li><a rel="next" href="' + series + '?page=' + next + '">Next</a></li></ul>' : '');
const item = n => anchor(base + issue(n), "Sample (2026) Issue #" + n);

function load(routes, nativeUrl = URL) {
  const calls = [];
  const cinder = { fetch: async (url, options) => {
    calls.push(url);
    const data = routes[url.slice(base.length)];
    if (options.method === "HEAD") return { status: data || 404, headers: { "content-type": "image/jpeg" } };
    return { status: data ? 200 : 404, data };
  } };
  const context = { cinder, URL: nativeUrl };
  vm.runInNewContext(source, context);
  return { ext: context.__cinderExport, calls };
}
const ids = rows => Array.from(rows, row => row.id);
test("catalog version and legacy API stay in sync", () => {
  const { ext } = load({});
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, "../repo.json"), "utf8").replace(/^\uFEFF/, ""));
  const entry = catalog.extensions.find(row => row.id === ext.id);
  assert.equal(entry.version, ext.version);
  assert.equal(ext.getBookDetails, ext.getMangaDetails);
});
test("reads only this series, removes duplicates and keeps zero, decimal and dated issues", async () => {
  const html = '<a href="' + issue(99) + '">Read Latest</a>' +
    list(item(2) + item(0) + item(1.5) + item(1) + anchor(issue(1) + '?alt=1', 'Duplicate') +
      anchor("https://elsewhere.example" + issue(9), "Other") + anchor("/another/issue-8", "Another"), 4) +
    '<table><tr><td><a href="' + issue(10) + '">Suggested</a></td></tr></table>';
  const { ext, calls } = load({ [series]: html });
  const rows = await ext.getChapters(base + series + "?page=2");
  assert.deepEqual(ids(rows), [0,1,1.5,2].map(issue));
  assert.equal(rows[2].title, "Sample (2026) Issue #1.5");
  assert.equal(rows[2].chapterNumber, 1.5);
  assert.equal(rows[0].dateUploaded, "2026-12-31");
  assert.deepEqual(calls, [base + series]);
});
test("keeps annual IDs distinct and uses the decimal issue label when the slug has a hyphen", async () => {
  const annual = "/sample-2026/annual-1";
  const { ext } = load({ [series]: list(item(1) + anchor(annual, "Sample (2026) _Annual_1") +
    anchor(issue("1-5"), "Sample (2026) Issue #1.5"), 3) });
  const rows = await ext.getChapters(series);
  assert.deepEqual(ids(rows), [issue(1), annual, issue("1-5")]);
  assert.deepEqual(Array.from(rows, row => row.chapterNumber), [1,1,1.5]);
});
test("uses legacy issue tables and retains their dates", async () => {
  const { ext } = load({ [series]: '<table><tr><td><a href="' + issue(1) +
    '">Book &amp; Co Issue #1</a></td><td>1-Feb-2019</td></tr></table>' }, null);
  const [row] = await ext.getChapters(series);
  assert.equal(row.id, issue(1));
  assert.equal(row.dateUploaded, "1-Feb-2019");
  assert.equal(row.title, "Book & Co Issue #1");
});
test("gets the complete reader selector without duplicating /all or mixing unrelated options", async () => {
  const html = list(item(3), 3, 2);
  const selector = '<select name="page_select"><option value="' + issue(5) + '">5</option></select>' +
    '<select name="chapter_select">' + [3,2,1].map(n => '<option value="' + base + issue(n) +
    '/all" selected>Issue #' + n + '</option>').join('') + '</select>';
  const { ext, calls } = load({ [series]: html, [issue(3) + "/all"]: selector });
  const rows = await ext.getChapters(series);
  assert.deepEqual(ids(rows), [1,2,3].map(issue));
  assert.equal(rows[2].dateUploaded, "2026-12-31");
  assert.equal(calls.length, 2);
});
test("falls back to the series pagination if the selector is unavailable or incomplete", async () => {
  for (const selector of ["", '<select name="chapter_select"><option value="' + issue(3) + '/all">Issue #3</option></select>']) {
    const { ext, calls } = load({ [series]: list(item(3), 3, 2), [issue(3) + "/all"]: selector,
      [series + "?page=2"]: list(item(2), 3, 3), [series + "?page=3"]: list(item(1), 3) });
    assert.deepEqual(ids(await ext.getChapters(series)), [1,2,3].map(issue));
    assert.equal(calls.length, 4);
  }
});
test("does not cache a partial list when pagination repeats a page", async () => {
  const { ext, calls } = load({ [series]: list(item(3), 3, 2), [series + "?page=2"]: list(item(3), 3, 2) });
  await assert.rejects(ext.getChapters(series), /incomplete|all issues/i);
  assert.ok(calls.length <= 3);
});
test("does not treat a site footer or first-issue button as the chapter catalog", async () => {
  const { ext } = load({ [series]: '<a href="' + issue(1) + '">Read First</a>' });
  await assert.rejects(ext.getChapters(series), /no chapters/i);
});
test("new series heading and cover take precedence over the site logo", async () => {
  const { ext } = load({ [series]: '<img src="/images/site/logo.png"><div class="m-hero__cover"><img src="/cover.jpg"></div>' +
    '<h1 class="m-hero__title">Read Sample (2026) Comics Online for Free</h1>' +
    '<a class="m-status m-status--ongoing">Ongoing</a><dt>Author</dt><dd>A &amp; B</dd>' +
    '<div id="film-content">Description</div>' });
  const detail = await ext.getBookDetails(series);
  assert.equal(detail.cover, base + "/cover.jpg");
  assert.equal(detail.author, "A & B");
  assert.equal(detail.title, "Sample (2026)");
  assert.equal(detail.description, "Description");
  assert.equal(detail.status, "ongoing");
});
test("keeps every page number without a HEAD storm, including a 100-page collection", async () => {
  const reader = issue(1) + "/all";
  const page = n => issue(1) + "/88/" + n + ".jpg";
  const { ext, calls } = load({ [series]: list(item(1), 1), [page(1)]: 200,
    [reader]: '<img class="chapter_img" src="/images/site/logo.png">' +
      Array.from({ length: 100 }, (_, i) => '<img class="chapter_img lazyload" data-src="' + page(i+1) + '">').join("") });
  const [chapter] = await ext.getChapters(series);
  const pages = await ext.getPages(chapter.id);
  assert.equal(pages.length, 100);
  assert.equal(pages[0].url, base + page(1));
  assert.equal(pages[99].url, base + page(100));
  assert.equal(pages[0].headers.Referer, base + reader);
  assert.deepEqual(calls, [base + series, base + reader, base + page(1)]);
});

const placeholder = "iVBORw0KGgoAAAANSUhEUgAAAFAAAABoCAMAAABR5odfAAAChVBMVEUAAABzuCgxiTEh";
const png = "iVBORw0KGgoAAAANSUhEUgAABgAAAAgACAIAAABR5odfAAAChVBMVEUAAABzuCgxiTEh";
const picture = (data = png) => ({ status: 200, headers: { "content-type": "image/png" }, data });
function readerFixture(images) {
  const calls = [];
  const http = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/all")) return { status: 200, data: Array.from({length: 10}, (_, i) =>
      '<img class="chapter_img" src="data:image/gif;base64,AAAA" data-src="' + issue(1) + '/88/' + (i+1) + '.jpg">').join('') };
    return images.shift() || picture();
  };
  let now = 1700000000000;
  class Clock extends Date { static now() { return now; } }
  const ctx = { cinder: { fetch: http, fetchBase64: http }, URL, Date: Clock };
  vm.runInNewContext(source, ctx);
  return { ext: ctx.__cinderExport, calls, advance: ms => { now += ms; } };
}
test("rejects the reported 80x104 site logo even under numeric JPG URLs with HTTP 200 or 206", async () => {
  for (const status of [200,206]) {
    const { ext, calls } = readerFixture([{ ...picture(placeholder), status }]);
    await assert.rejects(ext.getPages(issue(1)), /logo/i);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].options.headers.Referer, base + issue(1) + "/all");
  }
});
test("does not accept a redirected logo, missing first page or HTML challenge as a comic", async () => {
  for (const bad of [{ ...picture(), url: base + "/images/site/logo.png" }, {status:404}, {status:200,headers:{"content-type":"text/html"},data:"PGh0bWw+"}]) {
    const { ext, calls } = readerFixture([bad]);
    await assert.rejects(ext.getPages(issue(1)), /logo|missing|unavailable|image/i);
    assert.equal(calls.length, 2);
  }
});
test("returns ordinary URLs for downloads and older readers after just one image check", async () => {
  const { ext, calls } = readerFixture([picture()]);
  const pages = await ext.getPages(issue(1));
  assert.equal(calls.length, 2);
  assert.equal(pages.length, 10);
  assert.equal(pages[0].url, base + issue(1) + "/88/1.jpg");
  assert.equal(pages[0].headers.Range, undefined);
  assert.equal(pages[9].headers.Referer, base + issue(1) + "/all");
});
test("on-demand reads validate the actual requested page and never hand a placeholder to the reader", async () => {
  const { ext, calls } = readerFixture([picture(), picture(placeholder), picture()]);
  const chapter = await ext.openIndexedReaderChapter(issue(1));
  assert.equal(chapter.length, 10);
  assert.equal(calls.length, 1);
  assert.equal((await chapter.getPage(5)).url, "data:image/png;base64," + png);
  assert.equal(calls[1].url, base + issue(1) + "/88/6.jpg");
  await assert.rejects(chapter.getPage(6), /logo/i);
  assert.equal((await chapter.getPage(7)).url, "data:image/png;base64," + png);
  await assert.rejects(chapter.getPage(8, { aborted: true }), /cancel/i);
  assert.equal(calls.length, 4);
});
test("respects HTTP 429 Retry-After before fetching any more pages and permits retry after expiry", async () => {
  for (const value of ["19", new Date(1700000019000).toUTCString()]) {
    const { ext, calls, advance } = readerFixture([{status:429, headers:{"Retry-After":value}}]);
    const chapter = await ext.openIndexedReaderChapter(issue(1));
    await assert.rejects(chapter.getPage(1), /429.*19/);
    advance(18000);
    await assert.rejects(chapter.getPage(2), /429/);
    await assert.rejects(ext.getPages(issue(1)), /429/);
    assert.equal(calls.length, 2);
    advance(1000);
    assert.match((await chapter.getPage(1)).url, /^data:image\/png/);
    assert.equal(calls.length, 3);
  }
});
test("a rate-limited reader document is never retried or mistaken for a missing issue", async () => {
  const ctx = { cinder: { fetch: async () => ({ status: 429, headers: { "retry-after": "25" } }) }, URL };
  vm.runInNewContext(source, ctx);
  await assert.rejects(ctx.__cinderExport.getPages(issue(1)), /429.*25/);
});
test("ordinary PNG and WebP bytes are read by signature even under a .jpg path", async () => {
  const webp = "UklGRk4aDABXRUJQVlA4WAoAAAAIAAAAAQAAAQAAQUxQSAIAAAAA";
  const { ext, calls } = readerFixture([picture(webp), picture(png)]);
  const chapter = await ext.openIndexedReaderChapter(base + issue(1) + "/all");
  assert.equal(calls[0].url, base + issue(1) + "/all");
  assert.equal((await chapter.getPage(0)).url, "data:image/webp;base64," + webp);
  assert.equal((await chapter.getPage(1)).url, "data:image/png;base64," + png);
  assert.equal(calls.length, 3);
});
test("caps retained image URLs and keeps headers after handing long issues to native loading", async () => {
  const big = picture(png + "A".repeat(4 * 1024 * 1024));
  const { ext, calls } = readerFixture([big,big,big,big]);
  const chapter = await ext.openIndexedReaderChapter(issue(1));
  for (let i=0; i<3; i++) assert.ok((await chapter.getPage(i)).url.startsWith("data:image/png;"));
  for (let i=3; i<6; i++) {
    const page = await chapter.getPage(i);
    assert.equal(page.url, base + issue(1) + "/88/" + (i+1) + ".jpg");
    assert.equal(page.headers.Referer, base + issue(1) + "/all");
    assert.equal(page.headers.Range, undefined);
  }
  assert.equal(calls.length, 5);
});
test("older hosts without binary fetch reject the logo by PNG size and never request the rest", async () => {
  const { ext, calls } = load({ [issue(1) + "/all"]: '<img class="chapter_img" src="' + issue(1) + '/88/1.jpg">' });
  const ctx = {cinder:{ fetch: async (_, opts) => opts.method === "HEAD" ?
    {status:200,headers:{"Content-Length": "2462","Content-Type":"image/png"}} : {status:200,data:'<img class="chapter_img" src="' + issue(1) + '/88/1.jpg">'} }, URL};
  vm.runInNewContext(source,ctx);
  await assert.rejects(ctx.__cinderExport.getPages(issue(1)), /logo/);
  await assert.rejects(ext.getPages(issue(1)), /404/);
  assert.equal(calls.length, 2);
});
test("a 429 from a long series selector cannot trigger a pagination burst", async () => {
  let count = 0;
  const ctx = {cinder:{ fetch:async () => ++count === 1 ? {status:200,data:list(item(3), 3, 2)} :
    {status:429,headers:{}} }, URL};
  vm.runInNewContext(source,ctx);
  await assert.rejects(ctx.__cinderExport.getChapters(series),/429/);
  assert.equal(count,2);
});
