const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const app = process.env.CINDER_APP || [path.resolve(root, '../cinder'), path.resolve(root, '../..')]
  .find(dir => fs.existsSync(path.join(dir, 'src/extensions/HTMLParser.ts')));
if (!app) throw new Error('Set CINDER_APP to a Cinder checkout to run the extension tests.');
const appRequire = createRequire(path.join(app, 'package.json'));
const ts = appRequire('typescript');
const parser = { exports: {} };
const parserSource = fs.readFileSync(path.join(app, 'src/extensions/HTMLParser.ts'), 'utf8');
vm.runInNewContext(ts.transpileModule(parserSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { exports: parser.exports, require: appRequire });
const script = fs.readFileSync(path.join(root, 'magazinelib.js'), 'utf8');
const base = 'https://magazinelib.com';
const issue = base + '/all/arts-and-design-december/';
const file = 'https://psv4.userapi.com/s/v1/example/Issue.pdf';
const cdnCover = base + '/wp-content/uploads/2026/11/art.webp';
const html = '<div class="vk-att-item"><a href="https://t.me/another">Telegram</a></div>' +
  '<div class="vk-att-item"><a href="/login/admin-ajax.php?action=vkpd_file&amp;id=42&amp;doc_id=557&amp;file=Issue.pdf">' +
  'Issue.pdf</a><div>2.5 MB</div></div>';
const post = {
  id: 42, title: { rendered: 'Arts &amp; Design &#8211; December' }, link: issue,
  content: { rendered: html }, _embedded: { 'wp:featuredmedia': [{ source_url: cdnCover }] },
};
const vk = { docId: 557, docExt: 'pdf', docTitle: 'Arts; design.pdf', docSize: 12345, docUrl: file };
const vkPage = data => '<button onclick="return Docs.saveDoc()">Download file</button><script>Docs.initDoc(' +
  JSON.stringify(data).replaceAll('/', '\\/') + ')</script>';
const response = data => ({ status: 200, data: typeof data === 'string' ? data : JSON.stringify(data) });

function load(fetch) {
  const context = vm.createContext({ cinder: { fetch, parseHTML: parser.exports.parseHTML }, URL });
  vm.runInContext(script, context);
  return context.__cinderExport;
}

test('catalog search encodes its query, pages from one and carries issue identity and artwork', async () => {
  const urls = [];
  const source = load(async (url, options) => {
    urls.push(new URL(url));
    assert.equal(options.signal, 'abort-signal');
    return response([post, { id: 53, title: { rendered: 'Invalid' }, link: 'https://other.example/a/' }]);
  });
  const rows = await source.search('Art & design', 2, {}, { signal: 'abort-signal' });
  assert.equal(source.excludeFromDefaultMetadataProviders, false);
  assert.deepEqual(Array.from(source.contentTypes), ['magazine']);
  assert.equal(urls[0].searchParams.get('search'), 'Art & design');
  assert.equal(urls[0].searchParams.get('page'), '2');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, '42');
  assert.equal(rows[0].title, 'Arts & Design – December');
  assert.equal(rows[0].cover, cdnCover);
  assert.equal(rows[0].contentType, 'magazine');
  assert.equal((await source.search('   ')).length, 0);
  assert.equal(urls.length, 1);
});

test('discovery uses category IDs and distinguishes exhaustion from a failed API request', async () => {
  const urls = [];
  const source = load(async url => {
    urls.push(new URL(url));
    return { status: 400, data: '{"code":"rest_post_invalid_page_number"}' };
  });
  assert.ok((await source.getDiscoverSections()).some(section => section.id === 'science'));
  assert.equal((await source.getDiscoverItems('science', 2)).length, 0);
  assert.equal(urls[0].searchParams.get('categories'), '7864');
  await source.getDiscoverItems('latest', 1);
  assert.equal(urls[1].searchParams.has('search') || urls[1].searchParams.has('categories'), false);
  assert.equal((await source.getDiscoverItems('constructor')).length, 0);
  assert.equal(urls.length, 2);
  await assert.rejects(load(async () => ({ status: 429, data: '' })).getDiscoverItems('latest'), /limiting requests.*later/);
});

