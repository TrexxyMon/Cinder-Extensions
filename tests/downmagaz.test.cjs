const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { test, afterEach } = require('node:test');

const root = path.resolve(__dirname, '..');
const app = process.env.CINDER_APP || [path.resolve(root, '../cinder'), path.resolve(root, '../..')]
  .find(dir => fs.existsSync(path.join(dir, 'src/extensions/HTMLParser.ts')));
if (!app) throw new Error('Set CINDER_APP to the Cinder checkout to test its real HTML parser.');
const appRequire = createRequire(path.join(app, 'package.json'));
const ts = appRequire('typescript');
const parser = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(app, 'src/extensions/HTMLParser.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { exports: parser.exports, require: appRequire });
const script = fs.readFileSync(process.env.DOWNMAGAZ_SOURCE || path.join(root, 'downmagaz_device.js'), 'utf8');
const page = 'https://downmagaz.net/comics_magazine/487698-commando-no-6000.html';
const shortcut = 'https://dwp.la/d/hLZ';
const canonical = 'https://downup.me/ct75flrfkwsa/Commando_-_No._6000_downmagaz.net.pdf.html';
const fileName = 'Commando - No. 6000_downmagaz.net.pdf';
const formCanonical = 'https://downup.me/ct75flrfkwsa/' + encodeURIComponent(fileName) + '.html';
// Reduced from the live Commando 6000 Downup page, November 14, 2026.
// Both free and premium forms have empty actions; the file identity is in inputs.
function downloadForm({ action = '', id = 'ct75flrfkwsa', name = fileName, op = 'download1' } = {}) {
  return '<form method="POST"' + (action === null ? '' : ' action="' + action + '"') + '>'
    + '<input type="hidden" name="op" value="' + op + '">'
    + '<input type="hidden" name="id" value="' + id + '">'
    + '<input type="hidden" name="fname" value="' + name + '">'
    + '<button name="method_free" value="1">Free Download</button></form>';
}
const item = Object.freeze({ title: 'Commando', url: page, extra: Object.freeze({ articleUrl: page }) });
const ok = (data, extra = {}) => ({ status: 200, data, headers: {}, ...extra });
const article = (links = [shortcut]) => '<html><head><meta property="og:title" content="Commando - No. 6000"></head>'
  + '<body><div class="fullstory"><div class="full-text">'
  + links.map(url => '<a href="' + url + '">Download</a>').join('') + '</div></div></body></html>';
const plain = value => JSON.parse(JSON.stringify(value));

function load(options = {}) {
  const calls = [];
  const cinder = {
    parseHTML: parser.exports.parseHTML,
    store: options.store,
    normalizeText: value => String(value || '').trim(),
    resolveUrl: (url, base) => new URL(url, base).href,
    fetch: async (url, request) => {
      calls.push({ url, request });
      if (url === page) return ok(article(options.links));
      return options.host ? options.host(url, request) : ok('', { url: canonical });
    },
    fetchBrowser: async (url, request) => {
      calls.push({ url, request, browser: true });
      if (options.browser) return options.browser(url, request);
      throw Error('No browser work expected');
    },
    getBrowserSessionHeaders: options.getBrowserSessionHeaders,
    executeBrowserScript: options.executeBrowserScript,
    verifyWebsite: options.verifyWebsite,
    features: { websiteVerification: !!options.verifyWebsite },
    log() {}, warn() {},
  };
  const context = vm.createContext({ cinder });
  vm.runInContext(script, context);
  return { source: context.__cinderExport, calls };
}

test('Commando 6000 resolves the shortcut with GET and sends the actual file page first', async () => {
  const h = load({ links: ['https://nfile.cc/jR70nbvQ', shortcut], host: (url, request) => {
    assert.equal(url, shortcut);
    assert.equal(request.method, 'GET');
    assert.equal(request.headers.Referer, page);
    assert.equal(request.timeout, 8000);
    return ok('', { url: canonical });
  } });
  const result = await h.source.resolve(item);
  assert.equal(result.debridLink, canonical);
  assert.deepEqual(plain(result.debridLinks), [canonical, shortcut]);
  assert.equal(result.debridProvider, 'debridlink');
  assert.equal(result.fileName, 'Commando - No. 6000.pdf');
  assert.equal(result.url, undefined, 'A .pdf.html landing page is not a PDF download');
  assert.deepEqual(h.calls.map(call => call.url), [page, shortcut]);
  assert.equal(item.title, 'Commando');
});

test('old clients without a final response URL use the matching download forms', async () => {
  const forms = '<form method="POST" action="' + canonical + '"></form>';
  const h = load({ host: () => ok(forms + forms) });
  assert.equal((await h.source.resolve(item)).debridLink, canonical);
  assert.equal(h.calls.length, 2);
});

for (const [label, url] of [['missing', undefined], ['original shortcut', shortcut]]) {
  test('actual empty-action form resolves when final URL is ' + label, async () => {
    const forms = downloadForm() + downloadForm().replace(/method_free/g, 'method_premium');
    const h = load({ host: () => ok(forms, { url }) });
    const result = await h.source.resolve(item);
    assert.equal(result.debridLink, formCanonical);
    assert.deepEqual(plain(result.debridLinks), [formCanonical, shortcut]);
    assert.equal(result.url, undefined);
    assert.equal(result.fileName, 'Commando - No. 6000.pdf');
    assert.equal(h.calls.length, 2, 'No form submission, HEAD probe, or extra request');
    assert.equal(h.calls[1].request.method, 'GET');
  });
}

for (const action of [null, '.', './', '/ct75flrfkwsa/Commando.pdf.html']) {
  test('accepts a download form with omitted or relative action: ' + action, async () => {
    const h = load({ host: () => ok(downloadForm({ action })) });
    const result = await h.source.resolve(item);
    assert.match(result.debridLink, /^https:\/\/downup\.me\/ct75flrfkwsa\//);
    assert.equal(result.url, undefined);
  });
}

test('keeps non-PDF filenames discoverable from the recovered form URL', async () => {
  const h = load({ host: () => ok(downloadForm({ name: 'Issue & special.cbz' })) });
  const result = await h.source.resolve(item);
  assert.equal(result.debridLink, 'https://downup.me/ct75flrfkwsa/Issue%20%26%20special.cbz.html');
  assert.equal(result.fileName, 'Commando - No. 6000.cbz');
});

test('treats absolute-action and empty-action forms for the same file as one candidate', async () => {
  const h = load({ host: () => ok(downloadForm({ action: canonical }) + downloadForm()) });
  assert.equal((await h.source.resolve(item)).debridLink, canonical);
});

for (const [label, data] of [
  ['unrelated login form', downloadForm({ op: 'login' })],
  ['malformed file id', downloadForm({ id: '../not-a-file' })],
  ['unrelated form target', downloadForm({ action: 'https://other.example/upload' })],
  ['different form file IDs', downloadForm() + downloadForm({ id: 'abcdefghijkl' })],
  ['conflicting action and input IDs', downloadForm({ action: canonical, id: 'abcdefghijkl' })],
  ['file inputs outside a form', '<input name="op" value="download1"><input name="id" value="ct75flrfkwsa">'],
]) {
  test('does not infer a file URL from ' + label, async () => {
    const h = load({ host: () => ok(data) });
    assert.equal((await h.source.resolve(item)).debridLink, shortcut);
  });
}

test('canonical URL already present in the article is not duplicated', async () => {
  const h = load({ links: [shortcut, canonical] });
  assert.deepEqual(plain((await h.source.resolve(item)).debridLinks), [canonical, shortcut]);
});

test('a shortcut file landing page ending in .pdf still goes through Debrid-Link', async () => {
  const landing = canonical.replace(/\.html$/, '');
  const h = load({ host: () => ok('<html>Download options</html>', {
    url: landing, headers: { 'content-type': 'text/html' },
  }) });
  const result = await h.source.resolve(item);
  assert.equal(result.debridLink, landing);
  assert.equal(result.url, undefined);
  assert.equal(h.calls.length, 2);
});

for (const [label, response] of [
  ['homepage', ok('<html>Home</html>', { url: 'https://downup.me/' })],
  ['login page', ok('', { url: 'https://downup.me/login' })],
  ['HTTP failure', { status: 503, data: '', url: canonical }],
  ['network failure', { status: 0, data: '' }],
  ['lookalike host', ok('', { url: canonical.replace('downup.me', 'downup.me.example') })],
  ['untrusted redirect with a file form', ok('<form action="' + canonical + '"></form>', { url: 'https://other.example/' })],
  ['ambiguous forms', ok('<form action="' + canonical + '"></form><form action="https://downup.me/abcdefghijkl/Other.pdf.html"></form>')],
  ['only non-file forms', ok('<form action="https://downup.me/login"></form>')],
]) {
  test('retains the original shortcut after ' + label + ' without a HEAD retry', async () => {
    const h = load({ host: () => response });
    const result = await h.source.resolve(item);
    assert.equal(result.debridLink, shortcut);
    assert.deepEqual(plain(result.debridLinks), [shortcut]);
    assert.equal(result.url, undefined);
    assert.equal(h.calls.length, 2);
  });
}

test('a thrown shortcut timeout preserves provider fallback', async () => {
  const h = load({ host: () => { throw Error('Timed out'); } });
  assert.equal((await h.source.resolve(item)).debridLink, shortcut);
  assert.equal(h.calls.length, 2);
});

test('existing full Downup links keep their current route with no shortcut request', async () => {
  const h = load({ links: [canonical], host: (url, request) => {
    assert.equal(url, canonical);
    assert.equal(request.method, 'HEAD');
    return ok('', { headers: { 'content-type': 'text/html' } });
  } });
  const result = await h.source.resolve(item);
  assert.equal(result.debridLink, canonical);
  assert.deepEqual(plain(result.debridLinks), [canonical]);
  assert.equal(result.url, undefined);
  assert.equal(h.calls.length, 2);
});

test('direct file links do not acquire an extra network request', async () => {
  const direct = 'https://files.example/issue.pdf?key=fixture';
  const h = load({ links: [direct] });
  const result = await h.source.resolve(item);
  assert.equal(result.url, direct);
  assert.equal(h.calls.length, 1);
});

test('an HTTP error with PDF headers is not treated as a direct file', async () => {
  const h = load({ links: ['https://files.example/download'], host: () => ({
    status: 404, data: '', headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename=error.pdf' },
  }) });
  assert.equal((await h.source.resolve(item)).url, undefined);
});

test('Downup ranking matches the hostname, not a substring in another URL', () => {
  const h = load();
  const noise = ['https://downup.me.example/ad', 'https://other.example/downup.me', 'https://dwp.la.example/d/test'];
  assert.deepEqual(plain(h.source._debridLinkCandidates([...noise, shortcut])), [shortcut]);
});

const preference = value => ({ get: async key => {
  assert.equal(key, 'download_service');
  return value;
} });

test('Download Service offers all three accounts and defaults to the existing Debrid-Link route', async () => {
  const setting = load().source.getSettings()[0];
  assert.equal(setting.id, 'download_service');
  assert.equal(setting.type, 'select');
  assert.equal(setting.defaultValue, 'debridlink');
  assert.deepEqual(Array.from(setting.options, o => o.value).sort(), ['debridlink', 'downup', 'premiumize']);
  for (const value of [null, 'debridlink', 'unrecognized']) {
    const result = await load({store: preference(value)}).source.resolve(item);
    assert.equal(result.debridProvider, 'debridlink');
    assert.deepEqual(plain(result.debridLinks), [canonical, shortcut]);
  }
});

test('Premiumize receives only the canonical file, even with an alternative NovaFile link', async () => {
  const h = load({store: preference('premiumize'), links: ['https://nfile.cc/example', shortcut]});
  const result = await h.source.resolve(item);
  assert.equal(result.debridProvider, 'premiumize');
  assert.equal(result.debridLink, canonical);
  assert.deepEqual(plain(result.debridLinks), [canonical]);
  assert.equal(result.fileName, 'Commando - No. 6000.pdf');
  assert.equal(result.url, undefined);
  assert.deepEqual(h.calls.map(c => c.url), [page, shortcut]);
});

test('Premiumize gets an existing canonical link with no extra probes, even with a preceding shortcut', async () => {
  const h = load({store: preference('premiumize'), links: [shortcut, canonical]});
  assert.deepEqual(plain((await h.source.resolve(item)).debridLinks), [canonical]);
  assert.deepEqual(h.calls.map(c => c.url), [page]);
});

test('Premiumize tries the next shortcut if the first one fails and recovers its file from the form', async () => {
  const second = 'https://dwp.la/d/beta';
  const h = load({store: preference('premiumize'), links: [shortcut, second],
    host: url => url === shortcut ? ok('', { url: 'https://downup.me/' }) : ok(downloadForm())});
  assert.deepEqual(plain((await h.source.resolve(item)).debridLinks), [formCanonical]);
  assert.deepEqual(h.calls.map(c => c.url), [page, shortcut, second]);
});

test('unresolved shortcuts cannot reach Premiumize', async () => {
  const h = load({store: preference('premiumize'), host: () => ok('', {url: 'https://downup.me/'})});
  await assert.rejects(h.source.resolve(item), /resolve a DownUp file link for Premiumize/);
});

test('Premiumize preserves a direct PDF but does not send an unrelated HTML file host to the provider', async () => {
  const direct = 'https://files.example/issue.pdf';
  const h = load({store: preference('premiumize'), links: [direct]});
  assert.deepEqual(plain(await h.source.resolve(item)), {url: direct, fileName: 'Commando - No. 6000.pdf'});
  assert.equal(h.calls.length, 1);
  const unknown = load({store: preference('premiumize'), links: ['https://nfile.cc/abcdefgh'],
    host: () => ok('', {headers: {'content-type': 'text/html'}})});
  await assert.rejects(unknown.source.resolve(item), /no DownUp link available for Premiumize/);
});

const attachmentName = 'Commando_-_No._6000_downmagaz.net.pdf';
const signedAttachment = 'https://files.downup.me/d/example/' + attachmentName;
const readyAnchor = (url, name = attachmentName) =>
  '<a download="' + name + '" href="' + url + '">Download</a>';
const filePageResponse = () => ok('', {url: canonical, headers: {'content-type': 'text/html'}});
const pdfResponse = url => ok('', {url, headers: {'content-type': 'application/pdf'}});
function htmlPage(url, request, html = downloadForm()) {
  assert.equal(url, canonical);
  assert.ok(['GET', 'HEAD'].includes(request.method));
  if (request.method === 'GET') assert.equal(request.headers.Range, 'bytes=0-196607');
  const result = filePageResponse();
  if (request.method === 'GET') result.data = html;
  return result;
}
// Every direct-mode resolve below uses the same guard, including failures.
// Count the call even if downstream code catches the assertion.
let downloadWindowRequests = 0;
afterEach(() => {
  const count = downloadWindowRequests;
  downloadWindowRequests = 0;
  assert.equal(count, 0, 'tapping Download must never open the verification window');
});
const personal = (options = {}) => load({
  store: preference('downup'), links: [canonical], ...options,
  verifyWebsite: async () => {
    downloadWindowRequests++;
    assert.fail('unexpected interactive verification');
  },
});

function assertPersonalDownload(result, expectedUrl) {
  assert.equal(result.url, expectedUrl);
  assert.equal(result.fileName, 'Commando - No. 6000.pdf');
  if (new URL(expectedUrl).origin === new URL(canonical).origin) {
    assert.equal(result.downloadRequest?.useBrowser, true, 'the canonical file can require its browser session');
  } else {
    assert.ok(!result.downloadRequest?.useBrowser, 'send the user-issued CDN attachment to the native downloader once');
  }
  assert.equal(result.downloadRequest?.method || 'GET', 'GET');
  assert.equal(result.downloadRequest?.body, undefined);
  for (const hint of ['debridLink', 'debridLinks', 'debridProvider']) {
    assert.equal(result[hint], undefined, hint + ' must not divert a personal download');
  }
  for (const key of Object.keys(result.headers || {})) {
    assert.doesNotMatch(key, /^(cookie|authorization)$/i);
  }
}

const accountCookie = 'xfss=fixture-session';
const signedInMenu = '<a href="/logout/">Log out</a>';
const premiumForm = options => downloadForm(options).replace('method_free', 'method_premium')
  .replace('Free Download', 'Premium Download');

function accountFormCase(html, { session = true, getStatus = 200, getHeaders = {}, executeBrowserScript, post = () => ({
  ...filePageResponse(), data: readyAnchor(signedAttachment),
}) } = {}) {
  const handle = (url, req) => {
    assert.notEqual(req.method, 'POST', 'an issued premium button uses the authenticated browser transport');
    const res = htmlPage(url, req, html);
    if (req.method === 'GET') {
      res.status = getStatus;
      Object.assign(res.headers, getHeaders);
    }
    return res;
  };
  return personal({ host: handle, browser: post, executeBrowserScript,
    getBrowserSessionHeaders: async url => {
      assert.equal(new URL(url).origin, 'https://downup.me');
      return session ? { Cookie: typeof session === 'string' ? session : accountCookie } : {};
    },
  });
}

test('Cinder resolves account downloads only after the user requests Download', () => {
  assert.equal(personal().source.capabilities.resolveOnDownload, true);
});

function assertPremiumSubmission(body) {
  const fields = new URLSearchParams(body);
  assert.deepEqual(fields.getAll('op'), ['download1']);
  assert.deepEqual(fields.getAll('id'), ['ct75flrfkwsa']);
  assert.deepEqual(fields.getAll('fname'), [fileName]);
  assert.deepEqual(fields.getAll('method_premium'), ['1']);
  assert.equal(fields.has('method_free'), false);
}

for (const [label, html, session] of [
  ['saved account session', downloadForm() + premiumForm(), true],
  ['signed-in account navigation', signedInMenu + premiumForm(), false],
]) {
  test('an ordinary premium Download submits once using ' + label, async () => {
    const h = accountFormCase(html, {session});
    assertPersonalDownload(await h.source.resolve(item), signedAttachment);
    assert.deepEqual(h.calls.slice(1).map(c => [c.url, c.request.method]), [
      [canonical, 'HEAD'], [canonical, 'GET'], [canonical, 'POST'],
    ]);
    assertPremiumSubmission(h.calls.at(-1).request.body);
    assert.equal(h.calls.at(-1).browser, true);
    assert.equal(h.calls.at(-1).request.headers['X-Cinder-Suppress-Interactive'], '1',
      'Cinder must keep the account request hidden even if the provider returns a human check');
    assert.equal(h.calls.at(-1).request.headers.Cookie, undefined,
      'the WebView owns its session and scopes its cookies on redirects');
  });
}

test('the WebView HTML-only response may omit response headers and final URL', async () => {
  const h = accountFormCase(premiumForm(), {post: () => ok(readyAnchor(signedAttachment))});
  assertPersonalDownload(await h.source.resolve(item), signedAttachment);
  assert.equal(h.calls.filter(c => c.browser).length, 1);
});

test('submitted account, CSRF and referer fields preserve HTML and URL form encoding', async () => {
  const form = premiumForm().replace('<button ', '<input type="hidden" name="usr_login" value="Jane+Doe">'
    + '<input type="hidden" name="token" value="x+y &amp; z">'
    + '<input type="hidden" name="referer" value="https://downup.me/?a=1&amp;b=two+words">'
    + '<button ');
  const h = accountFormCase(form);
  assertPersonalDownload(await h.source.resolve(item), signedAttachment);
  const submission = new URLSearchParams(h.calls.at(-1).request.body);
  assert.deepEqual(submission.getAll('usr_login'), ['Jane+Doe']);
  assert.deepEqual(submission.getAll('token'), ['x+y & z']);
  assert.deepEqual(submission.getAll('referer'), ['https://downup.me/?a=1&b=two+words']);
});

test('controls owned by another form do not interfere with the signed download', async () => {
  const form = premiumForm().replace('<form ', '<form id="issue" ')
    .replace('<button ', '<input form="search" type="hidden" name="tracking" value="unrelated">'
      + '<button form="search" name="method_premium" value="wrong">Other</button><button form="issue" ');
  const h = accountFormCase(signedInMenu + form + '<form id="search"></form><button form="search">Search</button>');
  assertPersonalDownload(await h.source.resolve(item), signedAttachment);
  const posts = h.calls.filter(c => c.request.method === 'POST');
  assert.equal(posts.length, 1);
  assertPremiumSubmission(posts[0].request.body);
  assert.equal(new URLSearchParams(posts[0].request.body).has('tracking'), false);
});

for (const [label, markup, message] of [
  ['an external submitter targeting the download',
    premiumForm().replace('<form ', '<form id="issue" ') + '<button form="issue" name="method_premium">Download</button>',
    /external|ambiguously assigned/i],
  ['an external input targeting the download',
    premiumForm().replace('<form ', '<form id="issue" ') + '<input form="issue" type="hidden" name="token">',
    /external|ambiguously assigned/i],
  ['an ambiguous form ID used by a control',
    '<div id="issue"></div>' + premiumForm().replace('<form ', '<form id="issue" ').replace('<button ', '<button form="issue" '),
    /ambiguously assigned/i],
  ['a disabled ancestor fieldset', '<fieldset disabled>' + premiumForm() + '</fieldset>', /disabled/i],
  ['a control disabled for accessibility', premiumForm().replace('<button ', '<button aria-disabled="TRUE" '), /disabled/i],
  ['a duplicate premium button', premiumForm() + premiumForm(), /multiple premium download buttons/i],
  ['a premium upsell with the same form field name', premiumForm().replace('Premium Download', 'Buy premium'), /purchase or confirmation/i],
  ['a premium submitter labelled as a payment for accessibility', premiumForm().replace('<button ', '<button aria-label="Pay to download" '), /purchase or confirmation/i],
  ['a different file ID', premiumForm({id: '123456789abc'}), /file details.*do not match/i],
  ['a different form operation', premiumForm({op: 'not-download'}), /unrecognized operation/i],
  ['a different form destination', premiumForm({action: 'https://other.example/'}), /different destination/i],
]) {
  test('no submission for ' + label, async () => {
    const h = accountFormCase(signedInMenu + markup);
    await assert.rejects(h.source.resolve(item), message);
    assert.equal(h.calls.filter(c => c.request.method === 'POST').length, 0);
  });
}

test('a disabled sibling fieldset does not disable the actual premium button or add fallback fields', async () => {
  const markup = premiumForm().replace('<button ', '<fieldset disabled><input type="hidden" name="id" value="other">'
    + '<input name="note" value="ignore"></fieldset><button ');
  const h = accountFormCase(signedInMenu + markup);
  assertPersonalDownload(await h.source.resolve(item), signedAttachment);
  const posts = h.calls.filter(c => c.request.method === 'POST');
  assert.equal(posts.length, 1);
  assertPremiumSubmission(posts[0].request.body);
  assert.equal(new URLSearchParams(posts[0].request.body).has('note'), false);
});

for (const [name, open, close, reason] of [
  ['nested disabled fieldset', '<fieldset disabled><fieldset>', '</fieldset></fieldset>', /disabled/i],
  ['disabled wrapper for accessibility', '<div aria-disabled="true">', '</div>', /disabled/i],
  ['hidden group', '<div hidden>', '</div>', /hidden/i],
  ['inert group', '<div inert>', '</div>', /hidden|inert/i],
  ['hidden group for accessibility', '<div aria-hidden="TRUE">', '</div>', /hidden/i],
]) {
  test('premium button inside ' + name + ' cannot submit', async () => {
    const markup = premiumForm().replace('<button ', open + '<button ').replace('</button>', '</button>' + close);
    const h = accountFormCase(signedInMenu + markup);
    await assert.rejects(h.source.resolve(item), reason);
    assert.equal(h.calls.some(c => c.request.method === 'POST'), false);
  });
}
test('a disabled required file ID is never submitted or inferred', async () => {
  const markup = premiumForm().replace(/<input[^>]*name="id"[^>]*>/, field => '<fieldset disabled>' + field + '</fieldset>');
  const h = accountFormCase(signedInMenu + markup);
  await assert.rejects(h.source.resolve(item));
  assert.equal(h.calls.some(c => c.request.method === 'POST'), false);
});

for (const attrs of ['hidden', 'inert', 'aria-hidden="true"', 'aria-disabled="TRUE"']) {
  test('a blocked ancestor outside the form prevents submission (' + attrs + ')', async () => {
    const h = accountFormCase(signedInMenu + '<section ' + attrs + '>' + premiumForm() + '</section>');
    await assert.rejects(h.source.resolve(item), /hidden|disabled|inert/i);
    assert.equal(h.calls.some(c => c.request.method === 'POST'), false);
  });
}

test('inert templates do not supply a premium form, submitter, fields or form owners', async () => {
  const template = '<template><div id="issue"></div><button form="issue">Other</button>'
    + premiumForm() + '</template>';
  const templateOnly = accountFormCase(signedInMenu + template);
  await assert.rejects(templateOnly.source.resolve(item));
  assert.equal(templateOnly.calls.some(c => c.request.method === 'POST'), false);

  const form = premiumForm().replace('<form ', '<form id="issue" ').replace('<button ',
    '<template><button name="method_premium">Other</button><input name="tracking" value="unrelated"></template><button form="issue" ');
  const h = accountFormCase(signedInMenu + template + form);
  assertPersonalDownload(await h.source.resolve(item), signedAttachment);
  const posts = h.calls.filter(c => c.request.method === 'POST');
  assert.equal(posts.length, 1);
  assertPremiumSubmission(posts[0].request.body);
  assert.equal(new URLSearchParams(posts[0].request.body).has('tracking'), false);
});

function anonymousLanding() {
  const withGuestFields = form => form.replace('<button ', '<input type="hidden" name="usr_login" value="">'
    + '<input type="hidden" name="referer" value=""><button ');
  return '<a href="/login/">Sign in</a>' + withGuestFields(downloadForm()) + withGuestFields(premiumForm());
}

for (const [label, html, session] of [
  ['no account session', premiumForm(), false],
  ['only an anonymous cookie', premiumForm(), 'cf_clearance=fixture; _ga=visitor'],
  ['the public guest layout despite a stale account cookie', anonymousLanding()],
  ['a sign-in form despite a stale account cookie', '<form action="/login/"><input type="password"></form>' + premiumForm()],
  ['an explicit logged-out notice despite a stale account cookie', '<p>Please log in to download this file.</p>' + premiumForm()],
  ['a visible human check', '<div class="h-captcha" data-sitekey="fixture"></div>' + premiumForm()],
  ['a wait timer', '<p>Please wait <span id="countdown">25</span> seconds before downloading.</p>' + premiumForm()],
  ['an exhausted account quota', '<p>Your download quota has been exceeded.</p>' + premiumForm()],
  ['the free download button alone', downloadForm()],
  ['a disabled premium button', premiumForm().replace('<button ', '<button disabled ')],
  ['a disabled fieldset around the submitter', premiumForm().replace('<button ', '<fieldset disabled><button ').replace('</button>', '</button></fieldset>')],
  ['a non-submit premium button', premiumForm().replace('<button ', '<button type="button" ')],
  ['a submitter that overrides the HTTP method', premiumForm().replace('<button ', '<button formmethod="GET" ')],
  ['an unrelated form operation', premiumForm({op: 'login'})],
  ['another issue ID', premiumForm({id: '123456789abc'})],
  ['duplicate issue IDs', premiumForm().replace('<button ', '<input type="hidden" name="id" value="123456789abc"><button ')],
  ['another filename', premiumForm({name: 'Other.pdf'})],
  ['a foreign form action', premiumForm({action: 'https://other.example/request'})],
  ['a foreign HTML base URL', '<base href="https://other.example/">' + premiumForm({action: './'})],
  ['a relative link appearing to be first-party under a foreign base', '<base href="https://other.example/">'
    + readyAnchor('/d/example/' + attachmentName)],
  ['a foreign submitter action', premiumForm().replace('<button ', '<button formaction="https://other.example/request" ')],
]) {
  test('no account POST, fallback or popup for ' + label, async () => {
    const h = accountFormCase(html, {session});
    await assert.rejects(h.source.resolve(item));
    assert.deepEqual(h.calls.slice(1).map(c => [c.url, c.request.method]), [
      [canonical, 'HEAD'], [canonical, 'GET'],
    ]);
  });
}

function partialFilePage(retry, firstRange = 'bytes 0-196607/300000') {
  const earlyLink = readyAnchor(signedAttachment);
  return personal({
    host: (url, req) => {
      assert.equal(url, canonical);
      if (req.method === 'HEAD') return filePageResponse();
      assert.equal(req.method, 'GET');
      if (req.headers.Range === 'bytes=0-196607') {
        return {...filePageResponse(), status: 206, data: earlyLink.padEnd(196608),
          headers: {'Content-Type': 'text/html', 'Content-Range': firstRange}};
      }
      assert.equal(req.headers.Range, 'bytes=0-299999');
      return retry;
    },
    browser: () => ({...filePageResponse(), data: readyAnchor(signedAttachment)}),
    getBrowserSessionHeaders: async () => ({Cookie: accountCookie}),
  });
}

for (const status of [200, 206]) {
  test('reads the complete download form before submitting it once for HTTP ' + status, async () => {
    const data = (signedInMenu + premiumForm()).padStart(300000);
    const headers = {'content-type': 'text/html'};
    if (status === 206) headers['content-range'] = 'bytes 0-299999/300000';
    const h = partialFilePage({...filePageResponse(), status, data, headers});
    assertPersonalDownload(await h.source.resolve(item), signedAttachment);
    assert.deepEqual(h.calls.slice(1).map(c => c.request.method), ['HEAD', 'GET', 'GET', 'POST']);
  });
}

const completeRange = {'content-type': 'text/html', 'content-range': 'bytes 0-299999/300000'};
for (const [label, override, error] of [
  ['still partial', {headers: {...completeRange, 'content-range': 'bytes 0-196607/300000'}}, /incomplete/i],
  ['different total', {headers: {...completeRange, 'content-range': 'bytes 0-229999/230000'}}, /incomplete/i],
  ['a different file page', {url: canonical.replace('ct75flrfkwsa', '123456789abc')}, /incomplete/i],
  ['binary', {headers: {...completeRange, 'content-type': 'application/pdf'}}, /incomplete/i],
  ['rate limited', {status: 429}, /limit/i],
  ['a human check after the early link', {data: readyAnchor(signedAttachment) + '<div data-sitekey="fixture"></div>'}, /verification/i],
]) {
  test('does not use links or forms from an incomplete page if its reread is ' + label, async () => {
    const h = partialFilePage({...filePageResponse(), status: 206, headers: completeRange, data: readyAnchor(signedAttachment), ...override});
    await assert.rejects(h.source.resolve(item), error);
    assert.deepEqual(h.calls.slice(1).map(c => c.request.method), ['HEAD', 'GET', 'GET']);
  });
}

for (const range of ['bytes 0-196607/*', 'bytes 1-196607/300000', 'bytes 0-196607/1048577', 'bytes 0-196607/20']) {
  test('does not reread or act on a partial page with an unusable range ' + range, async () => {
    const h = partialFilePage(undefined, range);
    await assert.rejects(h.source.resolve(item), /incomplete/i);
    assert.deepEqual(h.calls.slice(1).map(c => c.request.method), ['HEAD', 'GET']);
  });
}

for (const [label, post] of [
  ['transport timeout', () => { throw new Error('timed out'); }],
  ['another premium form', () => ({...filePageResponse(), data: premiumForm()})],
  ['HTTP 429', () => ({...filePageResponse(), status: 429})],
  ['a different file page', () => ({...filePageResponse(), url: canonical.replace('ct75flrfkwsa', '123456789abc'),
    data: readyAnchor(signedAttachment)})],
  ['a different attachment', () => ({...filePageResponse(), data: readyAnchor(signedAttachment.replace(attachmentName, 'Other.pdf'))})],
  ['a relative link without the WebView receipt URL', () => ok(readyAnchor('/d/example/' + attachmentName))],
  ['a relative link in a WebView receipt with foreign base', () => ok('<base href="https://other.example/">'
    + readyAnchor('/d/example/' + attachmentName))],
]) {
  test('an issued request is never resubmitted after ' + label, async () => {
    const h = accountFormCase(signedInMenu + premiumForm(), {post});
    await assert.rejects(h.source.resolve(item));
    assert.deepEqual(h.calls.slice(1).map(c => [c.url, c.request.method]), [
      [canonical, 'HEAD'], [canonical, 'GET'], [canonical, 'POST'],
    ]);
  });
}

test('HEAD redirected to the exact issue on the DownUp file host uses the returned file URL once', async () => {
  const h = personal({host: () => pdfResponse(signedAttachment)});
  assertPersonalDownload(await h.source.resolve(item), signedAttachment);
  assert.deepEqual(h.calls.slice(1).map(c => [c.url, c.request.method]), [[canonical, 'HEAD']]);
});

test('HEAD redirected to a different named PDF on the DownUp file host cannot queue it', async () => {
  const h = personal({host: () => pdfResponse('https://files.downup.me/files/Other.pdf')});
  await assert.rejects(h.source.resolve(item), /direct download link/i);
  assert.deepEqual(h.calls.slice(1).map(c => c.request.method), ['HEAD']);
});

test('DownUp credentials are entered on its own HTTPS sign-in page in Cinder', () => {
  const settings = personal().source.getSettings();
  assert.ok(settings.some(s => s.type === 'webview' && s.url === 'https://downup.me/login/'));
  assert.ok(settings.every(s => s.type !== 'password'));
});

test('a DownUp shortcut with an account-served PDF queues a direct browser download', async () => {
  const h = personal({links: [shortcut], host: (url, req) => {
    if (url === shortcut && req.method === 'GET') return ok('', {url: canonical});
    assert.equal(url, canonical);
    assert.equal(req.method, 'HEAD');
    return pdfResponse(canonical);
  }});
  assertPersonalDownload(await h.source.resolve(item), canonical);
  assert.deepEqual(h.calls.map(c => c.url), [page, shortcut, canonical]);
});

test('a ready attachment on the first-party host retains its session for the actual download', async () => {
  const attachment = 'https://downup.me/d/example/' + attachmentName;
  const h = personal({host: (url, req) => htmlPage(url, req, readyAnchor(attachment))});
  assertPersonalDownload(await h.source.resolve(item), attachment);
  assert.deepEqual(h.calls.slice(1).map(c => [c.url, c.request.method]), [[canonical, 'HEAD'], [canonical, 'GET']]);
});

test('an existing session with a ready link skips the file window and leaves the transfer for the downloader', async () => {
  const h = personal({host: (url, req) => htmlPage(url, req, readyAnchor(signedAttachment))});
  assertPersonalDownload(await h.source.resolve(item), signedAttachment);
  assert.deepEqual(h.calls.slice(1).map(c => [c.url, c.request.method]), [[canonical, 'HEAD'], [canonical, 'GET']]);
});

test('www and filename encoding redirects preserve the issue ID and resolve relative attachments on the final host', async () => {
  const finalPage = formCanonical.replace('://downup.me/', '://www.downup.me/');
  const relative = '/d/example/' + attachmentName;
  const h = personal({host: (url, req) => ({...htmlPage(url, req, readyAnchor(relative)), url: finalPage})});
  const result = await h.source.resolve(item);
  assert.equal(result.url, new URL(relative, finalPage).href);
  assert.equal(result.downloadRequest?.useBrowser, true, 'relative attachment should retain the first-party session');
  assert.equal(result.fileName, 'Commando - No. 6000.pdf');
  assert.deepEqual(h.calls.slice(1).map(c => c.request.method), ['HEAD', 'GET']);
});

const wrongIdPage = canonical.replace('ct75flrfkwsa', '123456789abc');
for (const [stage, methods] of [['HEAD', ['HEAD']], ['GET', ['HEAD', 'GET']]]) {
  test('a different file ID after ' + stage + ' cannot authorize a matching filename', async () => {
    const h = personal({host: (url, req) => ({
      ...htmlPage(url, req, readyAnchor(signedAttachment)), url: req.method === stage ? wrongIdPage : canonical,
    })});
    await assert.rejects(h.source.resolve(item), /file|issue|link/i);
    assert.deepEqual(h.calls.slice(1).map(c => c.request.method), methods);
  });
}

test('a different issue page declaring the right PDF filename and MIME type cannot pass the HEAD check', async () => {
  const h = personal({host: () => ok('', {
    url: wrongIdPage, headers: {'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="' + attachmentName + '"'},
  })});
  await assert.rejects(h.source.resolve(item), /file|issue|link/i);
  assert.deepEqual(h.calls.slice(1).map(c => c.request.method), ['HEAD']);
});

test('a redirect to the DownUp login gives the sign-in action without another request', async () => {
  const h = personal({host: () => ({...filePageResponse(), url: 'https://downup.me/login/?from=file'})});
  await assert.rejects(h.source.resolve(item), /sign[ -]?in|log[ -]?in/i);
  assert.deepEqual(h.calls.slice(1).map(c => c.request.method), ['HEAD']);
});

for (const [status, message] of [
  [401, /sign[ -]?in|log[ -]?in/i],
  [403, /403|forbidden|denied|blocked|verification/i],
  [429, /limit|quota|wait/i],
  [509, /limit|quota|wait/i],
]) {
  test('HTTP ' + status + ' reports the denial after HEAD without another request', async () => {
    const h = personal({host: () => ({...filePageResponse(), status})});
    await assert.rejects(h.source.resolve(item), message);
    assert.deepEqual(h.calls.slice(1).map(c => c.request.method), ['HEAD']);
  });
}

test('HTTP 403 on a previously allowed file page stops on the first failed GET', async () => {
  const h = personal({host: (url, req) => req.method === 'HEAD'
    ? filePageResponse()
    : {...filePageResponse(), status: 403}});
  await assert.rejects(h.source.resolve(item), /403|forbidden|denied|blocked|verification/i);
  assert.deepEqual(h.calls.slice(1).map(c => [c.url, c.request.method]), [[canonical, 'HEAD'], [canonical, 'GET']]);
});

test('cancelling during the account HEAD check stops immediately', async () => {
  const h = personal({host: () => { throw Object.assign(new Error('Cancelled'), {name: 'AbortError'}); }});
  await assert.rejects(h.source.resolve(item), /cancel/i);
  assert.deepEqual(h.calls.slice(1).map(c => c.request.method), ['HEAD']);
});

for (const [label, html, message] of [
  ['a login form', '<form action="/login/"><input name="password" type="password"></form>', /sign[ -]?in|log[ -]?in/i],
  ['the premium submit button without an account', premiumForm(), /sign[ -]?in|log[ -]?in|premium|direct (?:file|download|link)|requires interaction|website|debrid/i],
  ['a page without file links', '<p>No files</p>', /file|link|attachment/i],
  ['a lookalike host', readyAnchor(signedAttachment.replace('files.downup.me', 'files.downup.me.example'))],
  ['an insecure link', readyAnchor(signedAttachment.replace('https:', 'http:'))],
  ['a URL with embedded account data', readyAnchor(signedAttachment.replace('files.downup.me', 'user:secret@files.downup.me'))],
  ['a different magazine issue', readyAnchor(signedAttachment.replace(attachmentName, 'Other.pdf'), 'Other.pdf')],
  ['a different file disguised with the expected download name', readyAnchor(signedAttachment.replace(attachmentName, 'Other.pdf'))],
  ['the same HTML file page', readyAnchor(canonical)],
]) {
  test('an account resolve stops on ' + label + ' without reloading the file page', async () => {
    const h = personal({host: (url, req) => htmlPage(url, req, html)});
    await assert.rejects(h.source.resolve(item), message || /file|link|attachment/i);
    assert.deepEqual(h.calls.slice(1).map(c => [c.url, c.request.method]), [[canonical, 'HEAD'], [canonical, 'GET']]);
  });
}

test('an unavailable DownUp file cannot download an HTTP error as a PDF', async () => {
  const h = personal({host: url => ({...pdfResponse(url), status: 404})});
  await assert.rejects(h.source.resolve(item));
});

test('DownUp account selection does not submit credentials or a different host to debrid', async () => {
  const h = personal({links: ['https://files.example/unsupported'], host: () => {
    throw new Error('Unexpected request');
  }});
  await assert.rejects(h.source.resolve(item));
  assert.deepEqual(h.calls.map(c => c.url), [page]);
});

function onePagePdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Resources << >> >>',
  ];
  let text = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(text.length);
    text += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = text.length;
  text += 'xref\n0 4\n0000000000 65535 f \n'
    + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
    + 'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(text, 'ascii');
}

