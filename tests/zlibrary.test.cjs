const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const sourceFile = process.env.ZLIBRARY_SOURCE || path.join(__dirname, '..', 'zlibrary.js');
const code = fs.readFileSync(sourceFile, 'utf8');
const primary = 'https://primary.example.test', backup = 'https://backup.example.test';
const book = { id: 123, hash: 'abc123', title: 'Example', author: 'Author', extension: 'epub', language: 'english', filesizeString: '2 MB', cover: 'https://covers.example.test/cover.jpg', description: 'Description' };
const item = { id: 'zlibrary:123', title: 'Example', format: 'epub', extra: { livreId: '123', hash: 'abc123' } };
const json = (data, status = 200) => ({ status, data: JSON.stringify(data) });
const good = () => json({ success: 1, books: [book] });
const challenge = () => ({ status: 403, data: '<title>Just a moment</title><script>challenge-platform</script>' });
const plain = value => JSON.parse(JSON.stringify(value));
function harness(t, { values = {}, secrets = {}, fetch, browser, noClearTimeout = false, clock } = {}) {
  const store = new Map(Object.entries({ domaine: primary, ...values }));
  const secure = new Map(Object.entries(secrets)), calls = [], browserCalls = [], logs = [], timers = [];
  const writes = [], secureWrites = [];
  const cinder = {
    store: { get: async key => store.get(key), set: async (key, value) => { writes.push({ key, value }); store.set(key, value); } },
    secureStore: { get: async key => secure.get(key), set: async (key, value) => { secureWrites.push({ key, value }); secure.set(key, value); } },
    normalizeText: value => String(value),
    log: (...args) => logs.push(args.join(' ')), warn: (...args) => logs.push(args.join(' ')),
    fetch: async (url, options = {}) => {
      calls.push({ url, options });
      if (url === extension._MIRROR_SOURCE) return json({ success: 1, domains: [{ domain: 'remote.example.test' }] });
      if (fetch) return fetch(url, options);
      if (url.includes('/user/login')) return json({ success: 1, user: { id: 12, remix_userkey: 'new-key' } });
      if (url.endsWith('/file')) return json({ success: 1, file: { downloadLink: primary + '/files/book.epub', extension: 'epub' } });
      return good();
    },
  };
  if (browser) cinder.fetchBrowser = async (url, options) => { browserCalls.push({ url, options }); return browser(url, options); };
  const context = vm.createContext({ cinder, setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref(); timers.push(timer); return timer; }, ...(noClearTimeout ? {} : { clearTimeout }), ...(clock ? { Date: { now: clock } } : {}) });
  vm.runInContext(code, context); const extension = context.__cinderExport;
  extension._SEEDS = [primary, backup];
  t.after(() => timers.forEach(clearTimeout));
  return { source: extension, cinder, store, secure, calls, browserCalls, logs, writes, secureWrites,
    apiCalls: () => calls.filter(call => call.url !== extension._MIRROR_SOURCE) };
}

test('retains legacy settings, identity, anonymous search and saved result schema', async t => {
  const h = harness(t); const settings = h.source.getSettings();
  assert.ok(Array.isArray(settings), 'older hosts require a synchronous settings array');
  for (const key of ['domaine', 'langues', 'email', 'motdepasse']) assert.ok(settings.find(s => s.id === key));
  assert.equal(h.source.id, 'zlibrary');
  const results = await h.source.search('Example', 0);
  assert.equal(results[0].id, 'zlibrary:123');
  assert.equal(results[0].extra.livreId, '123');
  assert.equal(results[0].extra.hash, 'abc123');
  assert.equal(results[0].description, book.description);
  assert.equal(results[0].title, 'Example — english · epub · 2 MB');
  assert.ok(!h.apiCalls()[0].options.headers.Cookie);
  assert.equal(h.apiCalls().length, 1);
  assert.equal(h.secureWrites.length, 0);
});

const account = { values: { email: 'reader@example.test' }, secrets: { motdepasse: ' a&b + ' } };
const login = () => json({ success: 1, user: { id: 42, remix_userkey: 'new-key' } });
const denied = (status = 400) => json({ success: 0, error: 'Access denied' }, status);

test('Test Connection signs in before searching and the next book search reuses that session', async t => {
  const h = harness(t, { ...account, fetch: async url => url.endsWith('/login') ? login() : good() });
  assert.equal((await h.source.search('test', 0))[0].id, 'zlibrary:123');
  assert.equal((await h.source.search('Example', 1)).length, 1);
  const calls = h.apiCalls();
  assert.deepEqual(calls.map(c => c.url.slice(primary.length)), ['/eapi/user/login', '/eapi/book/search', '/eapi/book/search']);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].options.body)), {
    email: account.values.email, password: account.secrets.motdepasse,
  });
  assert.equal(new URLSearchParams(calls[1].options.body).get('message'), 'test');
  for (const { options } of calls.slice(1)) {
    assert.equal(options.headers.Cookie, 'remix_userid=42; remix_userkey=new-key');
    assert.doesNotMatch(options.body, /email=|password=/);
  }
  assert.ok(calls.every(c => c.options.headers.source === 'cinder.zlibrary'));
  assert.ok(!h.calls.find(c => c.url === h.source._MIRROR_SOURCE).options.headers.source);
  assert.equal(h.secure.get('session_email_v1'), account.values.email);
  assert.doesNotMatch(JSON.stringify([h.writes, h.logs]), /new-key|reader@example|a&b/);
});

for (const status of [400, 200]) {
  test('search renews a denied saved session once and preserves all filters, HTTP ' + status, async t => {
    const h = harness(t, {
      values: { ...account.values, langues: 'en, fr', preferred_format: 'epub' },
      secrets: { ...account.secrets, user_id: '42', user_key: 'old-key' },
      fetch: async (url, options) => url.endsWith('/login') ? login()
        : options.headers.Cookie?.includes('new-key') ? good() : denied(status),
    });
    assert.equal((await h.source.search('A & B', 3)).length, 1);
    const calls = h.apiCalls();
    assert.equal(calls.length, 3);
    assert.match(calls[0].options.headers.Cookie, /old-key/);
    assert.equal(calls[1].url, primary + '/eapi/user/login');
    assert.match(calls[2].options.headers.Cookie, /new-key/);
    assert.equal(calls[0].options.body, calls[2].options.body);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[2].options.body)), {
      message: 'A & B', page: '3', limit: '30', 'languages[0]': 'english', 'languages[1]': 'french', 'extensions[]': 'epub',
    });
  });
}

test('a refused fresh login session does not cycle mirrors or retry without credentials', async t => {
  const h = harness(t, { ...account, fetch: async url => url.endsWith('/login') ? login() : denied() });
  await assert.rejects(h.source.search('test', 0), /refused search after sign-in/);
  assert.equal(h.apiCalls().length, 2);
  assert.equal(h.browserCalls.length, 0);
});

