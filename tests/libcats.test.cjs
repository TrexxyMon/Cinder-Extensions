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
const script = fs.readFileSync(path.join(root, 'libcats.js'), 'utf8');
const lc = 'https://libcats.org', bs = 'https://booksee.org', mobile = 'https://m.booksee.org';
const ok = data => ({ status: 200, data });
const ctx = (fn, site = 'auto', wait = fn => fn()) => {
    const requests = [];
    const cinder = {
        store: { get: async () => site }, parseHTML: parser.exports.parseHTML,
        async fetch(url, opts) {
            requests.push({ url, ...opts });
            return fn(url, opts);
        }
    };
    const context = vm.createContext({ cinder, setTimeout: wait });
    vm.runInContext(script, context);
    return { source: context.__cinderExport, requests };
};
const card = (id, name) => '<div class="resItemBox exactMatch">' +
    '<img src="//i.libcats.org/covers/450/test.jpg"/><a href="book/'+id+'"><h3>'+name+'</h3></a>' +
    '<a itemprop="author">Writer</a><a itemprop="author">Friend</a>' +
    '<div class="font1"><a>History</a><a>History</a></div><div class="actionsHolder">Размер книги: 1.4 Mb</div></div>';
const small = (id, type) => '<li class="resItemBox"><a href="//m.booksee.org/book/'+id+'"><h3>Title</h3>' +
    '<p><strong>Writer</strong></p><span class="ui-li-count">'+type+', 1.4 Mb</span></a></li>';
const book = (domain = lc, format = 'pdf', target = '/dl/8/aabbcc', label = 'Скачать книгу бесплатно') =>
    '<div class="details_bl"><h1 itemprop="name">Title: One &amp; Two</h1><a itemprop="author">Writer</a>' +
    '<a itemprop="image" href="//i.booksee.org/covers/1/cover.jpg"></a><div class="book-card-actions">'+
    '<b><a href="'+domain+target+'">'+label+'</a></b> ('+format+', 3.2 Mb) <a href="https://example.net/reader">Read</a></div></div>'+
    '<div class="resItemBox"><a href="/dl/99/aaaaaa">Not this book</a></div>';
const countdown = '<main><form id="download-wait" method="post" data-remaining="10000">' +
    '<input type="hidden" name="download_ticket" value="token+test.1"/></form></main>';
const ready = (host = 'dl.libcats.org', format = 'pdf', id = 8) => '<main><a class="button" href="https://'+host+
    '/catalog/8900/abc/_as/book%20one.'+format+'?sig=demo_1&amp;expires=2000000000">Download</a><a href="/book/'+id+'">Back</a></main>';
const headers = { 'Content-Length': '22120', 'Content-Type': 'application/octet-stream' };
const file = { status:200, headers };
const fixture = steps => ctx(() => steps.shift(), 'auto');
const item = { id: '8', title: 'Title: One & Two', url:lc+'/book/8' };

test('catalog settings and connection match the extension contract', async () => {
    const { source } = ctx(() => ok('<form id="searchForm"><input name="q"></form>'));
    assert.equal(source.id, 'libcats');
    assert.equal(source.getSettings()[0].options.length, 3);
    assert.equal(await source.testConnection(), true);
    assert.equal(source.capabilities.resolveOnDownload, true);
    assert.equal(source.capabilities.searchDownloads, true);
    const manifest = JSON.parse(fs.readFileSync(path.join(root,'repo.json'),'utf8'));
    const entries = manifest.extensions.filter(x => x.id === source.id);
    assert.equal(entries.length, 1);
    const [meta] = entries;
    for (const key of ['name', 'version', 'language', 'description', 'contentType', 'contentTypes',
        'debridSupport', 'excludeFromDefaultMetadataProviders', 'browser', 'capabilities']) {
        assert.deepEqual(meta[key], JSON.parse(JSON.stringify(source[key])), key);
    }
    assert.equal(meta.minCinderVersion, '1.2.5');
    assert.match(meta.scriptUrl, /^https:\/\/raw\.githubusercontent\.com\/TrexxyMon\/Cinder-Extensions\/[a-f\d]{40}\/libcats\.js$/);
});