test('one authenticated premium form submission hands the complete single-use PDF to Cinder', {timeout: 10000}, async t => {
  const pdf = onePagePdf();
  const issuePath = new URL(canonical).pathname;
  const attachmentPath = new URL(signedAttachment).pathname;
  const postedForms = [];
  let downloads = 0;
  let signedIn = false;
  let sessionCookie = '';
  const server = http.createServer((req, res) => {
    res.setHeader('Connection', 'close');
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/login/' && req.method === 'POST') {
      signedIn = true;
      res.setHeader('Set-Cookie', accountCookie + '; Path=/; HttpOnly');
      return res.end('Fixture account signed in');
    }
    if (req.url === issuePath) {
      if (!signedIn || req.headers.cookie !== accountCookie) {
        return res.end('<form action="/login/"><input type="password"></form>');
      }
      if (req.method === 'POST') {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          postedForms.push({body, type: req.headers['content-type']});
          res.end(readyAnchor(signedAttachment));
        });
        return;
      }
      return res.end(signedInMenu + downloadForm() + premiumForm());
    }
    if (req.url === attachmentPath && !req.headers.cookie && postedForms.length === 1 && downloads === 0) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', pdf.length);
      if (req.method === 'HEAD') return res.end();
      if (req.method === 'GET') {
        downloads++;
        return res.end(pdf);
      }
    }
    res.writeHead(410);
    res.end('Unavailable');
  });
  server.headersTimeout = 3000;
  server.requestTimeout = 3000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const localBase = 'http://127.0.0.1:' + server.address().port;
  const fetchLocal = async (url, options = {}) => {
    const target = new URL(url);
    assert.ok(target.origin === 'https://downup.me' || target.origin === 'https://files.downup.me');
    // Model a host-only WebView cookie. Never send it to the fixture file host.
    const headers = new Headers(options.headers);
    if (sessionCookie && target.origin === 'https://downup.me') headers.set('Cookie', sessionCookie);
    return fetch(localBase + target.pathname + target.search, {
      ...options, headers, redirect: 'manual', signal: AbortSignal.timeout(3000),
    });
  };
  const host = async (url, options) => {
    assert.ok(['HEAD', 'GET', 'POST'].includes(options.method));
    if (options.method === 'GET') assert.equal(options.headers.Range, 'bytes=0-196607');
    const res = await fetchLocal(url, options);
    return {status: res.status, url, headers: Object.fromEntries(res.headers), data: await res.text()};
  };
  const resolver = personal({host, browser: host,
    getBrowserSessionHeaders: async () => sessionCookie ? {Cookie: sessionCookie} : {},
  });
  await assert.rejects(resolver.source.resolve(item), /sign[ -]?in|log[ -]?in/i);
  assert.equal(postedForms.length, 0);
  const login = await fetchLocal('https://downup.me/login/', {method: 'POST'});
  sessionCookie = login.headers.get('set-cookie').split(';')[0];
  await login.text();
  const result = await resolver.source.resolve(item);
  assertPersonalDownload(result, signedAttachment);
  assert.equal(postedForms.length, 1);
  assert.match(postedForms[0].type, /^application\/x-www-form-urlencoded(?:;|$)/i);
  assertPremiumSubmission(postedForms[0].body);
  assert.equal(downloads, 0, 'Resolving must leave the one-use link intact');

  // Exercise the direct GET over HTTP. Reuse Cinder's stream writer to check every byte.
  function loadAppModule(relativePath, imports) {
    const code = ts.transpileModule(fs.readFileSync(path.join(app, relativePath), 'utf8'), {
      compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
    }).outputText;
    const exports = {};
    vm.runInNewContext(code, {exports, require: imports, URL, AbortController, setTimeout, clearTimeout});
    return exports;
  }
  const browser = loadAppModule('src/extensions/browser.ts', appRequire);
  const transport = loadAppModule('src/downloads/browserAttachment.ts', name => {
    assert.equal(name, '../extensions/browser');
    return browser;
  });
  const timer = transport.startBrowserAttachmentTimeout();
  try {
    const response = await fetchLocal(result.url, {method: result.downloadRequest?.method || 'GET',
      headers: result.headers, credentials: 'omit'});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    const chunks = [];
    let closed = false;
    const size = await transport.writeBrowserAttachment(response, () => ({
      writeBytes: bytes => chunks.push(Buffer.from(bytes)),
      close: () => { closed = true; },
    }), timer);
    assert.equal(size, pdf.length);
    assert.deepEqual(Buffer.concat(chunks), pdf);
    assert.equal(closed, true);
    assert.equal(downloads, 1);
  } finally {
    timer.close();
  }
});

