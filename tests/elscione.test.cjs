const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');
const {parser} = require('./cinder-native-parser.cjs');

const script = readFileSync(join(__dirname, '..', 'elscione.js'), 'utf8');
const home = 'https://server.elscione.com/';
const root = '/Officially%20Translated%20Light%20Novels/';
const folder = root + 'Sample%20Story/';
const file = folder + 'Volume%2001.epub';
const anubis = '<html><title>Making sure you&#39;re not a bot!</title><main id="anubis-main"></main></html>';
const cf = '<title>Just a moment...</title><form id="challenge-form"></form>';
const forbidden = '<html><head><title>403 Forbidden</title></head><body><h1>403 Forbidden</h1><hr>nginx</body></html>';
const rootUrl = home.slice(0, -1) + root;
const rendered = '<div id="items"><a href="Sample%20Story/">Sample Story</a></div>';
const denied = '<title>Attention Required! | Cloudflare</title>Sorry, you have been blocked';
const reply = (data, status = 200) => ({data, status});
const empty = () => reply({items: []});
function source(api) {
    const context = vm.createContext({cinder: {parseHTML: parser.parseHTML, ...api}});
    vm.runInContext(script, context);
    return context.__cinderExport;
}
function listing(url, options) {
    assert.equal(url, home);
    assert.equal(options.method, 'POST');
    assert.equal(options.body.action, 'get');
    assert.equal(options.body.items.what, 1);
    const dir = options.body.items.href;
    if (dir === root) return reply(JSON.stringify({items: {items: [{href: '/'}, {href: root}, {href: folder}]}}));
    if (dir === folder) return reply({items: [
        {href: file, size: 1024}, {href: file}, {href: folder + 'notes.txt'}, {href: folder + 'Side/'},
        {href: folder + 'Side/Other.pdf'}, {href: '/Books/Other.epub'}
    ]});
    if (dir === folder + 'Side/') return reply([{href: dir + 'Other.pdf'}]);
    if (dir === '/Manga/') return reply({items: [{href: dir + 'Sample%20Story.cbz'}, {href: dir + 'Sample%20Story.cbr'}]});
    return empty();
}

test('global and browse first pages find supported items, preserve categories and stop after one batch', async () => {
    for (const page of [0, 1, undefined]) {
        let requests = 0;
        const s = source({fetch(...args) { requests++; return listing(...args); }});
        const rows = await s.search('sample story', page);
        assert.deepEqual(Array.from(rows, r => r.format), ['epub', 'pdf', 'cbz', 'cbr']);
        assert.equal(rows[0].size, '1.00 KB');
        assert.equal(rows[0].extra.contentType, 'webnovel');
        assert.equal(rows[2].extra.contentType, 'manga');
        assert.equal(rows[0].url, home.slice(0, -1) + file);
        const before = requests;
        const downloads = await s.searchDownloads({title: 'Sample Story', author: 'Writer'}, 1);
        assert.equal(downloads[0].id, rows[0].id);
        assert.equal((await s.search('sample story', 2)).length, 0);
        assert.equal((await s.search('  ')).length, 0);
        assert.equal(requests, before);
    }
});

test('a valid JSON filename containing protection service text is not a challenge', async () => {
    const s = source({fetch: (u, o) => reply(JSON.stringify({items: [{href: o.body.items.href + 'Cloudflare%20Just%20a%20Moment.epub'}]}))});
    assert.ok((await s.search('Cloudflare')).length > 0);
});

for (const [name, response] of [['Anubis 200', reply(anubis)], ['Cloudflare 403', reply(cf, 403)]]) {
    test(name + ' supports one user verification and retries the same listing with cancellation intact', async () => {
        let verified = 0;
        const signal = new AbortController().signal;
        const dirs = [];
        const s = source({
            fetch(url, options) {
                assert.equal(options.signal, signal);
                dirs.push(options.body.items.href);
                return verified ? listing(url, options) : response;
            },
            fetchBrowser(url, opts) {
                assert.equal(opts.signal, signal);
                assert.equal(opts.headers['X-Cinder-Suppress-Interactive'], '1');
                return reply(cf);
            },
            verifyWebsite(url, options) {
                assert.equal(url, rootUrl);
                assert.equal(options.signal, signal);
                assert.ok(parser.parseHTML(rendered).querySelector(options.successSelector));
                assert.ok(!parser.parseHTML(forbidden).querySelector(options.successSelector));
                assert.ok(!parser.parseHTML(cf).querySelector(options.successSelector));
                assert.ok(parser.parseHTML(anubis).querySelector(options.blockedSelector));
                assert.ok(parser.parseHTML(cf).querySelector(options.blockedSelector));
                verified++;
                return reply('<div id="items"><a href="../">Parent directory</a></div>');
            }
        });
        const rows = await s.search('sample', 1, undefined, {signal});
        assert.equal(rows.length, 4);
        assert.equal(verified, 1);
        assert.deepEqual(dirs.slice(0, 2), [root, root]);
    });
}

