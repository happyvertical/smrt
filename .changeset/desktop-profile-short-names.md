---
'@happyvertical/smrt-desktop': patch
---

`selectDesktopProfile` no longer refuses a data directory under an 8.3 short-name path (for example `C:\Users\RUNNER~1\...`, which hosted Windows runners use for TEMP), and its refusals now carry a stable, path-free reason code such as `(parent-not-canonical)`.
