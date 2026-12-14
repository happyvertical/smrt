# Product manuals for smrt

Install `pnpm add @happyvertical/smrt-manual`. Pass the Markdown chapters
shipped with your product. In Vite, `import.meta.glob` with
`{ eager: true, query: '?raw', import: 'default' }` can load the bundle at build
time. Supply stable chapter IDs and return an application-relative URL for
each one.

```ts
import {
  createManualSearchTool,
  createProductManual,
  manualSearchInstruction,
} from '@happyvertical/smrt-manual';

const manual = createProductManual({
  chapters: [{
    id: 'invoices',
    title: 'Invoices',
    markdown: '# Invoices\n\n## Send an invoice\n\nOpen Invoices and select Send.',
  }],
  chapterUrl: (id) => `/help/${id}`,
});

// Supply a check bound to the current request and principal.
const tool = createManualSearchTool(manual, canReadManual);
const instruction = manualSearchInstruction({ productName: 'Example App' });
```

Register the tool and instruction only when the host authorizes the current
run to use Help. The tool calls the host's check again on each execution
before any retrieval. The host also gates Help routes before reading chapter
data. Use `manual.chapters` for links and `manual.getChapter(id)` for a chapter.
Each section's `id` belongs on its rendered heading or containing element so
the corresponding search citation can open that passage.

Svelte 5 apps can pass `{chapters, currentChapterId, label}` to
`ManualNavigation` and `{chapter}` to `ManualChapter` from
`@happyvertical/smrt-manual/svelte`. `ManualChapter` renders the chapter title
as the page's `h1`. The supplied chapter objects contain the package's
escaped, link-validated HTML. Pass chapter objects from `getChapter`.

When `label` is omitted, `ManualNavigation` uses the active SMRT i18n snapshot
and falls back to the English accessible name. Include `messageCatalog` from
`@happyvertical/smrt-manual/i18n/catalog` in your app's inventory to ship the
English and Spanish defaults. Pass a `label` to supply your own accessible name.

The chapter's leading Markdown `#` title is represented by the supplied
title. Top-level Markdown headings create sections and deterministic anchors.
Duplicate headings get numeric suffixes. Heading changes can change anchors.
A chapter introduction, if present, uses `#intro`. Internal links and standard
HTTP(S), mail, and telephone links are supported. Raw HTML in Markdown is
escaped. Publish only product-authored content suitable for every user that
the host authorizes to read this manual.

Keyword retrieval uses BM25 with emphasis on the section heading and its
ancestors. Heading-only sections keep their Help anchors. Long sections are
split into search passages that preferably end at paragraph, line, or word
boundaries. Each result links to the section's Help anchor. When its title
and headings cover all the query's keywords, the result shows the opening
passage. When a passage contains a query keyword beyond those headings, the
result shows the best matching passage containing such a keyword. Other
queries use the best-ranked passage when that section has a semantic match.
Otherwise, the result shows the opening passage, including while the vector
index warms up.

To opt into semantic retrieval, pass an `embed(texts)` callback returning one
numeric vector per text, in order, using the same model and dimension for
passages and queries. Set `minimumSimilarity` between 0 and 1 to adjust the
cosine similarity floor for the configured model. It defaults to 0.5. Use
representative how-to questions and unrelated questions to check that the
floor includes useful passages and filters weak matches.

The first search returns keyword results while the optional in-memory index
catches up in batches of at most 16 passages. Embedding input for each passage
includes its heading context and is capped at 3,000 characters. The package
fuses semantic and keyword rankings once every passage has a valid vector.
It uses keyword results while indexing, during provider failures and when a
query embedding exceeds its response budget. Configure the embedding provider
with your app's privacy requirements in mind. The manual owns no credentials
or persisted state.

Use `manual.searchLexicalEvidence(query, limit)` for a grounded answer flow.
It selects up to five distinct Help sections using the same lexical ranker
and requires two thirds of the query's distinct normalized terms to match a
single passage or its headings. An empty result lets the host skip generation.
This method is deterministic even when the manual is configured with embeddings.