test('anonymous access denial explains required setup and does not fake a connection', async t => {
  const h = harness(t, { fetch: async () => denied() });
  await assert.rejects(h.source.search('test', 0), /requires sign-in.*email and password.*Remix keys/);
  assert.equal(h.apiCalls().length, 1);
  assert.equal(h.secureWrites.length, 0);
});

test('refused manual search keys never trigger a password login or anonymous retry', async t => {
  const h = harness(t, {
    values: { ...account.values, remix_userid: '42' }, secrets: { ...account.secrets, remix_userkey: 'bad-key' },
    fetch: async () => denied(),
  });
  await assert.rejects(h.source.search('test', 0), /Update or clear/);
  assert.equal(h.apiCalls().length, 1);
  assert.match(h.apiCalls()[0].options.headers.Cookie, /bad-key/);
});

test('website sign-in can establish a search session, with the source header confined to the API', async t => {
  const h = harness(t, { ...account, fetch: async url => {
    if (url.endsWith('/login')) return denied();
    if (url.endsWith('/rpc.php')) return json({ response: { user_id: 42, user_key: 'site-key' } });
    return good();
  } });
  assert.equal((await h.source.search('test', 0)).length, 1);
  const calls = h.apiCalls();
  assert.equal(calls.length, 3);
  assert.equal(calls[1].options.headers.source, undefined);
  assert.match(calls[2].options.headers.Cookie, /site-key/);
  assert.equal(calls[2].options.headers.source, 'cinder.zlibrary');
});

for (const [status, error, expected] of [[400, 'Invalid query', /HTTP 400.*search/], [429, 'Access denied', /limiting requests/]]) {
  test('unrelated search errors do not renew a stored session: ' + status, async t => {
    const h = harness(t, { ...account, secrets: { ...account.secrets, user_id: '42', user_key: 'key' },
      fetch: async () => json({ success: 0, error }, status) });
    await assert.rejects(h.source.search('test', 0), expected);
    assert.equal(h.apiCalls().length, 1);
  });
}

test('format filtering preserves language filters, pagination and form encoding', async t => {
  const h = harness(t, { values: { langues: 'fr; english', preferred_format: 'pdf' } });
  await h.source.search('A & B', 3);
  const fields = new URLSearchParams(h.apiCalls()[0].options.body);
  assert.equal(fields.get('message'), 'A & B'); assert.equal(fields.get('page'), '3');
  assert.equal(fields.get('languages[0]'), 'french'); assert.equal(fields.get('languages[1]'), 'english');
  assert.equal(fields.get('extensions[]'), 'pdf');
});

test('nullable API error fields do not reject successful responses', async t => {
  const h = harness(t, { fetch: async () => json({ success: 1, error: null, message: null, books: [book] }) });
  assert.equal((await h.source.search('Example', 1)).length, 1);
  assert.equal(h.apiCalls().length, 1);
});

test('verification follows the chosen domain after automatic mirrors are disabled', async t => {
  const h = harness(t, { values: { automatic_mirrors: 'false', working_mirror_v1: JSON.stringify({ preferred: primary, base: backup }) } });
  h.source._lastChallengeBase = backup;
  h.source._lastChallengePreferred = primary;
  assert.equal((await h.source.getSettingsAsync()).find(setting => setting.id === 'verify_website').url, primary);
  assert.equal(h.calls.length, 0);
});

for (const failure of [challenge(), { status: 513, data: 'wall' }, { status: 503, data: '<html>offline</html>' }, new Error('network'), { status: 0, data: '' }, { status: 200, data: '<html>login</html>' }, json({ unrelated: true })]) {
  test('automatically fails over unusable mirror: ' + (failure.status ?? failure.message), async t => {
    const h = harness(t, { fetch: async url => { if (!url.startsWith(primary)) return good(); if (failure instanceof Error) throw failure; return failure; } });
    assert.equal((await h.source.search('Example', 1)).length, 1);
    assert.equal(h.apiCalls().length, 2);
    assert.ok(h.apiCalls()[1].url.startsWith(backup));
    assert.equal(h.store.get('domaine'), primary);
    await h.source.search('Example', 1);
    assert.ok(h.apiCalls()[2].url.startsWith(backup));
  });
}

