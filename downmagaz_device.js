// DownMagaz device-side extension for Cinder
// Rewritten to avoid the proxy-backed manga/PDF-page flow.
// This version searches and resolves issue links on device and lets Cinder
// download/open the resulting PDF or file-host URL with the normal reader path.

var DownMagazSource = {};

DownMagazSource.id = "downmagaz";
DownMagazSource.name = "DownMagaz";
DownMagazSource.version = "4.0.17";
DownMagazSource.icon = "\uD83D\uDCF0";
DownMagazSource.description =
  "Search and browse DownMagaz on device, then resolve issue links for PDF download.";
DownMagazSource.contentType = "magazine";
DownMagazSource.contentTypes = ["magazine"];
DownMagazSource.capabilities = {
  search: true,
  discover: true,
  download: true,
  resolve: true,
  manga: false,
};

DownMagazSource.BASE_URL = "https://downmagaz.net";

DownMagazSource.getSettings = function() {
  return [{
    id: "download_service",
    label: "Download Service",
    type: "select",
    defaultValue: "debridlink",
    options: [
      { label: "Debrid-Link", value: "debridlink" },
      { label: "Premiumize", value: "premiumize" }
    ],
    subtitle: "Choose the account connected in Cinder for DownUp magazine downloads."
  }];
};

DownMagazSource._downloadService = async function() {
  if (!cinder.store || typeof cinder.store.get !== "function") return "debridlink";
  var preference = await cinder.store.get("download_service");
  return preference === "premiumize" ? "premiumize" : "debridlink";
};

DownMagazSource.CATEGORIES = [
  { id: "comics_magazine", title: "Comics" },
  { id: "computer_magazine", title: "Computer" },
  { id: "science_magazine", title: "Science" },
  { id: "sport_magazine", title: "Sports" },
  { id: "news_magazine", title: "News & Weekly" },
  { id: "film_magazine", title: "Films & TV" },
  { id: "aviation_magazine_space", title: "Aviation & Space" },
  { id: "health_magazine", title: "Health" },
  { id: "food_magazine", title: "Food & Cooking" },
  { id: "car_magazine_moto", title: "Car & Motorcycle" },
  { id: "art_magazine_graphics", title: "Art & Graphic" },
  { id: "business_magazine_economics", title: "Business & Economics" },
  { id: "military_magazine", title: "Military & Arms" },
  { id: "home_magazine_interior_design", title: "Home & Interior" },
  { id: "fashion_magazine_women", title: "Fashion" },
  { id: "fitness_magazine", title: "Fitness" },
  { id: "game_magazine", title: "Games" },
  { id: "travel_magazine", title: "Travel" },
  { id: "music_mag", title: "Music" },
  { id: "hobbies_leisure_magazine", title: "Hobbies & Leisure" },
  { id: "family_magazine", title: "Family & Kids" },
  { id: "women_magazine", title: "For Women" },
  { id: "men_magazine", title: "For Men" },
  { id: "photo_magazine_video", title: "Photo & Video" },
  { id: "digital_magazine", title: "Digital & Tech" },
  { id: "fantasy_magazine", title: "Fantasy" },
  { id: "fishing_magazine_hunting", title: "Fishing & Hunting" },
  { id: "garden_magazine", title: "Garden & Farming" },
  { id: "architecture_magazine_bulding", title: "Architecture" },
  { id: "animals", title: "Animals" },
  { id: "knitting_magazine_sewing", title: "Knitting & Sewing" },
  { id: "craft_and_handmade_magazine", title: "Craft & Handmade" },
  { id: "newspapers", title: "Newspapers" },
  { id: "magazine", title: "Lifestyle & Other" }
];

DownMagazSource._headers = function() {
  return {
    "User-Agent":
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36",
    "Accept":
      "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": this.BASE_URL + "/"
  };
};

DownMagazSource._fetchText = async function(url) {
  var headers = this._headers();
  var res = await cinder.fetch(url, { headers: headers, timeout: 20000 });
  if (
    res &&
    res.status === 200 &&
    res.data &&
    res.data.indexOf("<html") >= 0 &&
    (
      res.data.indexOf('class="story shortstory"') >= 0 ||
      res.data.indexOf('class="fullstory"') >= 0 ||
      res.data.indexOf('id="dle-content"') >= 0
    )
  ) {
    return res.data;
  }

  cinder.log("Falling back to fetchBrowser for", url, "status:", res ? res.status : 0);
  var browserRes = await cinder.fetchBrowser(url, { headers: headers, timeout: 30000 });
  if (!browserRes || browserRes.status !== 200 || !browserRes.data) {
    throw new Error("Failed to load page: HTTP " + (browserRes ? browserRes.status : 0));
  }
  return browserRes.data;
};