test('details and resolution follow the selected public document using its issue referrer', async () => {
  const calls = [];
  const source = load(async (url, init) => {
    calls.push(url);
    if (url.includes('/wp-json/')) return response(post);
    assert.equal(new URL(url).searchParams.get('id'), '42');
    assert.equal(new URL(url).searchParams.get('doc_id'), '557');
    assert.equal(init.headers.Referer, issue);
    return response(vkPage(vk));
  });
  assert.equal((await source.getBookDetails('42')).size, '2.5 MB');
  const result = await source.resolve({ id: '42', url: 'https://example.com/untrusted' });
  assert.equal(result.url, file);
  assert.equal(result.fileName, 'Arts & Design – December.pdf');
  assert.equal(result.fileSize, 12345);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(url => new URL(url).hostname === 'magazinelib.com'));
});

test('invalid issue identity, foreign or mismatched attachment, missing file and non-PDF links fail safely', async () => {
  await assert.rejects(load(() => assert.fail()).resolve({ id: '../../admin' }), /Invalid MagazineLib/);
  await assert.rejects(load(async () => response({ ...post, id: 99 })).getBookDetails('42'), /selected issue/);
  for (const attachment of [html.replace('id=42', 'id=99'), html.replace('/login/', 'https://evil.example/login/'), '', html.replace('Issue.pdf</a>', 'Issue.exe</a>')]) {
    const source = load(async () => response({ ...post, content: { rendered: attachment } }));
    await assert.rejects(source.resolve({ id: '42' }), /does not list a public PDF/);
  }
  for (const data of [{ ...vk, docId: 1 }, { ...vk, docExt: 'exe' }, { ...vk, docUrl: file.replace('userapi.com', 'userapi.com.bad.example') }, { ...vk, docTitle: 'Issue.zip' }]) {
    const source = load(async url => url.includes('/wp-json/') ? response(post) : response(vkPage(data)));
    await assert.rejects(source.resolve({ id: '42' }), /no available public PDF/);
  }
  const expired = load(async url => url.includes('/wp-json/') ? response(post) : response('<p>Document deleted</p>'));
  await assert.rejects(expired.resolve({ id: '42' }), /no available public PDF/);
  const preview = load(async url => url.includes('/wp-json/') ? response(post) : response(vkPage(vk).replace('<button ', '<button disabled ')));
  await assert.rejects(preview.resolve({ id: '42' }), /no available public PDF/);
  const limited = load(async url => url.includes('/wp-json/') ? response(post) : { status: 429, headers: { 'Retry-After': '826' } });
  await assert.rejects(limited.resolve({ id: '42' }), /limiting requests.*14 minutes/);
});

test('opt-in live public issue search and native-style direct PDF response', { skip: !process.env.MAGAZINELIB_LIVE }, async () => {
  const source = load(async (url, opts) => {
    const reply = await fetch(url, { headers: opts.headers, signal: AbortSignal.timeout(20000) });
    return { status: reply.status, url: reply.url, data: await reply.text() };
  });
  const query = process.env.MAGAZINELIB_QUERY || 'The Trapper';
  const rows = await source.search(query, 1);
  const selected = rows.find(row => row.title.toLowerCase().includes(query.toLowerCase()));
  assert.ok(selected, 'Search should find a matching issue');
  const result = await source.resolve(selected);
  const reply = await fetch(result.url, { headers: { Range: 'bytes=0-7' }, signal: AbortSignal.timeout(20000) });
  try {
    assert.ok([200, 206].includes(reply.status), 'PDF request HTTP ' + reply.status);
    assert.match(reply.headers.get('content-type') || '', /pdf/i);
    const reader = reply.body.getReader();
    try {
      const { value } = await reader.read();
      assert.equal(Buffer.from(value).subarray(0, 5).toString(), '%PDF-');
    } finally {
      reader.releaseLock();
    }
    console.log(selected.title, 'PDF signature verified,', result.fileSize, 'bytes advertised');
  } finally {
    if (reply.body) await reply.body.cancel();
  }
});
