// Use Cinder's chapter picker for both single releases and collections.
// Keep resolve() for older download requests. Never substitute an issue for a pack.
var GetComics = {
  id: "getcomics",
  name: "GetComics",
  version: "0.2.0-cinder",
  description: "Download one, several or all listed comic issues. Supports CBZ, CBR and PDF for offline reading.",
  language: "English",
  contentType: "comics",
  contentTypes: ["comic"],
  contentSubtypes: ["westernComic"],
  debridSupport: "none",
  icon: "book-outline",
  browser: { startUrl: "https://getcomics.org/" },
  capabilities: { search: true, searchDownloads: true, discover: true, download: true,
    resolve: true, resolveOnDownload: true, manga: true },
  pageCachePolicy: "none",
  _base: "https://getcomics.org"
};

GetComics.getSettings = function () {
  return [{ id: "preferPixeldrain", type: "toggle", defaultValue: false,
    label: "Prefer Pixeldrain",
    subtitle: "Try this if a direct transfer fails after it starts. Pixeldrain download limits apply." },
    { id: "directDownloads", type: "toggle", defaultValue: false, label: "Direct Downloads",
      subtitle: "Use the regular importer for CBR on older builds. Search again with an issue number, such as Action Comics 1938 #200. Turn off to return to issue lists." }];
};

GetComics._cbr = function () {
  return !!(cinder.features && cinder.features.cbrChapters);
};

// The action buttons are source-wide on Cinder 1.2.4. Read the preference
// before returning new results, without changing how queued IDs resolve.
GetComics._refreshMode = async function () {
  if (cinder.store && cinder.store.get) {
    try {
      this.capabilities.manga = String(await cinder.store.get("directDownloads")) !== "true";
    } catch (_) { /* Keep the active setting when storage is unavailable. */ }
  }
};