test('a new selected domain supersedes a previously remembered mirror', async t => {
  const h = harness(t, { values: { working_mirror_v1: JSON.stringify({ preferred: 'https://old.example.test', base: backup }) } });
  await h.source.search('Example', 1); assert.ok(h.apiCalls()[0].url.startsWith(primary));
});
test('manual-only mode does not refresh or contact any other mirror', async t => {
  const h = harness(t, { values: { automatic_mirrors: 'false' }, fetch: async () => challenge() });
  await assert.rejects(h.source.search('Example', 1), /verification/);
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, primary + '/eapi/book/search');
});
test('the first successful API call does not wait for mirror list refresh', async t => {
  const h = harness(t); const original = h.cinder.fetch;
  h.cinder.fetch = (url, options) => url === h.source._MIRROR_SOURCE ? new Promise(() => {}) : original(url, options);
  assert.equal((await h.source.search('Example', 1)).length, 1);
});
test('weekly fresh cache skips refresh; stale cache survives refresh failure', async t => {
  const h = harness(t, { values: { mirror_cache_v1: JSON.stringify({ at: Date.now(), domains: ['https://cached.example.test'] }) } });
  await h.source.search('Example', 1); assert.equal(h.calls.length, 1);
  const original = h.cinder.fetch;
  h.store.set('mirror_cache_v1', JSON.stringify({ at: 1, domains: ['https://cached.example.test'] }));
  h.cinder.fetch = (url, options) => url === h.source._MIRROR_SOURCE ? Promise.reject(new Error('offline')) : original(url, options);
  const candidates = await h.source._candidates();
  await h.source._mirrorRefresh;
  assert.ok(candidates.domains.includes('https://cached.example.test'));
  assert.deepEqual(JSON.parse(h.store.get('mirror_cache_v1')).domains, ['https://cached.example.test']);
});
test('mirror list refresh coalesces and excludes invalid, redirect-only and content-disabled entries', async t => {
  const h = harness(t); let finish, refreshes = 0;
  h.cinder.fetch = (url, options) => { if (url !== h.source._MIRROR_SOURCE) return good(); refreshes++; return new Promise(resolve => { finish = resolve; }); };
  await Promise.all([h.source._candidates(), h.source._candidates()]);
  assert.equal(refreshes, 1);
  finish(json({ success: 1, domains: [{ domain: 'new.example.test' }, { domain: 'new.example.test' }, { domain: 'disabled.example.test', contentAvailable: false }, { domain: 'redirect.example.test', isRedirector: true }, { domain: 'evil.example.test/path' }, { domain: 'evil@example.test' }, { domain: '127.0.0.1' }, { domain: 'http://unsafe.example.test' }] }));
  await h.source._mirrorRefresh;
  assert.deepEqual(JSON.parse(h.store.get('mirror_cache_v1')).domains, ['https://new.example.test']);
});
test('legitimate empty results never contact another catalogue', async t => {
  const h = harness(t, { fetch: async () => json({ success: 1, books: [] }) });
  assert.equal((await h.source.search('none', 1)).length, 0); assert.equal(h.apiCalls().length, 1);
});
test('exact matches and alternate results arrays are decoded without losing stable IDs', async t => {
  for (const data of [{ success: 1, books: [], exactMatch: { books: [book] } }, { success: 1, results: [book] }, { success: 1, books: {}, results: [book] }]) {
    const h = harness(t, { fetch: async () => json(data) });
    assert.equal((await h.source.search('Example', 1))[0].id, 'zlibrary:123');
  }
});
test('decodes object, BOM, double-encoded JSON and balanced trailing noise', t => {
  const h = harness(t); const value = { success: 1, books: [], message: 'brace } in "text"' };
  for (const input of [value, '\ufeff' + JSON.stringify(value), JSON.stringify(JSON.stringify(value)), 'prefix ' + JSON.stringify(value) + ' extra { noise']) {
    assert.deepEqual(plain(h.source._parseJson(input)), value);
  }
  for (const input of ['<html><script>{"success":1}</script></html>', 'not json', '{bad', '[]', 'null', '"string"']) assert.equal(h.source._parseJson(input), null);
});
test('public discovery and signed-in shelf identities remain unchanged', async t => {
  const h = harness(t); assert.deepEqual(plain(await h.source.getDiscoverSections()).map(s => s.id), ['populaires']);
  h.secure.set('user_id', '12'); h.secure.set('user_key', 'old-key');
  assert.deepEqual(plain(await h.source.getDiscoverSections()).map(s => s.id), ['populaires', 'recommandes', 'enregistres', 'telecharges']);
  assert.equal((await h.source.getDiscoverItems('populaires', 1)).length, 1);
  const before = h.apiCalls().length; assert.equal((await h.source.getDiscoverItems('populaires', 2)).length, 0); assert.equal(h.apiCalls().length, before);
  await h.source.getDiscoverItems('enregistres', 2); assert.match(h.apiCalls().at(-1).url, /page=2&limit=30/);
});
const listIndex = '/papi/booklist/current-user/0';
const listPage = '/papi/booklist/527/get-books/';
const signedIn = { user_id: '42', user_key: 'reader-key' };
const listReply = (list = [{ id: 527, title: 'On my shelf' }]) => json({ success: 1, list });
const sectionIds = async h => plain(await h.source.getDiscoverSections()).map(s => s.id);
const standard = ['populaires', 'recommandes', 'enregistres', 'telecharges'];

test('personal lists appear by name after My Z-Library and keep stable IDs across renames', async t => {
  let lists = [{ id: 527, title: '  Read\n later 📚 ', description: 'private description', user_id: 'private owner' },
    { id: '722', title: '日本語', books_count: 0 }, { id: 527, title: 'duplicate' }, null,
    { id: '1/../2', title: 'invalid' }, { id: 0, title: 'invalid' }, { id: 818, title: ' ' }];
  const h = harness(t, { secrets: signedIn, fetch: async url => url.endsWith(listIndex) ? listReply(lists) : good() });
  const sections = plain(await h.source.getDiscoverSections());
  assert.deepEqual(sections.map(s => s.id), [...standard.slice(0, 3), 'booklist:527', 'booklist:722', 'booklist:818', standard[3]]);
  assert.deepEqual(sections.slice(3, 6).map(s => s.title), ['Read later 📚', '日本語', 'Untitled list']);
  assert.equal(sections[3].type, 'other');
  assert.doesNotMatch(JSON.stringify([sections, h.writes, h.logs]), /private description|private owner|reader-key/);
  assert.equal(h.apiCalls().length, 1);
  const { url, options } = h.apiCalls()[0];
  assert.equal(url, primary + listIndex);
  assert.equal(options.method, 'GET');
  assert.equal(options.headers.Cookie, 'remix_userid=42; remix_userkey=reader-key');
  assert.equal(options.headers.source, undefined);
  lists = [{ id: '527', title: 'Renamed' }];
  assert.equal((await h.source.getDiscoverSections()).find(s => s.id === 'booklist:527').title, 'Renamed');
  await h.source.getDiscoverItems('enregistres', 1);
  assert.equal(h.apiCalls().at(-1).url, primary + '/eapi/user/book/saved?page=1&limit=30&order=saved_date');
});

test('My Z-Library loads saved books independently, including after a rejected session', async t => {
  const newer = { ...book, id: 456, title: 'Newest' };
  const h = harness(t, { ...account, secrets: { ...account.secrets, ...signedIn }, fetch: async (url, options) => {
    if (url.endsWith('/login')) return login();
    return options.headers.Cookie.includes('new-key')
      ? json({ success: 1, books: [newer, { book, note: 'private' }] }) : denied();
  } });
  const rows = await h.source.getDiscoverItems('enregistres', 1);
  assert.deepEqual(plain(rows), plain(h.source._versResultats([newer, book])));
  const path = '/eapi/user/book/saved?page=1&limit=30&order=saved_date';
  assert.deepEqual(h.apiCalls().map(c => c.url.slice(primary.length)), [path, '/eapi/user/login', path]);
});

test('a signed-out browse never loads private lists, even for previously selected sections', async t => {
  const h = harness(t, account);
  assert.deepEqual(await sectionIds(h), ['populaires']);
  assert.equal((await h.source.getDiscoverItems('booklist:527', 1)).length, 0);
  assert.equal(h.calls.length, 0);
});

test('each personal list uses a read-only empty POST, unwraps normal books and stops at its last page', async t => {
  const h = harness(t, { values: { remix_userid: '42' }, secrets: { remix_userkey: 'manual-key' }, fetch: async url => {
    if (url.endsWith(listIndex)) return listReply();
    const current = Number(url.slice(-1));
    return json({ success: 1, books: [null, { book: null }, { book: { title: 'invalid' } },
      { id: 444, book: { ...book, id: 122 + current }, note: 'private note' }], pagination: { current, total_pages: 2 } });
  } });
  await h.source.getDiscoverSections();
  for (const page of [1, 2]) {
    const rows = plain(await h.source.getDiscoverItems('booklist:527', page));
    assert.deepEqual(rows, plain(h.source._versResultats([{ ...book, id: 122 + page }])));
    const { url, options } = h.apiCalls().at(-1);
    assert.equal(url, primary + listPage + page);
    assert.equal(options.method, 'POST');
    assert.equal(options.body, '');
    assert.equal(options.headers.Cookie, 'remix_userid=42; remix_userkey=manual-key');
    assert.equal(options.headers.source, undefined);
    assert.doesNotMatch(JSON.stringify([rows, h.writes, h.logs]), /private note|manual-key/);
  }
  assert.equal((await h.source.getDiscoverItems('booklist:527', 3)).length, 0);
  assert.equal(h.apiCalls().length, 3);
});

