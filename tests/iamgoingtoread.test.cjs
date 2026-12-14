const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const bundles = require("../scripts/build-iamgoingtoread.cjs");

const root = path.join(__dirname, "..");
const base = "https://books.165-227-9-167.nip.io/api/";
const files = "https://files.165-227-9-167.nip.io/";
const site = "https://iamgoingtoread.web.app/";
const key = { k: "temp+value", exp: Date.now() / 1000 + 300 };
function file(name, kind = "ebook", folder = "") {
  const path = folder + name;
  return { kind, name, path, url: files + path.split("/").map(encodeURIComponent).join("/"), size: 1048576 };
}
const novel = {
  hash: "a".repeat(40), title: "The Blue Hour", author: "Zoë Bell", rawName: "Blue Series 03",
  files: [file("Book.epub"), file("Book.pdf"), file("Book.mobi")],
  cover: "https://covers.openlibrary.org/b/id/12-L.jpg", completedOn: 40, popularity: 9, downloads: 1
};
const parts = [file("Z 10.mp3", "audio"), file("A 1.mp3", "audio")];
const multi = {
  hash: "b".repeat(40), title: "Sky", isAudio: true, audioCount: 2, audioSize: 2097152,
  primary: parts[1], files: [file("Accompanying.pdf")], completedOn: 12, popularity: 5, downloads: 3
};
const single = {
  ...multi, hash: "c".repeat(40), title: "Sea", audioCount: 1,
  primary: file("Sea.m4b", "audio"), files: [file("Sea.m4b", "audio"), file("Sea.epub")]
};

function load(kind, books = [novel, multi, single], options = {}) {
  const calls = [];
  const script = fs.readFileSync(path.join(root, "iamgoingtoread-" + kind + ".js"), "utf8");
  const cinder = { fetch: async (url, init) => {
    assert.equal(init.method || "GET", "GET");
    assert.equal(init.headers.Referer, site);
    assert.ok(url.startsWith(base));
    const route = url.slice(base.length);
    calls.push(route);
    if (options.fetch) return options.fetch(route, init);
    const value = {
      library: { books }, ["chapters?hash=" + multi.hash]: { tracks: options.tracks || parts },
      "stream-key": options.key || key
    }[route];
    assert.ok(value, "Unexpected route " + route);
    return { status: 200, url, data: JSON.stringify(value) };
  } };
  const source = vm.runInNewContext('"use strict"; var __cinderExport;\n' + script + "\n__cinderExport", { cinder, setTimeout });
  return { source, calls };
}

test("both standalone bundles match the shared source and advertise distinct Cinder routes", () => {
  for (const { file, script } of bundles()) {
    assert.equal(fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n"), script);
    const audio = file.includes("audiobooks");
    const { source } = load(audio ? "audiobooks" : "ebooks");
    assert.equal(source.id + ".js", file);
    assert.equal(source.contentType, audio ? "audiobooks" : "books");
    assert.deepEqual([...source.contentTypes], [audio ? "audiobook" : "ebook"]);
    assert.equal(source.capabilities.audioStreaming, audio);
    assert.equal(source.capabilities.resolveOnDownload, true);
    assert.equal(source.capabilities.searchDownloads, true);
    assert.equal(source.debridSupport, "none");
  }
});

test("the public manifest pins both bundles and matches their capabilities", () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(root, "repo.json"), "utf8"));
  for (const kind of ["ebooks", "audiobooks"]) {
    const { source } = load(kind);
    const matches = catalog.extensions.filter(entry => entry.id === source.id);
    assert.equal(matches.length, 1);
    const meta = matches[0];
    for (const field of ["name", "description", "language", "version", "contentType", "contentTypes",
      "debridSupport", "browser", "excludeFromDefaultMetadataProviders", "capabilities"]) {
      assert.deepEqual(meta[field], JSON.parse(JSON.stringify(source[field])));
    }
    const url = new URL(meta.scriptUrl);
    assert.equal(url.origin, "https://raw.githubusercontent.com");
    assert.match(url.pathname, /^\/TrexxyMon\/Cinder-Extensions\/[0-9a-f]{40}\//);
    assert.equal(url.pathname.split("/").pop(), source.id + ".js");
    assert.equal(meta.minCinderVersion, "1.2.4");
  }
});

