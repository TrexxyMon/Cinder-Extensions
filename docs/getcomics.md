# GetComics

In Cinder, [add the public Cinder Reader Extensions catalog](../README.md#how-to-install), then find **GetComics** under **Comics** and install it.

Search for a comic or browse **Latest Comics**, **DC Comics**, **Marvel Comics**, and **Other Comics**. Choose a release and download it to read in Cinder. Each result is a single release, such as an individual issue, a trade paperback or an omnibus.

## Updating from the testing catalog

Keep GetComics installed. Add the public catalog if needed, refresh both repositories, then open **Updates** and update GetComics to `0.1.1-cinder` or later. The extension ID, comic IDs and **Prefer Pixeldrain** setting are unchanged.

## Downloads

The extension checks the selected post again when you start a download. It tries the direct file first, then Pixeldrain if the first link cannot be resolved. Cinder handles the actual transfer and import. You don't need a debrid account.

If the transfer starts but fails, enable **Prefer Pixeldrain** in the extension settings and try the release again. This only changes the order when both hosts are available. Pixeldrain's limits still apply.

## Limits

- Supported file types are CBZ, CBR and PDF. Availability depends on the host returning a usable file name and response.
- Weekly packs, issue ranges and split releases are excluded or flagged. A ZIP or RAR may contain several separate books, and Cinder's single-download importer could import only the first one.
- A listing may have only unsupported hosts. The extension skips ads, comments, online reader buttons and torrent links.
- Search and browsing use the site's public listings. A site challenge or file host restriction can still prevent access.

## Testing

Run `node --test tests/getcomics.test.cjs` with a sibling Cinder checkout or set `CINDER_APP` to its location. The offline tests use Cinder's HTML parser and simulated responses. They cover listing markup, pagination, file selection, cancellation and unsupported posts.
