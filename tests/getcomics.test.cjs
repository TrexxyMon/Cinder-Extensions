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

test('keeps single releases downloadable and labels issue and volume ranges in search', async () => {
  const { s, calls } = load(card() + card(id) + card('/news/post/') + card('/dc/weekly/', 'Weekly Pack') +
    card('/dc/bundle/', 'Story #2 &#8211; 6') + card('/dc/volumes/', 'Volumes 1-7') +
    card('https://getcomics.org.evil.invalid/dc/fake/') + card('/dc/../') + card('/dc/%2e%2e/'));
  assert.equal(s.capabilities.manga, true);
  assert.ok(s.capabilities.searchDownloads && s.capabilities.resolveOnDownload);
  const signal = new AbortController().signal;
  const items = await s.search(' Night & Day #3 ', 0, null, { signal });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal, signal);
  assert.equal(calls[0].url, base + '/?s=Night%20%26%20Day%20%233');
  assert.deepEqual(Array.from(items, item => item.id), [id, '/dc/bundle/', '/dc/volumes/']);
  assert.equal(items[0].extra, undefined);
  assert.equal(items[0].format, undefined);
  for (const item of items.slice(1)) {
    assert.equal(item.extra.subtitle, 'Collection · View issues');
    assert.match(item.description, /Available issues only/);
  }
  assert.equal(items[0].id, id);
  assert.equal(items[0].title, 'Sample & Night #3');
  assert.equal(items[0].date, '2026-11-05');
  assert.equal(items[0].size, '21.5 MB');
  assert.equal(items[0].description, 'New story...');
  assert.equal(items[0].contentType, 'comic');
  assert.equal(items[0].cover, 'https://i0.wp.com/getcomics.org/share/uploads/test.jpg?x=1&y=2');
});

test('Action Comics 1938 keeps its only result, with no host checks or automatic pack imports', async () => {
  const path = '/dc/action-comics-0-904-1000000-complete/';
  const title = 'Action Comics #0 – 904 + 1,000,000 + Annuals (1938-2011) (Complete)';
  const html = card(base + path, title.replace('–', '&#8211;')).replace('21.5 MB', '23.0 GB');
  const { s, calls } = load(html + html);
  const items = await s.search('action comics 1938', 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, base + '/?s=action%20comics%201938');
  assert.equal(items.length, 1);
  const item = items[0];
  assert.equal(item.id, path);
  assert.equal(item.url, base + path);
  assert.equal(item.title, title);
  assert.equal(item.size, '23.0 GB');
  assert.equal(item.extra.subtitle, 'Collection · View issues');
  assert.match(item.description, /Select All queues the listed files/);
  assert.equal((await s.getDiscoverItems('dc', 1)).length, 0);
  const detail = load(post(both, base + path, title));
  assert.match((await detail.s.getBookDetails(path)).description, /^This collection/);
  await assert.rejects(detail.s.resolve({ id: path }), /collection.*GetComics/);
  assert.ok(detail.calls.every(call => call.url === base + path && !call.method));
});