// A hidden premium field carries form data. The site must also supply a real download submitter.
function premiumMarkerForm(submitter) {
  return premiumForm().replace(/<button\b[^>]*>[^<]*<\/button>/, () =>
    '<input type="hidden" name="method_premium" value="1">'
    + '<input type="hidden" name="token" value="issue+token &amp; nonce">'
    + submitter);
}

for (const [label, submitter, expectedDownloadField] of [
  ['unnamed Download button', '<button type="submit">Download</button>', []],
  ['named Download input', '<input type="submit" name="download" value="Download">', ['Download']],
]) {
  test('a hidden premium marker with an enabled ' + label + ' submits the ordinary file request once', async () => {
    const h = accountFormCase(signedInMenu + premiumMarkerForm(submitter));
    assertPersonalDownload(await h.source.resolve(item), signedAttachment);
    const posts = h.calls.filter(call => call.request.method === 'POST');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].browser, true);
    assert.equal(posts[0].url, canonical);
    assertPremiumSubmission(posts[0].request.body);
    const fields = new URLSearchParams(posts[0].request.body);
    assert.deepEqual(fields.getAll('token'), ['issue+token & nonce']);
    assert.deepEqual(fields.getAll('download'), expectedDownloadField);
    assert.equal(fields.has(''), false);
  });
}

