---
title: AI processing disclosure
description: What SMRT sends to AI providers, when, and how to turn it off.
---

# AI processing disclosure

This page describes the library. Applications built on it must publish their
own disclosure, because the application decides what data reaches a provider.

## What SMRT does

- SMRT itself has no hosted service and does not send your data anywhere.
- AI features (`do()`, `is()`, `describe()`, chat, and tool use) run only when
  your application calls them, through the provider you configure
  (`@happyvertical/ai`: OpenAI, Anthropic, Google, AWS, or a local engine).
- The text of the call is sent to that provider under your account and key and
  is subject to that provider's terms and retention policy.
- Browser or local inference paths process data on the device and do not send
  it to a provider.

## What you control

- Which provider and model each call uses, and whether any provider is
  configured at all. With none configured, AI methods fail rather than fall
  back to another service.
- Spend and call limits, and the per-call usage record. See [AI runs](./ai-runs.md).
- Which fields reach a prompt. Do not place secrets or personal data in a
  prompt unless your provider agreement covers it.

## What to tell your users

An application that uses AI features should say: which provider processes
user content, that output can be wrong and should be reviewed, whether content
is used for training under the provider's terms, and how to opt out.

## Reporting a concern

Security issues: see [SECURITY.md](https://github.com/happyvertical/smrt/blob/main/SECURITY.md).
Other concerns: open a GitHub issue.
