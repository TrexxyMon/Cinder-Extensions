// MagazineLib publishes its catalog in WordPress and links each issue's public PDF attachment.
var MagazineLib = {
  id: "magazinelib",
  name: "MagazineLib",
  version: "0.1.1-cinder",
  icon: "newspaper-outline",
  description: "Search and download magazine issues directly from MagazineLib.",
  contentType: "magazine",
  contentTypes: ["magazine"],
  language: "Multilingual",
  debridSupport: "none",
  excludeFromDefaultMetadataProviders: false,
  capabilities: { search: true, discover: true, download: true, searchDownloads: true, resolve: true, resolveOnDownload: true, manga: false },
  _base: "https://magazinelib.com",
  _categories: {
    art: [7878, "Art"], auto: [7316, "Auto & Moto"], cooking: [7428, "Food & Cooking"],
    decor: [8338, "Home & Decor"], science: [7864, "Science"], sport: [7874, "Sport"], travel: [7974, "Travel"]
  }
};

MagazineLib._checkRateLimit = function (response) {
  if (response.status !== 429) return;
  var headers = response.headers || {};
  var key = Object.keys(headers).find(function (name) { return name.toLowerCase() === "retry-after"; });
  var seconds = key && /^\d{1,7}$/.test(headers[key]) ? Number(headers[key]) : 0;
  var minutes = Math.ceil(seconds / 60);
  var delay = minutes > 0 && minutes <= 1440 ? "in " + minutes + (minutes === 1 ? " minute" : " minutes") : "later";
  throw new Error("MagazineLib is limiting requests. Try again " + delay + ".");
};

MagazineLib._json = async function (path, paged, signal) {
  var res = await cinder.fetch(this._base + "/wp-json/wp/v2/posts" + path, {
    headers: { Accept: "application/json" }, timeout: 15000, signal: signal
  });
  this._checkRateLimit(res);
  var data;
  try { data = JSON.parse(res.data); } catch (_) { /* Report upstream status below. */ }
  if (paged && res.status === 400 && data && data.code === "rest_post_invalid_page_number") return [];
  if (res.status !== 200 || !data) throw new Error("MagazineLib could not load the catalog (HTTP " + res.status + ").");
  return data;
};

MagazineLib._cover = function (url) {
  return typeof url === "string" && /^https:\/\/magazinelib\.com\/wp-content\/uploads\/[^\s\\]+$/i.test(url) ? url : undefined;
};