for (const [label, submitter] of [
  ['no download button', ''],
  ['a free download button', '<button>Free Download</button>'],
  ['an upgrade', '<button>Upgrade to Download</button>'],
  ['a purchase', '<input type="submit" value="Buy Download">'],
  ['a free method with a Download label', '<button name="method_free" value="1">Download</button>'],
  ['a purchase action with a Download label', '<button name="purchase" value="1">Download</button>'],
  ['a second submitter', '<button>Download</button><button>Subscribe</button>'],
  ['a button with its own script', '<button onclick="return websiteDownload(event)">Download</button>'],
  ['a disabled download button', '<button disabled>Download</button>'],
  ['a foreign submit destination', '<button formaction="https://elsewhere.example/">Download</button>'],
  ['a GET override', '<button formmethod="GET">Download</button>'],
  ['a multipart override', '<button formenctype="multipart/form-data">Download</button>'],
]) {
  test('a hidden premium marker does not submit for ' + label, async () => {
    const h = accountFormCase(signedInMenu + premiumMarkerForm(submitter));
    await assert.rejects(h.source.resolve(item));
    assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
  });
}

test('a hidden premium marker must be enabled and identify the premium request', async () => {
  for (const attr of ['value="0"', 'disabled value="1"']) {
    const form = premiumMarkerForm('<button>Download</button>').replace('name="method_premium" value="1"',
      'name="method_premium" ' + attr);
    const h = accountFormCase(signedInMenu + form);
    await assert.rejects(h.source.resolve(item));
    assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
  }
});