GetComics._path = function (value) {
  var path = String(value || "").trim().replace(/^https?:\/\/(?:www\.)?getcomics\.(?:org|info)(?=\/)/i, "");
  var match = /^(\/(?:dc|marvel|other-comics)\/(?:[a-z0-9_-]|%[89a-f][a-f0-9])+)(?:\/)?(?:[?#].*)?$/i.exec(path);
  return match ? match[1] + "/" : "";
};

GetComics._weekly = function (title) {
  return /\bweekly\s+pack\b/i.test(title);
};

GetComics._pack = function (title) {
  return this._weekly(title) || /(?:#|vol(?:umes?)?\.?\s*)\s*\d+(?:\.\d+)?\s*(?:[-–—]|to\b|&)\s*#?\d/i.test(title);
};

GetComics._collectionNote = "This collection has multiple issues or parts. No supported individual file was selected. Use Extensions → GetComics → Open Website for other formats.";

GetComics._markCollection = function (item) {
  item.extra = { subtitle: this.capabilities.manga ? "Collection · View issues" : "Collection · Search with # and issue number", collectionPage: true };
  item.format = "Collection";
  var note = this.capabilities.manga ?
    "Available issues only. Download before reading. Select All queues the listed files. Some issues may be missing." +
      (this._cbr() ? "" : " For CBR use Direct Downloads in GetComics settings.") :
    "Direct Downloads is on. Add an issue number to your search, or turn it off for the issue list.";
  item.description = note +
    (item.description ? "\n\n" + item.description : "");
};

GetComics._cover = function (src) {
  src = String(src || "").replace(/^http:/i, "https:").replace(/^\/\//, "https://");
  if (/^\/[^/]/.test(src)) src = this._base + src;
  return /^https:\/\/(?:i\d\.wp\.com\/)?(?:www\.)?getcomics\.(?:org|info)\/[^\s\\]+$/i.test(src) ? src : undefined;
};

GetComics._check = function (signal) {
  if (signal && signal.aborted) throw new Error("GetComics request cancelled.");
};

GetComics._page = async function (path, listing, signal, verify) {
  this._check(signal);
  var url = this._base + path;
  var r = await cinder.fetch(url, { headers: { Accept: "text/html" }, timeout: 13000, signal: signal });
  this._check(signal);
  if (listing && r.status === 404) return null;
  var challenge = /<title[^>]*>\s*Just a moment|id=["']challenge-form|\/cdn-cgi\/challenge-platform\/.*orchestrate/i;
  if (verify && challenge.test(r.data) && cinder.features && cinder.features.websiteVerification && cinder.verifyWebsite) {
    r = await cinder.verifyWebsite(url, { successSelector: "article.post .post-title a, body.search-no-results",
      blockedSelector: "#challenge-form", signal: signal });
    this._check(signal);
  }
  if (r.status !== 200 || !r.data || challenge.test(r.data)) {
    var blocked = r.status === 403 || challenge.test(r.data);
    var message = blocked ? "GetComics blocked this request. Open the extension website to check access." :
      r.status === 429 ? "GetComics is rate limiting requests. Try again later." :
      "GetComics could not load the page (HTTP " + r.status + ").";
    // Let Cinder stop trying alternate search terms on a site-wide failure.
    var error = new Error(message);
    error.status = blocked ? 403 : r.status;
    throw error;
  }
  return cinder.parseHTML(r.data);
};

GetComics._item = function (path, title, metadata) {
  var item = { id: path, url: this._base + path, title: title, source: this.name,
    contentType: "comic", contentTypes: ["comic"], contentSubtypes: ["westernComic"] };
  var size = /\bSize\s*:\s*([\d.,]+\s*[KMGT]B)/i.exec(metadata);
  if (size) item.size = size[1].replace(/\s+/g, " ");
  // Cinder's innerText joins the heading and "Language" across a <br>.
  var language = /Language\s*:\s*([^|]{1,50})\|/i.exec(metadata);
  if (language) item.language = language[1].trim();
  if (path.indexOf("/dc/") === 0) item.genres = ["DC Comics"];
  if (path.indexOf("/marvel/") === 0) item.genres = ["Marvel"];
  return item;
};

GetComics._list = function (doc, includeCollections) {
  if (!doc || doc.querySelector("body.search-no-results")) return [];
  var articles = doc.querySelectorAll("article.post");
  if (!articles.length) throw new Error("GetComics did not return its comic listings.");
  var results = [], seen = new Set();
  for (var i = 0; i < articles.length; i++) {
    var article = articles[i];
    var link = article.querySelector(".post-title a");
    var path = link && this._path(link.attr("href"));
    var title = link && link.text().trim();
    if (!path || !title || seen.has(path)) continue;
    var collection = this._pack(title);
    if (collection && (!includeCollections || this._weekly(title))) continue;
    seen.add(path);
    var info = article.querySelector(".post-info") || article;
    var metadata = info.text().replace(/\s+/g, " ");
    var item = this._item(path, title, metadata);
    var img = article.querySelector(".post-header-image img") || article.querySelector("img");
    if (img) item.cover = this._cover(img.attr("data-lazy-src") || img.attr("data-src") || img.attr("src"));
    var time = info.querySelector("time[datetime]");
    if (time) item.date = time.attr("datetime");
    // WordPress nests paragraphs in the excerpt. The mobile parser closes
    // the first paragraph early, leaving the synopsis as a sibling text node.
    var snippet = /\bSize\s*:\s*[\d.,]+\s*[KMGT]B\s*(.+)$/i.exec(metadata);
    if (snippet) {
      var meta = info.querySelector(".post-meta");
      var summary = snippet[1];
      var tail = meta && meta.text().replace(/\s+/g, " ");
      if (tail && summary.endsWith(tail)) summary = summary.slice(0, -tail.length);
      if (summary.trim()) item.description = summary.trim();
    }
    if (collection) this._markCollection(item);
    results.push(item);
  }
  return results;
};

GetComics._paging = function (page) {
  var n = Math.floor(Number(page));
  return isFinite(n) && n > 1 ? "page/" + n + "/" : "";
};

GetComics.search = async function (query, page, options, context) {
  var term = String(query || "").trim();
  if (!term) return [];
  await this._refreshMode();
  var signal = context && context.signal;
  var verify = context && context.allowWebsiteVerification;
  var paging = this._paging(page);
  var path = this._path(term);
  if (path) {
    if (paging) return [];
    var post = await this._detail(path, signal);
    return this._weekly(post.item.title) ? [] : [post.item];
  }
  var results = this._list(await this._page("/" + paging + "?s=" + encodeURIComponent(term), true, signal, verify), true);
  // A collection title says "#1–100", so the site can miss an exact "#42".
  // Keep the original post as the parent for every search for this series.
  if (!results.length && !paging && /(?:#|\bissue\s+)\s*\d/i.test(term)) {
    var series = term.replace(/(?:#|\bissue\s+)\s*[\d,.]+/i, "")
      .replace(/\(((?:19|20)\d{2})\)/g, "$1").replace(/\s+/g, " ").trim();
    if (series) results = this._list(await this._page("/?s=" + encodeURIComponent(series), true, signal, verify), true)
      .filter(function (item) { return item.extra && item.extra.collectionPage; });
  }
  return this.capabilities.manga || paging ? results : this._directResults(results, term, signal);
};

GetComics._directResults = async function (results, term, signal) {
  var collection = results.find(function (item) { return item.extra && item.extra.collectionPage; });
  if (!collection) return results;
  var issue = /(?:#|\bissue\s+)\s*(\d{1,3}(?:,\d{3})+|\d{1,7}(?:\.\d+)?)\b/i.exec(term);
  if (!issue) return results;
  var n = Number(issue[1].replace(/,/g, ""));
  var annual = /\bannuals?\b/i.test(term);
  try {
    var data = await this._collection(collection.id, { number: n, annual: annual, signal: signal });
    this._check(signal);
    this._directHit = { parent: data.parent, issues: data.issues, until: Date.now() + 300000 };
    var hits = [];
    for (var member of data.issues.values()) {
      hits.push(this._directItem(data.parent, member));
    }
    if (hits.length) return hits.concat(results.filter(function (item) { return item !== collection; }));
  } catch (_) {
    this._check(signal);
  }
  return results;
};

GetComics._directItem = function (parent, member) {
  var item = this._item(parent.id, member.title, "");
  item.id = member.chapter.id;
  item.url = member.landing;
  item.format = member.format;
  item.size = (member.size / 1048576).toFixed(1) + " MB";
  item.extra = { subtitle: member.format.toUpperCase() + " · " + item.size };
  item.cover = parent.cover;
  item.description = member.name + "\n\nFrom " + parent.title;
  return item;
};

GetComics.getDiscoverSections = function () {
  return [{ id: "latest", title: "Latest Comics", type: "latest" },
    { id: "dc", title: "DC Comics", type: "other" },
    { id: "marvel", title: "Marvel Comics", type: "other" },
    { id: "other-comics", title: "Other Comics", type: "other" }];
};

GetComics.getDiscoverItems = async function (section, page) {
  if (!this.getDiscoverSections().some(function (s) { return s.id === section; })) return [];
  await this._refreshMode();
  var path = section === "latest" ? "/" : "/cat/" + section + "/";
  return this._list(await this._page(path + this._paging(page), true));
};

GetComics.testConnection = async function (context) {
  return this._list(await this._page("/", true, context && context.signal)).length > 0;
};

GetComics._wrapped = /^https:\/\/getcomics\.(?:org|info)\/dls\/[a-z0-9+/=_%-]+(?::[a-z0-9+/=_%-]+)?$/i;

GetComics._detail = async function (value, signal) {
  var path = this._path(value);
  if (!path) throw new Error("Select a GetComics release.");
  var doc = await this._page(path, false, signal);
  var canonical = doc.querySelector('link[rel="canonical"]');
  var heading = doc.querySelector("h1.post-title");
  var body = doc.querySelector("article.post-body .post-contents");
  if (!body || !heading || !heading.text() || (canonical && this._path(canonical.attr("href")) !== path)) {
    throw new Error("GetComics did not return the requested release.");
  }
  var title = heading.text().trim();
  var metadata = body.querySelectorAll("p").map(function (p) { return p.text(); })
    .filter(function (text) { return /Language\s*:[^|]+\|/i.test(text); });
  var item = this._item(path, title, metadata[0] || "");
  var cover = doc.querySelector('meta[property="og:image"]');
  if (cover) item.cover = this._cover(cover.attr("content"));
  var story = body.querySelector("h2 + p");
  if (story) {
    var text = story.text().trim();
    if (text.indexOf(title) === 0) text = text.slice(title.length).replace(/^\s*:\s*/, "");
    if (text && !/Language\s*:/.test(text)) item.description = text;
  }

  var direct = new Set(), pixel = new Set();
  // Only editorial buttons. Never treat an ad, comments, a Read Online link,
  // or the first individual file in a set of parts as the selected release.
  var links = body.querySelectorAll(".aio-button-center a[href], a.aio-red, a.aio-orange, a.aio-blue");
  for (var i = 0; i < links.length; i++) {
    var label = (links[i].attr("title") || links[i].text()).trim().toUpperCase();
    var href = String(links[i].attr("href") || "").trim();
    if (/^\/dls\//.test(href)) href = this._base + href;
    var wrapped = this._wrapped.test(href);
    if (/^(?:DOWNLOAD(?: NOW)?|MIRROR DOWNLOAD)$/.test(label) && (wrapped || this._directFile(href))) direct.add(href);
    if (label === "PIXELDRAIN" && (wrapped || this._pixelId(href))) pixel.add(href);
  }
  var error;
  if (this._pack(title) || metadata.length > 1 || direct.size > 1 || pixel.size > 1 ||
      body.querySelector('li a[href*="/dls/"], li a[href*="pixeldrain.com/"], li a[href*="mediafire.com/folder/"]')) {
    this._markCollection(item);
    error = this._collectionNote;
  } else if (!direct.size && !pixel.size) {
    error = "GetComics has no supported direct or Pixeldrain button for this edition.";
  }
  var folders = [];
  if (item.extra && item.extra.collectionPage) {
    folders = this._folderLinks(body);
    if (!folders.length) {
      item.extra.subtitle = "Collection · Website only";
      item.description = this._collectionNote;
    }
  } else if (error) item.description = (item.description ? item.description + "\n\n" : "") + error;
  return { item: item, folders: folders, direct: Array.from(direct)[0], pixel: Array.from(pixel)[0], error: error };
};

GetComics._folderKey = function (url) {
  var match = /^https:\/\/(?:www\.)?mediafire\.com\/folder\/([a-z0-9]{10,20})(?:\/[^\s\\?#]*)?(?:[?#][^\s\\]*)?$/i.exec(url);
  return match && match[1];
};

GetComics._folderLinks = function (body) {
  var folders = new Map();
  var labels = new Map();
  for (var row of body.querySelectorAll("li")) {
    for (var link of row.querySelectorAll("a[href]")) labels.set(link.attr("href"), row.text());
  }
  // Some posts use one MediaFire button, others have one link per range.
  var anchors = body.querySelectorAll("li a[href], .aio-button-center a[href], a.aio-red, a.aio-orange, a.aio-blue");
  for (var i = 0; i < anchors.length; i++) {
    var a = anchors[i], href = String(a.attr("href") || "").trim();
    if (!/^mediafire$/i.test((a.text() || a.attr("title") || "").trim())) continue;
    if (/^\/dls\//.test(href)) href = this._base + href;
    if (this._wrapped.test(href) || this._folderKey(href)) folders.set(href, { href: href, label: labels.get(a.attr("href")) || "" });
  }
  return Array.from(folders.values());
};

GetComics._folderFiles = async function (href, signal) {
  var key = this._folderKey(href);
  if (!key) return [];
  return this._folderContents(key, "files", signal);
};

GetComics._folderContents = async function (key, type, signal) {
  var files = [], page = 1;
  do {
    var url = "https://www.mediafire.com/api/1.5/folder/get_content.php?folder_key=" + key +
      "&content_type=" + type + "&response_format=json&chunk=" + page + "&chunk_size=1000";
    this._check(signal);
    var r = await cinder.fetch(url, { timeout: 13000, signal: signal });
    this._check(signal);
    if (r.status !== 200 || (r.url && r.url !== url)) throw new Error("MediaFire could not load this folder.");
    var content = JSON.parse(r.data).response.folder_content;
    if (content.folderkey !== key || Number(content.chunk_number) !== page || !Array.isArray(content[type])) {
      throw new Error("Invalid MediaFire listing.");
    }
    files = files.concat(content[type]);
    if (content.more_chunks !== "yes") return files;
  } while (++page <= 4);
  throw new Error("This folder is too large to list completely.");
};

// Only numbered, individually readable comics. Never guess from the position
// in a folder (e.g. Action Comics #0 was published after #1).
GetComics._member = function (path, file) {
  if (!file || file.privacy !== "public" || file.password_protected !== "no" ||
      !/^[a-z0-9]{10,20}$/.test(file.quickkey) || !/^[0-9a-f]{64}$/i.test(file.hash) ||
      !/^[1-9]\d{0,11}$/.test(file.size)) return;
  var name = String(file.filename || "");
  if (name.length > 255 || /[\\/\x00-\x1f]/.test(name) || /\bpart\s*\d+/i.test(name)) return;
  // Scan credits, dates and annual subtitles vary across decades. Parse
  // the number separately so a range or a part cannot become a single issue.
  var match = /^(.+?)[ _]+#?(\d{1,7}(?:\.\d+)?)(\s+.*?)?\.(cbz|cbr|pdf)$/i.exec(name);
  if (!match || this._pack(name) || /\d+\s*(?:[-–—]|&|\bto\b)\s*#?\d+\b/i.test(match[1])) return;
  var suffix = (match[3] || "").trim();
  if (suffix && !/^(?:\(|_5b|\d+p\b|c2c\b|ctc\b|[-–—]\s+[a-z])/i.test(suffix)) return;
  var year = /\((?:\d{1,2}-)?((?:19|20)\d{2})\)/.exec(suffix);
  var landing = file.links && file.links.normal_download;
  var page = /^https:\/\/www\.mediafire\.com\/file\/([a-z0-9]+)\/[^\s\\/?#]+\/file$/.exec(landing);
  if (!page || page[1] !== file.quickkey) return;
  var number = Number(match[2]), series = match[1].trim();
  var title = series + " #" + number + (year ? " (" + year[1] + ")" : "");
  var size = (Number(file.size) / 1048576).toFixed(1) + " MB";
  return {
    chapter: { id: ["mf", path, file.quickkey, file.hash].join(":"), title: title + " · " + size, chapterNumber: number },
    series: series, title: title, name: name, key: file.quickkey, size: Number(file.size), landing: landing, format: match[4].toLowerCase()
  };
};

// Cinder prefetches details and chapters together. Share those requests and
// keep a bounded index during batch downloads. Never cache expiring file URLs.
GetComics._remember = function (key, load) {
  var cache = this._metadata || (this._metadata = new Map());
  var now = Date.now();
  var entry = cache.get(key);
  if (entry && entry.until > now) {
    entry.until = now + 300000;
    return entry.pending;
  }
  cache.delete(key);
  if (cache.size >= 6) cache.delete(cache.keys().next().value);
  entry = { until: now + 300000, pending: load().catch(function (error) {
    if (cache.get(key) === entry) cache.delete(key);
    throw error;
  }) };
  cache.set(key, entry);
  return entry.pending;
};

GetComics._post = function (path) {
  return this._remember("post:" + path, () => this._detail(path));
};

GetComics._collection = function (path, target) {
  var key = "issues:" + path + (target ? ":" + target.number + ":" + target.annual : "");
  return this._remember(key, async () => {
    var detail = await this._post(path);
    var signal = target && target.signal;
    var links = detail.folders.filter(function (folder) {
      if (!target || !folder.label || detail.folders.length === 1) return true;
      var range = /#\s*(\d+)\s*(?:[-–—]|to\b)\s*#?(\d+)/i.exec(folder.label);
      if (!range) return true;
      return target.annual === /\bannuals?\b/i.test(folder.label) &&
        ((target.number >= Number(range[1]) && target.number <= Number(range[2])) ||
          (target.number === 0 && Number(range[1]) === 1) || (target.number === 1000000 && /1,000,000/.test(folder.label)));
    }).map(function (folder) { return folder.href; });
    if (!links.length) throw new Error(this._collectionNote);
    // Bound concurrency and stop starting work before the 65s chapter timeout.
    var end = Date.now() + 48000, next = 0, groups = [], incomplete = false;
    var worker = async () => {
      while (next < links.length && Date.now() < end) {
        var i = next++;
        try {
          var link = links[i];
          this._check(signal);
          if (!this._folderKey(link)) link = (await this._head(link, signal, 6000)).url;
          groups[i] = await this._folderFiles(link, signal);
          // A single top-level button can group runs and Annuals in subfolders.
          if (!i && detail.folders.length === 1 && this._folderKey(link)) {
            var children = await this._folderContents(this._folderKey(link), "folders", signal);
            for (var child of children) {
              if (child && /^[a-z0-9]{10,20}$/.test(child.folderkey) && child.folderkey !== this._folderKey(link)) {
                links.push("https://www.mediafire.com/folder/" + child.folderkey);
              }
            }
          }
        } catch (_) {
          this._check(signal);
          incomplete = true;
        }
      }
    };
    await Promise.all([worker(), worker()]);
    var issues = new Map(), seen = new Set();
    // Preserve editorial priority when a revised scan and the original are
    // both available. Never collapse an Annual into the regular series.
    for (var files of groups) {
      if (!files) continue;
      for (var file of files) {
        var member = this._member(path, file);
        if (!member || (target && (target.number !== member.chapter.chapterNumber || target.annual !== /\bannuals?\b/i.test(member.series)))) continue;
        var identity = member.series.toLowerCase() + "#" + member.chapter.chapterNumber;
        if (seen.has(identity)) continue;
        seen.add(identity);
        issues.set(member.chapter.id, member);
      }
    }
    if (!issues.size) {
      if (incomplete) throw new Error("Could not load the issue folders. Try again later.");
      throw new Error(this._collectionNote);
    }
    var ordered = Array.from(issues.values()).sort(function (a, b) {
      if (a.series !== b.series) return a.series < b.series ? -1 : 1;
      return a.chapter.chapterNumber - b.chapter.chapterNumber;
    });
    var chapters = ordered.filter(m => m.format !== "cbr" || this._cbr()).map(m => m.chapter);
    if (chapters.length && (incomplete || next < links.length)) chapters[0].title += " · Some folders unavailable";
    return { parent: detail.item, chapters: chapters, issues: issues };
  });
};

GetComics._selected = async function (id, signal) {
  var ref = /^mf:(\/[^:]+\/):[a-z0-9]{10,20}:[a-f0-9]{64}$/i.exec(id);
  if (!ref || this._path(ref[1]) !== ref[1]) throw new Error("Invalid GetComics issue.");
  this._check(signal);
  var data = this._directHit;
  if (!data || !data.issues.has(id) || data.until <= Date.now()) data = await this._collection(ref[1]);
  this._check(signal);
  var member = data.issues.get(id);
  if (!member) throw new Error("This issue is no longer in the collection. Refresh the issue list.");
  return { parent: data.parent, member: member };
};

GetComics.getBookDetails = async function (id) {
  if (/^mf:/.test(id)) {
    var selection = await this._selected(id);
    return this._directItem(selection.parent, selection.member);
  }
  var path = this._path(id);
  if (!path) throw new Error("Select a GetComics release.");
  return (await this._post(path)).item;
};

GetComics.getMangaDetails = GetComics.getBookDetails;

GetComics.getChapters = async function (id) {
  var path = this._path(id);
  if (!path) throw new Error("Select a GetComics release.");
  var detail = await this._post(path);
  if (this._weekly(detail.item.title)) throw new Error("Weekly packs are not supported.");
  if (detail.folders.length) {
    var chapters = (await this._collection(path)).chapters;
    if (!chapters.length) throw new Error("For CBR issues, enable Direct Downloads in GetComics settings and search with an issue number.");
    return chapters;
  }
  if (detail.error) throw new Error(detail.error);
  var number = /#\s*(\d{1,3}(?:,\d{3})+|\d{1,7}(?:\.\d+)?)\b/.exec(detail.item.title);
  return [{ id: "single:" + path, title: detail.item.title + (detail.item.size ? " · " + detail.item.size : ""),
    chapterNumber: number ? Number(number[1].replace(/,/g, "")) : 1 }];
};

GetComics.getPages = async function (id, signal) {
  var single = /^single:(\/[^:]+\/)$/.exec(id);
  if (single && this._path(single[1]) === single[1]) {
    var file = await this.resolve({ id: single[1] }, { signal: signal, chapter: true });
    return [{ type: "file", url: file.url, format: file.fileName.split(".").pop(), fileSize: file.fileSize }];
  }
  var member = (await this._selected(id, signal)).member;
  if (member.format === "cbr" && !this._cbr()) throw new Error("Use Direct Downloads in GetComics settings for CBR.");
  var selected = await this._issueFile(member, signal);
  return [{ type: "file", url: selected.url, format: member.format, fileSize: selected.fileSize }];
};

GetComics._issueFile = async function (member, signal) {
  var landing = member.landing;
  // MediaFire's mobile page sends its button to another HTML interstitial.
  var r = await cinder.fetch(landing, { timeout: 9000, signal: signal, headers: {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
  } });
  this._check(signal);
  if (r.status !== 200 || (r.url && r.url !== landing)) throw new Error("MediaFire could not open this issue.");
  var button = cinder.parseHTML(r.data).querySelector("#downloadButton");
  var url = button && button.attr("href");
  function matchesFile(link) {
    var m = /^https:\/\/download\d+\.mediafire\.com\/[^\s\\/?#]+\/([a-z0-9]+)\/([^\s\\/?#]+)$/.exec(link);
    return m && m[1] === member.key && decodeURIComponent(m[2].replace(/\+/g, " ")) === member.name;
  }
  if (!matchesFile(url)) throw new Error("MediaFire did not offer the selected issue.");
  var response = await this._head(url, signal);
  var headers = response.headers || {};
  var size = Number(headers["content-length"] || headers["Content-Length"]);
  if (response.status !== 200 || !matchesFile(response.url || url) || size !== member.size) {
    throw new Error("MediaFire did not confirm the selected issue.");
  }
  return this._download(response, url, member.title, member.format);
};

GetComics._directFile = function (url) {
  return /^https:\/\/(?:(?:fs\d+|weekly\d+|elv)\.)?comicfiles\.ru\/[^\s\\?#]+\.(?:cbz|cbr|pdf)(?:\?[^\s\\#]*)?$/i.test(url);
};

GetComics._pixelId = function (url) {
  var m = /^https:\/\/pixeldrain\.com\/u\/([a-z0-9_-]{5,32})\/?(?:[?#][^\s\\]*)?$/i.exec(url);
  return m && m[1];
};

GetComics._head = async function (url, signal, timeout) {
  this._check(signal);
  var r = await cinder.fetch(url, { method: "HEAD", timeout: timeout || 12000, signal: signal });
  this._check(signal);
  if (r.status !== 200 && r.status !== 206) throw new Error("File host returned HTTP " + r.status + ".");
  return r;
};

GetComics._file = async function (link, pixel, title, signal) {
  var url, r, match;
  if (pixel) {
    var id = this._pixelId(link) || this._pixelId((await this._head(link, signal)).url);
    if (!id) throw new Error("This Pixeldrain link is not an individual file.");
    url = "https://pixeldrain.com/api/file/" + id + "?download";
    r = await this._head(url, signal);
    if (r.url && r.url !== url) throw new Error("Pixeldrain redirected the file to another page.");
    var disposition = r.headers && (r.headers["content-disposition"] || r.headers["Content-Disposition"]);
    match = /(?:^|;)\s*filename\*?\s*=\s*"?[^";]*\.(cbz|cbr|pdf|zip|rar)"?\s*(?:;|$)/i.exec(disposition || "");
  } else {
    r = await this._head(link, signal);
    url = r.url || link;
    if (/\.(zip|rar)(?:[?#]|$)/i.test(url)) throw new Error("Multi-book ZIP and RAR archives are not supported.");
    if (!this._directFile(url)) throw new Error("GetComics did not return a supported comic file.");
    match = /\.(cbz|cbr|pdf)(?:\?|$)/i.exec(url);
  }
  if (match && /^(zip|rar)$/i.test(match[1])) throw new Error("Multi-book ZIP and RAR archives are not supported.");
  return this._download(r, url, title, match && match[1]);
};

GetComics._download = function (r, url, title, format) {
  var headers = r.headers || {};
  var type = headers["content-type"] || headers["Content-Type"] || "";
  if (!format || /^(?:text\/|image\/|video\/|audio\/|application\/(?:json|xhtml))/i.test(type) ||
      String(headers["content-length"] || headers["Content-Length"]) === "0") throw new Error("The host did not return a comic file.");
  var name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 150).replace(/[. ]+$/, "");
  var result = { url: url, fileName: (name || "Comic") + "." + format.toLowerCase() };
  var size = Number(headers["content-length"] || headers["Content-Length"]);
  if (r.status === 200 && size > 0 && isFinite(size)) result.fileSize = size;
  return result;
};

GetComics.resolve = async function (item, context) {
  var signal = context && context.signal;
  var id = item && (item.id || item.url);
  if (/^mf:/.test(id)) return this._issueFile((await this._selected(id, signal)).member, signal);
  var detail = await this._detail(id, signal);
  if (detail.error) throw new Error(detail.error);
  var order = ["direct", "pixel"];
  if (detail.direct && detail.pixel && cinder.store && cinder.store.get) {
    try {
      if (String(await cinder.store.get("preferPixeldrain")) === "true") order.reverse();
    } catch (_) { /* A missing preference should not block a transfer. */ }
  }
  var errors = [];
  for (var i = 0; i < order.length; i++) {
    var key = order[i];
    if (!detail[key]) continue;
    try {
      var file = await this._file(detail[key], key === "pixel", detail.item.title, signal);
      if (context && context.chapter && !this._cbr() && /\.cbr$/i.test(file.fileName)) {
        throw new Error("Enable Direct Downloads in GetComics settings for CBR on this build.");
      }
      return file;
    } catch (error) {
      this._check(signal);
      errors.push((key === "pixel" ? "Pixeldrain" : "Direct") + " — " + error.message);
    }
  }
  throw new Error(errors.join("\n"));
};

__cinderExport = GetComics;
