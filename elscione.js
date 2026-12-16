var ElScioneSource = {};

ElScioneSource.id = "elscione";
ElScioneSource.name = "ElScione Server";
ElScioneSource.version = "0.1.4-cinder";
ElScioneSource.icon = "ES";
ElScioneSource.description = "Search ElScione for EPUB, PDF, CBZ, and CBR files. Choose the original server or the elsci.one mirror in settings.";
ElScioneSource.contentType = "webnovel";
ElScioneSource.contentTypes = ["webnovel", "manga"];
ElScioneSource.contentSubtypes = ["lightNovel", "webFiction", "manga"];
ElScioneSource.capabilities = {
    search: true,
    discover: false,
    download: false,
    resolve: true,
    resolveOnDownload: true,
    searchDownloads: true,
    manga: false,
};

ElScioneSource.ORIGINAL = "https://server.elscione.com";
ElScioneSource.MIRROR = "https://server.elsci.one";
ElScioneSource.BASE_URL = ElScioneSource.ORIGINAL;
ElScioneSource.browser = { startUrl: ElScioneSource.BASE_URL + "/", userAgent: "mobile" };

// Capture one origin per operation. Only the implementation is shared.
var ElScioneMirror = Object.create(ElScioneSource);
ElScioneMirror.BASE_URL = ElScioneSource.MIRROR;
ElScioneMirror._listingCache = {};
ElScioneMirror._browserRetry = null;

ElScioneSource._selectedServer = async function() {
    var choice = cinder.store && cinder.store.get && await cinder.store.get("server");
    return choice === "mirror" ? ElScioneMirror : this;
};

ElScioneSource.getSettings = function() {
    return [{
        id: "server", label: "Server", type: "select", defaultValue: "original",
        options: [
            { label: "server.elscione.com (original)", value: "original" },
            { label: "server.elsci.one (mirror)", value: "mirror" },
        ],
        subtitle: "Save and search again. The mirror never opens verification automatically. Some connections get a 403.",
    }, {
        id: "auto_verify_website", label: "Automatically Open Verification", type: "toggle", defaultValue: "true",
        subtitle: "Original server only. If the check keeps reloading, turn this off and save.",
    }, {
        id: "verify_website", label: "Verify Website", type: "webview", url: this.ORIGINAL + this.ROOTS[0].href,
        subtitle: "Original server only. Close the page once the folders appear, then search again.",
    }, {
        id: "connect_mirror", label: "Open Mirror", type: "webview", url: this.MIRROR + this.ROOTS[0].href,
        subtitle: "Check whether this device can see the mirror’s folders.",
    }];
};
ElScioneSource.completeSettingAction = async function(id) {
    if (id !== "verify_website" && id !== "connect_mirror") return;
    var server = id === "connect_mirror" ? ElScioneMirror : this;
    server._listingCache = {};
    if (id === "verify_website") server._browserRetry = { href: server.ROOTS[0].href, until: Date.now() + 60000, manual: true };
};

ElScioneSource.MAX_RESULTS = 50;
ElScioneSource.MAX_FOLDER_CANDIDATES = 14;
ElScioneSource.MAX_DIRECTORY_FETCHES = 22;
ElScioneSource.MAX_FOLDER_DEPTH = 3;
ElScioneSource.CACHE_TTL_MS = 2 * 60 * 1000;
ElScioneSource.SUPPORTED_EXTENSIONS = {
    epub: true,
    pdf: true,
    cbz: true,
    cbr: true,
};
ElScioneSource.STOP_WORDS = {
    a: true,
    an: true,
    and: true,
    at: true,
    book: true,
    for: true,
    in: true,
    novel: true,
    novels: true,
    of: true,
    omnibus: true,
    the: true,
    to: true,
    vol: true,
    volume: true,
};
ElScioneSource.ROOTS = [
    {
        id: "official-light-novels",
        title: "Officially Translated Light Novels",
        href: "/Officially%20Translated%20Light%20Novels/",
        contentType: "webnovel",
    },
    {
        id: "lnwncentral",
        title: "LNWNCentral Dump",
        href: "/LNWNCentral%20Dump/",
        contentType: "webnovel",
    },
    {
        id: "manga",
        title: "Manga",
        href: "/Manga/",
        contentType: "manga",
    },
    {
        id: "books",
        title: "Books",
        href: "/Books/",
        contentType: "ebook",
    },
    {
        id: "tmw-ebooks",
        title: "TMW eBook Collection",
        href: "/TMW%20eBook%20Collection/",
        contentType: "ebook",
        fallback: true,
    },
    {
        id: "untranslated-light-novels",
        title: "Officially Untranslated Light Novels",
        href: "/%E3%83%A9%E3%82%A4%E3%83%88%E3%83%8E%E3%83%99%E3%83%AB%20-%20Officially%20Untranslated%20Light%20Novels/",
        contentType: "webnovel",
        fallback: true,
    },
];
ElScioneSource._listingCache = {};

