<script lang="ts">
  import { PromptArenaPanel, type PromptArenaRunnerView, type PromptArenaRunRequest, type PromptArenaView, type PromptArenaScoreView } from '../src/svelte/index.js';
  let { runners, contextKey }: { runners: PromptArenaRunnerView[]; contextKey: string } = $props();
  // URLs are mounted by the host; its middleware authenticates, binds tenancy
  // and checks CSRF for POSTs. Add the host's normal CSRF header when required.
  async function api<T>(operation: string, params: object, method: 'GET' | 'POST'): Promise<T> {
    const url = new URL(`/api/prompt-arena/${operation}`, window.location.origin);
    if (method === 'GET') {
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    }
    const response = await fetch(url, {
      method, credentials: 'same-origin',
      ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(params) } : {}),
    });
    if (!response.ok) throw new Error('Arena request failed');
    return response.json();
  }
  const execute = (request: PromptArenaRunRequest) => api<PromptArenaView>('execute', request, 'POST');
  async function judge(id: string, pairId: string, decision: 'A' | 'B' | 'tie') {
    const experiment = await api<PromptArenaView>('judge', { id, pairId, decision }, 'POST');
    // Results have their own permission check on both API and MCP.
    const metrics = await api<PromptArenaScoreView[]>('results', { id }, 'GET');
    return { experiment, metrics };
  }
  const promote = (id: string, scopeType: 'app' | 'tenant') => api('promote', { id, scopeType }, 'POST');
</script>

<PromptArenaPanel {runners} {contextKey} promotionScopes={['tenant']} onExecute={execute} onJudge={judge} onPromote={promote} />
