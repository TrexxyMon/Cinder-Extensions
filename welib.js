// WeLib for Cinder. Only the website's normal public controls are used.
// Verification stays in Cinder's browser. Never store cookies or signed URLs.
var WeLib = {
  id: "welib",
  name: "WeLib",
  version: "0.1.2-cinder",
  description: "Search WeLib and browse popular EPUB and PDF books. Free downloads have a countdown and may require verification or sign-in.",
  icon: "book-outline",
  language: "Multilingual",
  contentType: "books",
  contentTypes: ["ebook"],
  excludeFromDefaultMetadataProviders: true,
  debridSupport: "none",
  browser: { startUrl: "https://welib.gl/", userAgent: "mobile" },
  capabilities: { search: true, searchDownloads: true, discover: true, resolve: true,
    resolveOnDownload: true, download: false, manga: false },
  downloadResults: { order: "source", limit: 40 },
  _site: "https://welib.gl",
  _sections: [
    { id: "24h", title: "Popular Today", type: "popular" },
    { id: "week", title: "Popular This Week", type: "popular" },
    { id: "month", title: "Popular This Month", type: "popular" }
  ],
  _recent: new Map()
};

WeLib._check = function (signal) {
  if (signal && signal.aborted) throw Object.assign(new Error("WeLib request cancelled."), { name: "AbortError", stopSearch: true });
};