MagazineLib._item = function (post) {
  if (!post || !/^\d+$/.test(String(post.id)) || !post.title || !post.title.rendered ||
      typeof post.link !== "string" || !/^https:\/\/magazinelib\.com\/[^?#\s\\]+\/$/i.test(post.link)) return null;
  var title = cinder.parseHTML(post.title.rendered).text().replace(/\s+/g, " ").trim();
  if (!title) return null;
  var media = post._embedded && post._embedded["wp:featuredmedia"] && post._embedded["wp:featuredmedia"][0];
  var sizes = media && media.media_details && media.media_details.sizes;
  var thumbnail = sizes && (sizes["bimber-grid-standard"] || sizes.medium);
  var original = this._cover(media && media.source_url);
  return { id: String(post.id), url: post.link, title: title, source: this.name, date: post.date,
    format: "pdf", contentType: "magazine", contentTypes: ["magazine"],
    cover: this._cover(thumbnail && thumbnail.source_url) || original, coverHighResolution: original };
};

MagazineLib._fields = function (detail) {
  return "&_embed=wp:featuredmedia&_fields=id,link,title,date,_links,_embedded" + (detail ? ",content" : "");
};

MagazineLib._list = async function (filter, page, signal) {
  var n = Math.max(1, Math.floor(Number(page) || 1));
  var rows = await this._json("?per_page=20&page=" + n + filter + this._fields(false), true, signal);
  if (!Array.isArray(rows)) throw new Error("MagazineLib returned an invalid issue listing.");
  return rows.map(this._item.bind(this)).filter(Boolean);
};

MagazineLib.search = async function (query, page, options, context) {
  var term = String(query || "").trim();
  return term ? this._list("&search=" + encodeURIComponent(term), page, context && context.signal) : [];
};

MagazineLib.getDiscoverSections = async function () {
  var sections = [{ id: "latest", title: "Latest Issues", type: "latest" }];
  Object.keys(this._categories).forEach(function (id) {
    sections.push({ id: id, title: this._categories[id][1], type: "genres" });
  }, this);
  return sections;
};

MagazineLib.getDiscoverItems = async function (section, page) {
  if (section === "latest") return this._list("", page);
  if (!Object.prototype.hasOwnProperty.call(this._categories, section)) return [];
  return this._list("&categories=" + this._categories[section][0], page);
};

MagazineLib._detail = async function (value) {
  var id = String(value || "");
  if (!/^[1-9]\d{0,12}$/.test(id)) throw new Error("Invalid MagazineLib issue. Select the issue again.");
  var post = await this._json("/" + id + "?context=view" + this._fields(true), false);
  var item = this._item(post);
  if (!item || item.id !== id) throw new Error("MagazineLib did not return the selected issue.");
  var doc = cinder.parseHTML(String(post.content && post.content.rendered || ""));
  var candidates = doc.querySelectorAll(".vk-att-item");
  for (var i = 0; i < candidates.length; i++) {
    var a = candidates[i].querySelector("a[href]");
    if (!a || !/\.pdf$/i.test(a.text().trim())) continue;
    var href = a.attr("href");
    if (!href || !/^(?:https:\/\/magazinelib\.com)?\/login\/admin-ajax\.php\?[^#\s\\]+$/i.test(href)) continue;
    var url = new URL(href, this._base);
    var docId = url.searchParams.get("doc_id");
    if (url.searchParams.get("action") !== "vkpd_file" || url.searchParams.get("id") !== id || !/^\d+$/.test(docId || "")) continue;
    var size = candidates[i].querySelector("div");
    if (size && /^\d+(?:[.,]\d+)?\s*[KMGT]?B$/i.test(size.text())) item.size = size.text();
    return { item: item, attachment: url.href, docId: docId };
  }
  return { item: item };
};

MagazineLib.getBookDetails = async function (id) {
  return (await this._detail(id)).item;
};

MagazineLib.resolve = async function (selected) {
  var detail = await this._detail(selected && selected.id);
  if (!detail.attachment) throw new Error("MagazineLib does not list a public PDF attachment for this issue.");
  // Identify this metadata request explicitly. The mobile landing page can redirect straight
  // to a large PDF, which a text fetch would unnecessarily buffer before the real transfer.
  var response = await cinder.fetch(detail.attachment, {
    headers: { Accept: "text/html", Referer: detail.item.url, "User-Agent": "Cinder MagazineLib/0.1" }, timeout: 15000
  });
  this._checkRateLimit(response);
  if (response.status !== 200) throw new Error("MagazineLib could not open the public document (HTTP " + response.status + ").");
  // Read the JSON supplied to the site's Download file control without executing page scripts.
  var match = /\bDocs\.initDoc\(\s*(\{(?:[^"{}]|"(?:\\.|[^"\\])*")*\})\s*\)/.exec(response.data);
  var file;
  try { if (match) file = JSON.parse(match[1]); } catch (_) { /* A document is required below. */ }
  var control = file && cinder.parseHTML(response.data).querySelector("button[onclick*='Docs.saveDoc(']:not([disabled]):not([aria-disabled='true']), a[onclick*='Docs.saveDoc(']:not([aria-disabled='true'])");
  if (!control || String(file.docId) !== detail.docId || String(file.docExt).toLowerCase() !== "pdf" ||
      typeof file.docTitle !== "string" || !/\.pdf$/i.test(file.docTitle) ||
      typeof file.docUrl !== "string" || !/^https:\/\/(?:[a-z0-9-]+\.)+userapi\.com\/[^\s\\]+$/i.test(file.docUrl)) {
    throw new Error("The selected issue has no available public PDF download on VK.");
  }
  var name = detail.item.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/\.pdf$/i, "").slice(0, 150).replace(/[. ]+$/, "") || "Magazine";
  var result = { url: file.docUrl, fileName: name + ".pdf" };
  if (Number.isSafeInteger(file.docSize) && file.docSize > 0) result.fileSize = file.docSize;
  return result;
};

__cinderExport = MagazineLib;
