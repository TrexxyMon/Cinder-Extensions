# I Am Going To Read

In Cinder 1.2.4 or later, [add the public Cinder Reader Extensions catalog](../README.md#how-to-install) under **Settings → Extensions**. Search for **I Am Going To Read** and install **Ebooks**, **Audiobooks**, or both. Neither requires a debrid account.

### Updating from the testing catalog

Keep your existing installations. Refresh both repositories, open **Updates**, and update each installed source to `0.1.1-cinder` or later. The extension IDs, ebook file IDs and audiobook release IDs are unchanged. If the update is missing, check that both repositories have refreshed and that you have the public catalog added.

### Finding a book

Both sources search the [existing shelf](https://iamgoingtoread.web.app/#shelfSection) by title, author or series. You can also browse **Most popular**, **Just added** and **Most downloaded**. The website's **Get This** button can request additions to the shared server. The extensions only show available titles and never submit requests. After a book appears on the website, allow a few minutes for the in-memory catalog to refresh.

## Ebooks

Select an EPUB or PDF edition to download it. An ebook collection can appear as many results, one per supported file. Collection entries use individual filenames and omit the collection's cover and author to avoid assigning incorrect metadata. Search includes collection entries even when the popular and most downloaded lists omit them. PDFs packaged with audio are excluded because many are supplementary material.

## Audiobooks

Use **Listen** on an audio-capable build or download the book. The extension gets temporary links from the website's player when playback or download starts. If a link expires, reopen the book to request a fresh one. Cinder inspects each track, so books with many files can take longer to prepare.

The source accepts MP3, M4A, M4B, FLAC and WAV. For multipart books, the site's player supplies the track order. The extension checks that the list matches the shelf count and includes the selected release's primary file. Missing, repeated and unsupported tracks stop resolution.

## Validation

The two scripts were loaded through Cinder's JavaScript sandbox in Node with a network adapter. Live checks covered browsing, search, edition resolution and HTTP byte ranges for an EPUB, a PDF, one M4B and the first and last MP3 files of 10-track and 24-track books. Cinder's audio validator accepted all three track lists. Full transfers and installed Android and iOS playback still need testing.

## Maintenance

Edit `scripts/build-iamgoingtoread.cjs` and run `node scripts/build-iamgoingtoread.cjs` to regenerate both standalone bundles. Keep the catalog script URLs pinned to the commit containing those files. Run `node --test tests/iamgoingtoread.test.cjs` for the offline checks. If the website changes its API or file host, verify the current public shelf and player URLs before updating the host checks.
