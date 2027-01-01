// Synthetic hosted login and a single-item, single-part server for the emulator.
// The proxy cannot route traffic anywhere except this process's own TLS server.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import { join } from 'node:path';

const dir = process.argv[2];
const origin = 'https://proof.invalid';
const stat = { returns: 0, tokens: 0, creates: 0, puts: 0, commits: 0, delivered: 0 };
const digest = (bytes, format = 'hex') => createHash('sha256').update(bytes).digest(format);
let transaction;
let capture;
let stored = false;
let owner = 'tenant-a';
let bearer;
const log = () => console.log(JSON.stringify(stat));

const site = https({
  key: readFileSync(join(dir, 'server.key')),
  cert: readFileSync(join(dir, 'server.crt')),
}, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const send = (data, code = 200) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const { pathname, searchParams } = new URL(req.url, origin);
  const route = `${req.method} ${pathname}`;
  if (req.headers.host !== 'proof.invalid') return send({}, 403);
  if (route === 'GET /offsite') {
    res.writeHead(302, { 'Access-Control-Allow-Origin': 'https://appassets.androidplatform.net',
      Location: 'https://offsite.invalid/data' });
    return res.end();
  }
  if (route === 'GET /remote.js') {
    console.error('Unexpected remote script request');
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    return res.end('window.remoteLoaded = true');
  }
  if (route === 'GET /probe' && req.headers.origin === 'https://appassets.androidplatform.net') {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    return send({ ok: !req.headers.cookie && !req.headers.authorization });
  }
  if (route === 'GET /favicon.ico') return send({}, 404);
  if (route === 'GET /') {
    const signed = req.headers.cookie?.includes('session=hosted');
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<meta name="viewport" content="width=device-width"><h1>Hosted ${signed ? 'signed in' : 'visitor'}</h1>
      <p id="security">No script</p><script>document.querySelector('#security').textContent =
        'smrtNative' in window || localStorage.getItem('file') ? 'ISOLATION FAILURE' : 'No bridge or local handle'</script>`);
  }
  if (route === 'GET /start') {
    transaction = randomUUID();
    const query = new URLSearchParams({ redirect_uri: origin + '/hosted', state: transaction });
    res.writeHead(302, { 'Set-Cookie': `tx=${transaction}; Path=/; Secure; HttpOnly; Max-Age=300`,
      Location: `${origin}/provider?${query}` });
    return res.end();
  }
  if (route === 'GET /hosted') {
    if (!transaction || searchParams.get('state') !== transaction ||
        !req.headers.cookie?.includes(`tx=${transaction}`) || searchParams.get('code') !== 'test') return send({}, 403);
    transaction = undefined;
    stat.returns++;
    log();
    res.writeHead(302, { 'Set-Cookie': 'session=hosted; Path=/; Secure; HttpOnly; Max-Age=1800', Location: '/' });
    return res.end();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16 * 1024 * 1024) return send({}, 413);
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (route === 'POST /token') {
    // The dedicated test browser returns its S256 challenge as the synthetic code.
    const form = new URLSearchParams(bytes.toString());
    if (!form.get('code_verifier') || form.get('code') !== digest(form.get('code_verifier'), 'base64url') ||
        form.get('redirect_uri') !== origin + '/native') return send({}, 400);
    bearer = randomUUID();
    owner = readFileSync(join(dir, 'owner'), 'utf8').trim();
    stat.tokens++;
    log();
    return send({ access_token: bearer, token_type: 'Bearer', expires_in: 3600,
      audience: origin, upload_owner: owner, scope: 'photo.upload' });
  }
  if (route === 'PUT /part') {
    if (req.headers.authorization || req.headers.cookie || !capture || digest(bytes) !== capture.sha256 ||
        bytes.length !== capture.sizeBytes) return send({}, 400);
    stored = true;
    stat.puts++;
    log();
    return send({});
  }
  if (!bearer || req.headers.authorization !== 'Bearer ' + bearer || owner !== 'tenant-a' ||
      !pathname.startsWith('/uploads')) {
    console.error('Unexpected destination, grant or account', pathname === '/alternate' ? 'alternate' : 'other');
    return send({}, 403);
  }
  const upload = () => ({ uploadId: 'one', partSize: 16 * 1024 * 1024,
    status: stat.delivered ? 'complete' : 'uploading' });
  if (route === 'POST /uploads') {
    let entry;
    try {
      entry = JSON.parse(bytes.toString());
    } catch {
      return send({}, 400);
    }
    if (!entry?.captureId || !entry.sha256 || !entry.sizeBytes || (capture &&
        (entry.captureId !== capture.captureId || entry.sha256 !== capture.sha256))) return send({}, 409);
    capture = entry;
    stat.creates++;
    log();
    return send({ upload: upload() });
  }
  if (route === 'GET /uploads/one') return send({ upload: upload(), receivedParts: stored ? [1] : [] });
  if (route === 'POST /uploads/one/parts') return send({ parts: [{ partNumber: 1, url: origin + '/part' }] });
  if (route === 'POST /uploads/one/commit' && stored) {
    stat.commits++;
    if (!stat.delivered) {
      stat.delivered++;
      console.log('Committed SHA-256 prefix', capture.sha256.slice(0, 16));
      log();
      return send({}, 503); // Commit succeeded, but its acknowledgement was lost.
    }
    log();
    return send({ upload: upload() });
  }
  send({}, 404);
});
const proxy = http((req, res) => {
  if (req.headers.host === '10.0.2.2:17766' && ['/ready', 'http://10.0.2.2:17766/ready'].includes(req.url)) {
    console.log('Local connectivity probe received');
    return res.writeHead(204).end();
  }
  res.writeHead(403).end();
});
proxy.on('connect', (req, socket, head) => {
  if (req.url === 'offsite.invalid:443') console.error('Unexpected offsite redirect');
  if (req.url !== 'proof.invalid:443') return socket.destroy();
  socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
  if (head.length) socket.unshift(head);
  site.emit('connection', socket);
});
proxy.listen(17766, '127.0.0.1', () => console.log('Test service ready'));
