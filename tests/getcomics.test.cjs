const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { parser } = require('./cinder-native-parser.cjs');

const root = path.resolve(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'getcomics.js'), 'utf8');

const base = 'https://getcomics.org';
const id = '/dc/sample-3-2026/';
const direct = base + '/dls/a+bc/d==:eFG==';
const mirror = base + '/dls/other+token:next==';
const file = 'https://fs3.comicfiles.ru/week/Issue%20Three.cbz';
const pixel = 'https://pixeldrain.com/api/file/ABCd1234?download';
const button = (label, href) => '<div class="aio-button-center"><a class="aio-red" href="' +
  href + '" title="' + label + '"><i></i>' + label + '</a></div>';
const both = button('DOWNLOAD NOW', direct) + button('PIXELDRAIN', mirror);
function post(links = both, canonical = base + id, title = 'Sample: Night #3') {
  return '<link rel="canonical" href="' + canonical + '"><meta property="og:image" content="' +
    base + '/share/uploads/cover.jpg"><h1 class="post-title">' + title + '</h1>' +
    '<article class="post-body"><section class="post-contents"><h2>The Story</h2><p><strong>' +
    title + ' : </strong>A very late visit.</p><h2>Download</h2><p>Language : English | Size : 21 MB</p>' +
    links + '</section></article><aside>' + button('DOWNLOAD NOW', direct) + '</aside>';
}
function card(url = base + id, title = 'Sample &amp; Night #3') {
  return '<article class="post type-post"><div class="post-header-image"><img src="placeholder" ' +
    'data-lazy-src="https://i0.wp.com/getcomics.org/share/uploads/test.jpg?x=1&amp;y=2"></div>' +
    '<div class="post-info"><h1 class="post-title"><a href="' + url + '">' + title + '</a></h1>' +
    '<p class="post-excerpt"><p>Year : 2026 | <strong>Size :</strong>&nbsp;21.5 MB</p>New story...</p>' +
    '<ul class="post-meta"><li>7</li><li><time datetime="2026-11-05">Yesterday</time></li></ul></div></article>';
}
const head = (url, headers = {}) => ({ status: 200, url, headers, data: '' });
const cbz = head(file, { 'content-type': 'application/octet-stream', 'content-length': '21900000' });
const pixelHeaders = head(pixel, { 'Content-Disposition': 'attachment; filename="Sample.cbz"' });
function load(page, responses = {}, extra = {}) {
  const calls = [];
  const cinder = {
    parseHTML: parser.parseHTML,
    fetch: async (url, opts) => {
      calls.push({ url, ...opts });
      if (opts.method === 'HEAD') {
        assert.ok(Object.hasOwn(responses, url), 'Unexpected host request ' + url);
        return typeof responses[url] === 'function' ? responses[url]() : responses[url];
      }
      assert.equal(opts.method, undefined);
      return typeof page === 'string' ? { url, status: 200, data: page } : page;
    },
    ...extra
  };
  const scope = { cinder };
  vm.runInNewContext(script, scope);
  return { s: scope.__cinderExport, calls };
}

test('the public catalog pins the matching source and preserves the testing ID and preference', () => {
  const { s } = load('');
  assert.equal(s.id, 'getcomics');
  assert.equal(s.getSettings()[0].id, 'preferPixeldrain');
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'repo.json'), 'utf8'));
  const matches = catalog.extensions.filter(entry => entry.id === s.id);
  assert.equal(matches.length, 1);
  for (const key of ['name', 'description', 'version', 'language', 'contentType', 'contentTypes',
    'contentSubtypes', 'debridSupport', 'browser', 'capabilities']) {
    assert.deepEqual(matches[0][key], JSON.parse(JSON.stringify(s[key])));
  }
  assert.match(matches[0].scriptUrl, /^https:\/\/raw\.githubusercontent\.com\/TrexxyMon\/Cinder-Extensions\/[a-f0-9]{40}\/getcomics\.js$/);
});