test('passive search passes the host Verify action through unchanged, with no cached failure', async () => {
    let checked = false;
    let calls = 0;
    const action = Object.assign(new Error('Verify website to continue'), {
        code: 'WEBSITE_VERIFICATION_REQUIRED', websiteVerification: {url: rootUrl}, stopSearch: true
    });
    const s = source({
        fetch(...args) { calls++; return checked ? listing(...args) : reply(anubis); },
        verifyWebsite() { throw action; },
    });
    await assert.rejects(s.search('sample', 0), e => e === action);
    assert.equal(calls, 1);
    checked = true;
    assert.equal((await s.search('sample', 0)).length, 4);
    assert.equal(s.getSettings()[0].url, rootUrl);
    await s.completeSettingAction('verify_website');
    assert.equal(Object.keys(s._listingCache).length, 0);
});

test('Android plain 403 responses, including WebView HTML wrapped in HTTP 200, do not open a verification window', async () => {
    for (const [post, browser] of [
        [reply(cf, 403), reply(forbidden)], [reply(anubis), reply('<h1>403 Forbidden</h1>')],
        [reply('Forbidden', 403), reply('', 0)], [reply('', 403), undefined],
    ]) {
        const s = source({
            fetch: () => post, fetchBrowser: browser && (() => browser),
            verifyWebsite() { assert.fail('a refusal is not a challenge'); }
        });
        await assert.rejects(s.search('sample'), /403 Forbidden/);
        await assert.rejects(s.testConnection(), /403 Forbidden/);
        assert.equal(Object.keys(s._listingCache).length, 0);
    }
    const s = source({fetch: () => reply('', 403), fetchBrowser: () => reply(rendered)});
    assert.equal(await s.testConnection(), true);
});

test('interactive verification consumes the exact folder and reuses its browser session without another POST', async () => {
    const requests = [];
    const s = source({
        fetch() { requests.push('POST'); return reply('', 403); },
        fetchBrowser(url) {
            const path = new URL(url).pathname;
            requests.push(path);
            if (path === root) return reply(cf);
            if (path === folder) return reply('<div id="items"><a href="Volume%2001.epub">Vol 1</a></div>');
            return reply('<div id="items">0 items</div>');
        },
        verifyWebsite(url) { requests.push('Verify ' + url); return reply(rendered); },
    });
    const rows = await s.search('sample');
    assert.deepEqual(requests.slice(0, 4), ['POST', root, 'Verify ' + rootUrl, folder]);
    assert.equal(requests.filter(r => r === 'POST' || r === root).length, 2);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].extra.href, file);
});

test('passive Verify retries the requested folder through the browser before making another JSON request', async () => {
    let posts = 0, verified = false;
    const action = Object.assign(new Error('Verify'), {code: 'WEBSITE_VERIFICATION_REQUIRED'});
    const s = source({
        fetch() { posts++; return reply(cf, 403); },
        fetchBrowser() { return reply(verified ? rendered : cf); },
        verifyWebsite(url) { assert.equal(url, rootUrl); throw action; },
    });
    await assert.rejects(s.search('sample', 0), e => e === action);
    verified = true;
    assert.equal(await s.testConnection(), true);
    assert.equal(posts, 1);
    assert.equal(await s.testConnection(), true);
    assert.equal(posts, 2, 'the browser retry is consumed once');
});

test('manual mode keeps the verification window closed and can use a saved directory session', async () => {
    for (const value of ['false', false]) {
        let page = cf, posts = 0;
        const s = source({
            store: { get(key) { assert.equal(key, 'auto_verify_website'); return value; } },
            fetch() { posts++; return reply(cf, 403); },
            fetchBrowser: () => reply(page),
            verifyWebsite() { assert.fail('manual verification only'); }
        });
        assert.equal(s.getSettings()[1].defaultValue, 'true');
        await assert.rejects(s.testConnection(), /Verify Website/);
        await s.completeSettingAction('verify_website');
        page = rendered;
        assert.equal(await s.testConnection(), true);
        assert.equal(posts, 1);
    }
});

test('leaving a manual check on a challenge cannot open the automatic window on the next attempt', async () => {
    const s = source({
        fetch() { assert.fail('retry should read the browser session first'); },
        fetchBrowser: () => reply(cf),
        verifyWebsite() { assert.fail('already tried manual verification'); }
    });
    await s.completeSettingAction('verify_website');
    await assert.rejects(s.testConnection(), /Verify Website/);
});

