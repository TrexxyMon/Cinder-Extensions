// DownMagaz device-side extension for Cinder
// Rewritten to avoid the proxy-backed manga/PDF-page flow.
// This version searches and resolves issue links on device and lets Cinder
// download/open the resulting PDF or file-host URL with the normal reader path.

var DownMagazSource = {};

DownMagazSource.id = "downmagaz";
DownMagazSource.name = "DownMagaz";
DownMagazSource.version = "4.0.25";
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
  resolveOnDownload: true,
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
      { label: "Premiumize", value: "premiumize" },
      { label: "DownUp account (direct)", value: "downup" }
    ],
    subtitle: "Choose the account to use for issue downloads."
  }, {
    id: "downup_sign_in",
    type: "webview",
    label: "Sign in to DownUp",
    url: "https://downup.me/login/",
    subtitle: "Sign in on DownUp and close the window. Then select DownUp account (direct) and save."
  }];
};

DownMagazSource._downloadService = async function() {
  if (!cinder.store || typeof cinder.store.get !== "function") return "debridlink";
  var preference = await cinder.store.get("download_service");
  return preference === "premiumize" || preference === "downup" ? preference : "debridlink";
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

DownMagazSource._resolveAccountDownload = async function(links, articleUrl, title) {
  var source = this;
  function secureFilePage(link) {
    return source._isDownupFilePage(link) && /^https:\/\//i.test(link) && !/[\\\s]/.test(link);
  }
  function trustedUrl(link) {
    return /^https:\/\/(?:[a-z0-9-]+\.)*downup\.me(?:\/|$)/i.test(link) && !/[\\\s]/.test(link);
  }
  function baseName(url) {
    var path = String(url).split(/[?#]/)[0];
    try { return decodeURIComponent(path.slice(path.lastIndexOf("/") + 1)); }
    catch (_) { return ""; }
  }
  function fileKey(name) {
    return String(name || "").trim().replace(/[\u2018\u2019]/g, "'").replace(/[ _]+/g, " ").toLowerCase();
  }
  function format(name) {
    var ext = /\.(pdf|cbz|cbr|epub)$/i.exec(name);
    return ext && ext[1].toLowerCase();
  }
  function download(url, ext, useSession) {
    var result = { url: url, fileName: source._slugToFileName(title, ext) };
    if (useSession) result.downloadRequest = { method: "GET", useBrowser: true };
    return result;
  }
  function checkStatus(response) {
    if (!response || !response.status) throw new Error("Could not reach DownUp. Try the download again.");
    if (response.status === 401) throw new Error("Your DownUp session has expired. Open Sign in to DownUp in the extension settings.");
    if (response.status === 403) throw new Error("DownUp denied Cinder's request for this issue (HTTP 403). Check the issue in your DownUp account.");
    if (response.status === 404 || response.status === 410) throw new Error("DownUp reports this file is no longer available.");
    if (response.status === 429 || response.status === 509) throw new Error("DownUp has limited this download. Wait for your account limit to reset before retrying.");
    if (response.status === 402) throw new Error("DownUp requires an eligible premium account for this file.");
    if (response.status >= 500) throw new Error("DownUp is unavailable (HTTP " + response.status + "). Try again later.");
    if (/^https:\/\/(?:www\.)?downup\.me\/login(?:[/?#]|$)/i.test(response.url || "")) {
      throw new Error("DownUp requires sign-in. Open Sign in to DownUp in the extension settings.");
    }
  }
  function mediaType(response) {
    var headers = response.headers || {};
    return String(headers["content-type"] || headers["Content-Type"] || "").split(";")[0].trim().toLowerCase();
  }
  function pageRange(response) {
    var headers = response.headers || {};
    var match = /^bytes 0-(\d+)\/(\d+)$/i.exec(String(headers["content-range"] || headers["Content-Range"] || "").trim());
    if (!match) return null;
    var length = Number(match[1]) + 1;
    var total = Number(match[2]);
    return length <= total && total <= 1048576 ? { length: length, total: total } : null;
  }
  async function completeFilePage(response) {
    if (response.status !== 206 || !sameFilePage(response.url) || mediaType(response) !== "text/html") return response;
    var errorMessage = "DownUp returned an incomplete download page. Try again later.";
    var range = pageRange(response);
    if (!range) throw new Error(errorMessage);
    if (range.length === range.total) return response;
    // Read this HTML document once more before considering a link or submitting a form.
    var complete = await cinder.fetch(response.url, { method: "GET", timeout: 8000,
      headers: { Range: "bytes=0-" + (range.total - 1) } });
    checkStatus(complete);
    if (!sameFilePage(complete.url) || mediaType(complete) !== "text/html" ||
        typeof complete.data !== "string" || complete.data.length > 1048576) throw new Error(errorMessage);
    var headers = complete.headers || {};
    if (complete.status === 200 && !headers["content-range"] && !headers["Content-Range"] &&
        Number(headers["content-length"] || headers["Content-Length"] || 0) <= 1048576) return complete;
    var retryRange = pageRange(complete);
    if (complete.status !== 206 || !retryRange || retryRange.length !== range.total || retryRange.total !== range.total) {
      throw new Error(errorMessage);
    }
    return complete;
  }

  var page = links.filter(secureFilePage)[0];
  for (var i = 0; !page && i < links.length; i++) {
    if (!/^https:\/\//i.test(links[i]) || !this._isDownupShortcut(links[i])) continue;
    var resolved = await this._resolveDownupShortcut(links[i], articleUrl);
    if (secureFilePage(resolved)) page = resolved;
  }
  if (!page) throw new Error("This issue has no usable DownUp file page.");

  var expected = baseName(page).replace(/\.html?$/i, "");
  var expectedFormat = format(expected);
  var namedFilePage = !!expectedFormat;
  var fileId = page.match(/^https:\/\/(?:www\.)?downup\.me\/([a-z0-9]{12})/i)[1].toLowerCase();
  function sameFilePage(url) {
    return secureFilePage(url) && url.split("/")[3].split(/[?#]/)[0].toLowerCase() === fileId;
  }
  // HEAD does not consume a magazine file in JS. Some accounts can receive
  // the attachment directly from the canonical file URL.
  var head;
  try { head = await cinder.fetch(page, { method: "HEAD", timeout: 8000 }); }
  catch (error) { if (error && error.name === "AbortError") throw error; }
  // A login redirect can describe the native HTTP session while the account
  // window still has a valid browser session. Only retry this read-only case.
  var browserChecked = false;
  var browserAvailable = typeof cinder.executeBrowserScript === "function";
  function loginResponse(response) {
    return response && (response.status === 401 ||
      (response.status >= 200 && response.status < 400 && accountAction(response.url) === "login"));
  }
  if (!browserAvailable || !loginResponse(head)) checkStatus(head);
  if (head && (head.status === 200 || head.status === 206) && trustedUrl(head.url || page)) {
    var headers = head.headers || {};
    var mime = mediaType(head);
    var supported = { "application/pdf": "pdf", "application/epub+zip": "epub",
      "application/vnd.comicbook+zip": "cbz", "application/vnd.comicbook-rar": "cbr" };
    var attachmentFormat = Object.prototype.hasOwnProperty.call(supported, mime) && supported[mime];
    var disposition = String(headers["content-disposition"] || headers["Content-Disposition"] || "");
    var filename = /(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(disposition);
    var declared = filename && (filename[1] || filename[2]).trim();
    var matches = !expectedFormat || !declared || fileKey(declared) === fileKey(expected);
    if (mime === "application/octet-stream" && declared) attachmentFormat = format(declared);
    var finalUrl = head.url || page;
    var finalName = baseName(finalUrl);
    var matchingTarget = sameFilePage(finalUrl);
    if (!matchingTarget && !source._isDownupFilePage(finalUrl) && expectedFormat) {
      matchingTarget = format(finalName) ? fileKey(finalName) === fileKey(expected) : !!declared && matches;
    }
    if (matchingTarget && matches && attachmentFormat && (!expectedFormat || attachmentFormat === expectedFormat)) {
      var useSession = sameFilePage(finalUrl) || finalUrl.split("/")[2].toLowerCase() === page.split("/")[2].toLowerCase();
      return download(finalUrl, attachmentFormat, useSession);
    }
  }
  function pageRequiresLogin(doc) {
    var visible = (doc.querySelector("body") || doc).text().replace(/\s+/g, " ");
    return !!doc.querySelector('form input[type="password"]:not(template *, [hidden], [hidden] *, [inert] *, [aria-hidden="true" i] *)') ||
      /(?:please |must |need to )(?:log|sign) in (?:first|to (?:download|request|access))|(?:login|sign-in) (?:is )?required to download/i.test(visible);
  }
  function checkRestrictions(doc) {
    var visible = (doc.querySelector("body") || doc).text().replace(/\s+/g, " ");
    if (doc.querySelector('[data-sitekey], iframe[src*="captcha"], iframe[src*="challenges.cloudflare.com"]') ||
        /verify (?:that )?you are human|human verification|complete (?:the |this )?(?:captcha|verification)/i.test(visible)) {
      throw new Error("DownUp requires verification on its website before this file can be downloaded.");
    }
    if (/please wait.{0,40}(?:seconds?|minutes?)|(?:quota|(?:download|traffic|bandwidth) limit).{0,35}(?:exceeded|reached|exhausted)|(?:exceeded|reached|exhausted).{0,35}(?:quota|limit)/i.test(visible)) {
      throw new Error("DownUp has applied a wait or download limit. Try again when your account allows it.");
    }
  }
  function attachmentFromHtml(doc, base, knownResponseUrl) {
    if (!namedFilePage && knownResponseUrl && sameFilePage(base)) {
      var filePageUrls = [base].concat(doc.querySelectorAll('link[rel="canonical"][href], a[href]').map(function(node) {
        return node.attr("href");
      }));
      for (var p = 0; p < filePageUrls.length; p++) {
        var pageUrl = filePageUrls[p];
        if (!sameFilePage(pageUrl)) continue;
        var filename = baseName(pageUrl).replace(/\.html?$/i, "");
        if (!format(filename)) continue;
        expected = filename;
        expectedFormat = format(expected);
        namedFilePage = true;
        break;
      }
    }
    if (!expectedFormat) {
      // A bare file ID is also a valid shared link. Only take the filename
      // from a form that identifies that exact file.
      var forms = doc.querySelectorAll("form");
      for (var f = 0; f < forms.length; f++) {
        var idField = forms[f].querySelector('input[name="id"]');
        var name = forms[f].querySelector('input[name="fname"]');
        if (!idField || String(idField.attr("value")).toLowerCase() !== fileId || !name) continue;
        expected = name.attr("value") || "";
        expectedFormat = format(expected);
        if (expectedFormat) break;
      }
    }
    var anchors = doc.querySelectorAll("a[href]");
    var baseTag = doc.querySelector("base[href]");
    var linkBase = baseTag ? cinder.resolveUrl(baseTag.attr("href"), base) : base;
    for (var a = 0; expectedFormat && a < anchors.length; a++) {
      var href = anchors[a].attr("href");
      if (!href || /[\\\x00-\x1f]/.test(href)) continue;
      if (!/^https:\/\//i.test(href) && (!knownResponseUrl || !trustedUrl(linkBase))) continue;
      var target = cinder.resolveUrl(href, linkBase);
      if (!trustedUrl(target) || source._isDownupFilePage(target)) continue;
      var pathName = baseName(target);
      var downloadName = anchors[a].attr("download");
      if (downloadName && fileKey(downloadName) !== fileKey(expected)) continue;
      if (format(pathName) ? fileKey(pathName) !== fileKey(expected) : !downloadName) continue;
      var sameHost = target.split("/")[2].toLowerCase() === base.split("/")[2].toLowerCase();
      return download(target, expectedFormat, sameHost);
    }
    return null;
  }
  function createLinkLabel(node) {
    var label = node.tagName === "input" ? node.attr("value") : node.text();
    if (/(?:^|\s)download-btn(?:\s|$)/.test(node.attr("class") || "") && node.querySelector('[data-status="disabled"]')) {
      // DownUp keeps the spinner and the ready caption in the same button.
      var active = node.querySelectorAll('[data-status="active"]:not([hidden], [aria-hidden="true"])');
      if (active.length) label = active.map(function(part) { return part.text(); }).join(" ");
      else return false;
    }
    return /^create download link(?:\s*size\s*:\s*\d+(?:[.,]\d+)?\s*(?:bytes?|[kmgt]i?b))?$/i.test(
      String(label || "").replace(/\s+/g, " ").trim());
  }
  function hasCreateLink(doc) {
    return doc.querySelectorAll('button, input[type="submit"], a[href], [role="button"]').some(createLinkLabel);
  }
  function selectsFreeMethod(node) {
    if (node.attr("name") !== "method_free") return false;
    // A final DownUp form can carry both method fields. A blank hidden field
    // is submitted as-is, but does not select a method or represent a button.
    return node.tagName !== "input" || (node.attr("type") || "").toLowerCase() !== "hidden" ||
      (node.attr("value") || "") !== "";
  }
  function premiumRequest(doc, base) {
    function unsupported(reason) {
      throw new Error("DownUp " + reason + ". Open the file on DownUp to review the download.");
    }
    function belongsToForm(control, formId) {
      var owner = control.attr("form");
      return owner === undefined || (!!formId && owner === formId);
    }
    function premiumFormControls(form) {
      var controls = [];
      var pending = [{ node: form, disabled: false, hidden: false }];
      while (pending.length) {
        var entry = pending.pop();
        var node = entry.node;
        if (node.tagName === "template" || (node !== form && node.tagName === "form")) continue;
        var disabled = entry.disabled || String(node.attr("aria-disabled") || "").toLowerCase() === "true";
        var hidden = entry.hidden || node.attr("hidden") !== undefined || node.attr("inert") !== undefined ||
          String(node.attr("aria-hidden") || "").toLowerCase() === "true";
        if (["button", "input", "textarea", "select"].indexOf(node.tagName) !== -1) {
          controls.push({ node: node, disabled: disabled || node.attr("disabled") !== undefined, hidden: hidden });
        }
        var children = node.children;
        var disabledFieldset = node.tagName === "fieldset" && node.attr("disabled") !== undefined;
        // The first direct legend is exempt from its own fieldset's disabled state.
        var firstLegend = disabledFieldset ? children.findIndex(function(child) { return child.tagName === "legend"; }) : -1;
        for (var i = children.length - 1; i >= 0; i--) {
          pending.push({ node: children[i], disabled: disabled || (disabledFieldset && i !== firstLegend), hidden: hidden });
        }
      }
      return controls;
    }
    function controlType(node) {
      return String(node.attr("type") || (node.tagName === "button" ? "submit" : "")).toLowerCase();
    }
    function needsPageScript(handler) {
      var code = String(handler || "").trim();
      return !!code && !/^return\s+true\s*;?$/.test(code);
    }
    function choosePremiumSubmit(controls, marker) {
      if (marker.disabled) unsupported("has disabled the premium download control for this file");
      var type = controlType(marker.node);
      if (type === "submit") {
        var visibleLabel = marker.node.tagName === "input" ? marker.node.attr("value") : marker.node.text();
        var labels = [visibleLabel, marker.node.attr("aria-label"), marker.node.attr("title")].join(" ");
        if (/\b(buy|purchase|upgrade|subscribe|pay|checkout|confirm)\b/i.test(labels)) {
          unsupported("offers a purchase or confirmation for this file");
        }
        return marker;
      }
      if (type !== "hidden" || marker.node.tagName !== "input") {
        unsupported("uses a premium control that does not submit a download form");
      }
      // Some ordinary forms identify the method with a hidden field. Only submit
      // if DownUp also supplied a single, explicitly labelled download action.
      if (marker.node.attr("value") !== "1" || controls.some(function(entry) { return !entry.disabled && selectsFreeMethod(entry.node); })) {
        unsupported("has not selected premium as the only method on the download form");
      }
      var submitters = controls.filter(function(entry) {
        var t = controlType(entry.node);
        return !entry.disabled && (t === "submit" || t === "image");
      });
      if (submitters.length !== 1) unsupported("does not show a single download button for its premium form");
      var submit = submitters[0];
      var node = submit.node;
      var label = (node.tagName === "input" ? node.attr("value") : node.text()) || "";
      var actionLabel = /^(?:premium download|download(?: (?:file|now))?)$/i;
      if (controlType(node) !== "submit" || !/^(?:download)?$/i.test(node.attr("name") || "") ||
          !actionLabel.test(label.trim()) || (node.attr("aria-label") && !actionLabel.test(node.attr("aria-label").trim()))) {
        unsupported("does not label the premium form's action as a file download");
      }
      return submit;
    }
    var baseTag = doc.querySelector("base[href]");
    var documentBase = baseTag ? cinder.resolveUrl(baseTag.attr("href"), base) : base;
    var origin = base.split("/")[2].toLowerCase();
    if (!trustedUrl(documentBase) || documentBase.split("/")[2].toLowerCase() !== origin) {
      unsupported("uses a different site for this file's download form");
    }
    var disabledAncestors = 'fieldset[disabled] *, [aria-disabled="true" i] *';
    var hiddenAncestors = '[hidden] *, [inert] *, [aria-hidden="true" i] *';
    var forms = doc.querySelectorAll("form:not(template *, " + disabledAncestors + ", " + hiddenAncestors + ")");
    var ownershipSelector = ":is(input, button, select, textarea)[form]:not(template *)";
    var explicitOwners = doc.querySelectorAll(ownershipSelector);
    var result = null;
    var disabledDownloadForm = false;
    for (var n = 0; n < forms.length; n++) {
      var form = forms[n];
      var formId = form.attr("id");
      var controls = premiumFormControls(form).filter(function(entry) { return belongsToForm(entry.node, formId); });
      var markers = controls.filter(function(entry) {
        return !entry.disabled && (entry.node.tagName === "button" || entry.node.tagName === "input") && entry.node.attr("name") === "method_premium";
      });
      var createActions = controls.filter(function(entry) {
        return !entry.disabled && controlType(entry.node) === "submit" && createLinkLabel(entry.node);
      });
      if (!markers.length && !createActions.length) {
        if (controls.some(function(entry) { return entry.disabled && (entry.node.attr("name") === "method_premium" || createLinkLabel(entry.node)); })) {
          // Skip a disabled copy if a separate enabled form is present.
          disabledDownloadForm = true;
        }
        continue;
      }
      if (result || markers.length > 1 || createActions.length > 1) unsupported("lists multiple premium download buttons for this file");
      if (formId) {
        var namesThisForm = function(control) { return control.attr("form") === formId; };
        var targeted = explicitOwners.filter(namesThisForm).length;
        if (targeted && (targeted !== controls.filter(function(entry) { return namesThisForm(entry.node); }).length ||
            doc.querySelectorAll("[id]:not(template *)").filter(function(el) { return el.attr("id") === formId; }).length !== 1)) {
          unsupported("uses external or ambiguously assigned controls for this premium download");
        }
      }
      var submit = createActions[0];
      if (submit) {
        var marker = markers[0];
        var extraAction = controls.some(function(entry) {
          return !entry.disabled && (selectsFreeMethod(entry.node) ||
            (entry !== submit && /^(submit|image)$/.test(controlType(entry.node))));
        });
        if (extraAction) {
          unsupported("offers another download method on the Create download link form");
        }
        if (marker && marker !== submit && controlType(marker.node) !== "hidden") {
          unsupported("asks you to choose a premium method separately");
        }
        var actionName = submit.node.attr("name") || "";
        var labels = [submit.node.attr("aria-label"), submit.node.attr("title")].join(" ");
        if (!/^(?:method_premium|btn_download|download|submit)?$/i.test(actionName) ||
            /\b(buy|purchase|upgrade|subscribe|pay|checkout|confirm)\b/i.test(labels)) {
          unsupported("does not identify the button as a file download");
        }
      } else {
        submit = choosePremiumSubmit(controls, markers[0]);
      }
      var button = submit.node;
      if (submit.disabled) unsupported("has disabled the download button for this file");
      if (submit.hidden) unsupported("has hidden the download button for this file");
      if (needsPageScript(button.attr("onclick"))) unsupported("uses a scripted click on the premium download button");
      if (needsPageScript(form.attr("onsubmit"))) unsupported("uses a page script to submit this premium download form");
      var method = button.attr("formmethod") || form.attr("method") || "GET";
      var encoding = button.attr("formenctype") || form.attr("enctype") || "application/x-www-form-urlencoded";
      if (method.toUpperCase() !== "POST" || encoding.toLowerCase() !== "application/x-www-form-urlencoded") {
        unsupported("uses an unsupported submission method for this premium download");
      }
      var action = button.attr("formaction");
      if (action === undefined) action = form.attr("action");
      var target = action ? cinder.resolveUrl(action, documentBase) : base;
      if (!sameFilePage(target) || target.split("/")[2].toLowerCase() !== origin) {
        unsupported("sends this premium download form to a different destination");
      }
      var fields = [];
      var identity = Object.create(null);
      for (var c = 0; c < controls.length; c++) {
        var entry = controls[c];
        var control = entry.node;
        var key = control.attr("name");
        if (entry.disabled) continue;
        if (!key) {
          if (entry !== submit && control.attr("required") !== undefined) unsupported("asks for additional input on this premium download");
          continue;
        }
        var type = controlType(control);
        if (type === "submit" && entry !== submit) continue;
        if (entry !== submit && (control.tagName !== "input" || type !== "hidden")) {
          unsupported("asks for additional input on this premium download");
        }
        var value = control.attr("value") || "";
        if (key === "op" || key === "id" || key === "fname") {
          if (identity[key] !== undefined) unsupported("returned conflicting file details in its premium download form");
          identity[key] = value;
        }
        fields.push(encodeURIComponent(key) + "=" + encodeURIComponent(value));
      }
      var createLink = createActions.length === 1;
      if (identity.op !== "download1" && !(createLink && identity.op === "download2")) unsupported("uses an unrecognized operation for this premium download");
      var matchingName = identity.fname !== undefined ? fileKey(identity.fname) === fileKey(expected) :
        createLink && namedFilePage;
      if (!expectedFormat || (identity.id || "").toLowerCase() !== fileId || !matchingName) {
        unsupported("returned file details that do not match the selected issue");
      }
      result = { url: target, body: fields.join("&").replace(/%20/g, "+"), createLink: createLink, operation: identity.op };
    }
    if (!result && (disabledDownloadForm || doc.querySelector('form:is(' + disabledAncestors + ') [name="method_premium"]:not(template *)'))) {
      unsupported("shows a disabled premium download control");
    }
    if (!result && doc.querySelector('form:is(' + hiddenAncestors + ') [name="method_premium"]:not(template *)')) {
      unsupported("shows a hidden premium download control");
    }
    return result;
  }
  function transferForm(request, referer) {
    var result = download(request.url, expectedFormat, false);
    result.downloadRequest = { method: "POST", bodyEncoding: "form", body: request.body };
    result.headers = { Referer: referer };
    return result;
  }
  function accountAction(url) {
    var path = /^https:\/\/(?:www\.)?downup\.me\/([^#]*)/i.exec(url || "");
    if (!path) return "";
    var direct = /^(login|logout)\/?(?:\?|$)/i.exec(path[1]);
    var query = /^\?(?:[^&]*&)*op=(login|logout)(?:&|$)/i.exec(path[1]);
    return (direct || query) ? (direct || query)[1].toLowerCase() : "";
  }
  async function hasDownUpSession(doc, url, finalForm) {
    var menu = doc.querySelectorAll('a[href]:not(template *, [hidden], [hidden] *, [inert], [inert] *, [aria-hidden="true" i], [aria-hidden="true" i] *)');
    var signInLink = false;
    for (var i = 0; i < menu.length; i++) {
      var link = cinder.resolveUrl(menu[i].attr("href"), url);
      var action = accountAction(link);
      if (action === "logout") return true;
      if (action === "login") signInLink = true;
    }
    if (signInLink) return false;
    // A file-specific final form is usable without knowing DownUp's cookie names.
    // premiumRequest validates the actual action and file before it can be sent.
    if (finalForm && finalForm.createLink && !doc.querySelectorAll(
      '[name="method_free"]:not(template *, [disabled], fieldset[disabled] *, [aria-disabled="true" i], [aria-disabled="true" i] *)'
    ).some(selectsFreeMethod)) return true;
    if (typeof cinder.getBrowserSessionHeaders !== "function") return false;
    var headers = await cinder.getBrowserSessionHeaders(url);
    return /(?:^|;\s*)xfss=[^;\s]+/i.test((headers && (headers.Cookie || headers.cookie)) || "");
  }
  async function readAccountBrowser(url) {
    browserChecked = true;
    // Use the settings WebView's cookie store. The script returns HTML only
    // from the exact issue on this origin and never requests the attachment.
    var script = `(async function(url) {
      var controller = new AbortController();
      var timeout = setTimeout(function() { controller.abort(); }, 8000);
      try {
        var expected = new URL(url);
        var response = await fetch(url, {method:"GET", mode:"same-origin", credentials:"same-origin",
          cache:"no-store", signal:controller.signal});
        var final = new URL(response.url);
        var type = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        var result = {status:response.status, url:final.href, headers:{"content-type":type}, data:""};
        if (final.origin !== expected.origin || final.pathname.split("/")[1] !== expected.pathname.split("/")[1] ||
            response.status !== 200 || type !== "text/html") return result;
        var limit = 1048576;
        var length = Number(response.headers.get("content-length") || 0);
        if (length > limit) throw Error("File page too large");
        var reader = response.body && response.body.getReader();
        if (reader) {
          var bytes = 0, decoder = new TextDecoder();
          for (;;) {
            var part = await reader.read();
            if (part.done) break;
            bytes += part.value.byteLength;
            if (bytes > limit) throw Error("File page too large");
            result.data += decoder.decode(part.value, {stream:true});
          }
          result.data += decoder.decode();
        } else if (length > 0) {
          result.data = await response.text();
          if (result.data.length > limit) throw Error("File page too large");
        } else throw Error("Could not read a bounded file page");
        return result;
      } finally { clearTimeout(timeout); controller.abort(); }
    })(` + JSON.stringify(url) + ")";
    var envelope;
    try {
      envelope = await cinder.executeBrowserScript({
        source: { html: "<!doctype html><html></html>", baseUrl: url, loadCSS: false, loadImages: false },
        storage: { cookies: [] }, inject: script
      });
    } catch (error) {
      if (error && error.name === "AbortError") throw error;
      throw new Error("Cinder could not read this issue in the DownUp account browser. Please retry the download.");
    }
    var response = envelope && envelope.result;
    checkStatus(response);
    if (accountAction(response.url) === "login") throw new Error("DownUp redirected this file to sign-in in the account browser.");
    if (response.status !== 200 || !sameFilePage(response.url) ||
        response.url.split("/")[2].toLowerCase() !== url.split("/")[2].toLowerCase() ||
        mediaType(response) !== "text/html" || !response.data || response.data.length > 1048576) {
      throw new Error("The DownUp account browser did not return the selected issue's download page.");
    }
    return response;
  }
  var nativeLogin = browserAvailable && loginResponse(head);
  if (nativeLogin || (head.status === 200 && sameFilePage(head.url) && mediaType(head) === "text/html")) {
    var initial;
    if (!nativeLogin) {
      try {
        initial = await cinder.fetch(page, { method: "GET", timeout: 8000, headers: { Range: "bytes=0-196607" } });
      } catch (error) { if (error && error.name === "AbortError") throw error; }
    }
    if (nativeLogin || (browserAvailable && loginResponse(initial))) initial = await readAccountBrowser(page);
    checkStatus(initial);
    initial = await completeFilePage(initial);
    while ((initial.status === 200 || initial.status === 206) && sameFilePage(initial.url) && mediaType(initial) === "text/html") {
      var doc = cinder.parseHTML(initial.data || "");
      checkRestrictions(doc);
      if (pageRequiresLogin(doc)) {
        if (browserAvailable && !browserChecked) { initial = await readAccountBrowser(initial.url); continue; }
        throw new Error("DownUp is asking for sign-in on this issue's download page.");
      }
      // A short link may expose its named canonical URL only on the first
      // view. Both views have already been checked against the selected file ID.
      var existing = attachmentFromHtml(doc, initial.url, true);
      if (existing) return existing;
      var createLink = hasCreateLink(doc);
      if (createLink || doc.querySelector('[name="method_premium"], [name="method_free"]')) {
        var request = createLink ? premiumRequest(doc, initial.url) : null;
        if (!(await hasDownUpSession(doc, initial.url, request))) {
          if (browserAvailable && !browserChecked) { initial = await readAccountBrowser(initial.url); continue; }
          throw new Error("DownUp did not offer a premium download for this issue. Check whether its file page offers Create download link in your account.");
        }
        if (!createLink && !doc.querySelector('[name="method_premium"]')) throw new Error("DownUp offered only a free download for this file. Check premium access for this issue in your DownUp account.");
        if (!createLink) request = premiumRequest(doc, initial.url);
        if (!request && createLink) throw new Error("DownUp shows Create download link, but it did not supply a supported file link or download form for that button.");
        if (!request) throw new Error("Cinder could not read the premium download form for this issue. No download request was submitted.");
        if (request.createLink) return transferForm(request, initial.url);
        if (typeof cinder.fetchBrowser !== "function") throw new Error("This version of Cinder cannot submit the DownUp download form.");
        // Submit the enabled button once. Never retry a quota-bearing POST, even on timeout.
        var issued;
        try {
          issued = await cinder.fetchBrowser(request.url, { method: "POST", body: request.body,
            headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Cinder-Suppress-Interactive": "1" }, timeout: 20000 });
        } catch (error) {
          if (error && error.name === "AbortError") throw error;
        }
        if (!issued || !issued.status) throw new Error("DownUp did not confirm the download request. Check your DownUp account before trying again.");
        checkStatus(issued);
        if (issued.status === 200 && (!issued.url || sameFilePage(issued.url))) {
          var receipt = cinder.parseHTML(issued.data || "");
          checkRestrictions(receipt);
          if (pageRequiresLogin(receipt)) throw new Error("DownUp is asking for sign-in on this issue's download page.");
          var file = attachmentFromHtml(receipt, issued.url || request.url, !!issued.url);
          if (file) return file;
          if (hasCreateLink(receipt) && !issued.url && browserAvailable) {
            // The browser transport sometimes omits its final URL. Confirm the
            // form with a read-only visit. Never repeat the selection POST.
            issued = await readAccountBrowser(request.url);
            receipt = cinder.parseHTML(issued.data);
            checkRestrictions(receipt);
            if (pageRequiresLogin(receipt)) throw new Error("DownUp is asking for sign-in on this issue's download page.");
          }
          if (issued.url && hasCreateLink(receipt)) {
            var finalRequest = premiumRequest(receipt, issued.url);
            if (finalRequest && finalRequest.createLink && finalRequest.operation === "download2" &&
                await hasDownUpSession(receipt, issued.url, finalRequest)) return transferForm(finalRequest, issued.url);
          }
        }
        throw new Error("Cinder requested this issue once. DownUp did not return a file link Cinder could use. Check the issue in your DownUp account.");
      }
      break;
    }
  }
  throw new Error("DownUp did not return a direct download link for this issue.");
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
  var chosen = rankedLinks[0] || "";

  if (!chosen) {
    throw new Error("No downloadable link found on the issue page.");
  }

  var provider = await this._downloadService();
  if (provider === "downup") return this._resolveAccountDownload(rankedLinks, pageUrl, articleMetadata.title);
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
