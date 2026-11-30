# mailreads (reader)

The reading app for my newsletter long reads, published with GitHub Pages so it
works on any device. On iPhone: open it in Safari → Share → **Add to Home Screen**.

**This repository holds no newsletter content.** The issues and my reading state
live in the private repo `mailreads-data`, where a scheduled GitHub Actions job
fetches new issues from Gmail every 3 hours. Each device connects once with a
fine-grained GitHub token scoped to that one repo (Contents: read and write;
optionally Actions: read and write, to fetch on demand and add newsletters from the
app). The token is stored only in that browser and only sent to api.github.com.

- **[index.html](index.html)**: layout and styles
- **[app.js](app.js)**: everything else (GitHub access, device sync, reader, search)
- **[sw.js](sw.js)**: caches the app itself for offline use; issues are cached by the page

Reading state (`user-state.json` in `mailreads-data`) syncs per issue, newest change
wins, so two devices editing at once never overwrite each other. Issues you have
opened stay readable offline.

Security: a strict Content Security Policy (no inline scripts, network access only
to api.github.com), and every issue is cleaned twice: by the fetcher before it is
saved, and again by an allowlist sanitiser before it is shown.

## Run locally

```bash
python3 -m http.server 8000
```
