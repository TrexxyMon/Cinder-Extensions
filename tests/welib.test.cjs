const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const app = process.env.CINDER_APP || [path.resolve(root, '../cinder'), path.resolve(root, '../..')]
  .find(dir => fs.existsSync(path.join(dir, 'src/extensions/HTMLParser.ts')));
if (!app) throw new Error('Set CINDER_APP to a Cinder checkout.');
const appRequire = createRequire(path.join(app, 'package.json'));
const ts = appRequire('typescript');
const parser = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(app, 'src/extensions/HTMLParser.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, { exports: parser, require: appRequire });
const script = fs.readFileSync(path.join(root, 'welib.js'), 'utf8');
const runtime = fs.readFileSync(path.join(app, 'src/extensions/ExtensionRuntime.ts'), 'utf8');
const sandbox = ts.createSourceFile('ExtensionRuntime.ts', runtime, ts.ScriptTarget.Latest, true)
  .statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === 'executeInSandbox');
const factory = ts.transpileModule(sandbox.getText(), {
  compilerOptions: { target: ts.ScriptTarget.ES2020 }
}).outputText + '\nexecuteInSandbox;';
const base = 'https://welib.gl';
const id = '1'.repeat(32), second = '2'.repeat(32);
const challenge = '<main><form id="captcha-form"><div class="h-captcha"></div></form></main>';
const response = data => ({ status: 200, data });
const card = (hash = id, format = 'epub', cover = 'https://img.y-cdn-y.com/covers/example.jpg') => `
  <div class="book-card">
    <a href="/md5/${hash}"><img data-title="Pride &amp; Prejudice" data-author="Jane Austen" src="${cover}"/></a>
    <a href="/md5/${hash}"><h2>Pride &amp; Prejudice</h2></a>
    <p class="line-clamp-2">A novel. <button>Read more…</button></p>
    <div><span class="uppercase">${format}${format === 'pdf' ? '' : ' · PDF'}</span>
    <span>· English</span><span>· 1813</span><span>· 0.6 MB</span></div>
    <span class="listen-btn" data-audio-file="/audiobooks/${hash}.mp3"></span>
    <span data-book-url="/fast_preview/${hash}/0/0?viewer=1"></span>
    ${format === 'pdf' ? '' : '<span data-md5="' + hash + '" data-ext="' + format.toUpperCase() + '"></span>'}
    <a href="/auto_download/${hash}/0/0">Download</a>
  </div>`;

function load(html = card(), overrides = {}) {
  const calls = [];
  const api = { parseHTML: parser.parseHTML,
    fetch: async (url, options) => { calls.push({ url, options }); return response(html); }, ...overrides };
  // Android 211 creates the API inside executeInSandbox. Newer builds accept it as an argument.
  const execute = vm.runInNewContext(factory, { URL, URLSearchParams, setTimeout, Buffer, createCinderAPI: () => api });
  const source = execute(script, 'welib', api);
  return { source, calls };
}

test('public catalog pins one ebook source and keeps the testing ID and download capabilities', () => {
  const { source } = load();
  assert.equal(source.id, 'welib');
  const entries = JSON.parse(fs.readFileSync(path.join(root, 'repo.json'), 'utf8')).extensions.filter(e => e.id === source.id);
  assert.equal(entries.length, 1);
  for (const key of ['name', 'version', 'language', 'description', 'contentType', 'contentTypes',
    'debridSupport', 'excludeFromDefaultMetadataProviders', 'browser', 'capabilities']) {
    assert.deepEqual(entries[0][key], JSON.parse(JSON.stringify(source[key])));
  }
  assert.deepEqual(entries[0].contentTypes, ['ebook']);
  assert.equal(entries[0].debridSupport, 'none');
  assert.match(entries[0].scriptUrl, /^https:\/\/raw\.githubusercontent\.com\/TrexxyMon\/Cinder-Extensions\/[a-f\d]{40}\/welib\.js$/);
  assert.equal(source.browser.startUrl, base + '/');
});