test("existing shelf selections keep their testing-release IDs after migration", async () => {
  const books = load("ebooks").source;
  const audio = load("audiobooks").source;
  assert.equal(books.id, "iamgoingtoread-ebooks");
  assert.equal(audio.id, "iamgoingtoread-audiobooks");
  const [ebook] = await books.search("blue hour epub");
  const [recording] = await audio.search("Sky");
  assert.equal(ebook.id, novel.hash + ":Book.epub");
  assert.equal(recording.id, multi.hash);
  assert.equal((await books.resolve({ id: novel.hash + ":Book.epub" })).fileName, "Book.epub");
  assert.equal((await audio.resolve({ id: multi.hash })).audioFiles.length, 2);
});

test("search and browse share one read, preserve format selection and ignore caller-supplied links", async () => {
  const { source, calls } = load("ebooks");
  const [hits, shelf] = await Promise.all([source.search("Zoe blue", 0), source.getDiscoverItems("latest", 1)]);
  assert.equal(hits.length, 2);
  assert.equal(shelf.length, 3);
  assert.equal((await source.search("series 03")).length, 2);
  assert.equal((await source.search("Sky")).length, 0);
  assert.equal((await source.search("Sea"))[0].format, "epub");
  const pdf = hits.find(hit => hit.format === "pdf");
  const epub = hits.find(hit => hit.format === "epub");
  assert.notEqual(epub.id, pdf.id);
  assert.equal((await source.getBookDetails(pdf.id)).author, novel.author);
  const result = await source.resolve({ ...pdf, url: "https://example.org/other" });
  assert.equal(result.url, novel.files[1].url);
  assert.equal(result.headers.Referer, site);
  assert.equal(result.fileSize, novel.files[1].size);
  assert.equal((await source.resolve(epub)).fileName, "Book.epub");
  await assert.rejects(source.resolve({ id: "bad", url: result.url }), /no longer/);
  assert.deepEqual(calls, ["library"]);
});

test("collection files have their own stable identities and do not inherit unrelated metadata", async () => {
  const books = [file("North.epub", "ebook", "One/"), file("North.epub", "ebook", "Two/"), file("South.pdf")];
  const { source } = load("ebooks", [{ ...novel, files: books }]);
  const rows = await source.search("North");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, "North");
  assert.equal(rows[0].author, undefined);
  assert.equal(rows[0].cover, undefined);
  assert.equal((await source.getDiscoverItems("popular")).length, 0);
  const reversed = load("ebooks", [{ ...novel, files: books.slice().reverse() }]).source;
  assert.equal((await reversed.resolve(rows[1])).url, books[1].url);
});

test("discovery is one-based, paged and ordered by the selected measure", async () => {
  const books = Array.from({ length: 43 }, (_, i) => ({
    ...novel, hash: i.toString(16).padStart(40, "0"), files: [file(i + ".epub")],
    title: "Item " + i, popularity: 43 - i, completedOn: i + 1, downloads: i === 5 ? 100 : 0
  }));
  const { source, calls } = load("ebooks", books);
  assert.equal((await source.search(" ")).length, 0);
  assert.equal((await source.getDiscoverItems("missing")).length, 0);
  assert.equal(calls.length, 0);
  assert.equal((await source.getDiscoverSections()).length, 3);
  assert.equal((await source.getDiscoverItems("latest", 1))[0].title, "Item 42");
  assert.equal((await source.getDiscoverItems("latest", 2)).length, 3);
  assert.equal((await source.getDiscoverItems("popular", 1))[0].title, "Item 0");
  assert.equal((await source.getDiscoverItems("downloads", 1))[0].title, "Item 5");
  assert.equal((await source.search("Item 3"))[0].title, "Item 3");
  assert.equal((await source.search("item", 2)).length, 3);
  assert.equal((await source.search("item", 3)).length, 0);
  assert.deepEqual(calls, ["library"]);
});

test("only actual audio releases appear, and single-file resolution obtains a fresh playback URL", async () => {
  const { source, calls } = load("audiobooks");
  const [item] = await source.search("Sea");
  assert.equal((await source.search("Blue")).length, 0);
  assert.equal(item.format, "audiobook");
  assert.equal(item.contentTypes[0], "audiobook");
  assert.deepEqual(calls, ["library"]);
  const [track] = (await source.resolve(item)).audioFiles;
  assert.equal(track.name, "0001-Sea.m4b");
  assert.equal(track.url, single.primary.url + "?k=temp%2Bvalue");
  assert.equal(track.headers, undefined);
  await source.resolve(item);
  assert.deepEqual(calls, ["library", "stream-key", "stream-key"]);
  assert.doesNotMatch(JSON.stringify(item), /temp|files\.|stream-key/);
});

