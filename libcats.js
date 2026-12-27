// One catalog, two desktop hosts. Only the mobile listings include original formats.
// The site issues a short-lived URL after a normal timed form submission.
const LC = "https://libcats.org";
const BS = "https://booksee.org";
const MOBILE = "https://m.booksee.org";
const NAME = "Libcats / BookSee";
const PAGE = 20;
const READABLE = /^(epub|pdf|cbz|cbr)$/;
const cache = new Map();
const text = node => node ? node.text().replace(/\s+/g, " ").trim() : "";
const attr = (node, key) => node && node.attr(key) || "";
const unique = nodes => Array.from(new Set(nodes.map(text).filter(Boolean)));
const pageNumber = page => Number.isInteger(page) && page >= 0 ? page : 0;

function cancelled(signal) {
    if (signal && signal.aborted) {
        const e = new Error("Book lookup cancelled.");
        e.name = "AbortError";
        throw e;
    }
}

async function preference() {
    const value = cinder.store && await cinder.store.get("site");
    return value === "libcats" || value === "booksee" ? value : "auto";
}

function unavailable() {
    const error = new Error("The book catalog is temporarily unreachable.");
    error.unavailable = true;
    return error;
}

async function request(url, signal, options) {
    cancelled(signal);
    let result;
    try {
        result = await cinder.fetch(url, Object.assign({ timeout: 6500, signal }, options));
    } catch (_) {
        cancelled(signal);
        throw unavailable();
    }
    cancelled(signal);
    if (!result || !result.status || result.status >= 500) throw unavailable();
    if (result.status === 429) throw new Error("The catalog is limiting requests. Wait a few minutes and try again.");
    if (result.status === 401 || result.status === 403) throw new Error("The catalog denied access to this request.");
    if (result.status === 404 || result.status === 410) throw new Error("This edition or link is no longer available.");
    if (result.status !== 200) throw new Error("Unexpected catalog response (" + result.status + ").");
    // Never submit a download form returned by a redirect to a different server.
    if (result.url && result.url.split("/").slice(0,3).join("/") !== url.split("/").slice(0,3).join("/")) {
        throw new Error("The catalog redirected to an unexpected host.");
    }
    return result;
}

async function html(url, signal, options) {
    const response = await request(url, signal, options);
    if (typeof response.data !== "string" || !response.data.trim() || response.data.length > 1600000) {
        throw new Error("The site did not return a catalog page.");
    }
    return cinder.parseHTML(response.data);
}

async function onSite(site, signal, preferred, read) {
    const first = site === "booksee" || (site === "auto" && preferred === BS) ? BS : LC;
    try { return await read(first); }
    catch (e) {
        cancelled(signal);
        // Do not retry restrictions, unavailable editions, or a submitted download.
        if (site !== "auto" || !e.unavailable) throw e;
        return read(first === LC ? BS : LC);
    }
}

function coverUrl(src) {
    // Top sometimes prepends its own image host to a complete mirror URL.
    const fixed = src.replace(/^\/\/i\.libcats\.org(?=https:\/\/i\.booksee\.org\/covers\/)/i, "");
    const m = /^(?:https?:)?\/\/(i\.(?:libcats|booksee)\.org)(\/covers\/[\w.-]+\/[\w.-]+\.(?:gif|jpe?g|png|webp))$/i.exec(fixed);
    return m ? "https://" + m[1] + m[2] : undefined;
}

function sizeLabel(value) {
    const m = /(\d+(?:[.,]\d+)?)\s*([KMG])B\b/i.exec(value);
    return m && m[1].replace(",", ".") + " " + m[2].toUpperCase() + "B" || undefined;
}

