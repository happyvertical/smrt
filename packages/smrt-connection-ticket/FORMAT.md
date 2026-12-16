# Connection ticket format, version 1

A connection ticket tells a client where to connect, which key the endpoint
there must hold, and what the client may do, until an expiry time. The issuer
signs it; the endpoint verifies it with the issuer's public key and cannot mint
one. Transport is out of scope: the ticket travels over HTTPS, a WebSocket, a
WebRTC data channel or a QR code alike.

`test-vectors/v1.json` holds keys, tickets and expected results for every rule
below. An implementation in another language should pass all of them.

## Encoding

A ticket is a JWS in compact serialization (RFC 7515), so any JOSE library can
check its signature:

```
BASE64URL(header) "." BASE64URL(payload) "." BASE64URL(signature)
```

- base64url is unpadded (RFC 4648 §5). Padding, the standard alphabet,
  whitespace and non-zero trailing bits are refused.
- A ticket is at most 8192 characters.
- The decoded header and payload are UTF-8 without a byte-order mark; a
  segment that starts with one fails the canonical comparison.

### Header

Exactly these members, in this order, with no whitespace:

```
{"alg":"EdDSA","kid":"<kid>","typ":"smrt-connection-ticket+jwt"}
```

- `alg` is always `EdDSA` with an Ed25519 key (RFC 8037). Every other value,
  `none` included, is refused before any key is looked up.
- `kid` is the RFC 7638 JWK thumbprint (SHA-256, base64url) of the signing
  key: SHA-256 of `{"crv":"Ed25519","kty":"OKP","x":"<x>"}`.
- No other member is allowed (`crit`, `jku`, `x5u` and the like are refused).

### Payload

Exactly these members, in this order, with no whitespace:

```
{"v":1,"iss":"…","sub":"…","aud":"…","ep":"…","pin":"…","scope":"…","iat":N,"exp":N,"jti":"…"}
```

| Claim | Meaning |
| --- | --- |
| `v` | Format version, the number `1`. |
| `iss` | The issuer: the id a verifier is configured to trust. |
| `sub` | Whom it was issued to: a person, device or service id. |
| `aud` | The endpoint it is for. An endpoint accepts only its own id. |
| `ep` | Where to connect: an absolute URL in its WHATWG serialized form (`new URL(ep).href === ep`), with no user name, password or fragment (no `#` at all). Any scheme (`https`, `wss`, an application scheme). |
| `pin` | SHA-256 of the endpoint key's DER SubjectPublicKeyInfo, base64url (32 bytes). |
| `scope` | Space-separated scope tokens, distinct; may be empty. At most 64. |
| `iat` | Issued at, integer seconds since the Unix epoch. |
| `exp` | Expires at, integer seconds; greater than `iat`. |
| `jti` | A unique id, so an endpoint can refuse a ticket it has seen. |

`iss`, `sub`, `aud` and `jti` are 1–256 characters, scope tokens 1–128 and
`ep` at most 2048, all drawn from visible ASCII except `"` and `\` (0x21,
0x23–0x5B, 0x5D–0x7E). With those characters a ticket's JSON has exactly one
spelling in every language: no escapes, no Unicode normalization, no duplicate
members, no number formats other than integers.

**Canonical form.** A verifier rebuilds the header and the payload from the
values it parsed, byte for byte as above, and refuses the ticket unless both
equal the decoded segments. This refuses duplicate members (which JSON parsers
resolve differently), unknown members, reordered members, whitespace,
`1.0` for `1`, and a future version.

### Signature

Ed25519 over the ASCII bytes of `BASE64URL(header) "." BASE64URL(payload)`,
64 bytes.

## Verification

An endpoint verifies in this order and refuses with the first code that
applies:

1. Structure: three segments, unpadded base64url, UTF-8 JSON objects
   (`malformed`).
2. `typ` (`unsupported_type`), then `alg` (`unsupported_algorithm`).
3. Header canonical form and a 32-byte `kid` (`malformed`).
4. Payload claims and canonical form; `exp > iat` (`malformed`).
5. A 64-byte signature (`malformed`).
6. `kid` is one of the verifier's keys (`unknown_key`). A verifier holds the
   issuer's current public keys; during rotation, more than one.
7. The signature (`bad_signature`).
8. `iss` equals the configured issuer (`wrong_issuer`).
9. `aud` equals the endpoint's own id (`wrong_audience`).
10. `exp - iat` is at most the verifier's maximum lifetime, 3600 seconds by
    default (`lifetime_too_long`).
11. `now + skew >= iat` (`not_yet_valid`) and `now - skew < exp`
    (`expired`), with a skew of 60 seconds by default, at most 300.
12. Every required scope is present (`missing_scope`).

A verifier is given public keys only and refuses a JWK with a private part, so
it cannot be configured into something that signs.

## The client's side

The client connects to `ep` and must establish that the endpoint holds the key
`pin` names before it sends the ticket or anything else:

- **TLS** (a LAN endpoint with a self-signed certificate): the pin is the
  certificate's key. Chain validation is replaced by the pin; the TLS
  handshake proves the endpoint holds the private key. A different machine at
  the same address presents another key and is refused.
- **Other transports**: the endpoint proves the pinned key at the application
  layer (it signs a challenge the client chose); the pin is computed the same
  way.

A client that received the ticket over a channel it trusts, such as a QR code
it scanned on the issuing screen, may read the claims without the issuer's key
(`readTicketUnverified`): it checks structure and time but not the signature,
and it authorizes nothing. The endpoint always verifies.

## Lifetimes

An issuer gives a ticket 1 second to 30 days. A verifier caps what it accepts
(1 hour by default); pairing tickets shown as QR codes should live minutes.
`jti` lets an endpoint make a pairing ticket single-use.