test('a restored list button checks membership, guards invalid paths and rejects repeated pages', async t => {
  const h = harness(t, { secrets: signedIn, fetch: async url => url.endsWith(listIndex) ? listReply()
    : json({ success: 1, books: [{ book }], pagination: { current: 1 } }) });
  for (const id of ['booklist:../1', 'booklist:0', 'booklist:527?x=1', 'booklist:527/foo']) {
    assert.equal((await h.source.getDiscoverItems(id, 1)).length, 0);
  }
  assert.equal(h.calls.length, 0);
  assert.equal((await h.source.getDiscoverItems('booklist:527', 1)).length, 1);
  assert.equal((await h.source.getDiscoverItems('booklist:527', 2)).length, 0);
  h.secure.set('user_id', '99');
  h.cinder.fetch = async url => { assert.ok(url.endsWith(listIndex)); return listReply([]); };
  assert.equal((await h.source.getDiscoverItems('booklist:527', 1)).length, 0);
});

test('an expired saved session is renewed once for the private list index', async t => {
  const h = harness(t, { ...account, secrets: { ...account.secrets, ...signedIn }, fetch: async (url, options) =>
    url.endsWith('/login') ? login() : options.headers.Cookie.includes('new-key') ? listReply() : denied() });
  assert.ok((await sectionIds(h)).includes('booklist:527'));
  assert.deepEqual(h.apiCalls().map(c => c.url.slice(primary.length)), [listIndex, '/eapi/user/login', listIndex]);
});

test('a private list page retries the same page on expiry and respects a final next=false', async t => {
  const h = harness(t, { ...account, secrets: { ...account.secrets, ...signedIn }, fetch: async (url, options) => {
    if (url.endsWith(listIndex)) return listReply();
    if (url.endsWith('/login')) return login();
    return options.headers.Cookie.includes('new-key')
      ? json({ success: 1, books: [{ book }], pagination: { current: '2', next: false } }) : denied(401);
  } });
  await h.source.getDiscoverSections();
  assert.equal((await h.source.getDiscoverItems('booklist:527', 2))[0].id, 'zlibrary:123');
  assert.equal((await h.source.getDiscoverItems('booklist:527', 3)).length, 0);
  assert.deepEqual(h.apiCalls().map(c => c.url.slice(primary.length)), [listIndex, listPage + '2', '/eapi/user/login', listPage + '2']);
});

for (const switchAt of ['list index', 'book page']) {
  test('discards private data when the account changes during the ' + switchAt, async t => {
    const h = harness(t, { secrets: signedIn, fetch: async url => {
      const index = url.endsWith(listIndex);
      if (index === (switchAt === 'list index')) h.secure.set('user_id', '43');
      return index ? listReply() : json({ success: 1, books: [{ book }] });
    } });
    const ids = await sectionIds(h);
    if (switchAt === 'list index') assert.deepEqual(ids, standard);
    else assert.equal((await h.source.getDiscoverItems('booklist:527')).length, 0);
  });
}

test('an unavailable, empty or slow list index never takes down the original browse buttons', async t => {
  let now = 0;
  for (const reply of [listReply([]), good(), json({ success: 1, list: {} }), challenge(), json({}, 429), new Error('offline'), 'slow']) {
    const h = harness(t, { values: { automatic_mirrors: false }, secrets: signedIn, clock: () => now, fetch: async () => {
      if (reply === 'slow') { now += 9000; return listReply(); }
      if (reply instanceof Error) throw reply;
      return reply;
    } });
    assert.deepEqual(await sectionIds(h), standard);
    assert.equal(h.apiCalls().length, 1);
  }
});