test('merge by ID, keep editions distinct, page once and use the optional format labels', async () => {
    const desktop = Array.from({length:44},(_,i)=>card(i+1,'A &amp; B')).join('') + card(1,'duplicated');
    const { source, requests } = ctx(url => ok(url.startsWith(mobile) ?
        small(8,'epub')+small(2,'fb2')+small(44,'pdf')+small(92,'epub') : desktop));
    const q = 'Пушкин & A+B';
    const opts = {values:{exact:'true'}};
    const all = [];
    for(let i=0;i<4;i++) all.push(...await source.search(q,i,opts));
    assert.equal(requests.length,2);
    assert.ok(requests.every(r=>r.url.endsWith('/s/?q='+encodeURIComponent(q)+'&e=1&t=0')));
    assert.equal(all.length,44);
    assert.equal(new Set(all.map(b=>b.id)).size,44);
    assert.equal(all.some(b=>b.id==='2'),false);
    assert.equal(all[0].id,'8');
    assert.equal(all[0].format,'epub');
    assert.equal(all[0].title,'A & B');
    assert.equal(all[0].author,'Writer, Friend');
    assert.equal(all[0].genres.join(','),'History');
    assert.equal(all[0].size,'1.4 MB');
    assert.equal(all[0].cover,'https://i.libcats.org/covers/450/test.jpg');
    assert.equal(all.find(b=>b.id==='1').format,undefined);
    const pdf = await source.search(q,0,{values:{exact:'true',format:'pdf'}});
    assert.equal(pdf.length,1);
    assert.equal(pdf[0].id,'44');
    assert.equal(requests.length,2);
});

test('fixed host, empty queries and explicit no matches',async()=>{
    const { source,requests } = ctx(()=>ok('<div class="notFound">По вашему запросу ничего не найдено</div>'),'libcats');
    assert.equal((await source.search('  ')).length,0);
    assert.equal((await source.search('abc')).length,0);
    assert.equal(requests.length,1);
    assert.ok(requests[0].url.startsWith(lc+'/'));
    assert.equal((await source.getSearchOptions()).definitions.length,1);
});

test('fall back only for a temporary outage and keep restrictions visible',async()=>{
    const { source } = ctx(url=>url.startsWith(bs)?ok(card(1,'Book')):{status:503});
    assert.equal((await source.search('abc'))[0].url,bs+'/book/1');
    for (const status of [403,429,404]) {
        const { source,requests } = ctx(()=>({status}));
        await assert.rejects(source.getBookDetails('8'),/denied|limiting|available/);
        assert.equal(requests.length,1);
    }
    await assert.rejects(ctx(()=>ok('<html>not a list</html>')).source.search('abc'),/recognizable/);
});

test('browse cross-host top cards and repair doubled cover prefixes',async()=>{
    const { source } = ctx(()=>ok('<div class="resItemBox"><a href="https://booksee.org/book/8">' +
        '<img src="//i.libcats.orghttps://i.booksee.org/covers/1/c.gif"></a><h3>Top</h3>' +
        '<a href="g/A" title="Найти все книги автора">A</a></div>'));
    const [result] = await source.getDiscoverItems('top',0);
    assert.equal(result.cover,'https://i.booksee.org/covers/1/c.gif');
    assert.equal(result.id,'8');
    assert.equal(result.author,'A');
    assert.equal((await source.getDiscoverItems('top',1)).length,0);
});