test('search encodes the query, retains editions and distinguishes the original from conversion and preview controls', async () => {
  const { source, calls } = load('<main>' + card() + card() + card(second, 'pdf') + card('a'.repeat(32), 'mobi') + card('../other') + '</main>');
  assert.equal((await source.search('  ')).length, 0);
  const results = await source.search('  Pride & Prejudice  ', 0);
  assert.equal(calls[0].url, base + '/search?q=Pride%20%26%20Prejudice');
  assert.deepEqual(Array.from(results, x => [x.id, x.format]), [[id, 'epub'], [second, 'pdf']]);
  const item = results[0];
  assert.equal(item.title, 'Pride & Prejudice');
  assert.equal(item.author, 'Jane Austen');
  assert.equal(item.url, base + '/md5/' + id);
  assert.equal(item.size, '0.6 MB');
  assert.equal(item.language, 'English');
  assert.equal(item.cover, 'https://img.y-cdn-y.com/covers/example.jpg');
  assert.equal(item.description, 'A novel.');
  await source.search('a+b', 2);
  assert.equal(calls[1].url, base + '/search?q=a%2Bb&page=2');
});

test('ignores source paths, dates and bylines used as descriptions', async () => {
  for (const description of ['lgli/Title.epub', '2022-01-06', 'Jane Austen']) {
    const { source } = load(card().replace('A novel.', description));
    assert.equal((await source.search('Austen'))[0].description, undefined);
  }
});

test('verified searches with no results and throttled sessions never repeat the challenge', async () => {
  const verifyWebsite = () => assert.fail('should not prompt again');
  const empty = load(challenge, { fetchBrowser: async () => response('<main><form class="js-filter-form"></form></main>'), verifyWebsite });
  assert.equal((await empty.source.search('missing')).length, 0);
  const limited = load(challenge, { fetchBrowser: async () => ({ status: 429, data: challenge }), verifyWebsite });
  await assert.rejects(limited.source.search('Austen'), err => err.stopSearch && /rate limit/.test(err.message));
});

test('public discovery uses the site pagination and never opens verification automatically', async () => {
  const { source, calls } = load();
  for (const section of await source.getDiscoverSections()) {
    assert.equal((await source.getDiscoverItems(section.id, 2)).length, 1);
    assert.equal(calls.at(-1).url, base + '/popular?interval=' + section.id + '&offset=10&limit=10');
  }
  assert.equal((await source.getDiscoverItems('24h&redirect=unsafe', 0)).length, 0);
  assert.equal(await source.testConnection(), true);
  assert.equal(calls.length, 4);
  const gated = load(challenge, { verifyWebsite: () => assert.fail('unexpected verification') });
  await assert.rejects(gated.source.getDiscoverItems('week', 1), /verification/);
});

