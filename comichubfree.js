var ComicHubFree = {};

ComicHubFree.id = "comichubfree";
ComicHubFree.name = "ComicHubFree";
ComicHubFree.version = "0.1.5-cinder";
ComicHubFree.icon = "CHF";
ComicHubFree.description = "Read western comics from ComicHubFree.";
ComicHubFree.contentType = "comics";
ComicHubFree.contentTypes = ["comic"];
ComicHubFree.contentSubtypes = ["westernComic"];
ComicHubFree.capabilities = {
  search: true,
  discover: true,
  download: false,
  resolve: false,
  manga: true,
};

ComicHubFree.BASE_URL = "https://comichubfree.com";

ComicHubFree._headers = function(extra) {
  var headers = {
    "Referer": this.BASE_URL + "/",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
  };
  if (extra) {
    Object.keys(extra).forEach(function(key) {
      headers[key] = extra[key];
    });
  }
  return headers;
};

ComicHubFree._imageHeaders = function(referer) {
  return {
    "Referer": referer || this.BASE_URL + "/",
    "Accept": "image/jpeg,image/png,image/webp,image/*,*/*;q=0.8",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
  };
};

ComicHubFree._decode = function(value) {
  if (!value) return "";
  return String(value)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
};

ComicHubFree._stripTags = function(value) {
  return this._decode(String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " "));
};

ComicHubFree._attr = function(html, attr) {
  var re = new RegExp(attr + "\\s*=\\s*([\"'])(.*?)\\1", "i");
  var match = String(html || "").match(re);
  return match ? this._decode(match[2]) : "";
};

ComicHubFree._absUrl = function(value) {
  if (!value) return "";
  var url = this._decode(String(value).trim());
  if (!url || /^data:/i.test(url)) return "";
  if (url.indexOf("//") === 0) return "https:" + url;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.charAt(0) === "/") return this.BASE_URL + url;
  return this.BASE_URL + "/" + url.replace(/^\/+/, "");
};

