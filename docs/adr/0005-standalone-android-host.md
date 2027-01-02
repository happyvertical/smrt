# ADR 0005: Android runs the desktop server inside the app

> [ADR 0007](0007-framework-and-application-boundaries.md#platform-packages) supersedes the platform ownership below. Use the six platform packages for new work.

- Status: proposed (merging the pull request accepts it)
- Date: 2026-12-23
- Issue: #6450
- Changes: the 2026-11-04 decision in #4662 that phones are cloud clients only

## Context

#4662 decided that a phone would only ever be a client of a cloud or desktop
SMRT. That leaves nothing to use without an account or a second machine. A test
on a Galaxy S21 Ultra showed that the unmodified app shell runs inside an
Android app under an embedded Node.

## Decision

`@happyvertical/smrt-android-host` packages a `smrt-desktop` app as an Android
app that runs the same server on the phone. Product code stays in the desktop
app; the Android app adds an identity and nothing else.

Storage keeps its custody rules. Android gives each app its own user id and a
private directory but does not let it inspect the directories above, so the host
names that directory (`SMRT_APP_PRIVATE_ROOT`) and the walk starts there. The
variable is required on Android and refused everywhere else, so it cannot be
used to relax a desktop or a server.

The same app is also a client of a desktop SMRT, as a second mode the owner
chooses (#6455). It shows the desktop app's own pages, from a list the desktop
host passes, through a small loopback server in the app that holds the pairing.
The two modes share no data. Being a client of a cloud SMRT stays a goal.

## Alternatives

- **Cloud client only**: needs an account and a connection; no local-first use.
- **Rewrite the server in Kotlin**: a second implementation of the framework.
- **Skip the storage checks on Android**: simpler, but an unsafe location would
  then go unnoticed.

## Consequences

- One server and one set of features on desktop and phone. Things that need a
  desktop (command-line AI tools, local model processes) are unavailable.
- Each install carries Node and the server: about 150 MB to download and as much
  again unpacked.
- The phone holds the only copy of its data. Android's backup would copy the
  application secret and restore an installation that smrt refuses, so it is
  off; the app shell needs its own encrypted backup before a public release.
- LibSQL has no Android build, so databases open with Node's SQLite there.
- nodejs.org has no Android build. Test builds use a pinned community build; a
  public release needs one we build and can update for security fixes.
- iOS forbids just-in-time compilation, so it needs separate work.