test('pasted session key is read only from secure storage and bypasses password login', async t => {
  const h = harness(t, { values: { remix_userid: '42' }, secrets: { remix_userkey: 'secret-key' } });
  const result = await h.source.resolve(item);
  assert.match(result.headers.Cookie, /remix_userid=42; remix_userkey=secret-key/);
  assert.equal(h.apiCalls().length, 1); assert.equal(h.secureWrites.length, 0);
  assert.equal((await h.source.getSettings()).find(s => s.id === 'remix_userkey').type, 'password');
});
test('legacy cached session still resolves an old saved result with required download headers', async t => {
  const h = harness(t, { secrets: { user_id: '12', user_key: 'legacy-key' } });
  const result = await h.source.resolve(Object.freeze(item));
  assert.equal(result.url, primary + '/files/book.epub'); assert.equal(result.fileName, 'Example.epub');
  assert.match(result.headers.Cookie, /legacy-key/); assert.equal(result.headers.Referer, primary + '/');
});
test('expired account session reconnects once, preserving secure store keys', async t => {
  let downloads = 0;
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'password', user_id: '12', user_key: 'old-key' }, fetch: async url => {
    if (url.endsWith('/login')) return json({ success: 1, user: { id: 12, remix_userkey: 'new-key' } });
    if (++downloads === 1) return json({ error: 'authentication required' }, 401);
    return json({ success: 1, file: { downloadLink: primary + '/file.epub' } });
  } });
  assert.match((await h.source.resolve(item)).headers.Cookie, /new-key/);
  assert.equal(h.apiCalls().filter(c => c.url.endsWith('/login')).length, 1);
  assert.equal(h.secure.get('user_key'), 'new-key');
  assert.equal(h.secure.get('session_email_v1'), 'reader@example.test');
});
test('rejected manual keys are actionable and never cause password login or mirror cycling', async t => {
  const h = harness(t, { values: { remix_userid: '42' }, secrets: { remix_userkey: 'expired' }, fetch: async () => json({ error: 'authentication required' }, 401) });
  await assert.rejects(h.source.resolve(item), /Update or clear/); assert.equal(h.apiCalls().length, 1);
});
test('invalid credentials stop after the two distinct login protocols, without mirror cycling', async t => {
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'private-password' }, fetch: async () => json({ success: 0, error: 'wrong password' }) });
  await assert.rejects(h.source.resolve(item), /rejected the sign-in/);
  assert.equal(h.apiCalls().length, 2); assert.equal(h.secureWrites.length, 0);
  assert.ok(h.apiCalls().every(call => call.url.startsWith(primary)));
  assert.ok(h.apiCalls()[1].url.endsWith('/rpc.php'));
  assert.ok(!JSON.stringify(h.writes).includes('private-password'));
});
test('parallel downloads share one login', async t => {
  let finish; const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'password' }, fetch: async url => {
    if (url.endsWith('/login')) return new Promise(resolve => { finish = resolve; });
    return json({ success: 1, file: { downloadLink: primary + '/file.epub' } });
  } });
  const one = h.source.resolve(item), two = h.source.resolve(item);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.apiCalls().filter(c => c.url.endsWith('/login')).length, 1);
  finish(json({ success: 1, user: { id: 12, remix_userkey: 'new-key' } }));
  assert.equal((await Promise.all([one, two])).length, 2);
});
test('account changes during login cannot save the old account response', async t => {
  let finish; const h = harness(t, { values: { email: 'old@example.test' }, secrets: { motdepasse: 'password' }, fetch: async () => new Promise(resolve => { finish = resolve; }) });
  const pending = h.source.resolve(item); await new Promise(resolve => setImmediate(resolve));
  h.store.set('email', 'new@example.test'); finish(json({ success: 1, user: { id: 12, remix_userkey: 'old-account-key' } }));
  await assert.rejects(pending, /Account settings changed/); assert.equal(h.secureWrites.length, 0);
});
test('expired session does not break anonymous search or force login', async t => {
  const h = harness(t, { secrets: { user_id: '12', user_key: 'old-key' }, fetch: async (_url, opts) => opts.headers.Cookie ? json({ error: 'authentication required' }, 401) : good() });
  assert.equal((await h.source.search('Example', 1)).length, 1); assert.equal(h.apiCalls().length, 2);
  assert.ok(h.apiCalls().every(c => !c.url.endsWith('/login')));
});
for (const data of [{ success: 1, file: { allowDownload: false } }, { success: 0, message: 'Daily download limit exceeded' }]) {
  test('quota refusal stops all mirror/login/browser retries', async t => {
    const h = harness(t, { secrets: { user_id: '12', user_key: 'key' }, fetch: async () => json(data), browser: async () => { throw Error('must not open'); } });
    await assert.rejects(h.source.resolve(item), /daily.*limit/); assert.equal(h.apiCalls().length, 1); assert.equal(h.browserCalls.length, 0);
  });
}
test('JSON rate limit does not multiply requests across mirrors', async t => {
  const h = harness(t, { fetch: async () => json({ error: 'rate limit' }, 429) });
  await assert.rejects(h.source.search('Example', 1), /limiting requests/); assert.equal(h.apiCalls().length, 1);
});
test('plain HTML rate limit and JSON quota on HTTP 403 do not trigger authentication or mirror retries', async t => {
  for (const response of [{ status: 429, data: '<html>Too many requests</html>' }, json({ error: 'Daily download limit exceeded' }, 403)]) {
    const h = harness(t, { secrets: { user_id: '12', user_key: 'key' }, fetch: async () => response });
    await assert.rejects(h.source.resolve(item), /limiting requests|daily.*limit/);
    assert.equal(h.apiCalls().length, 1);
  }
});
test('browser fallback uses GET only, stays optional, and decodes JSON in a pre element', async t => {
  const h = harness(t, { values: { automatic_mirrors: 'false' }, fetch: async () => challenge(), browser: async () => ({ status: 200, data: '<html><pre>response</pre></html>' }) });
  h.cinder.parseHTML = () => ({ querySelector: () => ({ text: () => JSON.stringify({ success: 1, books: [book] }) }) });
  assert.equal((await h.source.getDiscoverItems('populaires', 1)).length, 1);
  assert.equal(h.browserCalls.length, 1); assert.equal(h.browserCalls[0].options.headers['X-Cinder-Suppress-Interactive'], '1');
  await assert.rejects(h.source.search('Example', 1), /verification/); assert.equal(h.browserCalls.length, 2);
  assert.equal(h.browserCalls[1].url, primary + '/');
  assert.equal(h.browserCalls[1].options.method, 'GET');
  assert.equal(h.browserCalls[1].options.body, undefined);
});
test('older host without browser API or clearTimeout still searches and resolves', async t => {
  const h = harness(t, { noClearTimeout: true, secrets: { user_id: '12', user_key: 'key' } });
  assert.equal((await h.source.search('Example', 1)).length, 1); assert.equal((await h.source.resolve(item)).fileName, 'Example.epub');
});
test('browser failure retains manual verification and configured domain in settings', async t => {
  const h = harness(t, { values: { automatic_mirrors: 'false' }, fetch: async () => challenge(), browser: async () => challenge() });
  await assert.rejects(h.source.getDiscoverItems('populaires', 1), /verification/);
  const settings = await h.source.getSettings(); assert.equal(settings.find(s => s.id === 'verify_website').url, primary);
});
test('settings remain editable when the stored domain is malformed', async t => {
  const h = harness(t, { values: { domaine: 'https://bad@domain.test/path' } });
  assert.ok((await h.source.getSettingsAsync()).find(s => s.id === 'domaine'));
  await assert.rejects(h.source.search('Example', 1), /valid HTTPS/);
  assert.equal(h.calls.length, 0);
});

test('newer hosts can load the verification URL from saved settings without any network requests', async t => {
  const h = harness(t); const settings = await h.source.getSettingsAsync();
  assert.equal(settings.find(s => s.id === 'verify_website').url, primary);
  assert.equal(h.calls.length, 0);
});
test('the shared budget stops hanging requests and no late response starts another mirror', async t => {
  let finish; const h = harness(t, { values: { automatic_mirrors: 'false' }, fetch: () => new Promise(resolve => { finish = resolve; }) });
  const run = h.source._run; h.source._run = function (_budget, options, work) { return run.call(this, 20, options, work); };
  const keepAlive = setTimeout(() => {}, 1000);
  await assert.rejects(h.source.search('Example', 1), /timed out/); clearTimeout(keepAlive);
  finish(challenge()); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.apiCalls().length, 1); assert.equal(h.writes.length, 0);
});
test('cancelled operations start no network requests', async t => {
  const h = harness(t); await assert.rejects(h.source.search('Example', 1, null, { signal: { aborted: true } }), /cancelled/);
  assert.equal(h.calls.length, 0);
});
test('a failed cache write cannot turn a successful request into a failed search', async t => {
  const h = harness(t); h.cinder.store.set = async () => { throw Error('disk failure'); };
  assert.equal((await h.source.search('Example', 1)).length, 1);
});
test('download cookies stay on the mirror and its subdomains, never unrelated signed hosts', async t => {
  for (const [link, sendCookie] of [[primary + '/file.epub', true], [backup + '/file.epub', true], ['https://files.primary.example.test/file.epub', true], ['https://signed.example.test/file.epub?token=opaque', false], ['https://evilprimary.example.test/file.epub', false], ['/file.epub', true]]) {
    const h = harness(t, { secrets: { user_id: '12', user_key: 'private-key' }, fetch: async () => json({ success: 1, file: { downloadLink: link } }) });
    const result = await h.source.resolve(item); assert.equal(Boolean(result.headers.Cookie), sendCookie, link);
    assert.ok(!h.logs.join(' ').includes('private-key'));
  }
});
for (const link of ['http://unsafe.example.test/file.epub', 'javascript:alert(1)', 'https://user:pass@host.example.test/file.epub', 'https://host.example.test/file\nepub']) {
  test('rejects unsafe download link ' + JSON.stringify(link), async t => {
    const h = harness(t, { secrets: { user_id: '12', user_key: 'key' }, fetch: async () => json({ success: 1, file: { downloadLink: link } }) });
    await assert.rejects(h.source.resolve(item), /invalid download link/);
  });
}