test('singles open a one-issue list, keep the original resolver and never cache download URLs', async () => {
  const link = file.replace('fs3.', 'weekly1.');
  const { s, calls } = load(post(), { [direct]: head(link) });
  assert.equal(s.pageCachePolicy, 'none');
  const [detail, chapters] = await Promise.all([s.getMangaDetails(id), s.getChapters(id)]);
  assert.equal(calls.length, 1);
  assert.equal(detail.id, id);
  assert.equal(chapters.length, 1);
  assert.equal(chapters[0].chapterNumber, 3);
  assert.match(chapters[0].title, /^Sample: Night #3/);
  assert.equal(calls.some(c => c.method === 'HEAD'), false);
  const [page] = await s.getPages(chapters[0].id);
  assert.deepEqual({ ...page }, { type: 'file', format: 'cbz', url: link, fileSize: undefined });
  assert.equal((await s.resolve({ id })).url, link);
  assert.equal(calls.filter(c => c.method === 'HEAD').length, 2);
});

test('the chapter downloader skips CBR and can use a compatible mirror, while older requests keep CBR', async () => {
  const cbr = head(file.replace('.cbz', '.cbr'));
  const { s } = load(post(), { [direct]: cbr, [mirror]: head('https://pixeldrain.com/u/ABCd1234'), [pixel]: pixelHeaders });
  const [chapter] = await s.getChapters(id);
  assert.equal((await s.getPages(chapter.id))[0].url, pixel);
  assert.equal((await s.resolve({ id })).url, cbr.url);
  const only = load(post(button('DOWNLOAD', direct)), { [direct]: cbr });
  await assert.rejects(only.s.getPages(chapter.id), /CBR/);
  await assert.rejects(load(post(both, base + id, 'Weekly Pack')).s.getChapters(id), /Weekly/);
  await assert.rejects(load(post(both, base + id, 'Series #1-12')).s.getPages(chapter.id), /collection/);
});

const run = '/dc/action-comics-0-904-1000000-complete/';
const runTitle = 'Action Comics #0 – 904 + Annuals (1938-2011)';
const folderKey = 'abc1234567890';
const folder = 'https://www.mediafire.com/folder/' + folderKey + '/Issues';
const group = '<ul><li>Action Comics #1 – 100 (1938-1946) : <a href="' + direct + '"><span>Mediafire</span></a></li></ul>';
function issue(num, options = {}) {
  const key = 'q1234567890' + num;
  return { filename: 'Action Comics ' + String(num).padStart(3, '0') + ' (1938) (Digital).cbz',
    quickkey: key, size: '15728640', hash: Number(num).toString(16).padStart(64, '0'), privacy: 'public',
    password_protected: 'no', links: { normal_download: 'https://www.mediafire.com/file/' + key + '/Issue.cbz/file' }, ...options };
}
function cdn(f) {
  return 'https://download123.mediafire.com/ticket/' + f.quickkey + '/' + encodeURIComponent(f.filename).replace(/%20/g, '+');
}
function runSource(files, config = {}) {
  const requests = [];
  const { s } = load(null, {}, { features: config.features, store: config.store, fetch: async (url, opts) => {
    requests.push({ url, ...opts });
    const ok = data => ({ status: 200, url, data });
    if (url.startsWith(base + '/?s=')) return ok(url.includes('%23') ?
      '<body class="search-no-results"></body>' : card(run, runTitle));
    if (url === base + run) return ok(post(config.html || group, base + run, runTitle));
    if (url === direct) return head(config.folder || folder);
    if (url === mirror) return head('https://www.mediafire.com/folder/aaa1234567890');
    if (url.startsWith('https://www.mediafire.com/api/')) {
      const params = new URL(url).searchParams;
      const key = params.get('folder_key'), type = params.get('content_type'), chunk = Number(params.get('chunk'));
      const entry = { folderkey: key, chunk_number: chunk, more_chunks: 'no', [type]: type === 'files' ? files : [] };
      if (config.content) config.content(entry, type);
      return ok(JSON.stringify({ response: { folder_content: entry } }));
    }
    const f = files.find(x => x.links?.normal_download === url);
    if (f) {
      if (!opts.headers?.['User-Agent']?.includes('Windows')) return ok('<html>Mobile interstitial</html>');
      return ok('<a id="downloadButton" href="' + (config.link || cdn(f)) + '">Download</a>');
    }
    if (url.startsWith('https://download123.mediafire.com/') && opts.method === 'HEAD') {
      return head(config.redirect || url, { 'content-length': '15728640', 'content-type': 'application/zip', ...config.headers });
    }
    throw Error('Unexpected request to ' + url);
  } });
  return { s, requests };
}

test('search keeps a single collection parent, then loads selectable issues in order and resolves only the selected file', async () => {
  const files = [issue(7), issue(0), issue(1), issue(1), issue(8, { filename: 'Action Comics Annual 01 (1987).pdf' })];
  const { s, requests } = runSource(files);
  const result = await s.search('action comics 1938 #7', 1);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, run);
  assert.equal(requests.length, 2);
  const [chapters, again] = await Promise.all([s.getChapters(run), s.getChapters(run)]);
  assert.deepEqual(Array.from(chapters, ch => ch.chapterNumber), [0, 1, 7, 1]);
  assert.equal(again.length, 4);
  assert.equal(new Set(chapters.map(c => c.id)).size, 4);
  assert.match(chapters[2].title, /^Action Comics #7 \(1938\) · 15\.0 MB/);
  assert.equal(requests.filter(r => r.url === direct).length, 1);
  assert.equal(requests.filter(r => r.url.includes('/file/')).length, 0);
  const before = requests.length;
  const [page] = await s.getPages(chapters[2].id);
  assert.deepEqual({ ...page }, { type: 'file', url: cdn(files[0]), format: 'cbz', fileSize: 15728640 });
  assert.equal(requests.length, before + 2);
  assert.equal(requests.at(-1).method, 'HEAD');
  assert.equal((await s.getPages(chapters[3].id))[0].format, 'pdf');
  assert.equal((await runSource(files.slice().reverse()).s.getPages(chapters[2].id))[0].url, cdn(files[0]));
  await assert.rejects(s.resolve({ id: run }), /collection/);
});

test('filters private, mislabeled and multi-book entries and never falls back to a neighboring issue', async () => {
  const files = [issue(1), issue(2, { privacy: 'private' }), issue(3, { password_protected: 'yes' }),
    issue(4, { filename: 'Series 004.zip' }), issue(5, { filename: 'Series 005.cbr' }),
    issue(6, { filename: 'Series 006-012.cbz' }), issue(7, { filename: 'Series 007 (part 1).cbz' }),
    issue(8, { links: issue(1).links }), issue(9, { size: '0' }), issue(10, { filename: '../Series 010.cbz' })];
  const { s } = runSource(files);
  const chapters = await s.getChapters(run);
  assert.equal(chapters.length, 1);
  const ref = chapters[0].id;
  for (const edited of [[issue(2)], [issue(1, { hash: 'f'.repeat(64) })]]) {
    await assert.rejects(runSource(edited).s.getPages(ref), /no longer/);
  }
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(s.getPages(ref, ctrl.signal), /cancelled/);
  await assert.rejects(s.getPages('mf:/dc/../:q12345678901:' + '0'.repeat(64)), /Invalid/);
});

test('rejects off-site links, swapped issues, wrong file size, HTML, bad folder identities and stale download redirects', async () => {
  const f = issue(1);
  const [ch] = await runSource([f]).s.getChapters(run);
  for (const config of [
    { link: cdn(f).replace('.com/', '.com.evil.invalid/') }, { link: cdn(issue(2)) },
    { link: cdn(f).replace('.cbz', '.exe') }, { redirect: cdn(issue(2)) },
    { headers: { 'content-type': 'text/html' } }, { headers: { 'content-length': '10' } },
    { folder: folder.replace('.com/', '.com.evil.invalid/') }, { content: c => { c.folderkey = 'wrong'; } },
    { html: '<a href="' + direct + '">MediaFire</a>' }
  ]) {
    const { s, requests } = runSource([f], config);
    await assert.rejects(s.getPages(ch.id), /selected issue|comic file|collection|folders/);
    assert.ok(requests.every(req => !req.url.includes('evil.invalid')));
  }
});

test('follows a single editorial button, nested folders and subsequent chunks without downloading files', async () => {
  const nested = 'nnn1234567890';
  const { s, requests } = runSource([issue(1)], { html: button('MEDIAFIRE', folder), content(c, type) {
    if (type === 'folders') c.folders = [{ folderkey: nested }];
    else if (c.folderkey === nested) c.files = [issue(3)];
    else if (c.chunk_number === 1) c.more_chunks = 'yes';
    else c.files = [issue(2)];
  } });
  assert.equal((await s.search(base + run))[0].id, run);
  assert.deepEqual(Array.from(await s.getChapters(run), ch => ch.chapterNumber), [1, 2, 3]);
  assert.ok(requests.every(req => req.url === base + run || req.url.startsWith('https://www.mediafire.com/api/')));
});

test('a missing mirror does not drop a working group or present it as a complete collection', async () => {
  const { s } = runSource([issue(1)], { html: group + group.replace(direct, mirror), content(c) {
    if (c.folderkey !== folderKey) throw new Error('unavailable');
  } });
  const chapters = await s.getChapters(run);
  assert.equal(chapters.length, 1);
  assert.match(chapters[0].title, /Some folders unavailable/);
});


test('handles older scan credits, month-year dates and Annual subtitles without admitting ranges', async () => {
  const files = [
    issue(298, { filename: 'Action Comics 298 (1963) c2c rescan.cbz' }),
    issue(385, { filename: 'Action Comics 385 ctc (02-1970) first second.cbr' }),
    issue(427, { filename: 'Action Comics 427 (09-1973)().cbr' }),
    issue(8, { filename: 'Action Comics Annual 08 - Legends of the Dead Earth (1996).cbr' }),
    issue(10, { filename: 'Action Comics 010 - 015 (1939).cbz' }),
    issue(11, { filename: 'Action Comics 011 & 013 (1939).cbz' })
  ];
  const { s } = runSource(files, { features: { cbrChapters: true } });
  const chapters = await s.getChapters(run);
  assert.deepEqual(Array.from(chapters, c => c.chapterNumber), [298, 385, 427, 8]);
  assert.match(chapters[1].title, /#385 \(1970\)/);
  assert.match(chapters[3].title, /Annual #8 \(1996\)/);
});

test('new hosts enable native CBR chapters in collections and single releases', async () => {
  const f = issue(200, { filename: 'Action Comics 200 (1955).cbr' });
  const config = { features: { cbrChapters: true } };
  const { s } = runSource([f, issue(1)], config);
  const chapters = await s.getChapters(run);
  assert.equal(chapters.length, 2);
  const [page] = await s.getPages(chapters[1].id);
  assert.deepEqual({ ...page }, { type: 'file', format: 'cbr', fileSize: Number(f.size), url: cdn(f) });
  const only = load(post(button('DOWNLOAD', direct)), { [direct]: head(file.replace('.cbz', '.cbr')) }, config);
  const [single] = await only.s.getChapters(id);
  assert.equal((await only.s.getPages(single.id))[0].format, 'cbr');
  const legacy = runSource([f]).s;
  await assert.rejects(legacy.getChapters(run), /Direct Downloads/);
  await assert.rejects(legacy.getPages(chapters[1].id), /Direct Downloads/);
});

test('older Cinder uses the optional direct importer for individual CBRs, including a queued result after restart', async () => {
  const f = issue(200, { filename: 'Action Comics 200 (1955).cbr' });
  const files = [issue(1), f, issue(199)];
  let enabled = false;
  const { s, requests } = runSource(files, { store: { get: async key => String(key === 'directDownloads' && enabled) } });
  assert.equal(s.getSettings().find(x => x.id === 'directDownloads').defaultValue, false);
  const [book] = await s.search('Action Comics 1938', 1);
  assert.equal(book.id, run);
  assert.equal(s.capabilities.manga, true);
  enabled = true;
  const [hit] = await s.search('Action Comics 1938 #200', 1);
  assert.equal(s.capabilities.manga, false);
  assert.equal(hit.title, 'Action Comics #200 (1955)');
  assert.equal(hit.format, 'cbr');
  assert.equal((await s.getBookDetails(hit.id)).title, hit.title);
  assert.ok(requests.every(r => !r.url.includes('/file/')));
  assert.deepEqual({ ...await s.resolve({ id: hit.id, url: file }) },
    { url: cdn(f), fileName: hit.title + '.cbr', fileSize: Number(f.size) });
  assert.equal((await runSource(files).s.resolve({ id: hit.id })).url, cdn(f));
  enabled = false;
  assert.equal((await s.search('Action Comics 1938 #200', 1))[0].id, run);
  assert.equal(s.capabilities.manga, true);
  const chapters = await s.getChapters(run);
  assert.deepEqual(Array.from(chapters, ch => ch.chapterNumber), [1, 199]);
  assert.equal((await s.resolve(hit)).url, cdn(f));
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