ElScioneSource._headers = function(referer) {
    return {
        "User-Agent": "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
        "Accept": "application/json,text/plain,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Content-Type": "application/json;charset=utf-8",
        "Origin": this.BASE_URL,
        "Referer": referer || this.BASE_URL + "/",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
    };
};

ElScioneSource._downloadHeaders = function(referer) {
    return {
        "User-Agent": this._headers()["User-Agent"],
        "Accept": "application/epub+zip,application/pdf,application/octet-stream,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": referer || this.BASE_URL + "/",
    };
};

ElScioneSource._decode = function(text) {
    var value = String(text || "");
    if (typeof cinder !== "undefined" && cinder.normalizeText) {
        return cinder.normalizeText(value);
    }
    return value
        .replace(/&#(\d+);/g, function(_, code) { return String.fromCharCode(parseInt(code, 10)); })
        .replace(/&#x([0-9a-f]+);/gi, function(_, code) { return String.fromCharCode(parseInt(code, 16)); })
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
};

ElScioneSource._safeDecodeUri = function(text) {
    var value = String(text || "");
    try {
        return decodeURIComponent(value);
    } catch (_) {
        return value;
    }
};

ElScioneSource._normalizeText = function(text) {
    return this._safeDecodeUri(this._decode(text))
        .toLowerCase()
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201c\u201d]/g, '"')
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
};

ElScioneSource._tokens = function(query) {
    var words = this._normalizeText(query).split(/\s+/);
    var tokens = [];
    var seen = {};
    for (var i = 0; i < words.length; i++) {
        var word = words[i];
        if (!word || seen[word]) continue;
        if (word.length <= 1 && !/^\d+$/.test(word)) continue;
        if (this.STOP_WORDS[word] && words.length > 2) continue;
        seen[word] = true;
        tokens.push(word);
    }
    return tokens;
};

ElScioneSource._hash = function(text) {
    var hash = 5381;
    var value = String(text || "");
    for (var i = 0; i < value.length; i++) {
        hash = ((hash << 5) + hash) + value.charCodeAt(i);
        hash = hash & hash;
    }
    return Math.abs(hash).toString(36);
};