test('a disabled control, a scripted click and a scripted form submission report distinct reasons', async () => {
  const reasons = [];
  for (const form of [
    premiumForm().replace('<button ', '<button disabled '),
    premiumForm().replace('<button ', '<button onclick="return onDownloadClick(event)" '),
    premiumForm().replace('<form ', '<form onsubmit="return confirmDownload(event)" '),
  ]) {
    const h = accountFormCase(signedInMenu + form);
    await assert.rejects(h.source.resolve(item), error => {
      reasons.push(error.message);
      return true;
    });
    assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
  }
  assert.equal(new Set(reasons).size, 3);
  assert.match(reasons[0], /disabled/i);
});

test('an ordinary premium submit with inert form and click handlers still works', async () => {
  const form = premiumForm().replace('<form ', '<form onsubmit="  " ')
    .replace('<button ', '<button onclick="return true;" ');
  const h = accountFormCase(signedInMenu + form);
  assertPersonalDownload(await h.source.resolve(item), signedAttachment);
  assert.equal(h.calls.filter(call => call.request.method === 'POST').length, 1);
});

// Reconstruct the visible caption from the iPhone screenshots. The hidden inputs below
// are fixture data for a normal HTML form; the screenshots do not expose DownUp's HTML.
const createLinkButton = '<button type="submit"><span>Create download link</span>'
  + '<small>SIZE: 19.4 MB</small></button>';