function rows(doc, host) {
    const results = [];
    const mobile = host === MOBILE;
    const cards = doc.querySelectorAll(".resItemBox");
    for (const card of cards) {
        const link = card.querySelector('a[href*="book/"]');
        const match = /^(?:(?:https?:)?\/\/(?:m\.)?(?:libcats|booksee)\.org\/|\/?)book\/([1-9]\d{0,10})\/?$/.exec(attr(link, "href"));
        const title = text(card.querySelector("h3"));
        if (!match || !title) continue;
        const id = match[1];
        const author = unique(card.querySelectorAll(mobile ? "p strong" : '[itemprop="author"], a[href^="g/"][title*="автора"]')).join(", ");
        const genres = unique(card.querySelectorAll(mobile ? "p i" : ".font1 a"));
        const label = text(card.querySelector(mobile ? ".ui-li-count" : ".actionsHolder"));
        const format = /^([a-z0-9.]+)\s*,/i.exec(label);
        results.push({
            id, title, author: author || undefined, genres: genres.length ? genres : undefined,
            cover: coverUrl(attr(card.querySelector("img"), "src")),
            size: sizeLabel(label), format: format ? format[1].toLowerCase() : undefined,
            url: (mobile ? BS : host) + "/book/" + id, source: NAME
        });
    }
    if (!results.length && !/ничего не найдено|no (?:books|results) found/i.test(text(doc.querySelector(".notFound")))) {
        throw new Error("The catalog did not return a recognizable book list.");
    }
    return results;
}

function combine(desktop, mobile) {
    // The two result orders differ. Never attach a format by rank, title, or author.
    const byId = new Map();
    for (const item of desktop) if (!byId.has(item.id)) byId.set(item.id, item);
    for (const item of mobile) {
        const main = byId.get(item.id);
        if (!main) byId.set(item.id, item);
        else if (item.format) main.format = item.format;
    }
    const known = [], other = [];
    for (const item of byId.values()) {
        if (!item.format) other.push(item);
        else if (READABLE.test(item.format)) known.push(item);
    }
    return known.concat(other);
}

async function list(path, page, signal, format) {
    cancelled(signal);
    const site = await preference();
    const key = site + path;
    let saved = cache.get(key);
    if (!saved || saved.until <= Date.now()) {
        const primary = onSite(site, signal, LC, async host => rows(await html(host + path, signal), host));
        // A listed format saves one detail request per result. Mobile is optional.
        const extras = site === "libcats" || path === "/top" ? [] :
            html(MOBILE + path, signal, { timeout: 4500 }).then(doc => rows(doc, MOBILE)).catch(() => []);
        const [desktop, mobile] = await Promise.all([primary, extras]);
        cancelled(signal);
        saved = { books: combine(desktop, mobile), until: Date.now() + 180000 };
        cache.delete(key);
        cache.set(key, saved);
        if (cache.size > 6) cache.delete(cache.keys().next().value);
    }
    cancelled(signal);
    const books = format ? saved.books.filter(b => b.format === format) : saved.books;
    const start = pageNumber(page) * PAGE;
    return books.slice(start, start + PAGE).map(item => Object.assign({}, item));
}

function bookId(value) {
    const id = String(value || "");
    if (!/^[1-9]\d{0,10}$/.test(id)) throw new Error("Invalid book ID. Search for the edition again.");
    return id;
}

