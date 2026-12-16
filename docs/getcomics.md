# GetComics

In Cinder, [add the public Cinder Reader Extensions catalog](../README.md#how-to-install), then find **GetComics** under **Comics**. If you installed the testing version, keep it installed, refresh both repositories and update GetComics in place. Version `0.2.0-cinder` keeps the extension ID, existing post IDs and **Prefer Pixeldrain** setting.

## Download one issue or a set

1. Search GetComics for a title such as `Action Comics 1938`. You can also paste a GetComics release URL. The search result represents the original post.
2. Open the result. Cinder calls the issue list **Chapters**. A single release has one entry. For a collection, wait for its available issues to load. Choose **Oldest** to start near issue #1.
3. Use the download icon for one issue. For a batch, tap **Select**, choose individual issues or **Select All**, then tap **Download Selected**.
4. Open the downloaded issue to read it. A **Read Online** link on GetComics may lead to another website. This extension does not stream page images.

**Select All** queues the listed issues separately. It can use several gigabytes. Check the list before starting a large batch. Missing or unsupported files can leave gaps in a run.

## CBR on older Cinder builds

Updated builds with CBR chapter support list RAR-based comic issues alongside CBZ and PDF. Cinder 1.2.4 supports CBR through its regular file importer. To use that importer, open **Extensions → GetComics → Settings**, enable **Direct Downloads** and save. Run a new search, including the issue number for a collection, for example `Action Comics 1938 #200`. Choose the matching file and tap **Download**. Standalone releases use their usual search titles. Turn the setting off and search again to return to the issue list.

Direct Downloads handles one release at a time. It does not unpack a multi-book RAR as one issue. Settings apply to the whole source. Downloads already in the queue retain their original file IDs.

## Sources and limits

- Single releases use a direct download or Pixeldrain. Enable **Prefer Pixeldrain** to try that mirror first. No debrid account is needed.
- Collections use numbered files from public MediaFire folders linked on the release page. For a single folder link the extension also checks its immediate subfolders. It skips duplicate scans of the same issue and keeps Annuals separate.
- On Cinder 1.2.4, **Select All** includes CBZ and PDF only. For individual CBR downloads use the setting above.
- Weekly packs stay hidden. The extension never imports a multi-book ZIP or RAR as an individual issue. For unavailable releases choose **Extensions → GetComics → Open Website**.
- Folder access and downloads depend on the site and file host. A removed file, rate limit or verification screen can prevent access.

## Testing

Run `node --test tests/getcomics.test.cjs` with a sibling Cinder checkout or set `CINDER_APP` to its location. The tests use Cinder’s HTML parser and simulated host responses.