DownMagazSource._decode = function(text) {
  if (!text) return "";
  return cinder.normalizeText(
    String(text)
      .replace(/&#8211;/g, "\u2013")
      .replace(/&#8212;/g, "\u2014")
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
  );
};

DownMagazSource._coverHeaders = function(pageUrl) {
  return {
    "User-Agent": this._headers()["User-Agent"],
    "Referer": pageUrl || this.BASE_URL + "/"
  };
};

DownMagazSource._metaValue = function(doc, name) {
  var node =
    doc.querySelector('meta[property="' + name + '"]') ||
    doc.querySelector('meta[name="' + name + '"]');
  return node ? this._decode(node.attr("content") || "") : "";
};

DownMagazSource._articleMetadata = function(html, pageUrl, fallbackTitle) {
  var doc = cinder.parseHTML(html);
  var title = this._metaValue(doc, "og:title") || fallbackTitle || "Magazine";
  title = title.replace(/\s*[\u00bb|]\s*Download PDF magazines.*$/i, "").trim();
  var description =
    this._metaValue(doc, "og:description") ||
    this._metaValue(doc, "description");
  var cover = this._metaValue(doc, "og:image");
  if (cover) cover = cinder.resolveUrl(cover, pageUrl);
  var languageMatch = description.match(/\b([A-Za-z]{2,20})\s*\|\s*\d+\s+pages\b/i);

  return {
    title: title,
    author: "Magazine",
    cover: cover || undefined,
    coverHighResolution: cover || undefined,
    coverHeaders: cover ? this._coverHeaders(pageUrl) : undefined,
    description: description || undefined,
    language: languageMatch ? languageMatch[1].trim() : undefined
  };
};

DownMagazSource._slugToFileName = function(title, fallbackExt) {
  var safe = String(title || "download")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!safe) safe = "download";
  return safe + "." + (fallbackExt || "pdf");
};

DownMagazSource._parseListings = function(html) {
  var results = [];
  var seen = {};
  var doc = cinder.parseHTML(html);
  var cards = doc.querySelectorAll(".story.shortstory");

  for (var i = 0; i < cards.length; i++) {
    var card = cards[i];
    var titleLink =
      card.querySelector(".stitle a") ||
      card.querySelector(".sheading a") ||
      card.querySelector("a[href*=\"downmagaz.net/\"]");
    if (!titleLink) continue;

    var href = titleLink.attr("href");
    if (!href) continue;
    var pageUrl = cinder.resolveUrl(href, this.BASE_URL + "/");
    var idM = pageUrl.match(/^https:\/\/downmagaz\.net\/([a-z_]+)\/([^\/?#]+\.html)$/i);
    if (!idM) continue;

    var id = idM[1] + "/" + idM[2];
    if (seen[id]) continue;
    seen[id] = true;

    var title = this._decode(titleLink.text());
    var imgEl = card.querySelector("img");
    var imgSrc = imgEl ? (imgEl.attr("src") || imgEl.attr("data-src") || "") : "";
    var cover = imgSrc ? cinder.resolveUrl(imgSrc, this.BASE_URL + "/") : "";

    var rawText = card.text ? card.text() : "";
    var sizeM = rawText.match(/(\d+(?:[.,]\d+)?)\s*(MB|GB|KB)/i);
    var formatM = rawText.match(/\b(True\s+)?(PDF|CBZ|CBR|EPUB)\b/i);
    var coverHeaders = cover ? this._coverHeaders(pageUrl) : undefined;

    results.push({
      id: id,
      title: title,
      author: "Magazine",
      cover: cover,
      coverHighResolution: cover || undefined,
      coverHeaders: coverHeaders,
      url: pageUrl,
      format: formatM ? String(formatM[2]).toLowerCase() : "pdf",
      size: sizeM ? (sizeM[1] + " " + sizeM[2].toUpperCase()) : undefined,
      source: "DownMagaz",
      extra: {
        articleUrl: pageUrl,
        articleId: id,
        coverHeaders: coverHeaders
      }
    });
  }

  return results;
};

DownMagazSource._extractCandidateLinks = function(html, pageUrl) {
  var doc = cinder.parseHTML(html);
  var container =
    doc.querySelector(".fullstory") ||
    doc.querySelector(".maincont") ||
    doc.querySelector("#dle-content") ||
    doc;

  var anchors = container.querySelectorAll("a");
  var out = [];
  var seen = {};
  var i;

  function addLink(link) {
    if (!link || seen[link]) return;
    if (!/^https?:\/\//i.test(String(link))) return;
    seen[link] = true;
    out.push(link);
  }

  for (i = 0; i < anchors.length; i++) {
    var href = anchors[i].attr("href");
    if (!href) continue;
    var resolved = cinder.resolveUrl(href, pageUrl);
    if (!resolved) continue;

    if (resolved.indexOf(DownMagazSource.BASE_URL) === 0) continue;
    if (/\.jpg($|\?)/i.test(resolved) || /\.jpeg($|\?)/i.test(resolved) || /\.png($|\?)/i.test(resolved) || /\.webp($|\?)/i.test(resolved) || /\.gif($|\?)/i.test(resolved)) continue;
    addLink(resolved);
  }

  if (out.length > 0) return out;

  var fieldMatches = String(html || "").match(/data-field="([^"]+)"/gi) || [];
  var downMatches = String(html || "").match(/data-down="([^"]+)"/gi) || [];
  var limit = fieldMatches.length < downMatches.length ? fieldMatches.length : downMatches.length;

  for (i = 0; i < limit; i++) {
    var fieldM = fieldMatches[i].match(/data-field="([^"]+)"/i);
    var downM = downMatches[i].match(/data-down="([^"]+)"/i);
    if (!fieldM || !downM) continue;

    var downValue = parseInt(downM[1], 10);
    if (isNaN(downValue)) continue;

    addLink(
      this.BASE_URL +
        "/out.php?f=" +
        encodeURIComponent(fieldM[1]) +
        "&down=" +
        String(downValue * 25475)
    );
  }

  return out;
};

DownMagazSource._looksLikeDirectFileUrl = function(url) {
  if (!url) return false;
  return /\.(pdf|epub|cbz|cbr)(?:$|[?#])/i.test(String(url));
};

DownMagazSource._isDownupLink = function(url) {
  return /^https?:\/\/(?:www\.)?(?:downup\.me|dwp\.la)(?:[/?#]|$)/i.test(String(url || ""));
};

DownMagazSource._isDownupShortcut = function(url) {
  return /^https?:\/\/(?:www\.)?dwp\.la\/d\/[a-z0-9]+(?:[/?#]|$)/i.test(String(url || ""));
};

DownMagazSource._isDownupFilePage = function(url) {
  return /^https?:\/\/(?:www\.)?downup\.me\/[a-z0-9]{12}(?:\/[^?#]*)?(?:[?#].*)?$/i.test(String(url || ""));
};

DownMagazSource._resolveDownupShortcut = async function(url, referer) {
  if (!this._isDownupShortcut(url)) return url;
  var isFilePage = this._isDownupFilePage;
  try {
    // HEAD on dwp.la redirects to the homepage; GET reaches the actual file.
    var res = await cinder.fetch(url, {
      method: "GET",
      headers: { "Referer": referer || this.BASE_URL + "/" },
      timeout: 8000
    });
    if (!res || res.status < 200 || res.status >= 300) return url;
    if (isFilePage(res.url)) return res.url;
    if (res.url && !this._isDownupLink(res.url)) return url;

    // Some clients omit the redirect URL or report the original shortcut.
    // Current Downup forms have empty actions and carry the file identity in
    // hidden inputs. Read those inputs without submitting either download form.
    var forms = cinder.parseHTML(res.data || "").querySelectorAll("form");
    var filePages = [];
    var fileIds = [];
    function addFilePage(candidate) {
      if (!isFilePage(candidate)) return;
      var id = candidate.match(/^https?:\/\/(?:www\.)?downup\.me\/([a-z0-9]{12})/i)[1];
      if (fileIds.indexOf(id) < 0) {
        fileIds.push(id);
        filePages.push(candidate);
      }
    }
    var formBase = /^https?:\/\/(?:www\.)?downup\.me(?:[/?#]|$)/i.test(res.url || "")
      ? res.url : "https://downup.me/";
    for (var i = 0; i < forms.length; i++) {
      var form = forms[i];
      var action = String(form.attr("action") || "").trim();
      if (action && action !== "." && action !== "./") {
        var actionUrl = cinder.resolveUrl(action, formBase);
        if (!isFilePage(actionUrl)) continue;
        addFilePage(actionUrl);
      }
      var op = form.querySelector('input[name="op"]');
      var fileId = form.querySelector('input[name="id"]');
      if (!op || !/^download[12]$/.test(op.attr("value") || "") || !fileId) continue;
      var id = String(fileId.attr("value") || "").trim();
      if (!/^[a-z0-9]{12}$/i.test(id)) continue;
      var fileName = form.querySelector('input[name="fname"]');
      var name = fileName ? String(fileName.attr("value") || "").trim() : "";
      addFilePage("https://downup.me/" + id + (name ? "/" + encodeURIComponent(name) + ".html" : ""));
    }
    if (filePages.length === 1) return filePages[0];
  } catch (e) {
    cinder.warn("Downup shortcut resolution failed; retaining original link:", String(e));
  }
  return url;
};

DownMagazSource._probeDirectFileUrl = async function(url, referer) {
  if (!url) return false;
  try {
    var res = await cinder.fetch(url, {
      method: "HEAD",
      headers: {
        "Referer": referer || this.BASE_URL + "/"
      },
      timeout: 20000
    });

    if (!res || res.status < 200 || res.status >= 300) return false;
    var headers = res.headers || {};
    var contentType = String(headers["content-type"] || headers["Content-Type"] || "").toLowerCase();
    var disposition = String(headers["content-disposition"] || headers["Content-Disposition"] || "").toLowerCase();

    if (disposition.indexOf("filename=") >= 0 || disposition.indexOf("attachment") >= 0) {
      return true;
    }
    if (contentType && contentType.indexOf("text/html") >= 0) {
      return false;
    }
    if (/application\/(pdf|epub\+zip|octet-stream|zip|x-cbr|x-cbz|x-rar-compressed)/i.test(contentType)) {
      return true;
    }
  } catch (e) {
    cinder.warn("direct file probe failed:", String(e));
  }
  return false;
};
DownMagazSource._rankLinks = function(links) {
  if (!links || links.length === 0) return [];
  function score(link) {
    var lower = String(link || "").toLowerCase();
    var score = 0;

    if (DownMagazSource._isDownupLink(link)) score += 1000;
    if (lower.indexOf("pixeldrain") >= 0) score += 300;
    if (lower.indexOf("mediafire") >= 0) score += 250;
    if (lower.indexOf("gofile") >= 0) score += 220;
    if (lower.indexOf("mega.nz") >= 0) score += 200;
    if (lower.indexOf("1fichier") >= 0) score += 180;

    if (DownMagazSource._looksLikeDirectFileUrl(lower)) score += 150;
    if (lower.indexOf("download") >= 0) score += 40;

    if (lower.indexOf("novafile") >= 0 || lower.indexOf("nfile.cc") >= 0) score -= 500;
    if (lower.indexOf("turbobit") >= 0 || lower.indexOf("turb.to") >= 0) score -= 400;

    return score;
  }

  return links.slice().sort(function(a, b) {
    return score(b) - score(a);
  });
};

DownMagazSource._debridLinkCandidates = function(links) {
  var ranked = this._rankLinks(links).filter(function(link) {
    return /^https?:\/\//i.test(String(link || ""));
  });
  var downup = ranked.filter(function(link) {
    return DownMagazSource._isDownupLink(link);
  });
  if (downup.length > 0) return downup;
  return ranked.filter(function(link) {
    var lower = String(link || "").toLowerCase();
    return lower.indexOf("javascript:") < 0 &&
      lower.indexOf("addcomplaint") < 0;
  });
};

DownMagazSource._pickBestLink = function(links) {
  var sorted = this._rankLinks(links);
  return sorted[0] || "";
};

DownMagazSource.search = async function(query, page) {
  try {
    var url =
      this.BASE_URL +
      "/?do=search&subaction=search&story=" +
      encodeURIComponent(query || "");
    var html = await this._fetchText(url);
    return this._parseListings(html);
  } catch (e) {
    cinder.warn("search failed:", String(e));
    return [];
  }
};

DownMagazSource.getBookDetails = async function(bookId) {
  var pageUrl = /^https?:\/\//i.test(String(bookId || ""))
    ? String(bookId)
    : this.BASE_URL + "/" + String(bookId || "").replace(/^\/+/, "");
  var html = await this._fetchText(pageUrl);
  var metadata = this._articleMetadata(html, pageUrl, "Magazine");
  metadata.id = String(bookId || pageUrl);
  return metadata;
};

DownMagazSource.getDiscoverSections = async function() {
  return this.CATEGORIES.map(function(c) {
    return { id: c.id, title: c.title, icon: "\uD83D\uDCF0" };
  });
};

DownMagazSource.getDiscoverItems = async function(sectionId, page) {
  var p = (page || 0) + 1;
  try {
    var url = this.BASE_URL + "/" + sectionId + "/page/" + p + "/";
    var html = await this._fetchText(url);
    return this._parseListings(html);
  } catch (e) {
    cinder.warn("getDiscoverItems failed:", String(e));
    return [];
  }
};

DownMagazSource.resolve = async function(item) {
  var pageUrl =
    (item && item.extra && item.extra.articleUrl) ||
    (item && item.url) ||
    "";

  if (!pageUrl) {
    throw new Error("No article URL available for this issue.");
  }

  var html = await this._fetchText(pageUrl);
  var articleMetadata = this._articleMetadata(
    html,
    pageUrl,
    item && item.title
  );
  var links = this._extractCandidateLinks(html, pageUrl);
  var rankedLinks = this._debridLinkCandidates(links);
  cinder.log("DownMagaz candidates:", rankedLinks.slice(0, 8).join(" | "));
  var chosen = rankedLinks[0] || "";

  if (!chosen) {
    throw new Error("No downloadable link found on the issue page.");
  }

  var provider = await this._downloadService();
  var wasShortcut = this._isDownupShortcut(chosen);
  if (provider === "premiumize" && this._isDownupLink(chosen)) {
    // Premiumize advertises downup.me, but not the dwp.la shortcut.
    var filePages = rankedLinks.filter(this._isDownupFilePage);
    for (var i = 0; !filePages.length && i < rankedLinks.length; i++) {
      if (!this._isDownupShortcut(rankedLinks[i])) continue;
      var filePage = await this._resolveDownupShortcut(rankedLinks[i], pageUrl);
      if (this._isDownupFilePage(filePage)) filePages.push(filePage);
    }
    if (!filePages.length) {
      throw new Error("Could not resolve a DownUp file link for Premiumize. Retry the issue or select Debrid-Link in the extension settings.");
    }
    rankedLinks = filePages;
    chosen = filePages[0];
  } else if (wasShortcut) {
    var resolvedLink = await this._resolveDownupShortcut(chosen, pageUrl);
    if (resolvedLink !== chosen) {
      // Keep the original shortcut as a fallback if the provider rejects the
      // canonical file URL. Do not add requests to existing Downup links.
      rankedLinks = [resolvedLink].concat(rankedLinks.filter(function(link) {
        return link !== resolvedLink;
      }));
      chosen = resolvedLink;
    }
  }

  var lower = chosen.toLowerCase();
  var ext = "pdf";
  if (lower.indexOf(".cbz") >= 0) ext = "cbz";
  else if (lower.indexOf(".cbr") >= 0) ext = "cbr";
  else if (lower.indexOf(".epub") >= 0) ext = "epub";

  var directUrl = "";
  var debridOnly = wasShortcut || (provider === "premiumize" && this._isDownupFilePage(chosen));
  if (!debridOnly) {
    if ((!this._isDownupLink(chosen) && this._looksLikeDirectFileUrl(chosen)) ||
        await this._probeDirectFileUrl(chosen, pageUrl)) directUrl = chosen;
  }

  var fileName = this._slugToFileName(articleMetadata.title, ext);
  if (provider === "premiumize" && !this._isDownupFilePage(chosen)) {
    if (directUrl) return { url: directUrl, fileName: fileName };
    throw new Error("This issue has no DownUp link available for Premiumize.");
  }
  return {
    url: directUrl || undefined,
    debridLink: chosen,
    debridLinks: rankedLinks,
    debridProvider: provider,
    // Resolve against the article itself so a stale or generic catalog label
    // can never become the stored issue filename.
    fileName: fileName
  };
};

__cinderExport = DownMagazSource;

