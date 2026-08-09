# Vendored code

This is the **only** third-party code in this project, and it is here under conditions
rather than by default. Constraint 1 in `CLAUDE.md` — Python standard library only, no
pip, no npm, no build step — still governs everything else, and it is what makes
`git clone && python3 server.py --demo` the whole install. A vendored file is the same
promise kept a different way: nothing to install, nothing to fetch, nothing that can
go missing between the clone and the first run.

Adding a second file here is a design decision that needs a human, exactly like a new
write endpoint is. Read the argument in `CLAUDE.md` ("The one carve-out: vendored static
assets") before you do.

---

## mermaid

| | |
|---|---|
| Version | **11.16.1** |
| File | `mermaid-11.16.1.min.js` |
| Size | **3,566,058 bytes** (3.4 MiB) — see "the size cost" below |
| SHA-256 | `18327bef70d96fb505fe7287d9f6a7362ebf07ff6576ddfaffb1a06f3e1a2954` |
| Source | `https://registry.npmjs.org/mermaid/-/mermaid-11.16.1.tgz` → `package/dist/mermaid.min.js` |
| Tarball SHA-512 | `sha512-TQsq6u22fAn3rek5VOubrhKPo1g5hwC3FXUN9hiyupTckcYiGuuKGkNQrKYwGJkXUxZdojwRG46gsSCFZMDp4g==` |
| Licence | MIT — `mermaid-11.16.1.LICENSE.txt`, copied out of the same tarball |
| Upstream | https://github.com/mermaid-js/mermaid |
| Vendored | 2026-08-08 (gc-8v0) |

### Verify it

The chain is: npm's published integrity hash covers the tarball, and the tarball
contains the byte-identical file committed here. Both ends are checkable offline
against the numbers above, and the first end is checkable against npm by anyone:

```sh
shasum -a 256 static/vendor/mermaid-11.16.1.min.js
# 18327bef70d96fb505fe7287d9f6a7362ebf07ff6576ddfaffb1a06f3e1a2954

# and the whole chain, from npm, in stdlib Python:
python3 - <<'EOF'
import base64, hashlib, io, json, tarfile, urllib.request
meta = json.load(urllib.request.urlopen("https://registry.npmjs.org/mermaid/11.16.1"))
raw = urllib.request.urlopen(meta["dist"]["tarball"]).read()
got = "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode()
assert got == meta["dist"]["integrity"], "tarball does not match npm's integrity hash"
js = tarfile.open(fileobj=io.BytesIO(raw)).extractfile("package/dist/mermaid.min.js").read()
print(hashlib.sha256(js).hexdigest(), len(js))
EOF
```

`mermaid.min.js` is the **single-file IIFE** build — the one a plain `<script src>`
loads. It is not the ESM build, which is split across dozens of chunk files that are
fetched on demand: that shape cannot be vendored as one pinned file and would put a
network fetch on a diagram render. This file has **no dynamic `import()`, no
`fetch()`, no `XMLHttpRequest` and no `importScripts`** — every occurrence of the
string `fetch(` in it belongs to the bundled KaTeX parser's own token-reading method.
It asks the network for nothing, which is why the console still draws diagrams with
the network off. Check that claim the same way it was made:

```sh
grep -c 'import(\|XMLHttpRequest\|importScripts' static/vendor/mermaid-11.16.1.min.js   # 0
```

### The size cost

3.4 MiB uncompressed on disk, ~900 KiB in the git pack (git zlib-compresses blobs, so
the clone pays about a quarter of what `ls` reports). **No page load pays any of it.**
The file is fetched by `mermaidReady()` in `app.js` the first time a plan actually
contains a ```` ```mermaid ```` block, once per session, over the loopback — so the
console's own page weight is unchanged, and an operator who never opens a plan with a
diagram in it never downloads mermaid at all.

It is served from `/static/vendor/…` like every other asset. **No CDN**: this is a
localhost tool, a CDN is a privacy leak and an outage waiting to happen, and "works
with the network off" is an acceptance criterion rather than a nice-to-have.

### Upgrading it

1. Re-run the verification script above with the new version.
2. Commit the new file under its **own versioned name** and delete the old one, so the
   pin is visible in the diff and in the URL rather than buried in a 3 MiB blob.
3. Update `MMD_SRC` in `static/app.js` — the one place the filename appears.
4. Update this table.
5. Re-check the renderer against `ma-12` in `--demo`: the five diagram kinds, the
   deliberately malformed one, and both themes. That fixture is the test suite.
