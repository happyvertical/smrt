---
'@happyvertical/smrt-desktop': patch
'@happyvertical/smrt-images': patch
---

`smrt desktop bundle` accepts a lazy import of a removed package when the importing first-party (`@happyvertical/*`) package declares it in `package.json` under `smrtDesktop.lazyImports`, so consumers no longer list `sharp` and `@happyvertical/images` in `acknowledgedDynamicImports`. `@happyvertical/smrt-images` declares `sharp`, `@happyvertical/images` and `@happyvertical/ai`. Undeclared and third-party-declared lazy imports, and all load-time imports, still fail with exit 5 (smrt#6325).
