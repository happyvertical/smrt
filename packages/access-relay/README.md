# smrt Access Relay

`@happyvertical/smrt-access-relay` lets a paired phone reach a desktop app from
outside the home network. The desktop keeps an outbound connection to the relay;
the relay matches a phone to it and forwards bytes. TLS runs from the phone to
the desktop with the key the phone pinned when it was paired, so the relay sees
sizes and timing and can neither read the content nor change it unnoticed.

This is a library and a protocol. Who may use a relay, for how much, and where
it runs are the host's decisions, injected as configuration. A product without a
relay loses nothing else: home-network and tailnet access never use one.

## Run a relay

```ts
import { startAccessRelay } from '@happyvertical/smrt-access-relay';

const { relay, close } = await startAccessRelay({
  url: 'wss://relay.example/', // the public URL, exactly as desktops use it
  port: 8080,
  entitlement: async (desktopId) => {
    const account = await accountOfDesktop(desktopId);
    return account?.remoteAccess
      ? { granted: true, accountId: account.id, limits: { maxStreams: 16 } }
      : { granted: false };
  },
  onEvent: (event) => log(event), // connections and byte counts, no content
});

// When an account changes, apply it now instead of at the next check:
await relay.recheck({ accountId });
```

It listens on plain HTTP. The operator ends TLS for the relay's name in front of
it (load balancer, reverse proxy), forwards WebSocket upgrades, and keeps the
path as it is. `GET /healthz` is 200 while it accepts connections. To serve it
on a server you already have, use `createAccessRelay(options).attach(server)`.

State is in memory, so **all connections of one desktop must reach the same
process**. With several, route by the desktop id, which is in every path. A
restart drops connections; desktops return by themselves.

**Entitlement.** The callback runs after a desktop proved its key, then every
`entitlementRecheckMs`. `{ granted: false }` disconnects the desktop and its
phones and refuses it from then on. If the callback rejects, a new desktop is
told to retry and a connected one is kept for `entitlementGraceMs`. The host
learns which account a desktop id belongs to on its own channel, for example
when the signed-in app registers `RemoteAccess.desktopId`. An id is not proof of
owning the desktop: every ticket contains it. Register it before the first ticket
is shown, let the first account keep it, and never move it on request of another.

### Limits

| Per account (`accountLimits`, or `limits` in the entitlement) | Default |
| --- | --- |
| `maxDesktops` connected at once | 10 |
| `maxStreams` phone streams at once | 32 |
| `maxOpensPerMinute` new phone streams, per desktop | 240 |
| `bytesPerSecond`, all streams, both directions | 8 MiB |
| `streamIdleMs` without a byte either way | 10 minutes |

| Per relay process (`limits`) | Default |
| --- | --- |
| `maxSockets` upgraded (`startAccessRelay` accepts 256 more connections in all) | 10 000 |
| `maxPendingDesktops`: control connections not yet authenticated, or refused and not yet closed | 500 |
| `handshakeTimeoutMs` to authenticate, the host's answer included | 10 s |
| `dialTimeoutMs` for the desktop to pick up a phone | 10 s |
| `heartbeatMs` between pings of a desktop | 30 s |
| `entitlementRecheckMs` | 60 s |
| `entitlementGraceMs` while the host cannot answer | 10 minutes |

A control connection has 2 seconds to close after the relay's close frame, or after
the desktop closed its side without one, and so has a refused upgrade request to
take its answer. A stream has 30, because its last bytes may still be on their
way. Then the relay ends it.

Over the rate, traffic slows down; nothing is dropped. The relay has no limit
per client address, because behind a load balancer it sees only that one: set it
there.

## Clients

`@happyvertical/smrt-access-relay/client` has both client sides for Node. A
desktop app uses `@happyvertical/smrt-desktop/remote`, which adds reconnection.
A phone-side client reads the ticket and connects:

```ts
import { dialRelay } from '@happyvertical/smrt-access-relay/client';
import {
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import { connectEndpoints } from '@happyvertical/smrt-connection-ticket/node';

const claims = readTicketUnverified(scanned);
const { socket } = await connectEndpoints({
  endpoints: ticketEndpoints(claims), // LAN first, relay last
  pin: claims.pin,
  dialRelay,
}); // a TLS socket to the desktop itself
```