ElScioneSource._basename = function(href) {
    var clean = String(href || "").split(/[?#]/)[0].replace(/\/+$/, "");
    var index = clean.lastIndexOf("/");
    return this._safeDecodeUri(index >= 0 ? clean.slice(index + 1) : clean);
};

ElScioneSource._dirname = function(href) {
    var clean = String(href || "").split(/[?#]/)[0];
    if (/\/$/.test(clean)) return clean;
    var index = clean.lastIndexOf("/");
    return index >= 0 ? clean.slice(0, index + 1) : "/";
};

ElScioneSource._extension = function(href) {
    var clean = this._basename(href).toLowerCase();
    var match = clean.match(/\.([a-z0-9]{2,5})$/);
    return match ? match[1] : "";
};

ElScioneSource._stripExtension = function(name) {
    return String(name || "").replace(/\.(epub|pdf|cbz|cbr)$/i, "").replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
};

ElScioneSource._isFolder = function(item) {
    return !!(item && item.href && /\/$/.test(String(item.href).split(/[?#]/)[0]));
};

ElScioneSource._isSupportedFile = function(item) {
    if (!item || !item.href || this._isFolder(item)) return false;
    return !!this.SUPPORTED_EXTENSIONS[this._extension(item.href)];
};

ElScioneSource._score = function(name, tokens) {
    if (!tokens || !tokens.length) return 0;
    var normalized = this._normalizeText(name);
    if (!normalized) return 0;
    var score = 0;
    for (var i = 0; i < tokens.length; i++) {
        var token = tokens[i];
        var index = normalized.indexOf(token);
        if (index < 0) return 0;
        score += index === 0 ? 12 : 8;
        if (new RegExp("(?:^| )" + token.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&") + "(?: |$)").test(normalized)) {
            score += 4;
        }
    }
    if (normalized === tokens.join(" ")) score += 40;
    if (normalized.indexOf(tokens.join(" ")) >= 0) score += 15;
    return score;
};

ElScioneSource._safePathForUrl = function(href) {
    var value = String(href || "");
    if (/%[0-9a-f]{2}/i.test(value)) {
        return value.replace(/ /g, "%20").replace(/#/g, "%23");
    }
    return encodeURI(value).replace(/#/g, "%23");
};

ElScioneSource._absoluteUrl = function(href) {
    return this.BASE_URL + this._safePathForUrl(href);
};

ElScioneSource._formatSize = function(size) {
    var bytes = Number(size || 0);
    if (!isFinite(bytes) || bytes <= 0) return "";
    var units = ["B", "KB", "MB", "GB"];
    var unit = 0;
    while (bytes >= 1024 && unit < units.length - 1) {
        bytes = bytes / 1024;
        unit++;
    }
    return (unit === 0 ? String(Math.round(bytes)) : bytes.toFixed(bytes >= 10 ? 1 : 2)) + " " + units[unit];
};

// A valid empty listing is different from a failed request or an interstitial.
ElScioneSource._extractPayloadItems = function(payload) {
    var data = payload;
    if (typeof data === "string") {
        try { data = JSON.parse(data); } catch (_) { return null; }
    }
    function visit(value, depth, isListing) {
        if (!value || typeof value !== "object" || depth > 5 || value.error) return null;
        if (Array.isArray(value)) {
            var items = value.filter(function(item) { return item && typeof item.href === "string" && item.href; });
            return items.length || (isListing && !value.length) ? items : null;
        }
        var direct = visit(value.items, depth + 1, true);
        if (direct) return direct;
        for (var key in value) {
            if (!Object.prototype.hasOwnProperty.call(value, key) || /^(items|options|types|theme|langs)$/.test(key)) continue;
            var nested = visit(value[key], depth + 1, false);
            if (nested) return nested;
        }
        return null;
    }
    return visit(data, 0, true);
};

// Accept only paths on this server. Never forward a saved session to a listing's external links.
ElScioneSource._normalizeHref = function(href, directory) {
    var value = String(href || "").trim().split(/[?#]/)[0];
    if (!value || value.indexOf("//") === 0) return "";
    if (/^[a-z][\w+.-]*:/i.test(value) && value.indexOf(this.BASE_URL + "/") !== 0) return "";
    if (value.indexOf(this.BASE_URL + "/") === 0) value = value.slice(this.BASE_URL.length);
    if (directory && ("/" + value).indexOf(directory) === 0) value = "/" + value;
    if (value.charAt(0) !== "/") value = (directory || "/") + value.replace(/^\.\//, "");
    if (/%2f|%5c/i.test(value) || /\\|\/\/|[\x00-\x1f]|(?:^|\/)\.{1,2}(?:\/|$)/.test(this._safeDecodeUri(value))) return "";
    return value;
};

ElScioneSource._immediateChildren = function(items, href) {
    var dir = this._safeDecodeUri(href);
    var children = [];
    var seen = {};
    for (var i = 0; i < items.length; i++) {
        var path = this._normalizeHref(items[i].href, href);
        var decoded = this._safeDecodeUri(path);
        if (decoded.indexOf(dir) !== 0 || seen[decoded]) continue;
        var rest = decoded.slice(dir.length).replace(/\/$/, "");
        if (!rest || rest.indexOf("/") >= 0) continue;
        seen[decoded] = true;
        children.push({ href: path, size: items[i].size });
    }
    return children;
};

ElScioneSource._directoryLinks = function(html, href) {
    if (typeof html !== "string" || !cinder.parseHTML) return null;
    var doc = cinder.parseHTML(html);
    var links = doc.querySelectorAll("#items a[href], #items [data-href], .item a[href], .item[data-href]");
    if (!links.length) links = doc.querySelectorAll("a[href], [data-href]");
    var items = [];
    var rootLinks = 0;
    for (var i = 0; i < links.length; i++) {
        var link = links[i];
        var path = link.attr("data-href") || link.attr("href");
        if (/^(?:\/|\.\/)?(?:Manga|Books|Officially(?:%20| )Translated(?:%20| )Light(?:%20| )Novels)\/$/.test(path)) rootLinks++;
        items.push({ href: path, size: link.attr("data-size") });
    }
    if (rootLinks >= 2) return null;
    var children = this._immediateChildren(items, href);
    // A site landing page or error page is not an empty directory.
    if (children.some(function(item) { return this._isFolder(item) || this._isSupportedFile(item); }, this)) return children;
    if (doc.querySelector("#items, .items, #content") && />\s*(?:0 items|Empty folder|This folder is empty)\s*</i.test(html)) return [];
    return null;
};

ElScioneSource._stop = function(message) {
    var error = new Error(message);
    error.stopSearch = true;
    return error;
};

ElScioneSource._budget = function(context) {
    return { signal: context && context.signal, remaining: this.MAX_DIRECTORY_FETCHES, deadline: Date.now() + 13500 };
};

ElScioneSource._timeout = function(budget, maxMs) {
    if (budget.signal && budget.signal.aborted) {
        var error = this._stop("ElScione search cancelled.");
        error.name = "AbortError";
        throw error;
    }
    var left = budget.deadline - Date.now();
    if (left <= 0) throw this._stop("ElScione took too long to return its directory. Please retry.");
    return Math.min(left, maxMs);
};

ElScioneSource._inspect = function(response) {
    var status = Number(response && response.status) || 0;
    var html = response && typeof response.data === "string" && /^\s*</.test(response.data) ? response.data : "";
    if (status === 429) throw this._stop("ElScione is rate limiting requests (HTTP 429). Try again later.");
    if (/<title[^>]*>\s*Attention Required[^<]*Cloudflare|id=["']cf-error-details|Sorry, you have been blocked/i.test(html)) {
        throw this._stop("ElScione has blocked access from this connection. Try again later.");
    }
    var headers = response && response.headers || {};
    if ((headers["cf-mitigated"] || headers["Cf-Mitigated"]) === "challenge" ||
        /id=["'](?:anubis[-_]|cf-challenge|challenge-form)|\/\.within\.website\/x\/cmd\/anubis\/|<title[^>]*>\s*(?:Just a moment|Making sure you)|window\._cf_chl_opt\s*=/i.test(html)) return "verify";
    // Android's fetchBrowser returns the rendered error document with status 200.
    if (status === 403 || /<(?:title|h1)\b[^>]*>\s*(?:403\s+Forbidden\b|Access Forbidden\s*-\s*403\b)/i.test(html)) return "denied";
    if (status === 404 || status === 405) return "missing";
    if (status < 200 || status >= 300) throw this._stop(status ? "ElScione listing failed (HTTP " + status + ")." : "Could not connect to ElScione. Please retry.");
    return "ok";
};

// h5ai mounts the sort buttons and the parent link before the listing arrives.
ElScioneSource._mirrorReady = '#items .item.folder:not(.folder-parent) a[href], #items .item.file a[href], #items [data-href], #items a[href$=".epub"], #items a[href$=".pdf"], #items a[href$=".cbz"], #items a[href$=".cbr"]';

ElScioneSource._loadDirectory = async function(href, budget) {
    var mirror = this.BASE_URL === this.MIRROR;
    var state;
    var url = this._absoluteUrl(href);
    // Passive Verify actions resume via a new search, not the awaiting call.
    var retry = this._browserRetry;
    var resume = cinder.fetchBrowser && retry && retry.href === href && retry.until > Date.now();
    if (resume) {
        this._browserRetry = null;
        if (retry.manual) budget.verified = true;
    }
    // The mirror serves a rendered directory. Its direct JSON endpoint can
    // return 403 even when this same folder opens normally in the browser.
    if (mirror && !cinder.fetchBrowser) throw this._stop("The ElScione mirror requires Cinder’s browser. Select the original server in settings.");
    if (!mirror && !budget.browser && !resume) {
        var response = await cinder.fetch(this.BASE_URL + "/", {
            method: "POST", headers: this._headers(url),
            body: { action: "get", items: { href: href, what: 1 } },
            signal: budget.signal, timeout: this._timeout(budget, 6000),
        });
        this._timeout(budget, 6000);
        state = this._inspect(response);
        if (state === "ok") {
            var items = this._extractPayloadItems(response.data);
            if (items !== null) {
                var children = this._immediateChildren(items, href);
                if (!items.length || children.length || items.some(function(item) { return item.href === href; })) return children;
            }
        }
    }

    // A saved browser session can still display a directory when the JSON request cannot.
    if (cinder.fetchBrowser) {
        var page = await cinder.fetchBrowser(url, {
            browserUserAgent: "mobile", signal: budget.signal, timeout: this._timeout(budget, mirror ? 6200 : 4200),
            headers: {
                "X-Cinder-Suppress-Interactive": "1",
                "X-Cinder-Wait-For-Selector": mirror ? this._mirrorReady : '#items a[href], .item a[href], [data-href], a[href$="/"]',
                "X-Cinder-Min-Wait-Ms": "150", "X-Cinder-Max-Wait-Ms": mirror ? "3000" : "1800",
            },
        });
        this._timeout(budget, 4200);
        if ((state !== "verify" && state !== "denied") || (page && page.status)) {
            var pageState = this._inspect(page);
            if (pageState === "ok") {
                var links = this._directoryLinks(page.data, href);
                if (links !== null) {
                    budget.browser = true;
                    return links;
                }
            }
            if (pageState === "missing") throw new Error("ElScione directory unavailable (HTTP 404 or 405).");
            // A plain server refusal has no puzzle for the user to complete.
            if (pageState === "denied" || pageState === "verify") state = pageState;
        }
    }
    if (mirror && state === "verify") throw this._stop("The mirror is requesting verification. Use Open Mirror in ElScione settings or select the original server.");
    if (mirror && !state) throw this._stop("The mirror did not return a readable folder. Check Open Mirror in ElScione settings.");
    if (state === "denied") throw this._stop("ElScione refused access (403 Forbidden). There is no verification to complete. Try the other server in ElScione settings.");
    if (state !== "verify") {
        if (resume) return this._loadDirectory(href, budget);
        throw new Error("ElScione did not return a readable directory listing.");
    }
    if (budget.results && budget.results.length) throw this._stop("ElScione requires verification for further results.");
    var auto = cinder.store && await cinder.store.get("auto_verify_website");
    this._timeout(budget, 6000);
    if (budget.verified || !cinder.verifyWebsite || auto === false || auto === "false") {
        throw this._stop("ElScione still requires verification. Open Verify Website in its settings, then retry.");
    }

    // Cinder converts this into a Verify action for passive searches. Preserve its error and signal.
    budget.verified = true;
    var started = Date.now();
    try {
        var verified = await cinder.verifyWebsite(url, {
            signal: budget.signal, browserUserAgent: "mobile",
            successSelector: '#items a[href], #items [data-href], .item a[href], a.item[href], .item[data-href], a[href$=".epub"], a[href$=".pdf"], a[href$=".cbz"], a[href$=".cbr"]',
            blockedSelector: "#anubis-main, #anubis_challenge, #challenge-form, #cf-challenge-running, #cf-error-details",
        });
    } catch (error) {
        if (error.code === "WEBSITE_VERIFICATION_REQUIRED") this._browserRetry = { href: href, until: Date.now() + 180000 };
        if (!error.stopSearch) error.stopSearch = true;
        throw error;
    } finally {
        budget.deadline += Date.now() - started;
    }
    this._timeout(budget, 6000);
    var verifiedState = this._inspect(verified);
    if (verifiedState === "denied") throw this._stop("ElScione refused access (403 Forbidden). Try again later.");
    if (verifiedState !== "ok") throw this._stop("ElScione still requires verification. Open Verify Website in its settings, then retry.");
    var listing = this._directoryLinks(verified.data, href);
    if (listing !== null) {
        budget.browser = !!cinder.fetchBrowser;
        return listing;
    }
    // Some directory themes expose the container before populating the entries.
    budget.browser = false;
    return this._loadDirectory(href, budget);
};

ElScioneSource._requestListing = async function(href, budget) {
    this._timeout(budget, 6000);
    var cached = this._listingCache[href];
    if (cached && Date.now() - cached.time < this.CACHE_TTL_MS) return cached.items;
    var children = await this._loadDirectory(href, budget);
    var keys = Object.keys(this._listingCache);
    if (keys.length >= this.MAX_DIRECTORY_FETCHES) delete this._listingCache[keys[0]];
    this._listingCache[href] = { time: Date.now(), items: children };
    return children;
};

ElScioneSource._resultFromFile = function(item, root, matchedFolder) {
    var href = this._normalizeHref(item.href);
    var format = this._extension(href);
    var fileName = this._basename(href);
    var title = this._stripExtension(fileName) || fileName;
    var parentHref = this._dirname(href);
    var folderName = matchedFolder ? this._basename(matchedFolder.href) : "";
    var displayTitle = title;
    if (folderName && this._normalizeText(title).indexOf(this._normalizeText(folderName)) < 0) {
        displayTitle = folderName + " - " + title;
    }

    return {
        id: "elscione-" + this._hash(href),
        title: displayTitle,
        author: undefined,
        url: this._absoluteUrl(href),
        source: "ElScione Server",
        format: format,
        size: this._formatSize(item.size),
        extra: {
            href: href,
            parentHref: parentHref,
            rootId: root && root.id,
            rootTitle: root && root.title,
            contentType: root && root.contentType,
            fileName: fileName,
        },
    };
};

ElScioneSource._addResult = function(results, seen, item, root, matchedFolder) {
    if (!this._isSupportedFile(item)) return;
    var href = this._normalizeHref(item.href);
    if (seen[href]) return;
    seen[href] = true;
    results.push(this._resultFromFile(item, root, matchedFolder));
};

ElScioneSource._collectFromFolder = async function(folder, root, results, seen, budget, depth) {
    if (!folder || !folder.href || results.length >= this.MAX_RESULTS || budget.remaining <= 0) return;
    budget.remaining--;
    var children = await this._requestListing(folder.href, budget);
    var subfolders = [];

    for (var i = 0; i < children.length && results.length < this.MAX_RESULTS; i++) {
        var child = children[i];
        if (this._isSupportedFile(child)) {
            this._addResult(results, seen, child, root, folder);
        } else if (this._isFolder(child)) {
            subfolders.push(child);
        }
    }

    if (depth >= this.MAX_FOLDER_DEPTH) return;
    subfolders.sort(function(a, b) {
        return String(a.href || "").localeCompare(String(b.href || ""));
    });
    for (var j = 0; j < subfolders.length && results.length < this.MAX_RESULTS && budget.remaining > 0; j++) {
        await this._collectFromFolder(subfolders[j], root, results, seen, budget, depth + 1);
    }
};

ElScioneSource._searchRoot = async function(root, tokens, results, seen, budget) {
    if (results.length >= this.MAX_RESULTS || budget.remaining <= 0) return;
    budget.remaining--;
    var children = await this._requestListing(root.href, budget);
    var folders = [];

    for (var i = 0; i < children.length; i++) {
        var item = children[i];
        var name = this._basename(item.href);
        var score = this._score(name, tokens);
        if (!score) continue;
        if (this._isSupportedFile(item)) {
            this._addResult(results, seen, item, root, null);
        } else if (this._isFolder(item)) {
            folders.push({ item: item, score: score });
        }
    }

    folders.sort(function(a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return String(a.item.href || "").localeCompare(String(b.item.href || ""));
    });

    var limit = Math.min(folders.length, this.MAX_FOLDER_CANDIDATES);
    for (var j = 0; j < limit && results.length < this.MAX_RESULTS && budget.remaining > 0; j++) {
        await this._collectFromFolder(folders[j].item, root, results, seen, budget, 0);
    }
};

ElScioneSource.search = async function(query, page, options, context) {
    // Global search starts at 0 and source browsing starts at 1. This source returns one batch.
    if (page > 1) return [];
    var tokens = this._tokens(String(query || "").trim());
    if (!tokens.length) return [];

    var server = await this._selectedServer();
    return server._search(tokens, context);
};

ElScioneSource._search = async function(tokens, context) {
    var results = [];
    var seen = {};
    var budget = this._budget(context);
    budget.results = results;
    var failure;
    for (var i = 0; i < this.ROOTS.length && results.length < this.MAX_RESULTS && budget.remaining > 0; i++) {
        var root = this.ROOTS[i];
        if (root.fallback && (results.length >= 8 || tokens.join(" ").length < 4)) continue;
        try {
            await this._searchRoot(root, tokens, results, seen, budget);
        } catch (error) {
            if (error.name === "AbortError" || error.code === "WEBSITE_VERIFICATION_REQUIRED") throw error;
            if (error.stopSearch) {
                if (!results.length) throw error;
                break;
            }
            failure = failure || error;
            if (cinder.warn) cinder.warn("[ElScione] " + root.id + ": " + error.message);
        }
    }
    if (!results.length && failure) {
        failure.stopSearch = true;
        throw failure;
    }
    return results.slice(0, this.MAX_RESULTS);
};

ElScioneSource.searchDownloads = async function(bookOrQuery, page, options, context) {
    // Directory names normally contain just the series title.
    var query = typeof bookOrQuery === "string" ? bookOrQuery : bookOrQuery && (bookOrQuery.title || bookOrQuery.author);
    return this.search(query, page, options, context);
};

ElScioneSource.testConnection = async function(context) {
    var server = await this._selectedServer();
    var items = await server._loadDirectory(server.ROOTS[0].href, server._budget(context));
    return items.length > 0;
};

ElScioneSource.resolve = async function(item, context) {
    if (!item) throw new Error("ElScione item is missing.");
    // Preserve the origin of a saved or queued result across setting changes.
    var url = String(item.url || "").trim();
    var server = url.indexOf(this.MIRROR + "/") === 0 ? ElScioneMirror :
        url.indexOf(this.ORIGINAL + "/") === 0 ? this : await this._selectedServer();
    var href = server._normalizeHref(item.extra && item.extra.href || url);
    if (url && server._safeDecodeUri(server._normalizeHref(url)) !== server._safeDecodeUri(href)) {
        throw new Error("ElScione result is not a supported reader file.");
    }
    return server._resolvePath(href, context);
};

ElScioneSource._resolvePath = async function(href, context) {
    var budget = this._budget(context);
    this._timeout(budget, 6000);
    var path = this._safeDecodeUri(href);
    var allowed = this.ROOTS.some(function(root) { return path.indexOf(decodeURIComponent(root.href)) === 0; });
    if (!allowed || !this._isSupportedFile({ href: href })) {
        throw new Error("ElScione result is not a supported reader file.");
    }
    var url = this._absoluteUrl(href);
    var parent = this._dirname(href);
    var headers = this._downloadHeaders(this._absoluteUrl(parent));
    if (this.BASE_URL === this.MIRROR) {
        // A queued download can outlive its search. Reopen only a stale
        // parent folder and make sure it still lists the exact chosen file.
        var items = await this._requestListing(parent, budget);
        this._timeout(budget, 6000);
        if (!items.some(function(item) { return this._safeDecodeUri(item.href) === path; }, this)) {
            throw this._stop("This file is no longer listed on the ElScione mirror.");
        }
        // Share the folder's WebView session without copying its cookies
        // into a search result or the download queue.
        delete headers["User-Agent"];
        return { url: url, fileName: this._basename(href), headers: headers,
            downloadRequest: { method: "GET", useBrowser: true } };
    }
    if (cinder.getBrowserSessionHeaders) {
        var session = await cinder.getBrowserSessionHeaders(url);
        this._timeout(budget, 6000);
        if (session && session.Cookie) headers.Cookie = session.Cookie;
    }
    return { url: url, fileName: this._basename(href), headers: headers };
};

__cinderExport = ElScioneSource;
