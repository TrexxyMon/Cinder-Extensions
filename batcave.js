var BatCave = {};

BatCave.id = "batcave";
BatCave.name = "BatCave";
BatCave.version = "0.2.7-cinder";
BatCave.icon = "BC";
BatCave.description = "Read western comics from BatCave. No debrid required.";
BatCave.contentType = "comics";
BatCave.contentTypes = ["comic"];
BatCave.contentSubtypes = ["westernComic"];
BatCave.capabilities = {
  search: true,
  discover: true,
  download: false,
  resolve: false,
  manga: true,
};

BatCave.BASE_URL = "https://batcave.biz";
BatCave._htmlCache = {};
BatCave._htmlCacheTtlMs = 120000;
// The reader supplies session-specific page URLs. Keep them out of the
// host's persistent page cache and share only a short-lived successful load.
BatCave.pageCachePolicy = "none";
BatCave._readerRequests = Object.create(null);

BatCave._headers = function(extra) {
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

BatCave._browserHeaders = function(extra) {
  var headers = this._headers(Object.assign({
    "X-Cinder-Suppress-Interactive": "1",
    "X-Cinder-Min-Wait-Ms": "750",
    "X-Cinder-Max-Wait-Ms": "18000",
  }, extra || {}));
  // Use the same platform browser identity as Verify Website. A desktop
  // request header paired with a mobile navigator can invalidate clearance.
  delete headers["User-Agent"];
  return headers;
};

BatCave._imageHeaders = function(imageUrl, referer) {
  var headers = {
    "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
  };
  if (String(imageUrl || "").indexOf("batcave.biz") !== -1) {
    headers.Referer = referer || this.BASE_URL + "/";
  }
  return headers;
};

BatCave._decode = function(value) {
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

BatCave._stripTags = function(value) {
  return this._decode(String(value || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "));
};

BatCave._normalizeDate = function(value) {
  var raw = String(value || "").trim();
  if (!raw) return undefined;
  var parts = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (parts) {
    var month = String(Number(parts[2])).padStart(2, "0");
    var day = String(Number(parts[1])).padStart(2, "0");
    return parts[3] + "-" + month + "-" + day;
  }
  var parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().split("T")[0] : undefined;
};

BatCave._attr = function(html, attr) {
  var re = new RegExp(attr + "\\s*=\\s*([\"'])(.*?)\\1", "i");
  var match = String(html || "").match(re);
  return match ? this._decode(match[2]) : "";
};

BatCave._absUrl = function(value) {
  if (!value) return "";
  var url = this._decode(String(value).trim());
  if (!url || /^(?:blob|data|javascript):/i.test(url)) return "";
  if (url.indexOf("//") === 0) return "https:" + url;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.charAt(0) === "/") return this.BASE_URL + url;
  return this.BASE_URL + "/" + url.replace(/^\/+/, "");
};

BatCave._pathFromUrl = function(value) {
  var raw = String(value || "").trim();
  if (!raw) return "";
  try {
    var parsed = new URL(raw.indexOf("http") === 0 ? raw : this.BASE_URL + raw);
    return parsed.pathname + parsed.search;
  } catch (e) {
    return raw.replace(this.BASE_URL, "");
  }
};

BatCave._slugFromId = function(value) {
  var path = this._pathFromUrl(value).split("?")[0];
  var parts = path.split("/").filter(Boolean);
  if (parts[0] === "comix" && parts[1]) return parts[1];
  if (parts[0] === "comic" && parts[1]) return parts[1];
  return parts.length ? parts[parts.length - 1] : String(value || "");
};

BatCave._isProtectionPage = function(html) {
  var value = String(html || "");
  return (
    value.indexOf("/_c?") !== -1 ||
    value.indexOf('x.open("POST", "/_v"') !== -1 ||
    value.indexOf('params.push("pow_nonce="') !== -1 ||
    /DLE\s*Guard|site protection|Just a moment|Enable JavaScript and cookies to continue/i.test(value)
  );
};

BatCave._getCachedHtml = function(url) {
  var cached = this._htmlCache[url];
  if (!cached) return "";
  if (Date.now() - cached.savedAt > this._htmlCacheTtlMs) {
    delete this._htmlCache[url];
    return "";
  }
  return cached.html;
};

BatCave._setCachedHtml = function(url, html) {
  this._htmlCache[url] = {
    html: html,
    savedAt: Date.now(),
  };
  var keys = Object.keys(this._htmlCache);
  if (keys.length > 12) {
    keys.sort(function(a, b) {
      return BatCave._htmlCache[a].savedAt - BatCave._htmlCache[b].savedAt;
    });
    delete this._htmlCache[keys[0]];
  }
};

BatCave._fetchHtml = async function(url, options) {
  options = options || {};
  var deadline = options.searchBudgetMs ? Date.now() + options.searchBudgetMs : Infinity;
  var remaining = function() {
    var ms = Math.min(30000, deadline - Date.now());
    if (ms <= 0) throw new Error("BatCave search timed out. Open extension settings > Verify Website if a browser check is required.");
    return ms;
  };
  var res, triedStandard = false;
  if (cinder.fetchBrowser) {
    try {
      res = await cinder.fetchBrowser(url, {
        headers: this._browserHeaders(options.browserHeaders),
      });
      if (options.retryProtection !== false && res && res.data && this._isProtectionPage(res.data)) {
        var retryHeaders = Object.assign({}, options.browserHeaders || {}, {
          "X-Cinder-Suppress-Interactive": "1",
          "X-Cinder-Visible-Layout": "1",
          "X-Cinder-Wake-Page": "1",
          "X-Cinder-Min-Wait-Ms": "1400",
          "X-Cinder-Max-Wait-Ms": "26000",
        });
        res = await cinder.fetchBrowser(url, {
          headers: this._browserHeaders(retryHeaders),
        });
      }
    } catch (browserError) {
      if (cinder.warn) cinder.warn("BatCave browser request failed; trying the standard request path.");
    }
  } else if (cinder.fetch) {
    triedStandard = true;
    res = await cinder.fetch(url, {
      headers: this._headers(options.headers),
      timeout: remaining(),
    });
  }
  if ((!res || res.status !== 200 || !res.data) && !triedStandard && cinder.fetch) {
    res = await cinder.fetch(url, {
      headers: this._headers(options.headers),
      timeout: remaining(),
    });
  }
  if (!res || res.status !== 200 || !res.data) {
    throw new Error("BatCave request failed for " + url);
  }
  var html = String(res.data || "");
  if (this._isProtectionPage(html)) {
    throw new Error("BatCave requires website verification. Open extension settings > Verify Website, complete the browser check, then retry.");
  }
  return html;
};

BatCave._fetchCachedHtml = async function(url, options) {
  var cached = this._getCachedHtml(url);
  if (cached) return cached;
  var html = await this._fetchHtml(url, options);
  this._setCachedHtml(url, html);
  return html;
};

BatCave._extractData = function(html) {
  var raw = String(html || "");
  var assignment = /\bwindow\.__DATA__\s*=\s*/.exec(raw);
  if (!assignment) return null;
  var start = assignment.index + assignment[0].length;
  var scriptEnd = raw.toLowerCase().indexOf("</script", start);
  var end = scriptEnd >= 0 ? scriptEnd : raw.length;
  // Reader scripts now append other statements after the data assignment.
  // Read only the complete JSON object, respecting braces inside strings.
  // Never execute website JavaScript in the extension sandbox.
  var depth = 0;
  var inString = false;
  var escaped = false;
  if (raw.charAt(start) === "{") {
    for (var i = start; i < end; i++) {
      var ch = raw.charAt(i);
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(raw.slice(start, i + 1));
          } catch (e) {
            break;
          }
        }
      }
    }
  }
  throw new Error("BatCave returned invalid embedded data.");
};

