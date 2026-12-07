---
'@happyvertical/smrt-app-shell': patch
---

Fix the Approvals page returning 500 after an applied import: `describeApproval` now describes `apply-batch` approvals and falls back to an empty description for unknown action kinds (#6059).