WeLib._id = function (value) {
  var match = /^(?:(?:https:\/\/welib\.gl)?\/md5\/)?([a-f\d]{32})\/?(?:[?#].*)?$/i.exec(String(value || "").trim());
  return match ? match[1].toLowerCase() : "";
};

WeLib._cover = function (src) {
  src = String(src || "").trim();
  if (/^\/[^/]/.test(src)) src = this._site + src;
  return /^https:\/\/(?:welib\.gl|img\.y-cdn-y\.com)\/[^\s\\]+$/i.test(src) ? src : undefined;
};

WeLib._text = function (node) {
  return node ? node.text().replace(/\s+/g, " ").trim() : "";
};

WeLib._challenge = function (r) {
  return /\/verify_captcha(?:[/?#]|$)/i.test(r && r.url || "") ||
    /<form\b[^>]*\bid=["']captcha-form["']|<title[^>]*>\s*(?:Verify you are human|Just a moment)|\bid=["']challenge-form["']/i.test(r && r.data || "");
};

WeLib._checkAccess = function (r) {
  if (!r) return;
  // A WebView returns rendered HTML with status 200 even on an HTTP error page.
  var title = /<title\b[^>]*>\s*([^<]{1,160})<\/title>/i.exec(r.data || "");
  var label = title ? title[1].trim() : "";
  if (r.status === 429 || /^(?:429(?: Too Many Requests)?|Too Many Requests)$/i.test(label)) {
    throw Object.assign(new Error("WeLib is rate limiting requests. Try again later."), { stopSearch: true });
  }
  if ((r.status === 403 || /^(?:403(?: Forbidden)?|Access denied|Forbidden)$/i.test(label)) && !this._challenge(r)) {
    throw Object.assign(new Error("WeLib denied access without a verification prompt. Try again later."), { stopSearch: true });
  }
};

WeLib._browserPage = async function (url, signal, ready, waitMs, countdown) {
  var headers = { "X-Cinder-Suppress-Interactive": "1", "X-Cinder-Wait-For-Selector": ready + ", #captcha-form, #challenge-form",
    "X-Cinder-Min-Wait-Ms": "100", "X-Cinder-Max-Wait-Ms": String(waitMs) };
  // Keep the same countdown page in the viewport while its scripts run.
  // Cinder keeps the view transparent and leaves touch events with the app.
  if (countdown) headers["X-Cinder-Visible-Layout"] = "1";
  var r = await cinder.fetchBrowser(url, { signal: signal, timeout: waitMs + 5000, browserUserAgent: "mobile",
    headers: headers });
  this._check(signal);
  return r;
};

WeLib._page = async function (path, signal, ready, waitForDownload) {
  this._check(signal);
  var url = this._site + path;
  // The free download page replaces its countdown with a short-lived link.
  // Let WeLib run that timer once in the same browser that passed verification.
  if (waitForDownload && !cinder.fetchBrowser) throw new Error("Update Cinder to use WeLib downloads.");
  var r = waitForDownload ? await this._browserPage(url, signal, ready, 50000, true) :
    await cinder.fetch(url, { headers: { Accept: "text/html", Referer: this._site + "/" }, timeout: 10000, signal: signal });
  this._check(signal);
  this._checkAccess(r);
  if (ready && this._challenge(r)) {
    // Try the saved browser session once. Passive searches hand verification
    // back to Cinder so the user chooses when to open the website.
    if (!waitForDownload && cinder.fetchBrowser) {
      var session = await this._browserPage(url, signal, ready, 2500);
      this._checkAccess(session);
      if (session && session.status === 200 && session.data && !this._challenge(session) &&
          cinder.parseHTML(session.data).querySelector(ready)) return session.data;
    }
    if (typeof cinder.verifyWebsite === "function") {
      r = await cinder.verifyWebsite(url, { successSelector: ready, blockedSelector: "#captcha-form, #challenge-form", browserUserAgent: "mobile", signal: signal });
      this._check(signal);
      this._checkAccess(r);
    }
  }
  if (this._challenge(r)) throw Object.assign(new Error("WeLib needs verification. Open the extension website in Cinder and try again."), { stopSearch: true });
  if (!r || r.status !== 200 || !r.data) throw new Error("WeLib could not load the page" + (r && r.status ? " (HTTP " + r.status + ")." : "."));
  return r.data;
};

WeLib._remember = function (item) {
  this._recent.delete(item.id);
  this._recent.set(item.id, Object.assign({}, item));
  if (this._recent.size > 150) this._recent.delete(this._recent.keys().next().value);
  return item;
};

WeLib._card = function (card) {
  var link = card.querySelector('a[href^="/md5/"],a[href^="https://welib.gl/md5/"]');
  var id = link && this._id(link.attr("href"));
  if (!id) return null;
  var img = card.querySelector("img[data-title], .book-cover img");
  var title = this._text(card.querySelector("h2, h3")) || (img && img.attr("data-title"));
  if (!title) return null;
  var author = (img && img.attr("data-author")) || this._text(card.querySelector('p a[href^="/search?"]'));
  var info = card.querySelectorAll("span.uppercase, span.uppercase ~ span").map(this._text)
    .join(" ").split("·").map(function (part) { return part.trim(); }).filter(Boolean);
  var button = card.querySelector('[data-md5="' + id + '"][data-ext]');
  var format = String((button && button.attr("data-ext")) || info[0] || "").trim().toLowerCase();
  if (format !== "epub" && format !== "pdf") return null;
  var size = info.find(function (value) { return /^[\d.,]+\s*(?:[KMG]i?)?B$/i.test(value); });
  var language = info.slice(1).find(function (value) { return !/^(?:pdf|epub|\d)/i.test(value); });
  var description = this._text(card.querySelector("p.line-clamp-2")).replace(/\s*Read more(?:…|\.{3})?$/i, "");
  if (description === author || description === title || /^\d{4}-\d\d-\d\d$/.test(description) ||
      /^[a-z0-9_-]+\/.*\.(?:epub|pdf|zip)$/i.test(description)) description = "";
  return this._remember({ id: id, url: this._site + "/md5/" + id, source: this.name,
    title: title, author: author, cover: this._cover(img && (img.attr("data-src") || img.attr("src"))),
    format: format, size: size, language: language, description: description || undefined,
    contentType: "books", contentTypes: ["ebook"] });
};

WeLib._list = function (html) {
  var doc = cinder.parseHTML(html);
  var rows = doc.querySelectorAll(".book-card");
  var seen = new Set(), items = [];
  for (var i = 0; i < rows.length; i++) {
    var item = this._card(rows[i]);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return items;
};

WeLib.search = async function (query, page, selection, context) {
  var text = String(query || "").trim().slice(0, 256);
  if (!text) return [];
  var number = Math.max(1, Math.floor(Number(page) || 1));
  var path = "/search?q=" + encodeURIComponent(text) + (number > 1 ? "&page=" + number : "");
  var html = await this._page(path, context && context.signal, "main .book-card, main form.js-filter-form, main .no-results");
  return this._list(html);
};

WeLib.getDiscoverSections = async function () { return this._sections.slice(); };

WeLib.getDiscoverItems = async function (section, page) {
  if (!this._sections.some(function (s) { return s.id === section; })) return [];
  var offset = (Math.max(1, Math.floor(Number(page) || 1)) - 1) * 10;
  var html = await this._page("/popular?interval=" + section + "&offset=" + offset + "&limit=10");
  return this._list(html);
};

WeLib.testConnection = async function (context) {
  var html = await this._page("/popular?interval=24h&offset=0&limit=10", context && context.signal);
  return this._list(html).length > 0;
};

WeLib._details = async function (id, signal) {
  var known = this._recent.get(id) || {};
  var path = "/md5/" + id;
  var html = await this._page(path, signal, "main h1");
  var doc = cinder.parseHTML(html);
  var canonical = doc.querySelector('link[rel="canonical"]');
  if (canonical && this._id(canonical.attr("href")) !== id) throw new Error("WeLib opened a different page. Select the book again.");
  var main = doc.querySelector("main") || doc;
  // Search cards also advertise previews and conversions. Only accept the
  // exact free, original file link from this edition's own page.
  var downloadPath = "/slow_download/" + id + "/0/0";
  var original = main.querySelector('a[href="' + downloadPath + '"]');
  var metadata = function (key) {
    var tag = doc.querySelector('meta[property="' + key + '"], meta[name="' + key + '"]');
    return tag && tag.attr("content");
  };
  var img = main.querySelector("img.object-cover[alt]");
  var title = this._text(main.querySelector("h1"));
  if (!title) throw new Error("WeLib did not return the selected book.");
  var info = this._text(main.querySelector("span.uppercase")).split(/\s*[,·]\s*/, 2);
  var format = info[0].toLowerCase();
  if (format !== "epub" && format !== "pdf") throw new Error("Choose an original EPUB or PDF edition on WeLib.");
  var item = Object.assign({}, known, {
    id: id, url: this._site + path, title: title, source: this.name,
    author: known.author || this._text(main.querySelector('h1 + a[href^="/search?"]')) || metadata("author"),
    cover: known.cover || this._cover((img && img.attr("src")) || metadata("og:image")),
    description: metadata("og:description") || known.description,
    format: format, size: info[1] || known.size, contentType: "books", contentTypes: ["ebook"]
  });
  return { book: this._remember(item), downloadPath: original ? downloadPath : null };
};

WeLib.getBookDetails = async function (value) {
  var id = this._id(value);
  if (!id) throw new Error("Invalid WeLib book. Select the book again.");
  var cached = this._recent.get(id);
  return cached ? Object.assign({}, cached) : (await this._details(id)).book;
};

WeLib._file = async function (details, signal) {
  var selector = "a.js-partner-download-link[href]";
  // WeLib may require an account even after a successful human check.
  // Stop waiting as soon as the sign-in page replaces the download.
  var login = 'main form[action="/account/"] input[type="password"], main form[action="/account/register"]';
  var html = await this._page(details.downloadPath, signal, selector + ", " + login, true);
  var doc = cinder.parseHTML(html);
  var link = doc.querySelector(selector);
  if (!link && (doc.querySelector(login) || /login required for download/i.test(this._text(doc.querySelector("main"))))) {
    throw new Error("WeLib requires you to sign in for this download. Tap the globe beside WeLib in Installed Extensions, sign in and try again.");
  }
  if (!link && doc.querySelector(".js-partner-countdown")) {
    throw new Error("WeLib's free download is still waiting. Please try again later.");
  }
  if (!link && doc.querySelector('a[href="' + details.downloadPath + '"]')) {
    throw new Error("WeLib returned to the book page. Open WeLib in Cinder, check your access and try again.");
  }
  if (!link) throw new Error("WeLib did not provide the original file. Try again later or choose another edition.");
  // Ignore conversion links, ads and links for related books. Never cache
  // signed links or forward WeLib cookies to the separate file host.
  var href = String(link.attr("href") || "").trim();
  var file = /^https:\/\/y-cdn-y\.com\/[^?#\s\\]+\/([a-f0-9]{32})\/[^/?#\s\\]+\.(epub|pdf)(?:\?[^#\s\\]*)?$/i.exec(href);
  if (!file || file[1].toLowerCase() !== details.book.id || file[2].toLowerCase() !== details.book.format) {
    throw new Error("WeLib returned an unexpected file link for this edition.");
  }
  return href;
};

WeLib.resolve = async function (item, context) {
  var id = this._id(item && (item.id || item.url));
  if (!id) throw new Error("Invalid WeLib book. Select the book again.");
  var signal = context && context.signal;
  var details = await this._details(id, signal);
  this._check(signal);
  var book = details.book;
  if (!details.downloadPath) throw new Error("WeLib did not offer a free download for this edition.");
  var file = await this._file(details, signal);
  this._check(signal);
  var name = book.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ")
    .trim().replace(/\.(?:pdf|epub)$/i, "").slice(0, 110).replace(/[. ]+$/, "");
  // Stream the final file through Cinder's native downloader.
  return {
    url: file,
    fileName: (name || id) + "." + book.format,
    headers: { Referer: this._site + "/" }
  };
};

__cinderExport = WeLib;