`dialRelay` and `openDesktopStream` take an `AbortSignal` as `signal`. Aborting
ends an unfinished dial at once; a stream that is already open is not affected.

## Protocol: `smrt-access-relay-v1`

Every connection is a WebSocket (RFC 6455) over HTTPS, opened by the client.
That passes ordinary proxies, firewalls and load balancers, which raw TCP does
not, and every mobile platform has a client. There are no subprotocols and no
extensions; the relay does not negotiate `permessage-deflate`.

`base64url` below is unpadded and canonical (RFC 4648 §5). `<relay>` is the
relay's URL: `wss:`, serialized as WHATWG URL does, ending in `/`, without query.

### Desktop key and id

A desktop has an Ed25519 key used for nothing else. Its **desktop id** is the
SHA-256 of the key's DER SubjectPublicKeyInfo, base64url (43 characters), so the
id proves itself: the relay needs no list of keys and nobody can take another
desktop's id.

It is not the LAN identity key. That key is what phones trust, so it must never
sign anything a relay chose, and holding the relay's view of a desktop must give
no power over what phones accept. `smrt-desktop` derives it one way from the LAN
key (HKDF-SHA-256 over the private scalar, no salt, info
`smrt-desktop access relay key v1`, 32 bytes as the Ed25519 seed), so there is no
second secret to store.

### Paths

| URL | Opened by | Carries |
| --- | --- | --- |
| `<relay>v1/desktops/<desktop id>/control` | desktop | JSON text messages, at most 4 096 bytes in at most 4 fragments |
| `<relay>v1/desktops/<desktop id>/stream` | desktop | one phone's bytes |
| `<relay>v1/desktops/<desktop id>/phone` | phone | its bytes |

A ticket names a relay as `relay+` followed by
`<relay>v1/desktops/<desktop id>`; see the ticket's
[FORMAT.md](../smrt-connection-ticket/FORMAT.md). A phone removes `relay+` and
appends `/phone`.

### Control connection

```text
relay   → {"type":"challenge","protocol":"smrt-access-relay-v1","nonce":"<32 bytes base64url>"}
desktop → {"type":"authenticate","publicKey":"<raw 32 bytes base64url>","signature":"<64 bytes base64url>"}
relay   → {"type":"ready"}
relay   → {"type":"open","stream":"<token, 32 bytes base64url>"}      (per phone)
desktop → {"type":"decline","stream":"<token>"}                       (instead of picking up)
```

The signature is Ed25519 over these lines joined with `\n`, without a final one:

```text
smrt-access-relay-v1
desktop-control
<relay>
<desktop id>
<nonce>
```

A nonce belongs to one connection and the relay's URL is signed, so a signature
is useless on another connection or at another relay. The relay checks that the
public key hashes to the id in the path, then the signature, and only then asks
its host. Before `ready`, an unknown message closes the connection; after it,
unknown message types are ignored, so either side can be newer.

One connection per desktop: a new one that authenticates replaces the old one,
which is closed with 4409. When the control connection ends, for any reason, the
relay ends that desktop's streams.

Either side may send WebSocket pings and must answer them. The relay drops a
desktop that has not answered by the next one. A desktop should ping too: after
sleep, a dead connection looks open.

### Streams

1. A phone opens `/phone`. The relay checks the upgrade request; one that is
   not valid for a WebSocket is refused with a 400 and the desktop never hears of it.
   Otherwise it does not answer the upgrade yet, and reads nothing more from the
   phone. A phone that closes its side now, even only one half, has given up.
2. The relay sends `open` with a new token to the desktop.
3. The desktop opens `/stream` with `Authorization: Bearer <token>`. A token
   works once, for that desktop id, until `dialTimeoutMs`.
4. The relay accepts both upgrades and forwards. If the phone left in that moment,
   the desktop's connection ends too, without a close frame. A phone should
   therefore wait at least 15 seconds for the answer to its upgrade.

Each side's bytes travel in binary messages. Message boundaries mean nothing. A
message is at most 1 MiB in at most 64 fragments; send 64 KiB or less,
unfragmented. The relay closes a stream when an unfinished frame has arrived in
more than 4 096 network reads, and a control connection above 64. A text message
closes the stream. The relay reads the next message from a side once it has
written out the last one. When one side closes, the other is closed after the
bytes already received from it. There is no half-close.