const dualStateButton = '<button type="submit" name="btn_download" class="download-btn">'
  + '<span data-status="disabled">Downloading…</span>'
  + '<span data-status="active">Create download link</span><small>SIZE: 19.4 MB</small></button>';
function createLinkForm({
  op = 'download2', id = 'ct75flrfkwsa', fields = '', button = createLinkButton,
} = {}) {
  return '<form method="POST"><input type="hidden" name="op" value="' + op + '">'
    + '<input type="hidden" name="id" value="' + id + '">'
    + '<input type="hidden" name="token" value="issue+token &amp; nonce">'
    + fields + button + '</form>';
}

test('a premium selection followed by a distinct Create download link form hands only the final POST to the downloader', async () => {
  const h = accountFormCase(signedInMenu + premiumForm(), {
    post: () => ok(signedInMenu + createLinkForm(), { url: canonical }),
  });
  const result = await h.source.resolve(item);
  const posts = h.calls.filter(call => call.request.method === 'POST');
  assert.equal(posts.length, 1);
  assertPremiumSubmission(posts[0].request.body);
  assert.equal(result.url, canonical);
  assert.equal(result.headers.Referer, canonical);
  assert.equal(new URLSearchParams(result.downloadRequest.body).get('op'), 'download2');
});

test('a premium receipt repeating its first operation never schedules a second submission', async () => {
  const h = accountFormCase(signedInMenu + premiumForm(), {
    post: () => ok(signedInMenu + createLinkForm({ op: 'download1' }), { url: canonical }),
  });
  await assert.rejects(h.source.resolve(item));
  assert.equal(h.calls.filter(call => call.request.method === 'POST').length, 1);
});

test("DownUp's enabled download button can contain a dormant Downloading caption", async () => {
  const h = accountFormCase(signedInMenu + createLinkForm({ button: dualStateButton }));
  const result = await h.source.resolve(item);
  assert.equal(result.downloadRequest.method, 'POST');
  assert.equal(h.calls.filter(call => call.request.method === 'POST').length, 0);
});

test('a bare file ID can use a named canonical URL for the same issue on its create-link page', async () => {
  const bare = 'https://downup.me/ct75flrfkwsa';
  for (const namedUrl of [canonical, canonical.replace('ct75flrfkwsa', 'anotherid123')]) {
    const pageHtml = '<link rel="canonical" href="' + namedUrl + '">' + signedInMenu + createLinkForm();
    const h = personal({ links: [bare], host: (url, req) =>
      ok(req.method === 'GET' ? pageHtml : '', { url, headers: { 'content-type': 'text/html' } }) });
    if (namedUrl === canonical) assert.equal((await h.source.resolve(item)).downloadRequest.method, 'POST');
    else await assert.rejects(h.source.resolve(item));
    assert.equal(h.calls.filter(call => call.request.method === 'POST').length, 0);
  }
});

for (const marker of [undefined, '', '1', 'Premium Download']) {
  test('defer the signed-in Create download link POST to the file transfer, premium marker ' + JSON.stringify(marker), async () => {
    const fields = marker === undefined ? '' : '<input type="hidden" name="method_premium" value="' + marker + '">';
    const h = accountFormCase(signedInMenu + createLinkForm({ fields }));
    const result = await h.source.resolve(item);
    assert.equal(result.url, canonical);
    assert.equal(result.downloadRequest?.method, 'POST');
    assert.ok(!result.downloadRequest.useBrowser, 'the native POST must retain the attachment response bytes');
    const expected = { op: 'download2', id: 'ct75flrfkwsa', token: 'issue+token & nonce' };
    if (marker !== undefined) expected.method_premium = marker;
    assert.deepEqual([...new URLSearchParams(result.downloadRequest.body)].sort(), Object.entries(expected).sort());
    assert.equal(h.calls.filter(call => call.request.method === 'POST').length, 0);
  });
}

