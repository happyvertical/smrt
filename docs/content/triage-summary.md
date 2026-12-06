---
title: Triage summary
description: How incoming issues are categorised and escalated.
---

# Triage summary

Public summary of the full [triage SOP](https://github.com/happyvertical/smrt/blob/main/.github/TRIAGE_SOP.md).
The response times in the SOP are internal maintainer targets. They are not a
public service level, and nothing here promises a reply time.

## Categories

| Label | Use for |
| --- | --- |
| `bug` | Behaviour that differs from the documentation |
| `enhancement` | A request for new behaviour |
| `documentation` | Missing or wrong docs |
| `question` | Usage questions; Discussions are preferred |
| `security` | Never filed publicly; use private vulnerability reporting |

Priority runs P0 (data loss, security, broken release) to P3 (backlog).

## Saved replies

- **Needs info**: please share the package versions, Node version, the
  command you ran and the full output.
- **Usage question**: this looks like a question; please continue in
  Discussions so others can find the answer.
- **Security**: please do not post details here; use the private reporting
  link in SECURITY.md.
- **Duplicate**: closing as a duplicate of #N; please add to that thread.

## Escalation

P0 and any security report go to the maintainer directly through private
reporting. Everything else waits for the weekly triage pass. Support is
community best effort.
