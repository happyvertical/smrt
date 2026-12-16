# @happyvertical/smrt-connection-ticket

A small signed ticket that tells a client **where to connect**, **which key the
endpoint there must hold**, and **what the client may do**, until it expires.
The issuer signs it with Ed25519; the endpoint verifies it with the issuer's
public key and cannot mint one. Used for pairing a phone with a desktop app on
the local network (the endpoint has no certificate from a public authority)
and for clients of a fleet of servers that each have their own address.

The wire format, verification order and error codes are in
[FORMAT.md](./FORMAT.md); [test-vectors/v1.json](./test-vectors/v1.json) lets
other languages check their implementation against this one. Tickets are
standard JWS (`alg: EdDSA`), so any JOSE library can check the signature.

## Install

```bash
pnpm add @happyvertical/smrt-connection-ticket
```

## Issue (the desktop app or the cloud backend)

```ts
import {
  generateTicketIssuerKey,
  issueTicket,
} from '@happyvertical/smrt-connection-ticket';
import { certificatePin } from '@happyvertical/smrt-connection-ticket/node';

const issuerKey = await generateTicketIssuerKey(); // store privateKey securely

const ticket = await issueTicket(
  {
    issuer: 'desktop:4f2c',
    subject: 'person:7a91',
    audience: 'endpoint:lan-1',
    endpoint: 'https://192.168.1.20:8443/',
    pin: await certificatePin(tlsCertificatePem),
    scopes: ['pair'],
    lifetimeSeconds: 300,
  },
  issuerKey,
);
```

## Verify (the endpoint)

```ts
import { TicketError, verifyTicket } from '@happyvertical/smrt-connection-ticket';

try {
  const { claims } = await verifyTicket(ticket, {
    issuer: 'desktop:4f2c',
    audience: 'endpoint:lan-1',
    keys: [issuerPublicKey], // public JWKs only; several during rotation
    requiredScopes: ['pair'],
  });
} catch (error) {
  if (error instanceof TicketError) error.code; // 'expired', 'wrong_audience', ...
}
```

## Connect (the client, Node)

```ts
import { readTicketUnverified } from '@happyvertical/smrt-connection-ticket';
import { connectPinned } from '@happyvertical/smrt-connection-ticket/node';

const claims = readTicketUnverified(ticketFromQrCode);
const url = new URL(claims.ep);
const socket = await connectPinned({
  host: url.hostname,
  port: Number(url.port || 443),
  pin: claims.pin,
}); // rejects with PinMismatchError before anything is sent to another machine
```

`readTicketUnverified` is for a client that got the ticket over a channel it
trusts and has no issuer key; it authorizes nothing. Mobile clients pin the
same value with their platform's TLS APIs.
