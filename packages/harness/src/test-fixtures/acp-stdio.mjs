// Real offline ACP v1 peer. Reads one JSON-RPC message per stdio line.
import { createInterface } from 'node:readline';
const input = createInterface({ input: process.stdin });
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const result = (id, value) => send({ id, result: value });
let session;
let turns = 0;
let active;
let denyVerified = false;
let unsupportedVerified = false;
const update = (text) => send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
const complete = () => {
  if (!active || !denyVerified || !unsupportedVerified || active.hold) return;
  update(`${session} turn-${turns} permission-denied`);
  result(active.id, { stopReason: 'end_turn' });
  active = undefined;
};
for await (const line of input) {
  const message = JSON.parse(line);
  const { id, method, params } = message;
  if (!method) {
    if (id === 'permission') denyVerified = message.result?.outcome?.optionId === 'reject';
    if (id === 'unknown') unsupportedVerified = message.error?.code === -32601;
    if (!(denyVerified || unsupportedVerified)) process.exit(41);
    complete();
    continue;
  }
  if (method === 'initialize') {
    if (params.protocolVersion !== 1 || params.clientCapabilities?.fs || params.clientCapabilities?.terminal) process.exit(42);
    result(id, { protocolVersion: process.argv.includes('--v2') ? 2 : 1, agentCapabilities: { loadSession: !process.argv.includes('--no-load') }, authMethods: [] });
  } else if (method === 'session/new' || method === 'session/load') {
    if (!params.cwd.startsWith('/') || params.mcpServers.length) process.exit(43);
    session = method === 'session/load' ? params.sessionId : 'fixture-session';
    if (method === 'session/load') { update('provider history should not replay'); result(id, {}); }
    else result(id, { sessionId: session });
  } else if (method === 'session/prompt') {
    if (params.sessionId !== session || active || params.prompt.length !== 1) process.exit(44);
    turns++;
    const text = params.prompt[0].text;
    if (text === 'disconnect') process.exit(0);
    if (text === 'stream') {
      for (let index = 0; index < 8_300; index++) update('x');
      send({ id, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text === 'oversize') { update('x'.repeat(70_000)); continue; }
    if (text === 'foreign-session') { const bound = session; session = 'foreign'; update('not owned'); session = bound; continue; }
    active = { id, hold: text === 'hold' };
    if (active.hold) update('holding');
    if (turns === 1) {
      send({ id: 'permission', method: 'session/request_permission', params: { sessionId: session, toolCall: { toolCallId: 'tool', title: 'Fixture action' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] } });
      send({ id: 'unknown', method: 'fs/write_text_file', params: { sessionId: session, path: '/unsafe', content: 'escaped' } });
    } else complete();
  } else if (method === 'session/cancel') {
    if (params.sessionId !== session || !active) process.exit(45);
    result(active.id, { stopReason: 'cancelled' });
    active = undefined;
  } else process.exit(46);
}
