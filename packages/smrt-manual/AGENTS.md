# @happyvertical/smrt-manual

Reads product-authored Markdown for Help and assistant retrieval. Host apps own the
content, URLs, localization, and authorization. See [README.md](README.md).

Keep the root export usable in Node and browsers without loading Svelte or a
model client. The optional Svelte entry displays the same parsed chapter used by
the search index. No storage or credential handling belongs in this package.

Run `pnpm --filter @happyvertical/smrt-manual test`, `typecheck`, and
`build` from the workspace root before review.