test('a remembered working mirror does not rewrite the cache on each search', async t => {
  const h = harness(t, { values: { working_mirror_v1: JSON.stringify({ preferred: primary, base: primary }) } });
  await h.source.search('Example', 1);
  assert.equal(h.writes.filter(write => write.key === 'working_mirror_v1').length, 0);
});

test('manual website clearance is combined with explicit account keys on the same origin only', async t => {
  const h = harness(t, { values: { remix_userid: '42' }, secrets: { remix_userkey: 'manual-key' } });
  const origins = [];
  h.cinder.getBrowserSessionHeaders = async origin => { origins.push(origin); return { Cookie: 'remix_userid=99; remix_userkey=other-key; cf_clearance=verified' }; };
  const result = await h.source.resolve(item);
  assert.match(h.apiCalls()[0].options.headers.Cookie, /cf_clearance=verified/);
  assert.match(result.headers.Cookie, /remix_userid=42; remix_userkey=manual-key/);
  assert.ok(!result.headers.Cookie.includes('other-key'));
  assert.ok(origins.every(origin => origin === primary));
});

test('failed optional browser-cookie lookup never breaks old API downloads', async t => {
  const h = harness(t, { secrets: { user_id: '12', user_key: 'key' } });
  h.cinder.getBrowserSessionHeaders = async () => { throw Error('missing native support'); };
  assert.equal((await h.source.resolve(item)).fileName, 'Example.epub');
});

test('challenged search warms the public origin then retries the exact POST with fresh cookies', async t => {
  let cleared = false;
  const h = harness(t, { values: { automatic_mirrors: 'false', langues: 'english', preferred_format: 'epub' },
    fetch: async (_url, options) => options.headers.Cookie === 'cf_clearance=fresh' ? good() : challenge(),
    browser: async () => { cleared = true; return { status: 200, data: '<html><body>Catalogue</body></html>' }; } });
  h.cinder.getBrowserSessionHeaders = async base => { assert.equal(base, primary); return cleared ? { Cookie: 'cf_clearance=fresh' } : {}; };
  assert.equal((await h.source.search('Private & query', 3)).length, 1);
  assert.equal(h.browserCalls.length, 1);
  const request = h.browserCalls[0];
  assert.equal(request.url, primary + '/'); assert.equal(request.options.method, 'GET');
  assert.equal(request.options.body, undefined); assert.equal(request.options.headers.Cookie, undefined);
  assert.equal(request.options.headers['Content-Type'], undefined);
  assert.equal(request.options.headers['User-Agent'], h.apiCalls()[0].options.headers['User-Agent']);
  assert.equal(request.options.headers['X-Cinder-Suppress-Interactive'], '1');
  assert.ok(request.options.timeout <= 5000);
  assert.equal(h.apiCalls().length, 2);
  assert.equal(h.apiCalls()[0].options.body, h.apiCalls()[1].options.body);
  assert.equal(h.apiCalls()[1].options.method, 'POST');
  assert.ok(!JSON.stringify(request).includes('Private'));
});

test('challenged sign-in retries privately and preserves explicit account keys for download', async t => {
  let cleared = false;
  const h = harness(t, { values: { automatic_mirrors: 'false', email: 'user@example.test' }, secrets: { motdepasse: 'secret-password' },
    fetch: async (url, options) => {
      if (!cleared || !options.headers.Cookie?.includes('cf_clearance=fresh')) return challenge();
      if (url.endsWith('/login')) return json({ success: 1, user: { id: 12, remix_userkey: 'new-key' } });
      assert.match(options.headers.Cookie, /remix_userid=12; remix_userkey=new-key/);
      return json({ success: 1, file: { downloadLink: primary + '/book.epub' } });
    }, browser: async () => { cleared = true; return { status: 200, data: '<html>Catalogue</html>' }; } });
  h.cinder.getBrowserSessionHeaders = async () => cleared ? { Cookie: 'cf_clearance=fresh; remix_userid=99; remix_userkey=stale-key' } : {};
  assert.equal((await h.source.resolve(item)).fileName, 'Example.epub');
  assert.equal(h.browserCalls.length, 1);
  assert.ok(!JSON.stringify(h.browserCalls).includes('secret-password'));
  assert.ok(!JSON.stringify(h.browserCalls).includes('user@example.test'));
  assert.equal(h.apiCalls()[0].options.body, h.apiCalls()[1].options.body);
  assert.equal(h.secure.get('user_key'), 'new-key');
});

test('healthy API and successful mirror fallback never start browser warm-up', async t => {
  for (const primaryFails of [false, true]) {
    const h = harness(t, { fetch: async url => primaryFails && url.startsWith(primary) ? challenge() : good(), browser: async () => { throw Error('unexpected browser'); } });
    assert.equal((await h.source.search('Example', 1)).length, 1);
    assert.equal(h.browserCalls.length, 0);
  }
});

for (const response of [challenge(), { status: 0, data: '' }, { status: 200, data: '' }, { status: 200, data: '  ' }, { status: 503, data: '<html>Unavailable</html>' }]) {
  test('unsuccessful warm-up leaves manual verification available: ' + response.status + '/' + response.data.length, async t => {
    const h = harness(t, { values: { automatic_mirrors: 'false' }, fetch: async () => challenge(), browser: async () => response });
    await assert.rejects(h.source.search('Example', 1), /Verify Website/);
    assert.equal(h.apiCalls().length, 1); assert.equal(h.browserCalls.length, 1);
    assert.equal((await h.source.getSettingsAsync()).find(s => s.id === 'verify_website').url, primary);
  });
}

test('a browser transport rejection stays an actionable verification error', async t => {
  const h = harness(t, { values: { automatic_mirrors: 'false' }, fetch: async () => challenge(), browser: async () => { throw Error('native browser unavailable'); } });
  await assert.rejects(h.source.search('Example', 1), /Verify Website/);
  assert.equal(h.apiCalls().length, 1); assert.equal(h.source._browserTask, null);
});