for(const [site,host,format] of [['libcats',lc,'pdf'],['booksee',bs,'epub']]){
    test(site+' honors the countdown and only returns the matching signed file', async()=>{
        const times = [];
        const steps = [ok(book(host,format)),ok(countdown),ok(ready('dl.'+host.slice(8),format)),file];
        const { source,requests } = ctx(()=>steps.shift(),site,(fn,ms)=>{times.push(ms);fn();});
        const result = await source.resolve({...item,format,url:'https://elsewhere.test'});
        assert.equal(times.length,1);
        assert.ok(times[0]>=10000);
        assert.deepEqual(requests.map(r=>r.url.split('?')[0]),[host+'/book/8',host+'/dl/8/aabbcc',
            host+'/dl/8/aabbcc','https://dl.'+host.slice(8)+'/catalog/8900/abc/_as/book%20one.'+format]);
        assert.equal(requests[2].method,'POST');
        assert.equal(requests[2].headers.Referer,requests[1].url);
        assert.equal(requests[2].body,'download_ticket=token%2Btest.1');
        assert.equal(requests[3].method,'HEAD');
        assert.equal(result.fileSize,22120);
        assert.equal(result.fileName,'Title One & Two - 8.'+format);
        assert.ok(result.url.endsWith('?sig=demo_1&expires=2000000000'));
        assert.equal(result.debridLink,undefined);
    });
}

test('reject unsafe inputs, unavailable cards and unsupported original editions before preparing files',async()=>{
    const { source, requests }=fixture([]);
    await assert.rejects(source.resolve({id:'../8'}),/Invalid/);
    assert.equal(requests.length,0);
    for (const html of [book(lc,'fb2'),book(lc,'djvu'),book(lc,'mobi'),book(lc,'rar'),
        book(lc,'pdf','/dl/11/aabbcc'),book('https://elsewhere.test'),book(lc,'pdf','/dl/8/aabbcc','Только отрывок'),
        '<div class="details_bl"><h1>Withdrawn</h1></div>'+book(lc)]) {
        const testCase=fixture([ok(html)]);
        await assert.rejects(testCase.source.resolve(item),/unsupported|full download/);
        assert.equal(testCase.requests.length,1);
    }
    await assert.rejects(fixture([ok(book())]).source.resolve({...item,format:'epub'}),/changed/);
});

test('never send a ticket across hosts or hand an unrelated or expired file to Cinder',async()=>{
    for(const response of [
        ok(countdown.replace('<form','<form action="https://other.test"')),
        ok(countdown.replace('10000','99000')),ok(ready('dl.libcats.org.other.test')),
        ok(ready('dl.libcats.org','html')),ok(ready('dl.libcats.org','pdf',9)),
        ok(ready().replace('sig=','unsigned=')),ok('<main>Unavailable</main>'),
        { ...ok(countdown), url:'https://elsewhere.test/dl/8/aabbcc' }
    ]){
        const {source,requests}=fixture([ok(book()),response]);
        await assert.rejects(source.resolve(item),/prepare|valid|match|redirected/);
        assert.equal(requests.length,2);
    }
    for (const head of [{status:410},{status:200,headers:{'Content-Type':'text/html'}},
        {status:200,headers:{...headers,'Content-Length':'0'}}]){
        await assert.rejects(fixture([ok(book()),ok(ready()),head]).source.resolve(item),/available|readable/);
    }
});

test('abort during countdown stops the POST, even when the queued timer fires later',async()=>{
    const controller=new AbortController();
    let wake;
    const steps=[ok(book()),ok(countdown)];
    const {source,requests}=ctx(()=>steps.shift(),'auto',fn=>{wake=fn;controller.abort();});
    await assert.rejects(source.resolve(item,{signal:controller.signal}),{name:'AbortError'});
    wake();
    assert.equal(requests.length,2);
    await assert.rejects(source.search('x',0,{}, {signal:controller.signal}),{name:'AbortError'});
    assert.equal(requests.length,2);
});

test('repeat waits are bounded and never return the countdown page as a file',async()=>{
    const {source,requests}=fixture([ok(book()),ok(countdown),ok(countdown),ok(countdown)]);
    await assert.rejects(source.resolve(item),/prepare/);
    assert.equal(requests.length,4);
});
