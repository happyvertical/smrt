# @happyvertical/smrt-connection-ticket

A small signed ticket that tells a client **where to connect**, **which key the
endpoint there must hold**, and **what the client may do**, until it expires.
The issuer signs it with Ed25519; the endpoint verifies it with the issuer's
public key and cannot mint one. Used for pairing a phone with a desktop app on
the local network (the endpoint has no certificate from a public authority)
and for clients of a fleet of servers that each have their own address.

The wire format, verification order and error codes are in
[FORMAT.md](./FORMAT.md); [v1.json](./test-vectors/v1.json) and
[v2.json](./test-vectors/v2.json) let other languages check their implementation
against this one. Tickets are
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
    // Ways to reach the one pinned endpoint, in the order to try them.
    endpoints: ['https://192.168.1.20:8443/', 'https://100.64.0.7:8443/'],
    pin: await certificatePin(tlsCertificatePem),
    scopes: ['pair'],
    lifetimeSeconds: 300,
  },
  issuerKey,
);
```

`endpoints` (1 to 8) makes a version 2 ticket. `endpoint: 'https://…'` makes a
version 1 ticket with a single address. Verifiers accept both.

For a desktop behind a relay, add `relayEndpoint({ relayUrl, desktopId })` last
(`RemoteAccess.endpoint` from `@happyvertical/smrt-desktop/remote` is one).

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
import {
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import { connectEndpoints } from '@happyvertical/smrt-connection-ticket/node';

const claims = readTicketUnverified(ticketFromQrCode);
const { socket, endpoint } = await connectEndpoints({
  endpoints: ticketEndpoints(claims), // either version
  pin: claims.pin,
  // dialRelay from '@happyvertical/smrt-access-relay/client', to use relays
});
```

It tries each endpoint in order (5 seconds each, `timeoutMs`) and returns a TLS
socket to the first that holds the pinned key. Nothing is sent to a machine with
another key. If none does it rejects with `NoEndpointReachedError`, whose
`failures` say why for each. `connectPinned({ host, port, pin })` connects to one
address and rejects with `PinMismatchError`; `connectPinned({ stream, pin })` runs
the same check over a stream that is already open.

`readTicketUnverified` is for a client that got the ticket over a channel it
trusts and has no issuer key; it authorizes nothing. Mobile clients pin the
same value with their platform's TLS APIs.
