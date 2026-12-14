// Cinder loads a single, import-free script per source. Keep the shelf logic in one place.
const fs = require("node:fs");
const path = require("node:path");

function createShelf(cinder, makeAdapter) {
  const site = "https://iamgoingtoread.web.app/";
  const api = "https://books.165-227-9-167.nip.io/api/";
  const files = "https://files.165-227-9-167.nip.io/";
  const source = makeAdapter({ site, json, media, text });
  const sections = [
    { id: "popular", type: "popular", title: "Most popular" },
    { id: "latest", type: "latest", title: "Just added" },
    { id: "downloads", type: "other", title: "Most downloaded" }
  ];
  let cache, pending;

  function check(signal) {
    if (signal && signal.aborted) throw Object.assign(new Error("Request cancelled."), { name: "AbortError" });
  }

  async function json(route, signal) {
    check(signal);
    const url = api + route;
    const res = await cinder.fetch(url, {
      headers: { Accept: "application/json", Referer: site }, timeout: 12000, signal
    });
    check(signal);
    if (!res || res.status !== 200 || (res.url && res.url !== url)) {
      throw Object.assign(new Error("I Am Going To Read is unavailable. Please try again later."),
        { status: res ? res.status : 0, stopSearch: true });
    }
    if (typeof res.data !== "string" || res.data.length > 24000000) throw new Error("Invalid shelf response.");
    try { return JSON.parse(res.data); }
    catch (_) { throw new Error("I Am Going To Read returned unreadable data."); }
  }

  function text(value) {
    return typeof value === "string"
      ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim() : "";
  }

  function fold(value) {
    const lower = text(value).toLowerCase();
    const plain = lower.normalize ? lower.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : lower;
    return plain.replace(/['’]/g, "").replace(/[\s.,/\\:;!?"()[\]{}+&_|-]+/g, " ").trim();
  }

  // Check both the declared name and the actual path before attaching any player key.
  function media(file, formats) {
    if (!file || file.complete === false || typeof file.name !== "string" || !formats.test(file.name)) return;
    const url = file.url;
    if (typeof url !== "string" || !url.startsWith(files) || url.length > 4096 ||
        /[\s\\?#<>"\u0000-\u001f]|%(?:2f|5c|25(?:2f|5c|2e))/i.test(url)) return;
    let relative;
    try { relative = decodeURIComponent(url.slice(files.length)); } catch (_) { return; }
    if (/(^|\/)\.{0,2}(\/|$)|[\\\u0000-\u001f\u007f]/.test(relative) ||
        relative.split("/").pop() !== file.name || (file.path && file.path !== relative)) return;
    const format = file.name.split(".").pop().toLowerCase();
    const stem = text(file.name.replace(/\.[^.]+$/, "")).replace(/[\\/:*?"<>|]/g, "_").replace(/^[. ]+/, "");
    if (!stem) return;
    return { url, path: relative, name: stem.slice(0, 155) + "." + format, format,
      size: Number.isSafeInteger(file.size) && file.size > 0 ? file.size : undefined };
  }

  function coverUrl(value) {
    if (typeof value !== "string" || value.length > 2048 || /[\s\\<>"]/.test(value)) return;
    if (/^https:\/\/(?:m\.media-amazon\.com|is\d+-ssl\.mzstatic\.com|covers\.openlibrary\.org)\//i.test(value) ||
        (value.startsWith(files) && /\.(?:jpe?g|png|webp)$/i.test(value))) return value;
  }

  async function load(signal) {
    const data = await json("library", signal);
    if (!data || !Array.isArray(data.books)) throw new Error("The website did not return a library.");
    const rows = new Map(), discovery = new Map();
    // Discard the large raw response after indexing. Yield between batches on the app JS thread.
    for (let i = 0; i < data.books.length; i++) {
      if (i && i % 400 === 0 && typeof setTimeout === "function") {
        await new Promise(resolve => setTimeout(resolve, 0));
        check(signal);
      }
      const book = data.books[i];
      if (!book || typeof book.hash !== "string" || !/^[a-f0-9]{40}$/.test(book.hash) ||
          !Array.isArray(book.files) || !text(book.title)) continue;
      for (const entry of source.entries(book)) {
        const title = text(entry.title || book.title);
        if (!title || rows.has(entry.id)) continue;
        const author = entry.collection ? undefined : text(book.author) || undefined;
        const label = fold(title);
        rows.set(entry.id, {
          ...entry, title, author, label,
          keywords: [label, fold(author), fold(book.rawName), fold(entry.file.name)].join(" "),
          cover: entry.collection ? undefined : coverUrl(book.cover),
          latest: Number(book.completedOn) || 0,
          // Counts are per release. Do not attribute a collection's downloads to every title.
          popular: entry.collection ? 0 : Number(book.popularity) || 0,
          downloads: entry.collection ? 0 : Number(book.downloads) || 0
        });
      }
    }
    check(signal);
    cache = { rows, discovery, until: Date.now() + 180000 };
    return cache;
  }

  async function shelf(signal) {
    check(signal);
    if (cache && cache.until > Date.now()) return cache;
    // Share the shelf across browse sections. A cancelled search must not cancel another caller.
    if (!pending) {
      const job = { signal, promise: load(signal) };
      pending = job;
      job.promise.then(clear, clear);
      function clear() { if (pending === job) pending = undefined; }
    }
    const current = pending;
    try {
      const snapshot = await current.promise;
      check(signal);
      return snapshot;
    } catch (error) {
      check(signal);
      if (current.signal && current.signal.aborted) return shelf(signal);
      throw error;
    }
  }

  function result(row) {
    const bytes = row.size;
    return {
      id: row.id, url: row.id, title: row.title, author: row.author, cover: row.cover,
      format: row.format, contentType: source.contentType, contentTypes: source.contentTypes.slice(),
      source: source.name, size: bytes ? (bytes / 1048576).toFixed(1) + " MB" : undefined
    };
  }

  function pageOf(rows, page) {
    const start = (Number.isSafeInteger(page) && page > 1 ? page - 1 : 0) * 40;
    return rows.slice(start, start + 40).map(result);
  }

  async function find(id, signal) {
    const row = (await shelf(signal)).rows.get(id);
    if (!row) throw new Error("This edition is no longer on the shelf. Search again.");
    return row;
  }

  return {
    id: source.id, name: source.name, version: "0.1.1-cinder", icon: source.icon,
    description: source.description, language: "Multilingual", contentType: source.contentType,
    contentTypes: source.contentTypes, browser: { startUrl: site },
    excludeFromDefaultMetadataProviders: true, debridSupport: "none",
    capabilities: { search: true, searchDownloads: true, discover: true, resolve: true,
      resolveOnDownload: true, download: false, manga: false, audioStreaming: source.contentType === "audiobooks" },
    downloadResults: { order: "relevance", limit: 40 },

    async testConnection(context) {
      cache = undefined;
      return (await shelf(context && context.signal)).rows.size > 0;
    },
    async getDiscoverSections() { return sections.map(section => ({ ...section })); },
    async getDiscoverItems(section, page) {
      if (!sections.some(item => item.id === section)) return [];
      const { rows, discovery } = await shelf();
      if (!discovery.has(section)) {
        const ordered = Array.from(rows.values()).filter(row => row[section] > 0);
        ordered.sort((a, b) => b[section] - a[section] || b.latest - a.latest || a.id.localeCompare(b.id));
        discovery.set(section, ordered);
      }
      return pageOf(discovery.get(section), page);
    },
    async search(query, page, options, context) {
      const q = fold(query).slice(0, 256);
      if (!q) return [];
      const words = q.split(" ");
      const rows = Array.from((await shelf(context && context.signal)).rows.values())
        .filter(row => words.every(word => row.keywords.includes(word)));
      function rank(row) { return row.label === q ? 3 : row.label.startsWith(q) ? 2 : row.label.includes(q) ? 1 : 0; }
      rows.sort((a, b) => rank(b) - rank(a) || b.popular - a.popular || b.latest - a.latest);
      return pageOf(rows, page);
    },
    async getBookDetails(id) { return result(await find(id)); },
    async resolve(item, context) {
      const signal = context && context.signal;
      const row = await find(item && item.id, signal);
      check(signal);
      return source.resolve(row, signal);
    }
  };
}

function ebooks({ site, media }) {
  return {
    id: "iamgoingtoread-ebooks", name: "I Am Going To Read Ebooks", icon: "book-outline",
    description: "Browse and download EPUB and PDF books already on the shelf.",
    contentType: "books", contentTypes: ["ebook"],
    entries(book) {
      // PDFs bundled with audio are frequently listening guides, not ebook editions.
      const audio = book.isAudio || book.audioCount > 0 || book.files.some(f => f && f.kind === "audio");
      const books = book.files.filter(f => f && f.kind === "ebook")
        .map(f => media(f, audio ? /\.epub$/i : /\.(?:epub|pdf)$/i)).filter(Boolean);
      const stems = new Set(books.map(file => file.name.replace(/\.[^.]+$/, "").toLowerCase()));
      const collection = stems.size > 1;
      return books.map(file => ({
        id: book.hash + ":" + encodeURIComponent(file.path),
        title: collection ? file.name.replace(/\.[^.]+$/, "") : book.title,
        collection, file, format: file.format, size: file.size
      }));
    },
    resolve(row) {
      return { url: row.file.url, fileName: row.file.name, fileSize: row.size, headers: { Referer: site } };
    }
  };
}

function audiobooks({ json, media }) {
  const formats = /\.(?:mp3|m4a|m4b|flac|wav)$/i;
  function audio(file) {
    if (!file || /^(?:sample|preview|trailer)(?:[ ._-]*(?:\d+|clip))?\./i.test(file.name)) return;
    return media(file, formats);
  }
  return {
    id: "iamgoingtoread-audiobooks", name: "I Am Going To Read Audiobooks", icon: "headset-outline",
    description: "Browse, listen to and download audiobooks already on the shelf.",
    contentType: "audiobooks", contentTypes: ["audiobook"],
    entries(book) {
      const count = book.audioCount;
      if (!book.isAudio || !Number.isSafeInteger(count) || count < 1 || count > 5000) return [];
      const primary = book.primary;
      const file = primary && primary.kind === "audio" && audio(primary);
      if (!file) return [];
      if (count === 1) {
        const listed = book.files.filter(f => f && f.kind === "audio");
        if (listed.length !== 1 || listed[0].url !== file.url || !audio(listed[0])) return [];
      }
      const size = Number.isSafeInteger(book.audioSize) && book.audioSize > 0 ? book.audioSize : undefined;
      return [{ id: book.hash, count, file, format: "audiobook", size: count === 1 ? file.size : size }];
    },
    async resolve(row, signal) {
      let tracks = [row.file];
      if (row.count > 1) {
        // The shelf omits multipart file lists. Its primary file can be any chapter.
        const data = await json("chapters?hash=" + row.id, signal);
        if (!data || !Array.isArray(data.tracks) || data.tracks.length !== row.count) {
          throw new Error("The shelf did not return every audiobook track.");
        }
        tracks = data.tracks.map(audio);
        if (tracks.some(file => !file) || new Set(tracks.map(file => file.path)).size !== row.count ||
            !tracks.some(file => file.path === row.file.path)) {
          throw new Error("The audiobook tracks are incomplete, unsupported or from a different edition.");
        }
      }
      // The native player cannot send Referer. Use the public player's temporary links only at resolution.
      const key = await json("stream-key", signal);
      if (!key || typeof key.k !== "string" || !key.k || key.k.length > 1024 ||
          !Number.isFinite(key.exp) || key.exp <= Date.now() / 1000) {
        throw new Error("The website did not issue a valid playback link. Please retry.");
      }
      return { audioFiles: tracks.map((file, index) => ({
        name: ("0000" + (index + 1)).slice(-4) + "-" + file.name,
        title: file.name.replace(/\.[^.]+$/, ""), size: file.size,
        url: file.url + "?k=" + encodeURIComponent(key.k)
      })) };
    }
  };
}

function bundles() {
  return [ebooks, audiobooks].map(adapter => ({
    file: "iamgoingtoread-" + adapter.name + ".js",
    script: [
      "// Generated by scripts/build-iamgoingtoread.cjs. Edit that file and rebuild.",
      createShelf.toString(), adapter.toString(),
      "__cinderExport = createShelf(cinder, " + adapter.name + ");\n"
    ].join("\n\n").replace(/\r\n/g, "\n")
  }));
}

if (require.main === module) {
  for (const { file, script } of bundles()) fs.writeFileSync(path.join(__dirname, "..", file), script);
}
module.exports = bundles;