async function details(id, preferred, signal) {
    const site = await preference();
    return onSite(site, signal, preferred, async host => {
        const page = host + "/book/" + id;
        const doc = await html(page, signal);
        const card = doc.querySelector(".details_bl");
        const title = text(card && card.querySelector("h1"));
        if (!title) throw new Error("The selected book page is unavailable.");
        const actions = card.querySelector(".book-card-actions");
        const label = text(actions);
        const type = /\(\s*([a-z0-9.]+)\s*,/i.exec(label);
        const format = type && type[1].toLowerCase();
        const size = sizeLabel(label);
        const link = actions && actions.querySelector('a[href*="/dl/"]');
        const href = attr(link, "href").replace(/^\/\//, "https://");
        const path = href.startsWith(host + "/") ? href.slice(host.length) : href;
        const match = /^\/dl\/([1-9]\d{0,10})\/[a-zA-Z0-9_-]{4,96}$/.exec(path);
        const restricted = /отрывок|фрагмент|ознакомительн|sample only|excerpt/i.test(label);
        const download = match && match[1] === id && !restricted ? host + path : undefined;
        const info = [format && format.toUpperCase(), size].filter(Boolean).join(" · ");
        const notice = !download ? "No full download is offered for this edition." :
            !READABLE.test(format) ? "Choose another edition in EPUB, PDF, CBZ or CBR." : "";
        const description = [text(card.querySelector('[itemprop="description"]')), info, notice].filter(Boolean).join("\n\n");
        return { host, page, format, download, metadata: {
            id, title, description: description || undefined,
            author: unique(card.querySelectorAll('[itemprop="author"]')).join(", ") || undefined,
            cover: coverUrl(attr(card.querySelector('[itemprop="image"]'), "href") || attr(card.querySelector("#book_details_lc img"), "src"))
        }};
    });
}

function wait(ms, signal) {
    cancelled(signal);
    return new Promise((resolve, reject) => {
        function abort() {
            const e = new Error("Book download cancelled.");
            e.name = "AbortError";
            reject(e);
        }
        if (signal && signal.addEventListener) signal.addEventListener("abort", abort, { once: true });
        setTimeout(() => {
            if (signal && signal.removeEventListener) signal.removeEventListener("abort", abort);
            resolve();
        }, ms);
    });
}

function signedFile(doc, book) {
    const anchor = doc.querySelector("main a.button[href]");
    if (!anchor) return null;
    const back = doc.querySelector('main a[href^="/book/"]');
    if (back && attr(back, "href") !== "/book/" + book.metadata.id) {
        throw new Error("The download does not match the selected edition.");
    }
    const url = attr(anchor, "href");
    const prefix = book.host.replace("https://", "https://dl.");
    const clean = url.split("?")[0];
    if (!url.startsWith(prefix + "/") || /[\s\\#\x00-\x1f]/.test(url) || !clean.includes("/_as/") ||
        !clean.toLowerCase().endsWith("." + book.format) || /\/\.{1,2}\//.test(clean) ||
        !/[?&]sig=[\w-]+(?:&|$)/.test(url) || !/[?&]expires=\d+(?:&|$)/.test(url)) {
        throw new Error("The site did not return a valid link for the selected format.");
    }
    // Keep the original encoding and signature intact.
    return url;
}

async function fileLink(book, signal) {
    let doc = await html(book.download, signal, { headers: { Referer: book.page } });
    for (let attempt = 0; attempt <= 2; attempt++) {
        const file = signedFile(doc, book);
        if (file) return file;
        const form = doc.querySelector("form#download-wait");
        const action = attr(form, "action");
        const ticket = attr(form && form.querySelector('input[type="hidden"][name="download_ticket"]'), "value");
        const remaining = attr(form, "data-remaining");
        if (!form || attempt === 2 || attr(form, "method").toLowerCase() !== "post" ||
            (action && action !== book.download && action !== book.download.slice(book.host.length)) ||
            !/^[0-9]{1,5}$/.test(remaining) || Number(remaining) > 25000 || !ticket || ticket.length > 2048) {
            throw new Error("The site could not prepare a download. Please try again later.");
        }
        await wait(Number(remaining) + 350, signal);
        cancelled(signal);
        doc = await html(book.download, signal, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: book.download, Origin: book.host },
            body: "download_ticket=" + encodeURIComponent(ticket)
        });
    }
}

function filename(book) {
    const title = book.metadata.title.replace(/[\x00-\x1f\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
    return (Array.from(title).slice(0, 59).join("").replace(/[ .]+$/, "") || "Book") +
        " - " + book.metadata.id + "." + book.format;
}

__cinderExport = {
    id: "libcats",
    name: NAME,
    version: "0.1.1-cinder",
    language: "Multilingual",
    icon: "LC",
    description: "Search Libcats and BookSee, browse top books and download supported original editions after the site's countdown.",
    contentType: "books",
    contentTypes: ["ebook"],
    debridSupport: "none",
    excludeFromDefaultMetadataProviders: true,
    browser: { startUrl: LC + "/" },
    capabilities: { search: true, searchDownloads: true, discover: true, resolve: true, resolveOnDownload: true, download: false, manga: false },
    getSettings() {
        return [{ id: "site", type: "select", label: "Catalog", defaultValue: "auto", options: [
            { value: "auto", label: "Automatic" }, { value: "libcats", label: "Libcats only" },
            { value: "booksee", label: "BookSee only" }
        ], subtitle: "Automatic combines Libcats listings with BookSee format labels. Libcats alone checks formats when opening a book." }];
    },
    async getSearchOptions() {
        const fields = [{ id: "exact", type: "toggle", label: "Exact matches only", defaultValue: false }];
        if (await preference() !== "libcats") fields.push({
            id: "format", type: "select", label: "Format", defaultValue: "all",
            subtitle: "Format filters include only editions labeled by BookSee.",
            options: [{ value: "all", label: "All, including unlabeled" }, { value: "epub", label: "EPUB" }, { value: "pdf", label: "PDF" }]
        });
        return { definitions: fields, values: { exact: "false", format: "all" }, sortingOptions: [] };
    },
    async testConnection(context) {
        const signal = context && context.signal;
        return onSite(await preference(), signal, LC, async host => {
            const doc = await html(host + "/", signal);
            return !!doc.querySelector('form#searchForm input[name="q"]');
        });
    },
    async search(query, page, selection, context) {
        const q = String(query || "").trim();
        if (!q) return [];
        if (Array.from(q).length > 200) throw new Error("Use a search of up to 200 characters.");
        const values = selection && selection.values || {};
        const exact = /^(true|1)$/.test(String(values.exact));
        const format = /^(epub|pdf)$/.test(values.format) ? values.format : "";
        const path = "/s/?q=" + encodeURIComponent(q) + (exact ? "&e=1" : "") + "&t=0";
        return list(path, page, context && context.signal, format);
    },
    async getDiscoverSections() {
        return [{ id: "top", type: "popular", title: "Top Books" }];
    },
    async getDiscoverItems(section, page) {
        return section === "top" ? list("/top", page) : [];
    },
    async getBookDetails(id) {
        return (await details(bookId(id), LC)).metadata;
    },
    async resolve(item, context) {
        const signal = context && context.signal;
        const id = bookId(item && item.id);
        const book = await details(id, item.url === BS + "/book/" + id ? BS : LC, signal);
        if (!book.download) throw new Error("The site does not offer a full download for this edition.");
        if (!READABLE.test(book.format)) {
            const label = book.format ? book.format.toUpperCase() : "Unknown";
            throw new Error(label + " format is unsupported. Choose an EPUB, PDF, CBZ or CBR edition.");
        }
        if (item.format && String(item.format).toLowerCase() !== book.format) {
            throw new Error("The edition format has changed. Search again.");
        }
        const url = await fileLink(book, signal);
        const headers = { Referer: book.download };
        const probe = await request(url, signal, { method: "HEAD", headers });
        const fields = {};
        for (const key of Object.keys(probe.headers || {})) fields[key.toLowerCase()] = probe.headers[key];
        const size = Number(fields["content-length"]);
        const mime = String(fields["content-type"] || "").split(";")[0].trim().toLowerCase();
        if (!/^(application\/(?:octet-stream|pdf|epub\+zip|zip|x-zip-compressed|x-rar-compressed|vnd\.rar|vnd\.comicbook\+(?:zip|rar))|binary\/octet-stream)$/.test(mime) || size === 0) {
            throw new Error("The site did not return a readable book file.");
        }
        return { url, headers, fileName: filename(book), fileSize: Number.isSafeInteger(size) && size > 0 ? size : undefined };
    }
};