test('a saved browser session can read rendered directories with relative and absolute links', async () => {
    let posts = 0;
    const s = source({
        fetch() { posts++; return reply(anubis); },
        fetchBrowser(url, opts) {
            assert.equal(opts.browserUserAgent, 'mobile');
            const path = new URL(url).pathname;
            if (path === root) return reply('<a href="../">Up</a><a href="Sample%20Story/">Story</a><a href="https://elsewhere.example/Sample/">Other</a>');
            if (path === folder) return reply('<a href="../">Up</a><a href="./Volume%2001.epub">EPUB</a>' +
                '<li data-size="2048" data-href="' + folder + 'Vol%202.pdf"></li><a href="https://example.com/unrelated.epub">Off-site</a>' +
                '<a href="' + home.slice(0, -1) + file + '">Duplicate</a><a href="javascript:void(0)">Menu</a>');
            return reply('<div id="items">0 items</div>');
        },
        verifyWebsite() { assert.fail('unnecessary verification'); }
    });
    const rows = await s.search('sample');
    assert.equal(posts, 1);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].extra.href, file);
    assert.equal(rows[1].size, '2.00 KB');
});

test('unrecognized content is never cached as a successful empty listing', async () => {
    for (const bad of ['<html>Out of service</html>', '{"message":"error"}', {error: 'blocked', items: []}, {options: []}]) {
        let recovered = false;
        const s = source({fetch: (...args) => recovered ? listing(...args) : reply(bad)});
        await assert.rejects(s.search('sample'), /readable directory/);
        assert.equal(Object.keys(s._listingCache).length, 0);
        recovered = true;
        assert.equal((await s.search('sample')).length, 4);
    }
    const s = source({fetch: empty});
    assert.equal((await s.search('sample')).length, 0);
    assert.equal(await s.testConnection(), false);
});

test('a persistent challenge cannot cause a verification loop, and older clients get settings guidance', async () => {
    let attempts = 0;
    const s = source({fetch: () => reply(anubis), verifyWebsite() { attempts++; return reply(cf); }});
    await assert.rejects(s.search('sample'), /Verify Website/);
    assert.equal(attempts, 1);
    await assert.rejects(source({fetch: () => reply(cf, 403)}).search('sample'), /Verify Website/);
});

test('a landing page or help link in the browser cannot masquerade as a directory', async () => {
    for (const html of ['<a href="Books/">Books</a><a href="Manga/">Manga</a>', '<a href="help.html">Support</a>']) {
        const s = source({fetch: () => reply(anubis), fetchBrowser: () => reply(html)});
        await assert.rejects(s.search('sample'), /Verify Website/);
        assert.equal(Object.keys(s._listingCache).length, 0);
    }
});

test('a later blocked directory does not discard valid results or prompt mid-search', async () => {
    let requested = 0;
    const s = source({
        fetch(url, opts) {
            requested++;
            return opts.body.items.href === root ? reply({items: [{href: root.slice(1) + 'Sample.epub'}]}) : reply(anubis);
        },
        verifyWebsite() { assert.fail('already found a result'); },
    });
    const rows = await s.search('sample', 1);
    assert.equal(rows[0].extra.href, root + 'Sample.epub');
    assert.equal(requested, 2);
});

test('hard blocks, rate limits, unavailable servers and cancellation stop promptly', async () => {
    for (const [response, expected] of [
        [reply(denied, 403), /blocked access/], [reply('', 429), /429/], [reply('', 503), /503/], [reply('', 0), /connect/],
    ]) {
        let count = 0;
        const s = source({fetch() { count++; return response; }, verifyWebsite() { assert.fail('should not prompt'); }});
        await assert.rejects(s.search('sample'), expected);
        assert.equal(count, 1);
    }
    const controller = new AbortController();
    const s = source({fetch() { controller.abort(); return reply(anubis); }, verifyWebsite() { assert.fail('aborted'); }});
    await assert.rejects(s.search('sample', 1, undefined, {signal: controller.signal}), {name: 'AbortError'});
    await assert.rejects(s.testConnection({signal: controller.signal}), {name: 'AbortError'});
});

test('resolution attaches session only to a supported server file, never to search rows or supplied referers', async () => {
    const urls = [];
    const s = source({fetch: listing, getBrowserSessionHeaders(url) { urls.push(url); return {Cookie:'session=fixture'}; }});
    assert.equal(await s.testConnection(), true);
    const rows = await s.search('sample');
    rows[0].extra.parentHref = 'https://elsewhere.example/';
    const resolved = await s.resolve(rows[0]);
    assert.equal(resolved.headers.Cookie, 'session=fixture');
    assert.equal(resolved.headers.Referer, home.slice(0, -1) + folder);
    assert.equal(resolved.fileName, 'Volume 01.epub');
    assert.equal(resolved.url, rows[0].url);
    assert.ok(!JSON.stringify(rows).includes('session='));
    for (const url of ['https://foreign.example/Books/a.pdf', '//foreign.example/a.pdf', '/Books/%2e%2e/a.pdf',
        'https://server.elscione.com@foreign.example/Books/a.pdf', '/Books/a.exe', '/Books/%5cfile.pdf', '/Other/a.epub']) {
        await assert.rejects(s.resolve({url}), /supported reader file/);
    }
    assert.deepEqual(urls, [rows[0].url]);
});