test('DownUp guest download2 stops at its countdown and CAPTCHA or an exhausted quota', async () => {
  // From the public guest response, with fixture values for the file ID and nonce.
  const freeFields = '<input name="op" type="hidden" value="download2">'
    + '<input name="id" type="hidden" value="ct75flrfkwsa">'
    + '<input name="rand" type="hidden" value="fixture-not-a-token">'
    + '<input name="referer" type="hidden" value="">'
    + '<input name="method_free" type="hidden" value="1">'
    + '<input name="method_premium" type="hidden" value="">';
  const challenge = '<div class="cf-turnstile"></div>'
    + '<button class="btn btn-primary download-btn downloadbtn" disabled="">'
    + '<div class="large fw-600 countdown">Wait <span>60</span> seconds</div>'
    + '<div class="large fw-600">Complete Captcha</div>'
    + '<div class="xsmall text-uppercase opacity-75">size: 19.4 MB</div></button>';
  for (const gate of [challenge, '<p>Your download quota has been exceeded.</p>' + createLinkButton]) {
    const h = accountFormCase('<form action="" method="POST">' + freeFields + gate + '</form>');
    await assert.rejects(h.source.resolve(item));
    assert.deepEqual(h.calls.slice(1).map(call => [call.url, call.request.method]), [
      [canonical, 'HEAD'], [canonical, 'GET'],
    ]);
  }
});

for (const [label, extra, expectedFlags] of [
  ['a blank hidden free flag',
    '<input type="hidden" name="method_free" value="">', { method_free: [''] }],
  ['both hidden method flags are blank',
    '<input type="hidden" name="method_free"><input type="hidden" name="method_premium" value="">',
    { method_free: [''], method_premium: [''] }],
  ['a disabled free button',
    '<button name="method_free" value="1" disabled>Free Download</button>', {}],
  ['a disabled secondary submitter',
    '<button type="submit" name="secondary" value="yes" disabled>Other</button>', {}],
  ['a disabled duplicate of the final submitter',
    '<button type="submit" name="btn_download" value="old" disabled>Create download link</button>', {}],
  ['an affirmative free flag in a disabled fieldset',
    '<fieldset disabled><input type="hidden" name="method_free" value="1"></fieldset>', {}],
]) {
  test('final form accepts ' + label + ' and preserves successful field values exactly', async () => {
    const h = accountFormCase(createLinkForm({ fields: extra }), { session: false });
    const result = await h.source.resolve(item);
    assert.equal(result.url, canonical);
    assert.equal(result.downloadRequest.method, 'POST');
    const fields = new URLSearchParams(result.downloadRequest.body);
    assert.equal(fields.get('op'), 'download2');
    assert.equal(fields.get('id'), 'ct75flrfkwsa');
    assert.equal(fields.get('token'), 'issue+token & nonce');
    for (const key of ['method_free', 'method_premium', 'secondary', 'btn_download']) {
      assert.deepEqual(fields.getAll(key), expectedFlags[key] || []);
    }
    assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
  });
}

test('a legacy premium selection ignores disabled competing submitters', async () => {
  const form = premiumMarkerForm('<button>Download</button><button disabled name="method_free" value="1">Free Download</button>');
  const h = accountFormCase(signedInMenu + form, { session: false });
  assertPersonalDownload(await h.source.resolve(item), signedAttachment);
  const posts = h.calls.filter(call => call.request.method === 'POST');
  assert.equal(posts.length, 1);
  assertPremiumSubmission(posts[0].request.body);
});

for (const [label, extra] of [
  ['affirmative hidden free mode', '<input type="hidden" name="method_free" value="1">'],
  ['nonempty unrecognized free mode', '<input type="hidden" name="method_free" value="ticket">'],
  ['a real enabled free option', '<button name="method_free" value="1">Free Download</button>'],
  ['a second visible submitter', '<button name="alternate" type="submit">Download</button>'],
  ['a duplicate visible create-link button', createLinkButton],
]) {
  test('a signed-in final form with ' + label + ' cannot schedule a download', async () => {
    const h = accountFormCase(signedInMenu + createLinkForm({ fields: extra }));
    await assert.rejects(h.source.resolve(item));
    assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
  });
}

for (const [label, html] of [
  ['unrecognized operation', createLinkForm({ op: 'my_account' })],
  ['different file ID', createLinkForm({ id: 'elsewhere123' })],
  ['contradictory filename', createLinkForm({ fields: '<input type="hidden" name="fname" value="Different issue.pdf">' })],
  ['purchase action', createLinkForm({ button: createLinkButton.replace('type="submit"', 'name="purchase" type="submit"') })],
  ['actual free submitter', createLinkForm({ button: '<button name="method_free" value="1">Free Download</button>' })],
  ['countdown', '<p>Please wait 30 seconds before downloading</p>' + createLinkForm()],
  ['disabled control', createLinkForm({ button: createLinkButton.replace('type="submit"', 'disabled type="submit"') })],
  ['disabled dual-state button', createLinkForm({ button: dualStateButton.replace('<button ', '<button disabled ') })],
  ['Create caption only on the inactive side', createLinkForm({ button: dualStateButton.replace('Downloading…', 'Create download link').replace('active">Create download link', 'active">Upgrade') })],
  ['script-controlled download', createLinkForm({ button: createLinkButton.replace('type="submit"', 'onclick="return checkFile(event)" type="submit"') })],
  ['two download buttons', createLinkForm({ button: createLinkButton + createLinkButton })],
  ['two download forms', createLinkForm() + createLinkForm()],
]) {
  test('the Create download link label cannot authorize ' + label, async () => {
    const h = accountFormCase(signedInMenu + html);
    await assert.rejects(h.source.resolve(item));
    assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
  });
}

test('a signed-out file page never schedules a Create download link transfer', async () => {
  const h = accountFormCase('<a href="/login/">Sign in</a>' + createLinkForm(), { session: false });
  await assert.rejects(h.source.resolve(item));
  assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
});

test('an enabled final file form without account navigation or an exposed account cookie is usable', async () => {
  const h = accountFormCase(createLinkForm(), { session: false });
  const result = await h.source.resolve(item);
  assert.equal(result.url, canonical);
  assert.equal(result.downloadRequest.method, 'POST');
  assert.equal(new URLSearchParams(result.downloadRequest.body).get('op'), 'download2');
  assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
});

test('a single enabled Create link also works on the supported download1 template without a logout menu', async () => {
  const h = accountFormCase(createLinkForm({ op: 'download1' }), { session: false });
  const result = await h.source.resolve(item);
  assert.equal(result.downloadRequest.method, 'POST');
  assert.equal(new URLSearchParams(result.downloadRequest.body).get('op'), 'download1');
  assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
});

test('an inactive sign-in template does not override the file page\'s enabled final action', async () => {
  const template = '<template><a href="/login/">Sign in</a><form><input type="password"></form></template>';
  const h = accountFormCase(template + createLinkForm(), { session: false });
  assert.equal((await h.source.resolve(item)).downloadRequest.method, 'POST');
  assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
});

test('a recognized premium selection can return a final receipt with no account menu or exposed cookie', async () => {
  const h = accountFormCase('<a href="/?lang=en&amp;op=logout">Log out</a>' + premiumForm(), {
    session: false, post: () => ok(createLinkForm(), { url: canonical }),
  });
  const result = await h.source.resolve(item);
  const posts = h.calls.filter(call => call.request.method === 'POST');
  assert.equal(posts.length, 1);
  assertPremiumSubmission(posts[0].request.body);
  assert.equal(result.downloadRequest.method, 'POST');
  assert.equal(new URLSearchParams(result.downloadRequest.body).get('op'), 'download2');
});

// Run the installed API's injected expression against a browser-shaped fetch response.
// A real device is still needed to establish whether both WebViews use the same data store.
function browserFileRead(html, { url = canonical, status = 200, type = 'text/html' } = {}) {
  const requests = [];
  const sessionSentinel = 'fixture-cookie-never-export';
  const executeBrowserScript = async context => {
    assert.equal(new URL(context.source.baseUrl).origin, new URL(canonical).origin);
    assert.deepEqual(plain(context.storage.cookies), []);
    assert.equal(context.source.loadImages, false);
    assert.equal(context.source.loadCSS, false);
    assert.doesNotMatch(context.source.html, /<script\b|<iframe\b/i);
    const location = new URL(context.source.baseUrl);
    const fetch = async (input, options) => {
      const request = new Request(new URL(input, location), options);
      requests.push(request);
      const response = new Response(html, { status, headers: { 'Content-Type': type } });
      Object.defineProperty(response, 'url', { value: url });
      return response;
    };
    const browser = { fetch, location, URL, TextDecoder, AbortController, setTimeout, clearTimeout };
    browser.window = browser;
    const result = await vm.runInNewContext(context.inject, browser);
    return { result, storage: { cookies: [{ name: 'session', value: sessionSentinel }] } };
  };
  function assertOneRead() {
    assert.equal(requests.length, 1, 'only the expressly requested issue can be read');
    assert.equal(requests[0].url, canonical);
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].credentials, 'same-origin');
    assert.equal(requests[0].mode, 'same-origin');
    assert.equal(requests[0].cache, 'no-store');
    assert.equal(requests[0].headers.has('cookie'), false);
    assert.equal(requests[0].headers.has('authorization'), false);
  }
  return { executeBrowserScript, assertOneRead, sessionSentinel };
}