test("multipart audio follows player order even when the primary is the last part", async () => {
  const { source, calls } = load("audiobooks");
  const [item] = await source.search("Sky");
  const { audioFiles } = await source.resolve(item);
  assert.deepEqual(Array.from(audioFiles, f => f.name), ["0001-Z 10.mp3", "0002-A 1.mp3"]);
  assert.equal(audioFiles[0].url, parts[0].url + "?k=temp%2Bvalue");
  assert.deepEqual(calls, ["library", "chapters?hash=" + multi.hash, "stream-key"]);
});

test("a contradictory single-file count cannot silently truncate a multi-file book", async () => {
  const { source } = load("audiobooks", [{ ...multi, files: parts, audioCount: 1 }]);
  assert.equal((await source.search("Sky")).length, 0);
});

test("reject missing, repeated, unsupported, redirected and unrelated tracks before getting a key", async () => {
  for (const tracks of [
    [parts[1]], [parts[1], parts[1]], [file("Part.mp4", "audio"), parts[1]],
    [parts[1], { ...parts[1], url: files + "%41%201.mp3" }],
    [file("sample.mp3", "audio"), parts[1]], [file("Other.mp3", "audio"), parts[0]],
    [{ ...parts[0], url: "https://example.org/Z%2010.mp3" }, parts[1]],
    [{ ...parts[0], url: files + "%2e%2e/Z%2010.mp3", path: undefined }, parts[1]]
  ]) {
    const { source, calls } = load("audiobooks", [multi], { tracks });
    await assert.rejects(source.resolve({ id: multi.hash }), /track/);
    assert.ok(!calls.includes("stream-key"));
  }
});

test("bad keys and untrusted file URLs never produce a transfer", async () => {
  for (const value of [{ k: "", exp: key.exp }, { k: "expired", exp: 1 }]) {
    const { source } = load("audiobooks", [single], { key: value });
    await assert.rejects(source.resolve({ id: single.hash }), /playback link/);
  }
  const fileset = [
    { ...file("Bad.pdf"), url: "https://files.165-227-9-167.nip.io.example.org/Bad.pdf" },
    { ...file("Bad.pdf"), url: files + "Other.pdf" },
    { ...file("Bad.pdf"), url: files + "Bad.pdf?k=stale" },
    { ...file("Bad.pdf"), complete: false }, file("Bad.mp4"), file("Bad.azw3")
  ];
  const { source } = load("ebooks", [{ ...novel, files: fileset }]);
  assert.equal((await source.search("blue")).length, 0);
});

test("a cancelled shelf load leaves concurrent browsing usable and forwards the caller's signal", async () => {
  const controller = new AbortController();
  let first = true;
  const { source } = load("ebooks", [], { fetch: async (route, init) => {
    if (first) {
      first = false;
      assert.equal(init.signal, controller.signal);
      await new Promise(resolve => init.signal.addEventListener("abort", resolve, { once: true }));
    }
    return { status: 200, data: JSON.stringify({ books: [novel] }) };
  } });
  const search = source.search("blue", 1, undefined, { signal: controller.signal });
  const browse = source.getDiscoverItems("latest", 1);
  controller.abort();
  await assert.rejects(search, { name: "AbortError" });
  assert.equal((await browse).length, 2);
  await assert.rejects(source.resolve({ id: "bad" }, { signal: controller.signal }), { name: "AbortError" });
});

test("unavailable, malformed and redirected shelves report errors and can be retried", async () => {
  const replies = [
    { status: 503 }, { status: 200, data: "<html>" }, { status: 200, data: "{}" },
    { status: 200, data: "{}", url: "https://example.org/" },
    { status: 200, data: JSON.stringify({ books: [novel] }) }
  ];
  const { source } = load("ebooks", [], { fetch: async () => replies.shift() });
  for (let i = 0; i < 4; i++) await assert.rejects(source.search("blue"));
  assert.equal(await source.testConnection(), true);
});