test('routes single releases to Cinder downloads and parses real WordPress-style nested paragraphs', async () => {
  const { s, calls } = load(card() + card(id) + card('/news/post/') + card('/dc/weekly/', 'Weekly Pack') +
    card('/dc/bundle/', 'Story #2 &#8211; 6') + card('/dc/volumes/', 'Volumes 1-7') +
    card('https://getcomics.org.evil.invalid/dc/fake/') + card('/dc/../') + card('/dc/%2e%2e/'));
  assert.equal(s.capabilities.manga, false);
  assert.ok(s.capabilities.searchDownloads && s.capabilities.resolveOnDownload);
  const signal = new AbortController().signal;
  const items = await s.search(' Night & Day #3 ', 0, null, { signal });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal, signal);
  assert.equal(calls[0].url, base + '/?s=Night%20%26%20Day%20%233');
  assert.equal(items.length, 1);
  assert.equal(items[0].id, id);
  assert.equal(items[0].title, 'Sample & Night #3');
  assert.equal(items[0].date, '2026-11-05');
  assert.equal(items[0].size, '21.5 MB');
  assert.equal(items[0].description, 'New story...');
  assert.equal(items[0].contentType, 'comic');
  assert.equal(items[0].cover, 'https://i0.wp.com/getcomics.org/share/uploads/test.jpg?x=1&y=2');
});

test('uses stable search and shelf pagination without fetching unrelated pages', async () => {
  const { s, calls } = load(card());
  await s.search('test', 2);
  for (const section of await s.getDiscoverSections()) await s.getDiscoverItems(section.id, 2);
  assert.equal((await s.search(' ')).length, 0);
  assert.equal((await s.getDiscoverItems('../../invalid')).length, 0);
  assert.equal(await s.testConnection(), true);
  assert.deepEqual(calls.map(c => c.url.slice(base.length)), ['/page/2/?s=test', '/page/2/', '/cat/dc/page/2/',
    '/cat/marvel/page/2/', '/cat/other-comics/page/2/', '/']);
});

test('distinguishes empty listings, unavailable pages, challenges and unexpected HTML', async () => {
  assert.equal((await load('<body class="search-no-results"></body>').s.search('missing')).length, 0);
  assert.equal((await load({ status: 404 }).s.search('missing', 99)).length, 0);
  await assert.rejects(load({ status: 404 }).s.resolve({ id }), /404/);
  await assert.rejects(load({ status: 429 }).s.search('test'), { status: 429, message: /rate limiting/ });
  await assert.rejects(load('<html>Login</html>').s.search('test'), /did not return/);
  let checks = 0;
  const { s } = load({ status: 403, data: '<title>Just a moment...</title>' }, {}, {
    features: { websiteVerification: true },
    verifyWebsite: async () => { checks++; return { status: 403, data: '<title>Just a moment...</title>' }; }
  });
  await assert.rejects(s.search('test'), /blocked/);
  assert.equal(checks, 0);
  await assert.rejects(s.search('test', 1, null, { allowWebsiteVerification: true }), /blocked/);
  assert.equal(checks, 1);
});

test('loading details fetches no file or mirror and extracts the story and cover', async () => {
  const { s, calls } = load(post());
  const detail = await s.getBookDetails(base + id + '#comments');
  assert.equal(detail.title, 'Sample: Night #3');
  assert.equal(detail.description, 'A very late visit.');
  assert.equal(detail.language, 'English');
  assert.equal(detail.cover, base + '/share/uploads/cover.jpg');
  assert.deepEqual(calls.map(c => c.url), [base + id]);
});

test('prefers a confirmed direct file and never fetches its contents in JavaScript', async () => {
  const { s, calls } = load(post(), { [direct]: cbz });
  const signal = new AbortController().signal;
  const result = await s.resolve({ id, title: 'Stale title', url: 'https://untrusted.invalid/' }, { signal });
  assert.equal(result.url, file);
  assert.equal(result.fileName, 'Sample Night #3.cbz');
  assert.equal(result.fileSize, 21900000);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.signal === signal));
  assert.equal(calls[1].method, 'HEAD');
});