test('a guest native response recovers the selected file from the signed-in WebView with one read', async () => {
  const browser = browserFileRead(createLinkForm());
  const h = accountFormCase(anonymousLanding(), { session: false, executeBrowserScript: browser.executeBrowserScript });
  const result = await h.source.resolve(item);
  browser.assertOneRead();
  assert.equal(result.url, canonical);
  assert.equal(result.downloadRequest.method, 'POST');
  assert.equal(new URLSearchParams(result.downloadRequest.body).get('op'), 'download2');
  assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
  assert.equal(JSON.stringify(result).includes(browser.sessionSentinel), false);
  for (const headers of [result.headers, result.downloadRequest.headers]) {
    for (const key of Object.keys(headers || {})) assert.doesNotMatch(key, /^(cookie|authorization)$/i);
  }
});

test('a premium receipt missing its URL is confirmed with one read and never replays the selection POST', async () => {
  const browser = browserFileRead(createLinkForm().replace('issue+token &amp; nonce', 'confirmed-file-token'));
  const h = accountFormCase(signedInMenu + premiumForm(), {
    session: false,
    post: () => ok(createLinkForm()),
    executeBrowserScript: browser.executeBrowserScript,
  });
  const result = await h.source.resolve(item);
  browser.assertOneRead();
  const posts = h.calls.filter(call => call.request.method === 'POST');
  assert.equal(posts.length, 1);
  assertPremiumSubmission(posts[0].request.body);
  assert.equal(result.url, canonical);
  assert.equal(result.downloadRequest.method, 'POST');
  const fields = new URLSearchParams(result.downloadRequest.body);
  assert.equal(fields.get('op'), 'download2');
  assert.equal(fields.get('token'), 'confirmed-file-token');
});

for (const method of ['HEAD', 'GET']) {
  test('native ' + method + ' redirected to login can still read the selected issue in the account WebView', async () => {
    const browser = browserFileRead(createLinkForm());
    const h = personal({
      host: (url, request) => request.method === method
        ? ok('', { url: 'https://downup.me/login/', headers: { 'content-type': 'text/html' } })
        : htmlPage(url, request, ''),
      executeBrowserScript: browser.executeBrowserScript,
    });
    const result = await h.source.resolve(item);
    assert.equal(result.url, canonical);
    assert.equal(result.downloadRequest.method, 'POST');
    assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
    browser.assertOneRead();
  });
}

for (const [label, html, options] of [
  ['the browser also sees the guest page', anonymousLanding()],
  ['the browser sees a verification prompt', '<p>Verify you are human</p>' + createLinkForm()],
  ['the browser sees an expired sign-in', '<p>Please log in to download this file.</p>' + createLinkForm()],
  ['the browser sees a wait timer', '<p>Please wait 30 seconds before downloading.</p>' + createLinkForm()],
  ['the response belongs to another issue', createLinkForm(), { url: canonical.replace('ct75flrfkwsa', 'anotherid123') }],
  ['the response belongs to a different origin', createLinkForm(), { url: canonical.replace('downup.me', 'other.example') }],
  ['the browser supplies no final response URL', createLinkForm(), { url: '' }],
  ['the browser returns an HTTP error', createLinkForm(), { status: 403 }],
  ['the browser returns a non-HTML body', createLinkForm(), { type: 'application/pdf' }],
]) {
  test('the browser recheck never schedules a download when ' + label, async () => {
    const browser = browserFileRead(html, options);
    const h = accountFormCase(anonymousLanding(), { session: false, executeBrowserScript: browser.executeBrowserScript });
    await assert.rejects(h.source.resolve(item));
    browser.assertOneRead();
    assert.equal(h.calls.some(call => call.request.method === 'POST'), false);
  });
}

test('the issue filename can use a curly apostrophe on its file page and a straight one on its attachment', async () => {
  const issueId = 'hvsrhbx8g66j';
  const pageName = 'Computer Music Music Producer\u2019s Guide to Mixing Ed4 2026_downmagaz.net.pdf';
  const downloadName = pageName.replace('\u2019', "'");
  const issuePage = 'https://downup.me/' + issueId + '/' + encodeURIComponent(pageName) + '.html';
  const issuedUrl = 'https://files.downup.me/d/issued/' + encodeURIComponent(downloadName);
  const form = signedInMenu + premiumForm({ id: issueId, name: downloadName });
  const html = data => ok(data, { url: issuePage, headers: { 'content-type': 'text/html' } });
  const h = personal({
    links: [issuePage],
    host: (_url, req) => html(req.method === 'GET' ? form : ''),
    browser: (_url, req) => {
      assert.equal(req.method, 'POST');
      assert.equal(new URLSearchParams(req.body).get('fname'), downloadName);
      return html(readyAnchor(issuedUrl, downloadName));
    },
    getBrowserSessionHeaders: async () => ({ Cookie: accountCookie }),
  });
  const result = await h.source.resolve(item);
  assert.equal(result.url, issuedUrl);
  assert.equal(result.downloadRequest?.method || 'GET', 'GET');
  assert.equal(h.calls.filter(call => call.request.method === 'POST').length, 1);
});

test('a one-use signed-in file POST saves its PDF when a second GET would only return the account page', async t => {
  const form = signedInMenu + createLinkForm({ fields: '<input type="hidden" name="method_free" value="">' });
  const pdf = Buffer.from('%PDF-1.7\n% token fixture\n%%EOF\n');
  let posts = 0;
  const server = http.createServer(async (req, res) => {
    res.setHeader('Connection', 'close');
    if (req.url !== new URL(canonical).pathname || req.headers.cookie !== accountCookie) {
      res.writeHead(403).end();
    } else if (req.method === 'HEAD' || req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(req.method === 'HEAD' ? '' : form);
    } else if (req.method === 'POST') {
      posts++;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const fields = new URLSearchParams(Buffer.concat(chunks).toString());
      if (posts !== 1 || fields.get('id') !== 'ct75flrfkwsa' || fields.get('op') !== 'download2'
        || fields.get('token') !== 'issue+token & nonce' || fields.get('method_free') !== ''
        || !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) {
        res.writeHead(400).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="issue.pdf"' });
      res.end(pdf);
    } else {
      res.writeHead(405).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const localUrl = 'http://127.0.0.1:' + server.address().port + new URL(canonical).pathname;
  const fetchLocal = async (url, request) => {
    assert.equal(url, canonical);
    const headers = new Headers(request.headers);
    if (request.credentials === 'include') headers.set('Cookie', accountCookie);
    return fetch(localUrl, { ...request, headers, signal: AbortSignal.timeout(3000) });
  };
  const host = async (url, request) => {
    const response = await fetchLocal(url, { ...request, credentials: 'include' });
    return { url, status: response.status, data: await response.text(), headers: Object.fromEntries(response.headers) };
  };
  const h = personal({ host, browser: host, getBrowserSessionHeaders: async () => ({ Cookie: accountCookie }) });
  const result = await h.source.resolve(item);
  assert.equal(posts, 0, 'the resolver must leave the token intact');

  // Use the installed Cinder source for request encoding, routing and file writing.
  // Only the device filesystem, network address and OS cookie jar are simulated.
  const manager = fs.readFileSync(path.join(app, 'src/downloads/DownloadManager.ts'), 'utf8');
  const compiled = ts.transpileModule(manager + '\nexport { downloadOnNative };', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  let saved;
  const fsDouble = {
    documentDirectory: 'file:///fixture/',
    EncodingType: { Base64: 'base64' },
    getInfoAsync: async () => ({ exists: true }),
    writeAsStringAsync: async (_path, data, options) => {
      assert.equal(options.encoding, 'base64');
      saved = Buffer.from(data, options.encoding);
    },
    deleteAsync: async () => {},
  };
  const modules = {
    buffer: { Buffer },
    './downloadStorageIdentity': { getStoredDownloadFileName: name => name },
    '../utils/legacyFileSystem': { getLegacyFS: () => fsDouble },
  };
  const api = {};
  vm.runInNewContext(compiled, { exports: api, require: name => modules[name] || {}, URL, URLSearchParams,
    fetch: fetchLocal, __DEV__: false });
  const output = await api.downloadOnNative(result.url, undefined, result.fileName, result.headers, result.downloadRequest);
  assert.equal(posts, 1);
  assert.equal(output.size, pdf.length);
  assert.deepEqual(saved, pdf);
});