BatCave._isSeriesId = function(value) {
  return /^\/\d+-[^?#]+\.html$/i.test(this._pathFromUrl(value).split("?")[0]);
};

// Use artwork actually advertised by the detail page. Listing thumbnails are
// hashed /uploads/mini/... URLs and cannot safely be rewritten into HD paths.
BatCave._coverAttr = function(node, name) {
  if (!node) return "";
  if (typeof node.attr === "function") return this._decode(node.attr(name) || "");
  // Match the whole attribute name: src must not accidentally match data-src,
  // data-srcset, etc. Keep this local to cover parsing.
  var match = String(node).match(new RegExp("(?:^|\\s)" + name + "\\s*=\\s*([\"'])(.*?)\\1", "i"));
  return match ? this._decode(match[2]) : "";
};

BatCave._detailCover = function(image, link) {
  var self = this;
  var absolute = function(value) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:\/\//i.test(value)) return "";
    var url = self._absUrl(value);
    return /^https?:\/\//i.test(url) ? url : "";
  };
  var original = absolute(this._coverAttr(link, "href"));
  // A poster link may instead lead to the reader or another HTML page.
  if (/\.(?:jpe?g|png|webp|avif|gif)$/i.test(original.split(/[?#]/)[0])) return original;
  var fallback = absolute(this._coverAttr(image, "data-src")) || absolute(this._coverAttr(image, "src"));
  var srcset = this._coverAttr(image, "data-srcset") || this._coverAttr(image, "srcset");
  var width = Number(this._coverAttr(image, "width")) || 0;
  var bestWidth = fallback ? width : 0, bestDensity = fallback ? 1 : 0, wide = "", dense = "";
  // Descriptors separate candidates. This also preserves commas in CDN URLs.
  var candidates = /(?:^|,\s*)(\S+)\s+(\d+(?:\.\d+)?)(w|x)(?=\s*(?:,|$))/g, match;
  while ((match = candidates.exec(srcset.slice(0, 8192))) !== null) {
    var url = absolute(match[1]), size = Number(match[2]);
    if (!url || !Number.isFinite(size)) continue;
    if (match[3] === "w" && size > bestWidth) { bestWidth = size; wide = url; }
    if (match[3] === "x" && size > bestDensity) { bestDensity = size; dense = url; }
  }
  return wide || dense || fallback;
};

BatCave._pushCard = function(items, seen, href, title, cover) {
  var url = this._absUrl(href);
  var id = this._pathFromUrl(url);
  if (!id || seen[id] || !this._isSeriesId(id)) return;
  seen[id] = true;
  var resolvedCover = this._absUrl(cover);
  items.push({
    id: id,
    title: this._decode(title) || this._slugFromId(id).replace(/-/g, " "),
    author: "Various",
    cover: resolvedCover,
    coverHeaders: resolvedCover ? this._imageHeaders(resolvedCover, url) : undefined,
    url: url,
    format: "comics",
    contentType: "comics",
  });
};

BatCave._parseCards = function(html) {
  var items = [];
  var seen = {};
  if (cinder.parseHTML) {
    var doc = cinder.parseHTML(html);
    var rows = doc.querySelectorAll("#dle-content > .readed, #dle-content .readed");
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var link = row.querySelector(".readed__title > a") || row.querySelector("a[href]");
      if (!link) continue;
      var href = link.attr("href") || "";
      var img = row.querySelector("img");
      var cover = img ? (img.attr("data-src") || img.attr("src") || "") : "";
      this._pushCard(items, seen, href, link.text ? link.text() : "", cover);
    }

    var posters = doc.querySelectorAll("#dle-content .poster, main .poster");
    for (var j = 0; j < posters.length; j++) {
      var poster = posters[j];
      var posterLink = poster.tagName === "a" ? poster : poster.querySelector("a[href]");
      if (!posterLink) continue;
      var titleNode = poster.querySelector(".poster__title");
      var posterImg = poster.querySelector("img");
      this._pushCard(
        items,
        seen,
        posterLink.attr("href") || "",
        titleNode && titleNode.text ? titleNode.text() : "",
        posterImg ? (posterImg.attr("data-src") || posterImg.attr("src") || "") : "",
      );
    }
    if (items.length > 0) return items;
  }

  var readedRe = /<div[^>]+class=["'][^"']*\breaded\b[^"']*["'][\s\S]*?<img[\s\S]*?>[\s\S]*?<h2[^>]+class=["'][^"']*\breaded__title\b[^"']*["'][^>]*>\s*<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  var readedMatch;
  while ((readedMatch = readedRe.exec(html)) !== null) {
    var readedTag = (readedMatch[0].match(/<img[\s\S]*?>/i) || [])[0] || "";
    this._pushCard(
      items,
      seen,
      readedMatch[1],
      this._stripTags(readedMatch[2]),
      this._attr(readedTag, "data-src") || this._attr(readedTag, "src"),
    );
  }

  var posterRe = /<a[^>]+class=["'][^"']*\bposter\b[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>[\s\S]*?<img[\s\S]*?>[\s\S]*?<h3[^>]+class=["'][^"']*\bposter__title\b[^"']*["'][^>]*>([\s\S]*?)<\/h3>[\s\S]*?<\/a>/gi;
  var posterMatch;
  while ((posterMatch = posterRe.exec(html)) !== null) {
    var posterTag = (posterMatch[0].match(/<img[\s\S]*?>/i) || [])[0] || "";
    this._pushCard(
      items,
      seen,
      posterMatch[1],
      this._stripTags(posterMatch[2]),
      this._attr(posterTag, "data-src") || this._attr(posterTag, "src"),
    );
  }
  return items;
};

BatCave.search = async function(query, page) {
  page = page || 0;
  var safeQuery = String(query || "").trim() || "batman";
  var url = this.BASE_URL + "/search/" + encodeURIComponent(safeQuery);
  if (page > 0) url += "/page/" + (page + 1) + "/";
  var html = await this._fetchHtml(url, {
    // Search has a shorter host deadline than chapter/page extraction. Use
    // the proven visible-layout path first rather than waiting 18s then 26s.
    retryProtection: false,
    searchBudgetMs: 14000,
    browserHeaders: {
      "X-Cinder-Visible-Layout": "1",
      "X-Cinder-Wake-Page": "1",
      "X-Cinder-Wait-For-Selector": "#dle-content",
      "X-Cinder-Min-Wait-Ms": "600",
      "X-Cinder-Max-Wait-Ms": "9000",
    },
  });
  var items = this._parseCards(html);
  if (cinder.log) cinder.log("BatCave search results:", items.length, "query=", safeQuery);
  return items;
};

BatCave.getDiscoverSections = async function() {
  return [
    { id: "popular", title: "Popular Comics", icon: "flame" },
    { id: "latest", title: "Latest Updates", icon: "time" },
  ];
};

BatCave.getDiscoverItems = async function(sectionId, page) {
  page = page || 0;
  if (sectionId === "popular" && page > 0) return [];
  var url = sectionId === "popular" ? this.BASE_URL + "/watched/" : this.BASE_URL + "/comix/";
  if (sectionId !== "popular" && page > 0) url += "page/" + (page + 1) + "/";
  var html = await this._fetchHtml(url, {
    browserHeaders: {
      "X-Cinder-Wait-For-Selector": "#dle-content",
      "X-Cinder-Min-Wait-Ms": "600",
      "X-Cinder-Max-Wait-Ms": "18000",
    },
  });
  return this._parseCards(html);
};

BatCave.getMangaDetails = async function(id) {
  var path = this._pathFromUrl(id);
  var url = this._absUrl(path);
  var html = await this._fetchCachedHtml(url, {
    browserHeaders: {
      "X-Cinder-Wait-For-Selector": ".page__header",
      "X-Cinder-Min-Wait-Ms": "600",
      "X-Cinder-Max-Wait-Ms": "18000",
    },
  });

  var title = "";
  var cover = "";
  var description = "";
  var metadata = {};
  if (cinder.parseHTML) {
    var doc = cinder.parseHTML(html);
    var titleNode = doc.querySelector(".page__header h1");
    var coverNode = doc.querySelector(".page__poster img");
    var coverLink = doc.querySelector(".page__poster a[href]");
    var descriptionNode = doc.querySelector(".page__text");
    title = titleNode && titleNode.text ? titleNode.text() : "";
    cover = this._detailCover(coverNode, coverLink);
    description = descriptionNode && descriptionNode.text ? descriptionNode.text() : "";
    var metadataRows = doc.querySelectorAll(".page__list li");
    for (var metadataIndex = 0; metadataIndex < metadataRows.length; metadataIndex++) {
      var metadataRow = metadataRows[metadataIndex];
      var metadataLabelNode = metadataRow.querySelector("div");
      var metadataLabel = metadataLabelNode && metadataLabelNode.text
        ? metadataLabelNode.text().replace(/:\s*$/, "").trim().toLowerCase()
        : "";
      var metadataText = metadataRow.text ? metadataRow.text() : "";
      if (metadataLabel) {
        metadata[metadataLabel] = metadataText
          .replace(metadataLabelNode.text(), "")
          .replace(/^\s*:\s*/, "")
          .trim();
      }
    }
  }
  if (!title) {
    title = this._stripTags((html.match(/<header[^>]+class=["'][^"']*\bpage__header\b[^"']*["'][\s\S]*?<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]);
  }
  if (!title) title = this._slugFromId(path).replace(/-/g, " ");
  if (!cover) {
    var poster = (html.match(/<div[^>]+class=["'][^"']*\bpage__poster\b[^"']*["'][\s\S]*?<\/div>/i) || [])[0] || "";
    var imgTag = (poster.match(/<img[\s\S]*?>/i) || [])[0] || "";
    var linkTag = (poster.match(/<a\b[^>]*>/i) || [])[0] || "";
    cover = this._detailCover(imgTag, linkTag);
  }
  if (!description) {
    description = this._stripTags((html.match(/<div[^>]+class=["'][^"']*\bpage__text\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1]);
  }

  function metaValue(label) {
    var parsedValue = metadata[String(label || "").toLowerCase()];
    if (parsedValue) return parsedValue;
    var re = new RegExp("<li[^>]*>[\\s\\S]*?<div[^>]*>\\s*" + label + "\\s*:?\\s*<\\/div>([\\s\\S]*?)<\\/li>", "i");
    return BatCave._stripTags((html.match(re) || [])[1]);
  }

  var genres = [];
  var tagRe = /<div[^>]+class=["'][^"']*\bpage__tags\b[^"']*["'][\s\S]*?<\/div>/i;
  var tagBlock = (html.match(tagRe) || [])[0] || "";
  var tagMatch;
  var linkRe = /<a[^>]*>([\s\S]*?)<\/a>/gi;
  while ((tagMatch = linkRe.exec(tagBlock)) !== null) {
    var genre = this._stripTags(tagMatch[1]);
    if (genre) genres.push(genre);
  }
  if (genres.indexOf("Comic") === -1) genres.push("Comic");

  return {
    id: path,
    title: title,
    author: metaValue("Writer") || "Various",
    artist: metaValue("Artist") || undefined,
    description: description,
    cover: cover,
    // Without this signal Cinder intentionally retains the existing search
    // thumbnail even when the detail page supplies its original HD poster.
    coverHighResolution: cover || undefined,
    coverHeaders: cover ? this._imageHeaders(cover, url) : undefined,
    genres: genres,
    status: /completed/i.test(metaValue("Release type")) ? "completed" : (/ongoing/i.test(metaValue("Release type")) ? "ongoing" : "unknown"),
    format: "comics",
    contentType: "comics",
  };
};

BatCave.getChapters = async function(mangaId) {
  var path = this._pathFromUrl(mangaId);
  var url = this._absUrl(path);
  var html = await this._fetchCachedHtml(url, {
    browserHeaders: {
      "X-Cinder-Wait-For-Selector": ".page__header",
      "X-Cinder-Min-Wait-Ms": "600",
      "X-Cinder-Max-Wait-Ms": "18000",
    },
  });
  var data = this._extractData(html);
  if (!data || !data.news_id || !Array.isArray(data.chapters)) {
    throw new Error("BatCave chapter data script not found.");
  }
  var seen = {};
  return data.chapters.map(function(chapter) {
    var chapterId = String(chapter && chapter.id || "").trim();
    if (!chapterId || seen[chapterId]) return null;
    seen[chapterId] = true;
    var number = Number(chapter.posi);
    if (!Number.isFinite(number)) {
      var numberMatch = String(chapter.title || "").match(/(?:#|issue\s*)(\d+(?:\.\d+)?)/i);
      number = numberMatch ? Number(numberMatch[1]) : 0;
    }
    return {
      id: "/reader/" + data.news_id + "/" + chapter.id + (data.xhash || ""),
      title: chapter.title || ("Issue #" + number),
      chapterNumber: number,
      dateUploaded: BatCave._normalizeDate(chapter.date),
    };
  }).filter(Boolean).sort(function(a, b) {
    if (a.chapterNumber === b.chapterNumber) return String(a.title).localeCompare(String(b.title));
    return a.chapterNumber - b.chapterNumber;
  });
};

// The reader replaces the preview URLs in memory. Only the first few lazy
// images have a DOM src, and observing a particular network request can miss
// the update entirely. Read the completed list from the live chapter instead.
BatCave._liveReader = async function(url) {
  var ids = /^https:\/\/batcave\.biz\/reader\/(\d+)\/(\d+)\/?(?:\?[^#]*)?$/.exec(url);
  if (!ids) throw new Error("Invalid BatCave chapter URL.");
  var script = String.raw`(function(target) {
    // Cinder runs the script once in the initial document and again after
    // navigation. Leave the first invocation pending for the real document.
    if (document.getElementById("cinder-reader-start")) {
      return new Promise(function() { location.replace(target); });
    }
    var expected = new URL(target);
    if (location.origin !== expected.origin || location.pathname !== expected.pathname) return null;
    var start = Date.now();
    var initial;
    return new Promise(function(resolve) {
      function read() {
        if (Date.now() - start >= 8000) return resolve(null);
        if (!initial) {
          for (var i = 0; i < document.scripts.length; i++) {
            var match = /window\.__DATA__\s*=\s*(\{[\s\S]*?\})\s*;/.exec(document.scripts[i].textContent);
            if (!match) continue;
            try { initial = JSON.parse(match[1]); } catch (e) {}
            if (initial) break;
          }
        }
        var data = window.__DATA__;
        if (data && data.broken) return resolve({ broken: true });
        var count = Number(data && data.pages);
        var images = data && data.images;
        if (initial && Array.isArray(initial.images) && Array.isArray(images) &&
            Number.isInteger(count) && count > 0 && images.length === count) {
          var page = count > 1 ? 2 : 1;
          var sample = document.querySelector('.reader__item-wrap[data-page="' + page + '"] img.reader__item[src]');
          var previews = initial.rk || initial.rp || initial.rv != null || initial.images.length > count;
          var ready = sample && sample.getAttribute("src") === images[page - 1];
          for (var j = 1; ready && previews && j < count; j++) {
            if (images[j] === initial.images[j]) ready = false;
          }
          if (ready) return resolve({
            news_id: data.news_id, chapter_id: data.chapter_id, pages: count, images: images.slice(),
            android: typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)
          });
        }
        setTimeout(read, 100);
      }
      read();
    });
  })(` + JSON.stringify(url) + ")";
  var response = await cinder.executeBrowserScript({
    source: { html: '<!doctype html><html><body id="cinder-reader-start"></body></html>',
      baseUrl: this.BASE_URL + "/", loadCSS: true, loadImages: true },
    inject: script, storage: { cookies: [] },
  });
  var data = response && response.result;
  if (data && data.broken) throw new Error("BatCave marks this chapter as unavailable.");
  if (!data || String(data.news_id) !== ids[1] || String(data.chapter_id) !== ids[2] ||
      !Number.isInteger(data.pages) || data.pages <= 0 || !Array.isArray(data.images) ||
      data.images.length !== data.pages || !data.images.every(function(image) {
        return typeof image === "string" && /^https:\/\/(?:[\w-]+\.)*batcave\.biz\//i.test(image);
      })) {
    throw new Error("BatCave did not finish loading this chapter. Open extension settings > Verify Website, then retry.");
  }
  return data;
};

BatCave._readerData = async function(url) {
  if (typeof cinder.executeBrowserScript === "function") return this._liveReader(url);
  if (typeof cinder.fetchBrowserCaptured !== "function") {
    var html = await this._fetchCachedHtml(url, {
      browserHeaders: {
        "X-Cinder-Wait-For-Selector": ".reader-root",
        "X-Cinder-Min-Wait-Ms": "600",
        "X-Cinder-Max-Wait-Ms": "18000",
      },
    });
    var legacy = this._extractData(html);
    if (legacy && (legacy.rk || legacy.rp || legacy.rv != null)) {
      delete this._htmlCache[url];
      throw new Error("This BatCave chapter requires browser support. Update Cinder and reopen it.");
    }
    return legacy;
  }
  var headers = this._browserHeaders({
    "X-Cinder-Capture-Url-Includes": "getChapterData",
    "X-Cinder-Visible-Layout": "1",
    "X-Cinder-Max-Wait-Ms": "8000",
  });
  delete headers["X-Cinder-Min-Wait-Ms"];
  var failure = "BatCave did not finish loading this chapter. Open extension settings > Verify Website, then retry.";
  var payload;
  try {
    var response = await cinder.fetchBrowserCaptured(url, { headers: headers });
    if (!response || response.status !== 200) throw new Error();
    // The WebView returns {url, body} serialized as a string. It can also
    // return raw HTML when the capture bridge is unavailable; reject it.
    var captured = JSON.parse(response.data);
    var endpoint = /^(?:https:\/\/batcave\.biz)?\/engine\/ajax\/controller\.php\?([^#]*)$/i.exec(captured.url);
    if (!endpoint || !/(?:^|&)action=reader(?:\/|%2[fF])getChapterData(?:&|$)/.test(endpoint[1])) throw new Error();
    payload = JSON.parse(captured.body);
  } catch (err) {
    throw new Error(failure);
  }
  var data = payload && payload.data;
  if (!data || payload.success === false || !Array.isArray(data.images)) throw new Error(failure);
  var ids = /\/reader\/(\d+)\/(\d+)(?:[/?#]|$)/.exec(url);
  if (ids && ((data.news_id != null && String(data.news_id) !== ids[1]) ||
              (data.chapter_id != null && String(data.chapter_id) !== ids[2]))) throw new Error(failure);
  if (data.broken) throw new Error("BatCave marks this chapter as unavailable.");
  if (typeof data.pages === "string" && /^\d+$/.test(data.pages)) data.pages = Number(data.pages);
  if (!Number.isInteger(data.pages) || data.pages <= 0 || data.pages > data.images.length) throw new Error(failure);
  return data;
};

BatCave._loadPages = async function(url) {
  var data = await this._readerData(url);
  if (!data || !Array.isArray(data.images)) {
    throw new Error("BatCave page data script not found.");
  }
  // Match the website's declared page count; it may append extra images and
  // truncate them in the inline script after window.__DATA__ is assigned.
  var images = data.images;
  if (typeof data.pages === "number" && Number.isInteger(data.pages) && data.pages >= 0 && data.pages < images.length) {
    images = images.slice(0, data.pages);
  }
  var seen = {};
  var pages = images.map(function(image) {
    var raw = typeof image === "string" ? image : (image && (image.url || image.src || image.link));
    var src = BatCave._absUrl(String(raw || "").trim());
    if (!src || seen[src]) return null;
    seen[src] = true;
    return {
      url: src,
      headers: BatCave._imageHeaders(src, url),
    };
  }).filter(Boolean);
  if (pages.length === 0) {
    throw new Error(data.broken ? "BatCave marks this chapter as unavailable." : "BatCave returned no pages for this chapter.");
  }
  if ((typeof cinder.executeBrowserScript === "function" || typeof cinder.fetchBrowserCaptured === "function") &&
      pages.length !== data.pages) {
    throw new Error("BatCave returned an incomplete chapter. Reopen the chapter to retry.");
  }
  // Only switch transports when this Android client actually fails. Keep
  // working native clients, iOS and older hosts on the ordinary URL list.
  var browser = false;
  if (data.android === true && typeof cinder.executeBrowserScript === "function" &&
      typeof cinder.fetchBase64 === "function" && typeof Symbol === "function" && Symbol.asyncIterator &&
      pages.every(function(page) { return /^https:\/\/img\.batcave\.biz\//i.test(page.url); })) {
    try {
      var probe = await cinder.fetchBase64(pages[0].url, { headers: pages[0].headers, timeout: 7000 });
      browser = !!probe && probe.status === 403;
    } catch (_) { /* An inconclusive check leaves the native path intact. */ }
  }
  return { pages: pages, browser: browser };
};

// Use the reader's ordinary cross-origin image access. Only return image
// bytes the browser can read, with no cookies or session headers exported.
BatCave._browserBatch = async function(chapter, pages) {
  var urls = pages.map(function(page) { return page.url; });
  var script = String.raw`(async function(urls) {
    if (location.origin !== "https://batcave.biz") return null;
    return Promise.all(urls.map(async function(url) {
      var limit = 6 * 1024 * 1024;
      var controller = new AbortController();
      var timer = setTimeout(function() { controller.abort(); }, 15000);
      try {
        var response = await fetch(url, { redirect: "error", signal: controller.signal });
        if (!response.ok || Number(response.headers.get("content-length")) > limit) return null;
        var blob = await response.blob();
        if (!/^image\/(webp|jpeg|png|gif|avif)$/i.test(blob.type) || !blob.size || blob.size > limit) return null;
        return await new Promise(function(resolve) {
          var reader = new FileReader();
          reader.onload = function() { resolve(reader.result); };
          reader.onerror = reader.onabort = function() { resolve(null); };
          reader.readAsDataURL(blob);
        });
      } catch (_) {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }));
  })(` + JSON.stringify(urls) + ")";
  var images;
  try {
    var response = await cinder.executeBrowserScript({
      source: { html: "<!doctype html><html><body></body></html>", baseUrl: chapter, loadCSS: false, loadImages: false },
      inject: script, storage: { cookies: [] },
    });
    images = response && response.result;
  } catch (_) { /* Keep the original page positions on a browser timeout. */ }
  if (!Array.isArray(images) || images.length !== pages.length) return pages;
  // A bad page must not truncate a stream or shift later page numbers.
  // Explicit empty headers stop the reader inheriting a prior HTTP request.
  return pages.map(function(page, index) {
    var image = images[index];
    return typeof image === "string" && /^data:image\/(webp|jpeg|png|gif|avif);base64,[a-z0-9+/]/i.test(image)
      ? { url: image, headers: {} } : page;
  });
};

// A fresh iterator per consumer. Neither the short-lived chapter cache nor
// another reader keeps a copy of the inline images. The host calls return()
// on chapter changes, so no future batch is requested after leaving.
BatCave._readerPages = function(url, reader) {
  if (!reader.browser) return reader.pages;
  var cursor = 0;
  var stopped = false;
  return {
    [Symbol.asyncIterator]: function() { return this; },
    next: async function() {
      if (stopped || cursor >= reader.pages.length) return { done: true };
      var batch = reader.pages.slice(cursor, cursor + 2);
      cursor += batch.length;
      var images = await BatCave._browserBatch(url, batch);
      if (stopped) return { done: true };
      return { value: images, done: false };
    },
    return: async function() { stopped = true; return { done: true }; },
  };
};

BatCave.getPages = async function(chapterId) {
  var url = this._absUrl(this._pathFromUrl(chapterId));
  var recent = this._recentReader;
  if (recent && recent.url === url && Date.now() - recent.time < 30000) return this._readerPages(url, recent);
  if (this._readerRequests[url]) return this._readerPages(url, await this._readerRequests[url]);
  try {
    this._readerRequests[url] = this._loadPages(url);
    var reader = await this._readerRequests[url];
    this._recentReader = { url: url, time: Date.now(), pages: reader.pages, browser: reader.browser };
    return this._readerPages(url, reader);
  } finally {
    delete this._readerRequests[url];
  }
};

BatCave.getSettings = function() {
  return [{
    id: "verify_website", label: "Verify Website", type: "webview",
    url: this.BASE_URL + "/search/batman",
    subtitle: "Complete the browser check, then return and retry search.",
  }];
};

// Older Cinder builds request getBookDetails() on detail screens.
BatCave.getBookDetails = BatCave.getMangaDetails;

__cinderExport = BatCave;