Inside the stream the phone is the TLS client and the desktop the TLS server
(1.2 or later) with its LAN identity. The phone checks the ticket's `pin`
against the key of the desktop's certificate **before it sends anything**, and
does not check the name or chain. Then it speaks HTTP/1.1.

The certificate of the relay's own, outer TLS is checked the ordinary way, by
name and authority. The two have nothing to do with each other.

### Refusals

Before the upgrade: `400` (`405` for a method other than `GET`) for an upgrade
request of a phone that is not valid for a WebSocket, whatever its desktop id;
`404 {"error":"unavailable"}` for a phone whose desktop is unknown, offline, not
entitled, at a limit or not answering, and for a wrong token or path; `503` with
the same body when the relay itself is full or stopping. Afterwards,
a WebSocket close code:

| Code | Meaning | A desktop should |
| --- | --- | --- |
| 1000 | A stream ended normally | |
| 1001 | The relay is stopping, or the desktop's control connection ended | reconnect |
| 4400 | A message the protocol does not allow | retry slowly |
| 4401 | The key or signature does not match the desktop id | retry slowly |
| 4403 | The host does not grant this desktop access | show it, retry slowly |
| 4408 | A step or an idle stream took too long | reconnect |
| 4409 | The same desktop connected again elsewhere | show it, retry slowly |
| 4429 | The account has too many desktops | show it, retry slowly |
| 4503 | The host could not decide | reconnect |

Any other code, and 1006, is a lost connection: reconnect with a growing, random
wait.

## Security model

| Threat | Control | Test |
| --- | --- | --- |
| The relay reads content | TLS ends on the desktop | `acceptance.test.ts` capture |
| The relay, or someone behind it, poses as the desktop | The phone pins the LAN key and refuses before sending | `acceptance.test.ts` own key |
| Someone poses as a desktop to the relay | The id is the hash of the key that signs the challenge | `relay.test.ts` who a desktop is |
| A captured or relayed signature is used again | Nonce per connection; relay URL signed | `relay.test.ts` another relay or connection |
| Access after the entitlement ended | Periodic and immediate recheck closes desktop and streams | `relay.test.ts` entitlement |
| A phone takes a stream meant for a desktop | One-time 256-bit token, sent only on the control connection | `relay.test.ts` cannot pick up |
| Finding desktops by asking | Ids are 256-bit hashes; every refusal is the same 404; the host is not asked | `relay.test.ts` same answer |
| Making a desktop or the relay work for nothing | Stream, rate, socket and time limits; nothing buffered before the match | `relay.test.ts` what a phone can cost |
| The end of one connection reaches others | Every WebSocket has an error listener from the start; a stream that cannot be joined ends on both sides; a WebSocket that is closing and a refused upgrade have a deadline, and a refused control connection counts until it has closed | `sockets.test.ts` |
| A slow reader fills memory | Each side is read only as fast as the other is written | `relay.test.ts` backpressure |
| Unfinished messages are kept | Limits on the size and the fragments of a message, and on the network reads kept for one | `sockets.test.ts` many fragments, many small reads |

`acceptance.test.ts` is in `packages/smrt-desktop/src/remote`.

**What remains**

- The relay's operator sees which desktop is connected, from which address, and
  the size and timing of traffic. It can delay or cut any connection.
- Whoever has a desktop id, which is in every ticket, can tell whether that
  desktop is online, by the answer or by how long it takes.
- They can also use up its streams and rate and so keep the owner's phone off
  the relay. An unused stream lasts until the desktop's own timeouts end it (10
  seconds for the handshake, 15 for the request headers). The home network is
  unaffected, and a new LAN identity gives a new id.
- Anyone can make a key and authenticate, which costs the host one entitlement
  lookup each. Connections that never authenticate can also fill
  `maxPendingDesktops`, and then new desktops get a 503 until they time out;
  connected ones are unaffected. Limit connections per address in front of the
  relay.
- A copy of a desktop's data directory is the same desktop to the relay. The two
  replace each other; the desktop client then retries only slowly.

## Development

```sh
pnpm --filter @happyvertical/smrt-access-relay test
pnpm --filter @happyvertical/smrt-access-relay typecheck
```