test('verified session has priority and a manual check is bounded to the original search', async () => {
  const existing = load(challenge, { fetchBrowser: async () => response('<main>' + card() + '</main>'),
    verifyWebsite: () => assert.fail('unnecessary user interaction') });
  assert.equal((await existing.source.search('Austen'))[0].id, id);
  let count = 0;
  const signal = new AbortController().signal;
  const gated = load(challenge, { fetchBrowser: async () => response(challenge), verifyWebsite: async (url, opts) => {
    assert.equal(url, base + '/search?q=Austen');
    assert.equal(opts.signal, signal);
    assert.match(opts.blockedSelector, /#captcha-form/);
    assert.ok(parser.parseHTML('<main>' + card() + '</main>').querySelector(opts.successSelector));
    assert.equal(parser.parseHTML(challenge).querySelector(opts.successSelector), null);
    count++;
    return response(challenge);
  } });
  await assert.rejects(gated.source.search('Austen', 1, null, { signal }), /verification/);
  assert.equal(count, 1);
});

test('preserves Cinder verification actions, cancellation and throttling', async () => {
  const action = Object.assign(new Error('Verify'), { code: 'WEBSITE_VERIFICATION_REQUIRED' });
  const gate = load(challenge, { verifyWebsite: async () => { throw action; } });
  await assert.rejects(gate.source.search('Austen'), err => err === action);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(gate.source.search('Austen', 1, null, { signal: abort.signal }), { name: 'AbortError' });
  assert.equal(gate.calls.length, 1);
  const limited = load('', { fetch: async () => ({ status: 429, data: '' }) });
  await assert.rejects(limited.source.search('Austen'), /rate limit/);
});

const slow = '/slow_download/' + id + '/0/0';
const detail = (ext = 'epub', link = slow, canonical = id) => `
  <link rel="canonical" href="${base}/md5/${canonical}">
  <main>
    <img class="object-cover" alt="Cover" src="/covers/example.jpg">
    <h1>Pride: A Novel<span><a><i></i></a></span></h1>
    <a href="/search?q=Jane%20Austen">Jane Austen</a>
    <span class="uppercase">${ext}, 0.4 MB</span>
    <a href="/fast_download/${id}/0/0">Download</a>
    <a href="${slow}/convert/pdf">PDF</a>
    <a href="${link}">Download</a>
    ${card(second)}
  </main>`;

test('cold details use the edition and never the related book below it', async () => {
  const { source, calls } = load(detail('PDF'));
  const book = await source.getBookDetails(base + '/md5/' + id);
  assert.equal(book.title, 'Pride: A Novel');
  assert.equal(book.author, 'Jane Austen');
  assert.equal(book.format, 'pdf');
  assert.equal(book.size, '0.4 MB');
  assert.equal(book.cover, base + '/covers/example.jpg');
  book.title = 'Changed by caller';
  assert.equal((await source.getBookDetails(id)).title, 'Pride: A Novel');
  assert.equal(calls.length, 1);
});

test('missing free downloads, mismatched IDs and other formats fail before transferring anything', async () => {
  const bad = load();
  await assert.rejects(bad.source.resolve({ url: 'https://elsewhere.example/md5/' + id }), /Invalid/);
  assert.equal(bad.calls.length, 0);
  for (const url of [slow + '/convert/pdf', 'https://elsewhere.example' + slow, slow.replace(id, second), '/auto_download/' + id + '/0/0']) {
    const { source, calls } = load(detail('epub', url));
    await assert.rejects(source.resolve({ id }), /free download/);
    assert.equal(calls.length, 1);
  }
  await assert.rejects(load(detail('pdf', slow, second)).source.resolve({ id }), /different page/);
  await assert.rejects(load(detail('mobi')).source.resolve({ id }), /original EPUB/);
  let page = card();
  const { source } = load('', { fetch: async () => response(page) });
  const [result] = await source.search('Austen');
  page = detail('epub', '/missing');
  await assert.rejects(source.resolve(result), /free download/);
});

const waiting = '<main>Please wait <span class="js-partner-countdown">30</span> seconds.</main>';
const file = (format, hash = id) => 'https://y-cdn-y.com/hs7/example/' + hash + '/Pride%20and%20Prejudice.' + format;
const ready = href => `<main>
  <a href="/member_downloads">My downloads</a>
  <a class="js-convert-download" href="${file('pdf')}">PDF</a>
  <a class="js-partner-download-link" href="${href}">Download</a>
</main>`;

test('resolves original EPUB and PDF links only after the site finishes its countdown', async () => {
  for (const format of ['epub', 'pdf']) {
    const signal = new AbortController().signal;
    let runs = 0;
    const { source, calls } = load(detail(format), { fetchBrowser: async (url, opts) => {
      assert.equal(url, base + slow);
      assert.equal(opts.signal, signal);
      const selector = opts.headers['X-Cinder-Wait-For-Selector'];
      assert.ok(Number(opts.headers['X-Cinder-Max-Wait-Ms']) > 30000);
      assert.equal(parser.parseHTML(waiting).querySelector(selector), null);
      assert.ok(parser.parseHTML(challenge).querySelector(selector));
      const page = ready(file(format) + '?ticket=' + ++runs + '&amp;mode=book');
      assert.ok(parser.parseHTML(page).querySelector(selector));
      return response(page);
    } });
    for (let i = 1; i <= 2; i++) {
      const result = await source.resolve({ url: base + '/md5/' + id }, { signal });
      assert.equal(result.url, file(format) + '?ticket=' + i + '&mode=book');
      assert.equal(result.fileName, 'Pride A Novel.' + format);
      assert.deepEqual(Object.entries(result.headers), [['Referer', base + '/']]);
      assert.equal(result.downloadRequest, undefined);
      assert.equal(calls[i-1].url, base + '/md5/' + id);
      assert.equal(calls[i-1].options.signal, signal);
      assert.doesNotMatch(JSON.stringify(await source.getBookDetails(id)), /ticket|y-cdn-y\.com/);
    }
    assert.equal(runs, 2);
  }
});

test('a new human check on the free page verifies once, with the correct URL and final selector', async () => {
  let prompts = 0;
  const { source } = load(detail(), {
    fetchBrowser: async () => response(challenge),
    verifyWebsite: async (url, opts) => {
      prompts++;
      assert.equal(url, base + slow);
      assert.equal(parser.parseHTML(waiting).querySelector(opts.successSelector), null);
      assert.ok(parser.parseHTML(ready(file('epub'))).querySelector(opts.successSelector));
      return response(ready(file('epub')));
    }
  });
  assert.equal((await source.resolve({ id })).url, file('epub'));
  assert.equal(prompts, 1);
});

test('does not transfer interstitials, conversions, untrusted hosts or other editions', async () => {
  const resolve = html => load(detail(), { fetchBrowser: async () => response(html) }).source.resolve({ id });
  await assert.rejects(resolve(waiting), /still waiting/);
  await assert.rejects(resolve('<main><a class="js-convert-download" href="' + file('pdf') + '">PDF</a></main>'), /original file/);
  for (const url of [file('epub', second), file('pdf'), file('epub.exe'), file('epub').replace('https:', 'http:'),
    file('epub').replace('.com/', '.com.example/'), file('epub').replace('.com/', '.com@elsewhere.example/'),
    file('epub').replace('/example/', '/example?next=/'), 'javascript:alert(1)']) {
    await assert.rejects(resolve(ready(url)), /unexpected file/);
  }
});

test('a mobile layout can place the original download outside main without restarting the timer', async () => {
  let visits = 0;
  const page = '<html><body><main>Book</main><section><a class="js-partner-download-link" href="' +
    file('epub') + '">Download</a></section></body></html>';
  const { source } = load(detail(), { fetchBrowser: async (url, opts) => {
    visits++;
    assert.equal(url, base + slow);
    assert.ok(parser.parseHTML(page).querySelector(opts.headers['X-Cinder-Wait-For-Selector']));
    assert.equal(opts.headers['X-Cinder-Visible-Layout'], '1');
    return response(page);
  } });
  assert.equal((await source.resolve({ id })).url, file('epub'));
  assert.equal(visits, 1);
});

test('a browser refusal or rate limit is not another human check', async () => {
  const verifyWebsite = () => assert.fail('should not prompt');
  for (const [html, pattern] of [
    ['<title>403 Forbidden</title>', /denied access/],
    ['<title>429 Too Many Requests</title>', /rate limit/]
  ]) {
    const fetchBrowser = async () => response(html);
    await assert.rejects(load(challenge, { fetchBrowser, verifyWebsite }).source.search('Austen'), pattern);
    await assert.rejects(load(detail(), { fetchBrowser, verifyWebsite }).source.resolve({ id }), pattern);
  }
});

test('a free download that goes back to the book page is reported without requeuing it', async () => {
  let visits = 0;
  const { source } = load(detail(), { fetchBrowser: async () => { visits++; return response(detail()); } });
  await assert.rejects(source.resolve({ id }), /returned to the book page/);
  assert.equal(visits, 1);
});

test('a download redirect to WeLib’s account screen stops the wait and explains how to sign in', async () => {
  const account = '<title>Log in / Register - WeLib</title><main>' +
    '<strong>Login required for download</strong><p>Please log in or register to continue with your download.</p>' +
    '<form action="/account/register"></form><form action="/account/"><input type="password"></form></main>';
  let visits = 0;
  const { source } = load(detail('pdf'), {
    fetchBrowser: async (url, options) => {
      visits++;
      assert.equal(url, base + slow);
      assert.ok(parser.parseHTML(account).querySelector(options.headers['X-Cinder-Wait-For-Selector']));
      return response(account);
    },
    verifyWebsite: () => assert.fail('a sign-in page is not a challenge')
  });
  await assert.rejects(source.resolve({ id }), /sign in.*globe/i);
  assert.equal(visits, 1);
});

test('cancelling during the countdown discards even a successful response', async () => {
  const controller = new AbortController();
  const { source } = load(detail(), { fetchBrowser: async () => {
    controller.abort();
    return response(ready(file('epub')));
  } });
  await assert.rejects(source.resolve({ id }, { signal: controller.signal }), { name: 'AbortError' });
});
