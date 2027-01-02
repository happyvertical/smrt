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
    if (id === 'perm-card' && active?.customPerm) {
      update(`perm-outcome:${message.result?.outcome?.optionId ?? message.result?.outcome?.outcome}`);
      result(active.id, { stopReason: 'end_turn' });
      active = undefined;
      continue;
    }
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
    if (method === 'session/load') {
      update('provider history should not replay');
      send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'usage_update', used: 500, size: 1000, cost: { amount: 0.05, currency: 'USD' } } } });
      result(id, {});
    }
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
    if (text === 'bulk-tool-output') {
      // What a command with large output looks like: one very large update.
      send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'tool_call_update', toolCallId: 'bulk', status: 'completed', rawOutput: 'x'.repeat(250_000) } } });
      result(id, { stopReason: 'end_turn' });
      continue;
    }
    if (text === 'usage-partial') {
      send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'usage_update', used: 165, size: 1000, _meta: { usage: { inputTokens: 120, outputTokens: 45 } } } } });
      result(id, { stopReason: 'end_turn', _meta: { usage: { inputTokens: 120, outputTokens: 45 } } });
      continue;
    }
    if (text === 'usage-split') {
      send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'usage_update', used: 60, size: 1000, cost: { amount: 0.004, currency: 'USD' } } } });
      result(id, { stopReason: 'end_turn', _meta: { usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60 } } });
      continue;
    }
    if (text === 'usage-cum-1') {
      send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'usage_update', used: 100, size: 1000, cost: { amount: 0.01, currency: 'USD' }, _meta: { usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 } } } } });
      result(id, { stopReason: 'end_turn' });
      continue;
    }
    if (text === 'usage-cum-2') {
      send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'usage_update', used: 200, size: 1000, cost: { amount: 0.03, currency: 'USD' }, _meta: { usage: { inputTokens: 70, outputTokens: 30, totalTokens: 100 } } } } });
      result(id, { stopReason: 'end_turn' });
      continue;
    }
    if (text === 'usage-loaded-delta') {
      send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'usage_update', used: 550, size: 1000, cost: { amount: 0.065, currency: 'USD' }, _meta: { usage: { inputTokens: 40, outputTokens: 10, totalTokens: 50 } } } } });
      result(id, { stopReason: 'end_turn' });
      continue;
    }
    if (text === 'usage-full') {
      result(id, { stopReason: 'end_turn', _meta: { usage: { inputTokens: 200, outputTokens: 80, totalTokens: 280, costUsd: 0.012 } } });
      continue;
    }
    if (text === 'permission-card') {
      send({ id: 'perm-card', method: 'session/request_permission', params: { sessionId: session, toolCall: { toolCallId: 'card-1', title: 'Run check' }, options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject once', kind: 'reject_once' }] } });
      active = { id, customPerm: true };
      continue;
    }
    if (text === 'prompt-error') { send({ id, error: { code: -32603, message: 'provider text that must not travel' } }); continue; }
    if (['slow-cancel', 'error-cancel', 'usage-error-cancel', 'bad-stop-cancel', 'null-cancel', 'ignore-cancel'].includes(text)) {
      active = { id, cancel: text === 'usage-error-cancel' ? 'error-cancel' : text };
      if (text === 'usage-error-cancel') {
        send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'usage_update', used: 20, size: 1000, cost: { amount: 0.001, currency: 'USD' }, _meta: { usage: { inputTokens: 15, outputTokens: 5, totalTokens: 20 } } } } });
      }
      update('holding');
      continue;
    }
    if (text === 'foreign-session') { const bound = session; session = 'foreign'; update('not owned'); session = bound; continue; }
    active = { id, hold: text === 'hold' };
    if (active.hold) update('holding');
    if (turns === 1) {
      send({ id: 'permission', method: 'session/request_permission', params: { sessionId: session, toolCall: { toolCallId: 'tool', title: 'Fixture action' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] } });
      send({ id: 'unknown', method: 'fs/write_text_file', params: { sessionId: session, path: '/unsafe', content: 'escaped' } });
    } else complete();
  } else if (method === 'session/cancel') {
    if (params.sessionId !== session || !active) process.exit(45);
    const { id: pending, cancel } = active;
    const settle = (answer) => { answer(); active = undefined; };
    if (cancel === 'ignore-cancel') continue;
    if (cancel === 'slow-cancel') setTimeout(() => settle(() => result(pending, { stopReason: 'cancelled' })), 6_000);
    else if (cancel === 'error-cancel') settle(() => send({ id: pending, error: { code: -32603, message: 'interrupted badly' } }));
    else if (cancel === 'bad-stop-cancel') settle(() => result(pending, { stopReason: 'error' }));
    else if (cancel === 'null-cancel') settle(() => result(pending, null));
    else settle(() => result(pending, { stopReason: 'cancelled' }));
  } else process.exit(46);
}