ComicHubFree._pathFromUrl = function(value) {
  var raw = String(value || "").trim();
  if (!raw) return "";
  try {
    var parsed = new URL(raw.indexOf("http") === 0 ? raw : this.BASE_URL + raw);
    return parsed.pathname;
  } catch (e) {
    return raw.replace(this.BASE_URL, "").split(/[?#]/)[0];
  }
};

ComicHubFree._fetchText = async function(url, headers) {
  var res = await cinder.fetch(url, {
    headers: headers || this._headers(),
    timeout: 30000,
  });
  if (!res || res.status < 200 || res.status >= 300 || !res.data) {
    throw new Error("ComicHubFree request failed for " + url);
  }
  return String(res.data || "");
};

ComicHubFree._imageFromHtml = function(html) {
  var dataSrc = this._attr(html, "data-src");
  var dataOriginal = this._attr(html, "data-original");
  var dataLazy = this._attr(html, "data-lazy");
  var src = this._attr(html, "src");
  return this._absUrl(dataSrc) || this._absUrl(dataOriginal) || this._absUrl(dataLazy) || this._absUrl(src);
};

ComicHubFree._isPageImageCandidate = function(tag, url, chapterUrl) {
  var path = this._pathFromUrl(url).toLowerCase();
  if (!path || !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(path)) return false;
  if (
    path.indexOf("/images/site/") !== -1 ||
    /(?:^|\/)(?:ajaxloader|favicon|icon|loading|logo|placeholder)[^/]*\.(?:avif|gif|jpe?g|png|svg|webp)$/i.test(path)
  ) {
    return false;
  }

  var chapterPath = this._pathFromUrl(chapterUrl)
    .replace(/\/all\/?$/i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
  var belongsToChapter = chapterPath && path.indexOf(chapterPath + "/") === 0;
  var numericPagePath = /\/\d+\/\d+\.(?:avif|gif|jpe?g|png|webp)$/i.test(path);
  var alt = this._attr(tag, "alt");
  var itemProp = this._attr(tag, "itemprop");
  var identifiedAsPage = /\bpage\s*#?\s*\d+\b/i.test(alt) && /contenturl/i.test(itemProp);

  return (belongsToChapter && numericPagePath) || identifiedAsPage;
};

ComicHubFree._probeImage = async function(url, headers) {
  try {
    var res = await cinder.fetch(url, {
      method: "HEAD",
      headers: headers,
      timeout: 8000,
    });
    if (!res || res.status === 0) return "unknown";
    if (res.status === 404 || res.status === 410) return "dead";
    if (res.status < 200 || res.status >= 300) return "unknown";
    var contentType = "";
    var responseHeaders = res.headers || {};
    Object.keys(responseHeaders).forEach(function(key) {
      if (key.toLowerCase() === "content-type") contentType = String(responseHeaders[key] || "");
    });
    if (contentType && !/^image\//i.test(contentType)) return "dead";
    return "live";
  } catch (error) {
    return "unknown";
  }
};

ComicHubFree._filterLivePages = async function(pages) {
  var filtered = [];
  var deadCount = 0;
  var unknownCount = 0;
  var batchSize = 6;
  for (var i = 0; i < pages.length; i += batchSize) {
    var batch = pages.slice(i, i + batchSize);
    var checks = await Promise.all(batch.map(async function(page) {
      return {
        page: page,
        state: await ComicHubFree._probeImage(page.url, page.headers),
      };
    }));
    checks.forEach(function(result) {
      if (result.state === "dead") {
        deadCount += 1;
        return;
      }
      if (result.state === "unknown") unknownCount += 1;
      filtered.push(result.page);
    });
  }
  return {
    pages: filtered,
    deadCount: deadCount,
    unknownCount: unknownCount,
  };
};

ComicHubFree._titleFromPath = function(path) {
  var parts = this._pathFromUrl(path).split("/").filter(Boolean);
  var slug = parts.length ? parts[parts.length - 1] : String(path || "");
  return slug.replace(/-/g, " ").replace(/\b\w/g, function(ch) { return ch.toUpperCase(); });
};

ComicHubFree._numberFromText = function(value) {
  var match = String(value || "").match(/(?:issue|chapter|#)\s*#?\s*([0-9]+(?:\.[0-9]+)?)/i) ||
    String(value || "").match(/([0-9]+(?:\.[0-9]+)?)/);
  return match ? parseFloat(match[1]) : 0;
};

ComicHubFree._parseList = function(html) {
  var results = [];
  var seen = {};
  var re = /<div[^>]+class=["'][^"']*\bcartoon-box\b[^"']*["'][\s\S]*?(?=<div[^>]+class=["'][^"']*\bcartoon-box\b|<ul[^>]+class=["'][^"']*\bpagination\b|<\/main>|<\/section>|$)/gi;
  var match;
  while ((match = re.exec(html)) !== null) {
    var block = match[0];
    if (block.indexOf("detail") === -1) continue;
    var linkMatch =
      block.match(/<a[^>]+href=["']([^"']+)["'][^>]*class=["'][^"']*\bimage\b[^"']*["'][\s\S]*?>/i) ||
      block.match(/<a[^>]+class=["'][^"']*\bimage\b[^"']*["'][^>]+href=["']([^"']+)["'][\s\S]*?>/i) ||
      block.match(/<a[^>]+href=["']([^"']*\/comic\/[^"']+)["'][\s\S]*?>/i);
    if (!linkMatch) continue;
    var url = this._absUrl(linkMatch[1]);
    var path = this._pathFromUrl(url);
    if (!path || seen[path]) continue;
    seen[path] = true;

    var title = this._stripTags((block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1]);
    if (!title) title = this._decode(this._attr((block.match(/<img[\s\S]*?>/i) || [])[0], "alt"));
    if (!title) title = this._titleFromPath(path);
    var imgTag = (block.match(/<img[\s\S]*?>/i) || [])[0] || "";
    var cover = this._imageFromHtml(imgTag);
    results.push({
      id: path,
      title: title,
      author: "Various",
      cover: cover,
      coverHeaders: cover ? this._imageHeaders(url) : undefined,
      url: url,
      format: "comics",
      contentType: "comics",
    });
  }
  return results;
};

ComicHubFree._hasNextPage = function(html) {
  return /<ul[^>]+class=["'][^"']*\bpagination\b[\s\S]*?<a[^>]+rel=["']next["'][^>]*(?!hidden)/i.test(html);
};

ComicHubFree.search = async function(query, page) {
  page = (page || 0) + 1;
  var url = this.BASE_URL + "/search-comic?key=" + encodeURIComponent(String(query || "").trim()) + "&page=" + page;
  var html = await this._fetchText(url);
  return this._parseList(html);
};

ComicHubFree.getDiscoverSections = async function() {
  return [
    { id: "popular", title: "Popular Comics", icon: "flame" },
    { id: "latest", title: "Latest Updates", icon: "time" },
  ];
};

ComicHubFree.getDiscoverItems = async function(sectionId, page) {
  var pageNumber = (page || 0) + 1;
  var path = sectionId === "latest" ? "/new-comic" : "/popular-comic";
  var html = await this._fetchText(this.BASE_URL + path + "?page=" + pageNumber);
  return this._parseList(html);
};

ComicHubFree.getMangaDetails = async function(id) {
  var path = this._pathFromUrl(id);
  var url = this._absUrl(path);
  var html = await this._fetchText(url);
  var info = (html.match(/<div[^>]+class=["'][^"']*\bmovie-info\b[^"']*["'][\s\S]*?(?=<div[^>]+class=["'][^"']*\bepisode-list\b|<\/main>|$)/i) || [])[0] || html;
  var seriesInfo = (info.match(/<div[^>]+class=["'][^"']*\bseries-info\b[^"']*["'][\s\S]*?<\/div>/i) || [])[0] || info;
  var description = this._stripTags((info.match(/<div[^>]+id=["']film-content["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1]);
  var coverBlock = (html.match(/<div\b[^>]*class=["'][^"']*\bm-hero__cover\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1];
  var imageTag = ((coverBlock || seriesInfo).match(/<img[\s\S]*?>/i) || [])[0] || "";
  var cover = this._imageFromHtml(imageTag);
  var title = this._seriesTitle(html) || this._titleFromPath(path);

  function meta(label) {
    var re = new RegExp("<dt[^>]*>\\s*" + label + "\\s*:?\\s*<\\/dt>\\s*<dd[^>]*>([\\s\\S]*?)<\\/dd>", "i");
    return ComicHubFree._stripTags((seriesInfo.match(re) || [])[1]);
  }

  var statusText = meta("Status") || this._stripTags((html.match(/<a\b[^>]*class=["'][^"']*\bm-status\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) || [])[1]);
  var status = /completed/i.test(statusText) ? "completed" : (/ongoing/i.test(statusText) ? "ongoing" : "unknown");
  return {
    id: path,
    title: title,
    author: meta("Authors") || meta("Author") || "Various",
    description: description,
    cover: cover,
    coverHeaders: cover ? this._imageHeaders(url) : undefined,
    status: status,
    genres: ["Comic"],
    format: "comics",
    contentType: "comics",
  };
};

// The current series page shows up to 50 issues. Its reader has a full
// choose-issue menu, whose URLs have a trailing /all. Preserve the original
// path IDs so previously saved chapters and downloaded pages still match.
ComicHubFree._chapterPath = function(href, slug) {
  var url = this._absUrl(href).replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\/all$/i, "");
  if (url.indexOf(this.BASE_URL + "/") !== 0) return "";
  var path = url.slice(this.BASE_URL.length);
  if (!/^\/[^/]+\/[^/]+$/.test(path) || path.indexOf("/" + slug + "/") !== 0) return "";
  return path;
};

ComicHubFree._seriesTitle = function(html) {
  var heading = this._stripTags((html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]);
  return heading.replace(/^Read\s+(.+?)\s+Comics Online for Free$/i, "$1");
};

ComicHubFree._chapterList = function(html, slug) {
  var list = html.match(/<ul\b[^>]*(?:\bid=["']chapter-list["']|\bclass=["'][^"']*\bm-chapters\b[^"']*["'])[^>]*>([\s\S]*?)<\/ul>/i);
  var rows = list ? /<li\b[^>]*>([\s\S]*?)<\/li>/gi : /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  var body = list ? list[1] : html;
  var chapters = [];
  var row;
  while ((row = rows.exec(body)) !== null) {
    var link = row[1].match(/<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    var id = this._chapterPath(this._attr(link[1], "href"), slug);
    if (!id) continue;
    var label = (link[2].match(/<span\b[^>]*class=["'][^"']*\bm-chapters__title\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) || [])[1];
    var title = this._stripTags(label || link[2].replace(/<time\b[^>]*>[\s\S]*?<\/time>/gi, ""));
    var date = this._attr((row[1].match(/<time\b[^>]*>/i) || [])[0], "datetime") ||
      (row[1].match(/<td[^>]*>\s*([0-9]{1,2}-[A-Za-z]{3}-[0-9]{4})\s*<\/td>/i) || [])[1];
    chapters.push({ id: id, title: title || this._titleFromPath(id), dateUploaded: date || undefined });
  }
  return chapters;
};

ComicHubFree._issueMenu = function(html, slug, seriesTitle) {
  var menu = html.match(/<select\b[^>]*\bname=["']chapter_select["'][^>]*>([\s\S]*?)<\/select>/i);
  if (!menu) return [];
  var options = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
  var chapters = [];
  var option;
  while ((option = options.exec(menu[1])) !== null) {
    var id = this._chapterPath(this._attr(option[1], "value"), slug);
    if (!id) continue;
    var title = this._stripTags(option[2]) || this._titleFromPath(id);
    if (seriesTitle && title.indexOf(seriesTitle) !== 0) title = seriesTitle + " " + title;
    chapters.push({ id: id, title: title });
  }
  return chapters;
};

ComicHubFree.getChapters = async function(mangaId) {
  var path = this._pathFromUrl(mangaId).replace(/\/+$/, "");
  var slug = path.split("/").pop();
  var url = this._absUrl(path);
  var html = await this._fetchText(url);
  var totalText = (html.match(/>\s*Issues\s*<\/span>\s*<strong[^>]*>\s*([\d,]+)/i) || [])[1] || "";
  var total = Number(totalText.replace(/,/g, ""));
  var chapters = [];
  var seen = {};
  function add(items) {
    items.forEach(function(item) {
      if (seen[item.id]) return;
      seen[item.id] = true;
      chapters.push(item);
    });
  }
  add(this._chapterList(html, slug));
  if (!chapters.length) throw new Error("ComicHubFree returned no chapters.");

  // Use one extra HTML request for long series. Only accept the selector
  // when it contains the series count, including the visible issues.
  if (total > chapters.length) {
    var first = this._absUrl(chapters[0].id);
    try {
      var reader = await this._fetchText(first + "/all", this._headers({ Referer: first }));
      var menu = this._issueMenu(reader, slug, this._seriesTitle(html));
      var ids = {};
      menu.forEach(function(item) { ids[item.id] = true; });
      if (Object.keys(ids).length === total && chapters.every(function(item) { return ids[item.id]; })) add(menu);
    } catch (error) {
      // Some issues have no reader. Their series index can still be paged.
    }
  }

  // Never return a truncated catalog as a successful, cacheable response.
  var page = 1;
  while ((!total || chapters.length < total) && this._hasNextPage(html)) {
    var before = chapters.length;
    if (++page > 100) throw new Error("ComicHubFree issue list is incomplete. Please try again.");
    html = await this._fetchText(url + "?page=" + page);
    add(this._chapterList(html, slug));
    if (chapters.length === before) throw new Error("ComicHubFree issue list is incomplete. Please try again.");
  }
  if (total > chapters.length) throw new Error("ComicHubFree issue list is incomplete. Please try again.");

  chapters.forEach(function(chapter, index) {
    // Avoid treating a publication year in the series title as an issue number.
    var issue = chapter.id.split("/").pop();
    var numbered = issue.match(/^(?:issue|chapter)-(\d+(?:\.\d+)?)$/i) ||
      chapter.title.match(/\b(?:issue|chapter)\s*#?\s*(\d+(?:\.\d+)?)(?:\s|$)/i);
    chapter.chapterNumber = numbered ? Number(numbered[1]) : ComicHubFree._numberFromText(issue.replace(/[-_]/g, " "));
    chapter._order = numbered || chapter.chapterNumber ? chapter.chapterNumber : Number.POSITIVE_INFINITY;
    chapter._index = index;
  });
  return chapters.sort(function(a, b) {
    return a._order - b._order || a._index - b._index;
  }).map(function(chapter) {
    delete chapter._order;
    delete chapter._index;
    return chapter;
  });
};

ComicHubFree.getPages = async function(chapterId) {
  var path = this._pathFromUrl(chapterId);
  var chapterUrl = this._absUrl(path);
  var allUrl = chapterUrl.replace(/\/$/, "") + "/all";
  var html = await this._fetchText(allUrl, this._headers({ "Referer": chapterUrl }));
  var pages = [];
  var seen = {};
  var imgRe = /<img[^>]+class=["'][^"']*\bchapter_img\b[^"']*["'][\s\S]*?>/gi;
  var match;
  while ((match = imgRe.exec(html)) !== null) {
    var tag = match[0];
    var src = this._imageFromHtml(tag);
    if (!src || seen[src] || !this._isPageImageCandidate(tag, src, chapterUrl)) continue;
    seen[src] = true;
    pages.push({
      url: src,
      headers: this._imageHeaders(allUrl),
    });
  }
  if (pages.length === 0) {
    throw new Error("ComicHubFree did not expose any valid page images for this issue.");
  }

  var validation = await this._filterLivePages(pages);
  if (validation.pages.length === 0 && validation.deadCount > 0) {
    throw new Error("ComicHubFree lists this issue, but its page image files are missing on the source site.");
  }
  if (validation.pages.length === 0) {
    throw new Error("ComicHubFree returned no readable pages for this issue.");
  }
  return validation.pages;
};

ComicHubFree.getSettings = function() {
  return [];
};

// Older Cinder builds request getBookDetails() on detail screens.
ComicHubFree.getBookDetails = ComicHubFree.getMangaDetails;

__cinderExport = ComicHubFree;
