---
'@happyvertical/smrt-desktop': patch
'@happyvertical/smrt-app-runtime': patch
---

Fix the Windows launch smoke (smrt#6114): forward `PSModuleAnalysisCachePath` to the smoke's child environment so the sidecar's PowerShell ACL check no longer rebuilds the module analysis cache on every cmdlet (22 to 41 s measured on a Windows runner), and bound the inspector at 60 s instead of 10 s for first starts without a cache. Timeouts still refuse local storage.
