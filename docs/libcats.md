# Libcats / BookSee

Libcats and BookSee share edition IDs. This extension presents a single Books source for Cinder 1.2.5 or later. It supports Search, Search Downloads and Top Books. Downloads use the site's own links. No login, API key, tracker or debrid account is needed.

## Finding an edition

- Automatic mode uses Libcats for listings, with BookSee as a backup for connection failures. It also sends the search terms to the mobile BookSee catalog to get format labels. A label is attached only to the matching edition ID.
- Choose **Libcats only** or **BookSee only** in the extension settings to keep search requests on one service. Libcats alone does not supply format labels in results.
- Use **Exact matches only** for the site's exact-match search. **EPUB** and **PDF** filters show only editions labeled by the mobile catalog. Leave **All** selected to include editions whose format is unknown.
- Search and Top Books display 20 results at a time. The site caps its listings. Narrow the query if the edition you want is missing. Open the book to see its original format and any availability notice.

## Downloading

Cinder checks the selected edition again when you tap Download. The site usually takes ten seconds to prepare a link. The extension waits for the form, submits the site's ticket and checks the file response before handing the temporary URL to Cinder. Cancelling during the countdown stops submission. If the URL has expired, start a new download to obtain a fresh link.

Use editions you have permission to download. The extension accepts original EPUB, PDF, CBZ and CBR files. It ignores conversion buttons, ads, external readers and links for other books. Listings with only a preview, a withdrawn file, or an unsupported original such as FB2, MOBI or DJVU cannot be downloaded. Try a different edition. If a site denies access or rate-limits a request, follow its instructions or try again later.

## Local testing

Run `node --test tests/libcats.test.cjs` in the extensions repository. Set `CINDER_APP` to a Cinder checkout with installed dependencies if it is outside the usual sibling or worktree layout. The tests use the app's HTML parser, synthetic pages and a simulated clock. No account, network connection or real download ticket is required.

The main catalog pins `libcats.js` to a specific commit. Keep live download tickets and signed URLs out of the manifest.