test('resolves a Pixeldrain mirror if direct is unavailable, with a manual preference for retries', async () => {
  for (const prefer of [false, true]) {
    const { s, calls } = load(post(), {
      [direct]: { status: 404 }, [mirror]: head('https://pixeldrain.com/u/ABCd1234'), [pixel]: pixelHeaders
    }, { store: { get: async () => String(prefer) } });
    const result = await s.resolve({ id });
    assert.equal(result.url, pixel);
    assert.equal(result.fileName, 'Sample Night #3.cbz');
    assert.equal(calls.some(c => c.url === direct), !prefer);
    assert.ok(calls.slice(1).every(c => c.method === 'HEAD'));
  }
});

test('handles a plain Pixeldrain link and preserves CBR and PDF extensions', async () => {
  for (const ext of ['cbr', 'pdf']) {
    const { s } = load(post(button('PIXELDRAIN', 'https://pixeldrain.com/u/ABCd1234')), {
      [pixel]: head(pixel, { 'content-disposition': 'attachment; filename="Test.' + ext + '"' })
    });
    assert.ok((await s.resolve({ id })).fileName.endsWith('.' + ext));
  }
});

test('rejects Pixeldrain folders, false filenames, a redirected file page and empty responses', async () => {
  for (const response of [head(pixel, { 'content-disposition': 'attachment; filename="Title.cbz extra.zip"' }),
    head(pixel, { 'content-disposition': 'attachment; filename="Title.cbz fake.exe"' }),
    head(pixel, { 'content-disposition': 'attachment; filename="Title.cbz"', 'content-length': '0' }),
    head('https://other.invalid/login', pixelHeaders.headers)]) {
    const { s } = load(post(button('PIXELDRAIN', mirror)), {
      [mirror]: head('https://pixeldrain.com/u/ABCd1234'), [pixel]: response
    });
    await assert.rejects(s.resolve({ id }), /comic file|ZIP|redirected/);
  }
  for (const bad of ['https://pixeldrain.com/l/ABCd1234', 'https://pixeldrain.com.evil.invalid/u/ABCd1234']) {
    const { s, calls } = load(post(button('PIXELDRAIN', mirror)), { [mirror]: head(bad) });
    await assert.rejects(s.resolve({ id }), /individual file/);
    assert.equal(calls.length, 2);
  }
});

test('a stale or unavailable preference cannot prevent a valid download', async () => {
  const { s } = load(post(), { [direct]: cbz }, { store: { get: async () => { throw new Error('unavailable'); } } });
  assert.equal((await s.resolve({ id })).url, file);
});

test('never guesses which issue to import in split, multi-release or redirected posts', async () => {
  for (const html of [post(both, base + '/marvel/another/'), post(both, base + id, 'Test #1 - 7'),
    post(both + button('DOWNLOAD NOW', direct + 'abc')), post(both + '<ul><li><a href="' + mirror + '">Part 2</a></li></ul>'),
    post(both + '<p>Title two<br>Language : English | Size : 10 MB</p>'),
    post(button('READ ONLINE', direct)), post(button('DOWNLOAD NOW', 'https://getcomics.org.evil.invalid/dls/fake'))]) {
    const { s, calls } = load(html);
    await assert.rejects(s.resolve({ id }), /multiple|requested release|no supported/);
    assert.equal(calls.length, 1);
  }
});

test('rejects wrong hosts, HTML, unsupported files and off-site IDs', async () => {
  for (const response of [head(file.replace('.ru/', '.ru.evil.invalid/')), head(file.replace('.cbz', '.zip')),
    head(file.replace('.cbz', '.exe')), head(file, { 'content-type': 'text/html' })]) {
    const { s } = load(post(button('DOWNLOAD NOW', direct)), { [direct]: response });
    await assert.rejects(s.resolve({ id }), /comic file|ZIP/);
  }
  const { s, calls } = load(post());
  await assert.rejects(s.resolve({ id: 'https://evil.invalid/dc/fake/' }), /Select/);
  assert.equal(calls.length, 0);
});

test('cancellation while probing the direct host stops mirror requests', async () => {
  const controller = new AbortController();
  const { s, calls } = load(post(), { [direct]: () => { controller.abort(); return cbz; } });
  await assert.rejects(s.resolve({ id }, { signal: controller.signal }), /cancelled/);
  await assert.rejects(s.search('no request', 1, null, { signal: controller.signal }), /cancelled/);
  assert.equal(calls.length, 2);
});
