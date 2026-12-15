// Each result represents one release. Cinder imports its file through the
// download queue, so a multi-book ZIP cannot stand in for an individual issue.
var GetComics = {
  id: "getcomics",
  name: "GetComics",
  version: "0.1.1-cinder",
  description: "Search and download individual comic issues and collected editions from GetComics.",
  language: "English",
  contentType: "comics",
  contentTypes: ["comic"],
  contentSubtypes: ["westernComic"],
  debridSupport: "none",
  icon: "book-outline",
  browser: { startUrl: "https://getcomics.org/" },
  capabilities: { search: true, searchDownloads: true, discover: true, download: true,
    resolve: true, resolveOnDownload: true, manga: false },
  _base: "https://getcomics.org"
};

GetComics.getSettings = function () {
  return [{ id: "preferPixeldrain", type: "toggle", defaultValue: false,
    label: "Prefer Pixeldrain",
    subtitle: "Try this if a direct transfer fails after it starts. Pixeldrain download limits apply." }];
};

GetComics._path = function (value) {
  var path = String(value || "").trim().replace(/^https?:\/\/(?:www\.)?getcomics\.(?:org|info)(?=\/)/i, "");
  var match = /^(\/(?:dc|marvel|other-comics)\/(?:[a-z0-9_-]|%[89a-f][a-f0-9])+)(?:\/)?(?:[?#].*)?$/i.exec(path);
  return match ? match[1] + "/" : "";
};

GetComics._pack = function (title) {
  return /\bweekly\s+pack\b|(?:#|vol(?:umes?)?\.?\s*)\s*\d+(?:\.\d+)?\s*(?:[-–—]|to\b|&)\s*#?\d/i.test(title);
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

GetComics._list = function (doc) {
  if (!doc || doc.querySelector("body.search-no-results")) return [];
  var articles = doc.querySelectorAll("article.post");
  if (!articles.length) throw new Error("GetComics did not return its comic listings.");
  var results = [], seen = new Set();
  for (var i = 0; i < articles.length; i++) {
    var article = articles[i];
    var link = article.querySelector(".post-title a");
    var path = link && this._path(link.attr("href"));
    var title = link && link.text().trim();
    if (!path || !title || seen.has(path) || this._pack(title)) continue;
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
  return this._list(await this._page("/" + this._paging(page) + "?s=" + encodeURIComponent(term),
    true, context && context.signal, context && context.allowWebsiteVerification));
};

GetComics.getDiscoverSections = function () {
  return [{ id: "latest", title: "Latest Comics", type: "latest" },
    { id: "dc", title: "DC Comics", type: "other" },
    { id: "marvel", title: "Marvel Comics", type: "other" },
    { id: "other-comics", title: "Other Comics", type: "other" }];
};

GetComics.getDiscoverItems = async function (section, page) {
  if (!this.getDiscoverSections().some(function (s) { return s.id === section; })) return [];
  var path = section === "latest" ? "/" : "/cat/" + section + "/";
  return this._list(await this._page(path + this._paging(page), true));
};

GetComics.testConnection = async function (context) {
  return this._list(await this._page("/", true, context && context.signal)).length > 0;
};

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
    var wrapped = /^https:\/\/getcomics\.(?:org|info)\/dls\/[a-z0-9+/=_%-]+(?::[a-z0-9+/=_%-]+)?$/i.test(href);
    if (/^(?:DOWNLOAD(?: NOW)?|MIRROR DOWNLOAD)$/.test(label) && (wrapped || this._directFile(href))) direct.add(href);
    if (label === "PIXELDRAIN" && (wrapped || this._pixelId(href))) pixel.add(href);
  }
  var error;
  if (this._pack(title) || metadata.length > 1 || direct.size > 1 || pixel.size > 1 ||
      body.querySelector('li a[href*="/dls/"], li a[href*="pixeldrain.com/"]')) {
    error = "This post contains multiple releases or parts. Choose a single issue or a single-file edition.";
  } else if (!direct.size && !pixel.size) {
    error = "GetComics has no supported direct or Pixeldrain button for this edition.";
  }
  return { item: item, direct: Array.from(direct)[0], pixel: Array.from(pixel)[0], error: error };
};

GetComics.getBookDetails = async function (id) {
  var detail = await this._detail(id);
  if (detail.error) detail.item.description = (detail.item.description ? detail.item.description + "\n\n" : "") + detail.error;
  return detail.item;
};

GetComics._directFile = function (url) {
  return /^https:\/\/(?:fs\d+\.)?comicfiles\.ru\/[^\s\\?#]+\.(?:cbz|cbr|pdf)(?:\?[^\s\\#]*)?$/i.test(url);
};

GetComics._pixelId = function (url) {
  var m = /^https:\/\/pixeldrain\.com\/u\/([a-z0-9_-]{5,32})\/?(?:[?#][^\s\\]*)?$/i.exec(url);
  return m && m[1];
};

GetComics._head = async function (url, signal) {
  this._check(signal);
  var r = await cinder.fetch(url, { method: "HEAD", timeout: 12000, signal: signal });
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
  var headers = r.headers || {};
  var type = headers["content-type"] || headers["Content-Type"] || "";
  if (!match || /^(?:text\/|image\/|video\/|audio\/|application\/(?:json|xhtml))/i.test(type) ||
      String(headers["content-length"] || headers["Content-Length"]) === "0") throw new Error("The host did not return a comic file.");
  var name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 150).replace(/[. ]+$/, "");
  var result = { url: url, fileName: (name || "Comic") + "." + match[1].toLowerCase() };
  var size = Number(headers["content-length"] || headers["Content-Length"]);
  if (r.status === 200 && size > 0 && isFinite(size)) result.fileSize = size;
  return result;
};

GetComics.resolve = async function (item, context) {
  var signal = context && context.signal;
  var detail = await this._detail(item && (item.id || item.url), signal);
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
      return await this._file(detail[key], key === "pixel", detail.item.title, signal);
    } catch (error) {
      this._check(signal);
      errors.push((key === "pixel" ? "Pixeldrain" : "Direct") + " — " + error.message);
    }
  }
  throw new Error(errors.join("\n"));
};

__cinderExport = GetComics;
