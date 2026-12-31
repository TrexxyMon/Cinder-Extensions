const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const script = readFileSync(path.join(__dirname, '..', 'batcave.js'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const html = (data, tail = '') => '<script>window.__DATA__ = ' + JSON.stringify(data) + ';' + tail + '</script>';
const trimScript = 'if(window.__DATA__.images&&window.__DATA__.pages<window.__DATA__.images.length)window.__DATA__.images.length=window.__DATA__.pages;';
function load(response, browser = true) {
  const requests = [];
  const fetch = async (url, options) => { requests.push({ url, options }); return { status: 200, data: response }; };
  const context = vm.createContext({ cinder: browser ? { fetchBrowser: fetch } : { fetch } });
  vm.runInContext(script, context);
  return { source: context.__cinderExport, requests, context };
}

const readerApi = 'https://batcave.biz/engine/ajax/controller.php?mod=api&action=reader/getChapterData';
const preview = html({ news_id: 100, chapter_id: 200, rk: 'fixture', pages: 3,
  images: ['/cover.jpg', '/grey-2.jpg', '/grey-3.jpg'] });
const full = { news_id: 100, chapter_id: 200, pages: 3,
  images: ['/cover.jpg', '/pages/second.jpg?x=abc%2Fdef&v=1', '/pages/third.webp', '/extra.jpg'] };
function capture(data, url = readerApi) {
  return { status: 200, data: JSON.stringify({ url, body: JSON.stringify({ success: true, data }) }) };
}

// Exercise the actual injected script across both browser navigations.
// The live reader keeps only a small window of <img src> elements mounted.
function liveReader({ count = 47, change = true, wrongChapter = false, redirect = false, broken = false, userAgent = 'iPhone' } = {}) {
  const { source, requests, context } = load(preview);
  const real = Array.from({ length: count }, (_, i) => 'https://img.batcave.biz/' + i + '.webp?x=1&y=2');
  const initial = { news_id: 17279, chapter_id: 116347, pages: count, images: [
    real[0], ...real.slice(1).map((_, i) => 'https://img.batcave.biz/grey-' + i), 'extra',
  ] };
  let now = 0;
  context.cinder.fetchBrowserCaptured = async () => assert.fail('a browser capture would time out');
  context.cinder.executeBrowserScript = async ({ source: page, inject, storage }) => {
    assert.equal(page.baseUrl, source.BASE_URL + '/');
    assert.ok(page.loadImages && page.loadCSS);
    assert.deepEqual(plain(storage), { cookies: [] });
    let target;
    vm.runInNewContext(inject, {
      document: { getElementById: id => page.html.includes('id="' + id + '"') },
      location: { replace: url => { target = url; } },
    });
    requests.push(target);
    const pageData = { ...initial, images: initial.images.slice(0, count), broken };
    if (wrongChapter) pageData.chapter_id++;
    const result = await vm.runInNewContext(inject, {
      URL, navigator: { userAgent }, location: new URL(redirect ? target.replace('batcave.biz', 'other.example') : target),
      window: { __DATA__: pageData },
      document: {
        getElementById: () => null,
        scripts: [{ textContent: 'window.__DATA__ = ' + JSON.stringify(initial) + ';' + trimScript }],
        querySelector(selector) {
          const n = Number(/data-page="(\d+)"/.exec(selector)[1]);
          return n > 3 ? null : { getAttribute: key => key === 'src' ? pageData.images[n - 1] : null };
        },
      },
      Date: { now: () => now },
      setTimeout(fn, ms) {
        now += ms;
        if (change && now >= 400) pageData.images = real;
        fn();
      },
    });
    return { result };
  };
  return { source, requests, real, context };
}

test('opens the full live Hitman reader even if no chapter request is captured and only three images have src', async () => {
  const { source, requests, real } = liveReader();
  const id = '/reader/17279/116347?x=1&y=2';
  const [a, b] = await Promise.all([source.getPages(id), source.getPages(id)]);
  assert.deepEqual(plain(a.map(p => p.url)), real);
  assert.equal(a, b);
  assert.deepEqual(requests, [source.BASE_URL + id]);
  assert.ok(a.every(p => p.headers.Referer === source.BASE_URL + id));
});

test('accepts a single-page live issue without waiting for a second image', async () => {
  const { source, real } = liveReader({ count: 1 });
  const pages = await source.getPages('/reader/17279/116347');
  assert.deepEqual(plain(pages.map(p => p.url)), real);
});

const androidChapter = '/reader/17279/116347';
function androidReader({ userAgent = 'Mozilla/5.0 (Linux; Android 14)', status = 403, count = 5, failure } = {}) {
  const fixture = liveReader({ count, userAgent });
  const { context, source, real } = fixture;
  const browser = context.cinder.executeBrowserScript;
  const probes = [], reads = [];
  context.cinder.fetchBase64 = async (url, options) => {
    probes.push({ url, options });
    if (status === 0) throw Error('offline');
    return { status };
  };
  const inline = real.map((_, i) => 'data:image/webp;base64,' + Buffer.from('test-page-' + i).toString('base64'));
  context.cinder.executeBrowserScript = async task => {
    if (task.source.loadImages) return browser(task);
    assert.equal(task.source.baseUrl, source.BASE_URL + androidChapter);
    assert.deepEqual(plain(task.storage), { cookies: [] });
    if (failure === 'timeout') throw Error('timeout');
    const result = await vm.runInNewContext(task.inject, {
      location: new URL(task.source.baseUrl), AbortController, setTimeout, clearTimeout,
      fetch: async (url, options) => {
        const i = real.indexOf(url);
        assert.notEqual(i, -1);
        assert.equal(options.redirect, 'error');
        assert.equal(options.headers, undefined);
        reads.push(i);
        if (i === 0 && failure === 'network') throw Error('offline');
        return {
          ok: i !== 0 || failure !== 'denied',
          headers: { get: () => null },
          blob: async () => ({
            type: i === 0 && failure === 'html' ? 'text/html' : 'image/webp',
            size: i === 0 && failure === 'large' ? 10_000_000 : 32,
            index: i,
          }),
        };
      },
      FileReader: class {
        readAsDataURL(blob) {
          this.result = inline[blob.index];
          setTimeout(() => this.onload(), blob.index % 2 ? 0 : 5);
        }
      },
    });
    return { result: failure === 'short' ? [] : result };
  };
  return { ...fixture, reads, probes, inline };
}

test('Android image 403 streams browser images in order and keeps only URLs in the chapter cache', async () => {
  const { source, real, probes, reads, inline } = androidReader();
  const [a, b] = await Promise.all([source.getPages(androidChapter), source.getPages(androidChapter)]);
  assert.equal(probes.length, 1);
  assert.equal(probes[0].url, real[0]);
  assert.equal(probes[0].options.headers.Referer, source.BASE_URL + androidChapter);
  assert.deepEqual(reads, []);
  assert.notEqual(a, b);
  const batches = [];
  for await (const chunk of a) batches.push(plain(chunk));
  assert.deepEqual(batches.map(chunk => chunk.length), [2, 2, 1]);
  assert.deepEqual(batches.flat(), inline.map(url => ({ url, headers: {} })));
  assert.deepEqual(reads, [0, 1, 2, 3, 4]);
  assert.deepEqual(plain(source._recentReader.pages.map(p => p.url)), real);
  assert.equal((await b.next()).value[0].url, inline[0]);
  await b.return();
  assert.equal((await b.next()).done, true);
  assert.deepEqual(reads, [0, 1, 2, 3, 4, 0, 1]);
});

test('cancelling while a browser batch is loading discards it and schedules no more reads', async () => {
  const { source, reads } = androidReader();
  const stream = await source.getPages(androidChapter);
  const pending = stream.next();
  await stream.return();
  assert.equal((await pending).done, true);
  assert.equal((await stream.next()).done, true);
  assert.deepEqual(reads, [0, 1]);
});

test('browser errors, missing pages and non-images retain the original per-page retry slot', async () => {
  for (const failure of ['denied', 'network', 'large', 'html', 'timeout', 'short']) {
    const { source, real, inline } = androidReader({ failure, count: 3 });
    const pages = [];
    for await (const chunk of await source.getPages(androidChapter)) pages.push(...chunk);
    assert.equal(pages.length, 3);
    assert.equal(pages[0].url, real[0]);
    assert.equal(pages[0].headers.Referer, source.BASE_URL + androidChapter);
    if (failure !== 'timeout' && failure !== 'short') assert.equal(pages[2].url, inline[2]);
  }
});

test('native image lists are unchanged on iOS, working Android, older hosts and inconclusive probes', async () => {
  for (const options of [{ userAgent: 'iPhone' }, { status: 200 }, { status: 429 }, { status: 0 }, { legacy: true }]) {
    const { source, real, probes, reads, context } = androidReader(options);
    if (options.legacy) delete context.cinder.fetchBase64;
    const pages = await source.getPages(androidChapter);
    assert.equal(probes.length, options.userAgent || options.legacy ? 0 : 1);
    assert.deepEqual(plain(pages.map(p => p.url)), real);
    assert.deepEqual(reads, []);
  }
});

test('rejects static previews, mismatched chapters and redirects without caching a failed read', async () => {
  for (const option of [{ change: false }, { wrongChapter: true }, { redirect: true }, { broken: true }]) {
    const { source, requests } = liveReader(option);
    for (let i = 0; i < 2; i++) {
      await assert.rejects(source.getPages('/reader/17279/116347'), /Verify Website|unavailable/);
    }
    assert.equal(requests.length, 2);
  }
});

test('limits live navigation and returned images to the requested source', async () => {
  const { source, context } = load(preview);
  let calls = 0;
  context.cinder.executeBrowserScript = async () => {
    calls++;
    return { result: { news_id: 100, chapter_id: 200, pages: 1, images: ['https://other.example/1.jpg'] } };
  };
  await assert.rejects(source.getPages('/other/100/200'), /Invalid BatCave/);
  assert.equal(calls, 0);
  await assert.rejects(source.getPages('/reader/100/200'), /Verify Website/);
  assert.equal(calls, 1);
});

test('uses the completed reader list for every page and shares a concurrent chapter open', async () => {
  const { source, requests, context } = load(preview);
  const calls = [];
  const chapter = '/reader/100/200?key=preserved';
  context.cinder.fetchBrowserCaptured = async (url, options) => {
    calls.push({ url, options });
    return capture(full);
  };
  const [pages, again] = await Promise.all([source.getPages(chapter), source.getPages(chapter)]);
  assert.equal(source.pageCachePolicy, 'none');
  assert.equal(requests.length, 0, 'never read the preview list first');
  assert.deepEqual(plain(pages.map(page => page.url)), full.images.slice(0, 3).map(path => source.BASE_URL + path));
  assert.deepEqual(plain(again), plain(pages));
  assert.ok(pages.every(page => page.headers.Referer === source.BASE_URL + chapter));
  await source.getPages(chapter);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, source.BASE_URL + chapter);
  assert.equal(calls[0].options.headers['X-Cinder-Capture-Url-Includes'], 'getChapterData');
  assert.equal(calls[0].options.headers['User-Agent'], undefined);
  assert.equal(calls[0].options.headers['X-Cinder-Min-Wait-Ms'], undefined);
  assert.equal(calls[0].options.headers['X-Cinder-Visible-Layout'], '1');
});

test('accepts encoded same-site reader actions and refreshes short-lived image URLs', async () => {
  const { source, context } = load(preview);
  let now = 100, call = 0;
  context.Date = { now: () => now };
  context.cinder.fetchBrowserCaptured = async () => capture({ pages: '1', images: [{ src: '/file?v=' + ++call }] },
    '/engine/ajax/controller.php?action=reader%2FgetChapterData&mod=api');
  const open = async key => (await source.getPages('/reader/100/200?k=' + key))[0].url;
  assert.equal(await open('a'), source.BASE_URL + '/file?v=1');
  assert.equal(await open('b'), source.BASE_URL + '/file?v=2');
  now += 31000;
  assert.equal(await open('b'), source.BASE_URL + '/file?v=3');
});

test('rejects incomplete or failed captures without falling back to the grey inline pages or caching failures', async () => {
  const { source, context, requests } = load(preview);
  const failed = [
    { status: 0, data: '' }, { status: 200, data: preview }, { status: 200, data: 'malformed' },
    { status: 200, data: JSON.stringify({ url: readerApi, body: '{"success":false,"error":"Invalid parameters"}' }) },
    capture(full, readerApi.replace('batcave.biz', 'other.example')),
    capture(full, readerApi.replace('reader/getChapterData', 'other/getChapterData')),
    capture({ ...full, chapter_id: 201 }), capture({ ...full, news_id: 99 }),
    capture({ ...full, pages: 5 }), capture({ ...full, images: ['/ok.jpg', '', '/3.jpg'] }),
    capture({ ...full, images: ['/1.jpg', '/duplicate.jpg', '/duplicate.jpg'] }),
  ];
  for (const result of failed) {
    context.cinder.fetchBrowserCaptured = async () => result;
    await assert.rejects(source.getPages('/reader/100/200'), /Verify Website|incomplete chapter/);
  }
  context.cinder.fetchBrowserCaptured = async () => capture(full);
  assert.equal((await source.getPages('/reader/100/200')).length, 3);
  assert.equal(requests.length, 0);
});

test('an older host must not turn an unready reader into a grey offline chapter', async () => {
  const { source, requests } = load(preview, false);
  await assert.rejects(source.getPages('/reader/100/200'), /Update Cinder/);
  assert.equal(source._getCachedHtml(requests[0].url), '');
});

function detailsHtml(image, link = '') {
  return '<header class="page__header"><h1>Cover fixture</h1></header><div class="page__poster img-wide">' +
    (link ? '<a href="' + link + '">' + image + '</a>' : image) + '</div>';
}

for (const parser of ['fallback', 'DOM']) {
  test(`published HD cover replaces a search thumbnail through Cinder's existing contract (${parser})`, async () => {
    const hd = 'https://batcave.biz/uploads/posts/hd/9254.webp';
    const image = '<img src="' + hd + '" width="300" height="450">';
    const { source, requests, context } = load(detailsHtml(image, hd));
    if (parser === 'DOM') {
      const node = attrs => ({ attr: name => attrs[name] || '' });
      context.cinder.parseHTML = () => ({ querySelector: selector => ({
        '.page__header h1': { text: () => 'Cover fixture' },
        '.page__poster img': node({ src: hd, width: '300', height: '450' }),
        '.page__poster a[href]': node({ href: hd }),
      })[selector] || null, querySelectorAll: () => [] });
    }
    const result = await source.getMangaDetails('/9254-batman-year-one.html');
    assert.equal(result.cover, hd);
    assert.equal(result.coverHighResolution, hd, 'detail cover must be explicitly eligible to replace the thumbnail');
    assert.equal(result.coverHeaders.Referer, 'https://batcave.biz/9254-batman-year-one.html');
    assert.equal(result.id, '/9254-batman-year-one.html');
    assert.equal(requests.length, 1, 'no image probing or extra detail requests');
    await source.getMangaDetails(result.id);
    assert.equal(requests.length, 1, 'preserve the detail HTML cache');
  });
}

test('uses an explicitly linked full image without rewriting or dropping its query', () => {
  const { source } = load('');
  assert.equal(source._detailCover('<img src="/uploads/mini/142x212/hash.webp">',
    '<a href="//cdn.example.test/original.webp?signature=abc%2Fdef&amp;version=2">'),
  'https://cdn.example.test/original.webp?signature=abc%2Fdef&version=2');
});

test('keeps legacy poster and lazy image URLs usable without an original link', async () => {
  for (const image of ['<img src="/uploads/posts/poster/old.jpg">',
    '<img src="data:image/gif;base64,placeholder" data-src="/uploads/posts/poster/old.jpg">']) {
    const { source } = load(detailsHtml(image));
    const result = await source.getMangaDetails('/1-fixture.html');
    assert.equal(result.cover, 'https://batcave.biz/uploads/posts/poster/old.jpg');
    assert.equal(result.coverHighResolution, result.cover);
  }
});

test('uses the largest declared responsive cover without confusing src and data-srcset', () => {
  const { source } = load('');
  assert.equal(source._detailCover('<img data-srcset="/small.webp 300w, /large.webp?crop=0,0,1200,1800 1200w" src="/base.webp" width="300">'),
    'https://batcave.biz/large.webp?crop=0,0,1200,1800');
  assert.equal(source._detailCover('<img srcset="/base.webp 1x, /retina.webp 2x, /best.webp 3x" src="/base.webp">'), 'https://batcave.biz/best.webp');
  assert.equal(source._detailCover('<img src="/original.webp" width="1200" srcset="/small.webp 300w">'), 'https://batcave.biz/original.webp');
  assert.equal(source._detailCover('<img data-srcset="/retina.webp 2x">'), 'https://batcave.biz/retina.webp');
  assert.equal(source._detailCover('<img srcset="/only.webp 1x">'), 'https://batcave.biz/only.webp');
  assert.equal(source._detailCover('<img width="300" srcset="/only.webp 300w">'), 'https://batcave.biz/only.webp');
});

test('invalid artwork candidates and HTML links fall back instead of breaking the cover', () => {
  const { source } = load('');
  for (const href of ['/reader/1/2', '/redirect?file=cover.jpg', 'javascript:alert(1)', 'ftp://example.test/cover.jpg']) {
    assert.equal(source._detailCover('<img src="/old.jpg" srcset="data:image/png;base64,xx 2x, javascript:bad 3x, /bad.jpg nope">', '<a href="' + href + '">'),
      'https://batcave.biz/old.jpg');
  }
  assert.equal(source._detailCover('<img src="data:image/gif;base64,x">'), '');
});

test('missing cover metadata stays absent and search thumbnails are never guessed or probed', async () => {
  const { source, requests } = load(detailsHtml(''));
  const result = await source.getMangaDetails('/1-fixture.html');
  assert.equal(result.cover, ''); assert.equal(result.coverHighResolution, undefined);
  const cards = source._parseCards('<a class="poster" href="/9254-batman-year-one.html"><img src="/uploads/mini/142x212/opaque.webp"><h3 class="poster__title">Batman: Year One</h3></a>');
  assert.equal(cards[0].cover, 'https://batcave.biz/uploads/mini/142x212/opaque.webp');
  assert.equal(cards[0].coverHighResolution, undefined);
  assert.equal(requests.length, 1);
});

test('parses both legacy and current reader data without evaluating trailing JavaScript', () => {
  const { source, context } = load('');
  const data = { images: ['https://images.example.test/1.jpg'], pages: 1, nested: { text: '} \\" quoted { ; </not-script>' } };
  assert.deepEqual(plain(source._extractData(html(data))), data);
  assert.deepEqual(plain(source._extractData(html(data, trimScript + 'throw new Error("Do not execute");'))), data);
  assert.deepEqual(plain(source._extractData(html(data, 'window.executed = true;'))), data);
  assert.equal(context.executed, undefined);
});

for (const browser of [true, false]) {
  test(`current reader returns only declared pages, with stable URLs/headers/order (browser=${browser})`, async () => {
    const signed = 'https://img.batcave.biz/img/1.jpg?s=abc%2Fdef&expires=123';
    const { source, requests } = load(html({ images: [signed, '/img/2.webp', '/img/extra.jpg'], pages: 2 }, trimScript), browser);
    const pages = await source.getPages('/reader/100/200');
    assert.deepEqual(plain(pages.map(page => page.url)), [signed, 'https://batcave.biz/img/2.webp']);
    assert.ok(pages.every(page => page.headers.Referer === 'https://batcave.biz/reader/100/200'));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://batcave.biz/reader/100/200');
    assert.deepEqual(plain(await source.getPages('/reader/100/200')), plain(pages));
    assert.equal(requests.length, 1, 'keep the existing bounded HTML cache');
  });
}

test('retains old page objects, external hosts and duplicate filtering when no count is supplied', async () => {
  const { source } = load(html({ images: [
    '/page/1.jpg', { url: '//cdn.example.test/2.png' }, { src: '/page/3.avif' },
    { link: '/page/4.webp' }, '/page/1.jpg', null, '', 'data:image/png;base64,abc',
  ] }));
  assert.deepEqual(plain((await source.getPages('/reader/100/200')).map(page => page.url)), [
    'https://batcave.biz/page/1.jpg', 'https://cdn.example.test/2.png',
    'https://batcave.biz/page/3.avif', 'https://batcave.biz/page/4.webp',
  ]);
});

test('preserves existing series/chapter IDs, ordering, dates and legacy detail alias', async () => {
  const { source } = load(html({ news_id: 100, xhash: '?key=preserved', chapters: [
    { id: 201, title: 'Issue #2', posi: 2, date: '23.09.2026' },
    { id: 200, title: 'Issue #1', posi: 1, date: '22.09.2026' },
  ] }, 'window.unrelated = {};'));
  assert.equal(source.id, 'batcave');
  assert.equal(source.getBookDetails, source.getMangaDetails);
  assert.deepEqual(plain((await source.getChapters('/100-fixture.html')).map(ch => [ch.id, ch.dateUploaded])), [
    ['/reader/100/200?key=preserved', '2026-09-22'], ['/reader/100/201?key=preserved', '2026-09-23'],
  ]);
});

test('fails clearly for missing, malformed, truncated and unavailable data', async () => {
  const { source } = load('');
  assert.equal(source._extractData('<script>window.other = {};</script>'), null);
  for (const bad of ['{"images":[', '{bad:true}', '{"images":["unterminated}']) {
    assert.throws(() => source._extractData('<script>window.__DATA__ = ' + bad + '</script>'), /invalid embedded data/i);
  }
  await assert.rejects(load(html({ images: [], broken: true })).source.getPages('/reader/100/200'), /unavailable/);
  await assert.rejects(load(html({ images: ['/not-a-page.jpg'], pages: 0 }, trimScript)).source.getPages('/reader/100/200'), /no pages/);
});

test('ignores invalid page limits rather than hiding valid legacy pages', async () => {
  for (const pages of [null, -1, 1.5, 'unknown', true, 20]) {
    const { source } = load(html({ images: ['/1.jpg', '/2.jpg'], pages }));
    assert.equal((await source.getPages('/reader/100/200')).length, 2);
  }
});

test('manifest advertises the same update as the script without changing compatibility', () => {
  const { source } = load('');
  const repo = JSON.parse(readFileSync(path.join(__dirname, '..', 'repo.json'), 'utf8'));
  const item = repo.extensions.find(item => item.id === source.id);
  assert.equal(source.version, '0.2.7-cinder');
  assert.equal(item.version, source.version);
  assert.equal(item.minCinderVersion, '2.0.0');
});


test('search surfaces protection without an unreachable second browser wait', async () => {
  const { source, requests } = load('<title>Just a moment...</title>');
  await assert.rejects(source.search('fixture'), /settings > Verify Website/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.headers['X-Cinder-Max-Wait-Ms'], '9000');
  assert.equal(requests[0].options.headers['X-Cinder-Suppress-Interactive'], '1');
  assert.equal(requests[0].options.headers['X-Cinder-Visible-Layout'], '1');
  const settings = source.getSettings();
  assert.equal(settings[0].type, 'webview');
  assert.equal(settings[0].url, 'https://batcave.biz/search/batman');
});
test('verified search preserves its query, paging and parsed results', async () => {
  const { source, requests } = load('<div id="dle-content">fixture</div>');
  source._parseCards = value => value.includes('fixture') ? [{ id: '/1-test.html', title: 'Fixture' }] : [];
  assert.deepEqual(plain(await source.search('one & two', 1)), [{ id: '/1-test.html', title: 'Fixture' }]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://batcave.biz/search/one%20%26%20two/page/2/');
});
test('chapter/page automatic recovery remains available', async () => {
  const { source, context } = load(''); let calls = 0;
  context.cinder.fetchBrowser = async () => ({ status: 200, data: ++calls === 1 ? '<title>Just a moment...</title>' : html({ images: ['/1.jpg'], pages: 1 }) });
  assert.equal((await source.getPages('/reader/100/200')).length, 1);
  assert.equal(calls, 2);
});

test('browser requests preserve the platform identity used during verification', () => {
  const { source } = load('');
  assert.equal(source._browserHeaders()['User-Agent'], undefined);
  assert.ok(source._headers()['User-Agent']);
  assert.ok(source._imageHeaders('https://img.batcave.biz/1.jpg')['User-Agent']);
});
test('plain-request fallback receives only the remaining search budget', async () => {
  const { source, context } = load(''); let now = 0, timeout;
  context.Date = { now: () => now };
  context.cinder.fetchBrowser = async () => { now = 10000; return { status: 0, data: '' }; };
  context.cinder.fetch = async (_url, options) => { timeout = options.timeout; return { status: 200, data: '<div id="dle-content"></div>' }; };
  await source.search('fixture'); assert.equal(timeout, 4000);
});
test('an expired search cannot start a late fallback and native-only failure is not requested twice', async () => {
  const { source, context } = load(''); let now = 0, calls = 0;
  context.Date = { now: () => now };
  context.cinder.fetchBrowser = async () => { now = 15000; return { status: 0, data: '' }; };
  context.cinder.fetch = async () => { calls++; return { status: 500, data: '' }; };
  await assert.rejects(source.search('fixture'), /timed out/); assert.equal(calls, 0);
  delete context.cinder.fetchBrowser; now = 0;
  await assert.rejects(source.search('fixture'), /request failed/); assert.equal(calls, 1);
});