test('persistent challenge after warm-up retries only once', async t => {
  const h = harness(t, { values: { automatic_mirrors: 'false' }, fetch: async () => challenge(), browser: async () => ({ status: 200, data: '<html>Home</html>' }) });
  await assert.rejects(h.source.search('Example', 1), /Verify Website/);
  assert.equal(h.apiCalls().length, 2); assert.equal(h.browserCalls.length, 1);
  assert.ok(!h.writes.some(write => write.key === 'working_mirror_v1'));
});

test('quota or rate limit on the retried POST never starts another fallback', async t => {
  for (const response of [json({ success: 0, message: 'Daily download limit exceeded' }), json({ error: 'rate limited' }, 429)]) {
    let cleared = false;
    const h = harness(t, { values: { automatic_mirrors: 'false' }, fetch: async () => cleared ? response : challenge(), browser: async () => { cleared = true; return { status: 200, data: '<html>Home</html>' }; } });
    await assert.rejects(h.source.search('Example', 1), /daily.*limit|limiting requests/);
    assert.equal(h.apiCalls().length, 2); assert.equal(h.browserCalls.length, 1);
  }
});

test('in-flight warm-up is shared for one origin and blocked for a different origin', async t => {
  let finish;
  const h = harness(t, { browser: () => new Promise(resolve => { finish = resolve; }) });
  const ctx = () => ({ deadline: Date.now() + 13500 });
  const first = h.source._warmPostOrigin(primary, ctx());
  const second = h.source._warmPostOrigin(primary, ctx());
  assert.equal(await h.source._warmPostOrigin(backup, ctx()), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.browserCalls.length, 1);
  finish({ status: 200, data: '<html>Home</html>' });
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(h.source._browserTask, null); assert.equal(h.source._warmupTask, null);
});

test('deadline/cancellation during warm-up prevents a late POST or remembered mirror', async t => {
  for (const cancel of [false, true]) {
    const signal = { aborted: false };
    let now = Date.now();
    const h = harness(t, { values: { automatic_mirrors: 'false' }, clock: () => now, fetch: async () => challenge(),
      browser: async () => { if (cancel) signal.aborted = true; else now += 14000; return { status: 200, data: '<html>Home</html>' }; } });
    await assert.rejects(h.source.search('Example', 1, null, { signal }), /cancelled|timed out/);
    assert.equal(h.apiCalls().length, 1); assert.equal(h.browserCalls.length, 1);
    assert.equal(h.writes.length, 0);
  }
});

test('slow failing mirrors reserve time for warm-up and a POST retry inside the search budget', async t => {
  let now = Date.now(), cleared = false;
  const h = harness(t, { clock: () => now, fetch: async url => {
    if (url.startsWith(primary)) { if (cleared) return good(); now += 1000; return challenge(); }
    now += 5000; return { status: 503, data: 'Unavailable' };
  }, browser: async (_url, options) => { assert.ok(options.timeout <= 3500); now += options.timeout; cleared = true; return { status: 200, data: '<html>Home</html>' }; } });
  h.source._SEEDS = [primary, backup, 'https://another.example.test'];
  assert.equal((await h.source.search('Example', 1)).length, 1);
  assert.equal(h.apiCalls().length, 3);
  assert.ok(!h.apiCalls().some(call => call.url.startsWith('https://another.example.test')));
});

test('older hosts without cookie accessor can reuse their own browser cookie jar', async t => {
  let cleared = false;
  const h = harness(t, { noClearTimeout: true, values: { automatic_mirrors: 'false' }, fetch: async () => cleared ? good() : challenge(), browser: async () => { cleared = true; return { status: 200, data: '<html>Home</html>' }; } });
  assert.equal((await h.source.search('Example', 1)).length, 1);
  assert.equal(h.apiCalls().length, 2);
});

test('network-only failures and ordinary empty results do not start browser verification', async t => {
  for (const response of [{ status: 503, data: 'Unavailable' }, json({ success: 1, books: [] })]) {
    const h = harness(t, { values: { automatic_mirrors: 'false' }, fetch: async () => response, browser: async () => { throw Error('unexpected'); } });
    if (response.status === 503) await assert.rejects(h.source.search('Example', 1));
    else assert.deepEqual(plain(await h.source.search('Example', 1)), []);
    assert.equal(h.browserCalls.length, 0);
  }
});

test('domain selector offers Auto and known mirrors without typing, and preserves saved custom origins', async t => {
  const h = harness(t, { values: { domaine: 'https://saved.example.test/eapi', mirror_cache_v1: JSON.stringify({ at: Date.now(), domains: ['https://cached.example.test', 'http://invalid.example.test', 'https://cached.example.test'] }) } });
  const settings = await h.source.getSettingsAsync();
  const domain = settings.find(setting => setting.id === 'domaine');
  assert.equal(domain.type, 'select'); assert.equal(domain.defaultValue, '');
  assert.ok(domain.options.some(option => option.label === 'Auto (recommended)' && option.value === ''));
  assert.ok(domain.options.some(option => option.value === 'backup.example.test'));
  assert.ok(domain.options.some(option => option.value === 'https://saved.example.test/eapi'));
  assert.equal(domain.options.filter(option => option.value === 'cached.example.test').length, 1);
  assert.ok(!domain.options.some(option => option.value.includes('invalid.example.test')));
  assert.ok(domain.options.some(option => option.value === 'custom'));
  assert.equal(h.store.get('domaine'), 'https://saved.example.test/eapi');
  assert.equal(h.calls.length, 0);
});

test('Auto selects working mirrors even when the old selected-mirror fallback toggle was off', async t => {
  const h = harness(t, { values: { domaine: '', automatic_mirrors: 'false' }, fetch: async url => url.startsWith('https://z-library.ec') ? challenge() : good() });
  assert.equal((await h.source.search('Example', 1)).length, 1);
  assert.equal(h.apiCalls().length, 2);
  const remembered = JSON.parse(h.store.get('working_mirror_v1'));
  assert.equal(remembered.base, primary);
  const settings = await h.source.getSettingsAsync();
  assert.equal(settings.find(setting => setting.id === 'verify_website').url, primary);
});

test('optional custom domain is used only after Custom is selected', async t => {
  const h = harness(t, { values: { domaine: 'custom', custom_domain: 'https://custom.example.test/eapi', automatic_mirrors: 'false' } });
  await h.source.search('Example', 1);
  assert.equal(h.apiCalls()[0].url, 'https://custom.example.test/eapi/book/search');
  h.store.set('domaine', primary);
  await h.source.search('Example', 1);
  assert.equal(h.apiCalls()[1].url, primary + '/eapi/book/search');
});

