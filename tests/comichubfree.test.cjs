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
test("opens a selected issue with the original ID and skips site graphics and dead pages", async () => {
  const reader = issue(1) + "/all";
  const page = issue(1) + "/88/1.jpg";
  const { ext } = load({ [series]: list(item(1), 1),
    [reader]: '<img class="chapter_img" src="/images/site/logo.png"><img class="chapter_img lazyload" data-src="' +
      page + '"><img class="chapter_img" src="' + issue(1) + '/88/2.jpg">', [page]: 200 });
  const [chapter] = await ext.getChapters(series);
  const pages = await ext.getPages(chapter.id);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].url, base + page);
  assert.equal(pages[0].headers.Referer, base + reader);
});