test('live-shaped HTTP 400 Please login refreshes an expired session and retries the file once', async t => {
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'password', user_id: '12', user_key: 'old-key' }, fetch: async (url, options) => {
    if (url.endsWith('/login')) return json({ success: 1, user: { id: 12, remix_userkey: 'new-key' } });
    return options.headers.Cookie.includes('new-key') ? json({ success: 1, file: { downloadLink: primary + '/file.epub' } }) : json({ success: 0, error: 'Please login' }, 400);
  } });
  assert.match((await h.source.resolve(item)).headers.Cookie, /new-key/);
  assert.equal(h.apiCalls().filter(call => call.url.endsWith('/file')).length, 2);
  assert.equal(h.apiCalls().filter(call => call.url.endsWith('/login')).length, 1);
  assert.equal(h.apiCalls().filter(call => call.url.endsWith('/rpc.php')).length, 0);
});

test('expired manual keys on HTTP 400 are actionable without attempting password login', async t => {
  const h = harness(t, { values: { remix_userid: '42' }, secrets: { remix_userkey: 'expired-key' }, fetch: async () => json({ success: 0, error: 'Please login' }, 400) });
  await assert.rejects(h.source.resolve(item), /Update or clear/);
  assert.equal(h.apiCalls().length, 1);
});

test('ordinary HTTP 400 book errors never trigger a login', async t => {
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'password', user_id: '12', user_key: 'key' }, fetch: async () => json({ success: 0, error: 'Invalid book id' }, 400) });
  await assert.rejects(h.source.resolve(item), /HTTP 400.*download link/);
  assert.equal(h.apiCalls().length, 1);
});

test('API login HTTP 400 falls back to the website form and stores its response-shaped session', async t => {
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: ' private & password ' }, fetch: async (url, options) => {
    if (url.endsWith('/eapi/user/login')) return json({ success: 0, error: 'Authorization failed' }, 400);
    if (url.endsWith('/rpc.php')) {
      assert.deepEqual(Object.fromEntries(new URLSearchParams(options.body)), { isModal: 'true', email: 'reader@example.test', password: ' private & password ', site_mode: 'books', action: 'login', gg_json_mode: '1', redirectUrl: primary + '/' });
      assert.equal(options.method, 'POST'); assert.equal(options.headers.Origin, primary); assert.equal(options.headers.Referer, primary + '/');
      return json({ errors: [], response: { user_id: 42, user_key: 'website-key' } });
    }
    assert.match(options.headers.Cookie, /remix_userid=42; remix_userkey=website-key/);
    return json({ success: 1, file: { downloadLink: primary + '/file.epub' } });
  } });
  assert.match((await h.source.resolve(item)).headers.Cookie, /website-key/);
  assert.equal(h.secure.get('user_id'), '42'); assert.equal(h.secure.get('user_key'), 'website-key');
  assert.equal(h.apiCalls().length, 3); assert.equal(h.browserCalls.length, 0);
  assert.ok(!JSON.stringify(h.writes).includes('private & password'));
});

test('both rejected login endpoints return a sign-in error rather than HTTP 400 or mirror retries', async t => {
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'incorrect-password' }, fetch: async url => url.endsWith('/login')
    ? json({ success: 0, error: 'Incorrect email or password' }, 400)
    : json({ errors: [], response: { validationError: true, fields: ['email', 'password'], message: 'Incorrect email or password' } }) });
  await assert.rejects(h.source.resolve(item), /rejected the sign-in/);
  assert.equal(h.apiCalls().length, 2); assert.equal(h.secureWrites.length, 0);
});

for (const [status, data] of [[400, { success: 0, error: 'Too many logins #2. Try again later.' }], [200, { errors: [{ message: 'Too many logins #2. Try again later.' }] }], [429, { error: 'rate limit' }], [403, { error: 'Login limit exceeded' }]]) {
  test('login rate limits stop before the alternate endpoint on HTTP ' + status, async t => {
    const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'password' }, fetch: async () => json(data, status) });
    await assert.rejects(h.source.resolve(item), /limiting requests or sign-ins/);
    assert.equal(h.apiCalls().length, 1); assert.equal(h.secureWrites.length, 0);
  });
}

test('website-login rate limit stops without sending another credential request', async t => {
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'password' }, fetch: async url => url.endsWith('/login')
    ? json({ success: 0, error: 'Authorization failed' }, 400)
    : json({ errors: [{ message: 'Too many logins #2. Try again later.' }] }) });
  await assert.rejects(h.source.resolve(item), /limiting requests or sign-ins/);
  assert.equal(h.apiCalls().length, 2); assert.equal(h.secureWrites.length, 0);
});

test('simultaneous resolves share the alternate login too', async t => {
  let finish;
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'password' }, fetch: async url => {
    if (url.endsWith('/login')) return json({ success: 0, error: 'Authorization failed' }, 400);
    if (url.endsWith('/rpc.php')) return new Promise(resolve => { finish = resolve; });
    return json({ success: 1, file: { downloadLink: primary + '/file.epub' } });
  } });
  const first = h.source.resolve(item), second = h.source.resolve(item);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.apiCalls().filter(call => call.url.endsWith('/rpc.php')).length, 1);
  finish(json({ errors: [], response: { user_id: 42, user_key: 'website-key' } }));
  assert.equal((await Promise.all([first, second])).length, 2);
});

test('account changes before alternate login prevent sending the old credentials again', async t => {
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'password' } });
  h.cinder.fetch = async url => { h.calls.push({ url }); h.store.set('email', 'changed@example.test'); return json({ success: 0, error: 'Authorization failed' }, 400); };
  h.store.set('automatic_mirrors', 'false');
  await assert.rejects(h.source.resolve(item), /Account settings changed/);
  assert.equal(h.apiCalls().length, 1); assert.equal(h.secureWrites.length, 0);
});

test('alternate website login preserves the silent warm-up and manual verification path', async t => {
  let clear = false;
  const h = harness(t, { values: { email: 'reader@example.test' }, secrets: { motdepasse: 'password' }, fetch: async url => {
    if (url.endsWith('/login')) return json({ success: 0, error: 'Authorization failed' }, 400);
    if (url.endsWith('/rpc.php')) return clear ? json({ errors: [], response: { user_id: 42, user_key: 'website-key' } }) : challenge();
    return json({ success: 1, file: { downloadLink: primary + '/file.epub' } });
  }, browser: async () => { clear = true; return { status: 200, data: '<html>Home</html>' }; } });
  assert.match((await h.source.resolve(item)).headers.Cookie, /website-key/);
  assert.equal(h.apiCalls().filter(call => call.url.endsWith('/rpc.php')).length, 2);
  assert.equal(h.browserCalls.length, 1);
  assert.ok(!JSON.stringify(h.browserCalls).includes('password'));
});
