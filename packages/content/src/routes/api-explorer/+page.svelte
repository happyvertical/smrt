<script lang="ts">
import { E } from '../../svelte/i18n.examples.js';
import { useI18n as useExampleI18n } from '../../svelte/i18n-context.js';

const { t: exampleText } = useExampleI18n();

import { Button } from '@happyvertical/smrt-ui/ui';

let activeGroup = $state<string>('contents');
let tryEndpoint = $state<{ method: string; path: string } | null>(null);
let tryResult = $state<string | null>(null);
let tryLoading = $state(false);
let tryError = $state<string | null>(null);

interface Endpoint {
  method: string;
  path: string;
  description: string;
}

interface EndpointGroup {
  key: string;
  label: string;
  icon: string;
  endpoints: Endpoint[];
}

const groups: EndpointGroup[] = $derived([
  {
    key: 'contents',
    label: exampleText(E['content.examples.routes_api_explorer_page_svelte_8']),
    icon: '📝',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v1/contents',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_9'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contents',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_10'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_11'],
        ),
      },
      {
        method: 'PUT',
        path: '/api/v1/contents/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_12'],
        ),
      },
      {
        method: 'DELETE',
        path: '/api/v1/contents/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_13'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/by-slug?slug=...',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_14'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/facts',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_15'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}/facts',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_16'],
        ),
      },
      {
        method: 'PUT',
        path: '/api/v1/contents/{id}/facts',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_17'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}/reviews',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_18'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contents/{id}/reviews',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_19'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}/review-profiles',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_20'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}/corrections',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_21'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contents/{id}/corrections',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_22'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}/versions',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_23'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contents/{id}/versions',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_24'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}/transparency',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_25'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}/transparency/preview',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_26'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}/chat',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_27'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contents/{id}/chat',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_28'],
        ),
      },
    ],
  },
  {
    key: 'governance',
    label: exampleText(
      E['content.examples.routes_api_explorer_page_svelte_29'],
    ),
    icon: '🛡️',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v1/contents/governance',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_30'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/governance/resolve?type=article',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_31'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contents/{id}/governance',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_32'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentgovernancepolicies',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_33'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentgovernancepolicies',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_34'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentgovernancepolicies/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_35'],
        ),
      },
      {
        method: 'PUT',
        path: '/api/v1/contentgovernancepolicies/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_36'],
        ),
      },
      {
        method: 'DELETE',
        path: '/api/v1/contentgovernancepolicies/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_37'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentgovernanceprofiles',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_38'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentgovernanceprofiles',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_39'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentgovernanceassignments',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_40'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentgovernanceassignments',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_41'],
        ),
      },
    ],
  },
  {
    key: 'contributions',
    label: exampleText(
      E['content.examples.routes_api_explorer_page_svelte_42'],
    ),
    icon: '📬',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v1/contentcontributions',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_43'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributions/submit',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_44'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributions/ingest-email',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_45'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcontributions/inbox',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_46'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcontributions/by-contributor?email=...',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_47'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcontributions/types',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_48'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcontributions/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_49'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributions/{id}/approve',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_50'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributions/{id}/reject',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_51'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributions/{id}/request-changes',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_52'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributions/{id}/withdraw',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_53'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributions/{id}/promote',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_54'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributions/{id}/revisions',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_55'],
        ),
      },
    ],
  },
  {
    key: 'contributors',
    label: exampleText(
      E['content.examples.routes_api_explorer_page_svelte_56'],
    ),
    icon: '👥',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v1/contentcontributors',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_57'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributors',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_58'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcontributors/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_59'],
        ),
      },
      {
        method: 'PUT',
        path: '/api/v1/contentcontributors/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_60'],
        ),
      },
      {
        method: 'DELETE',
        path: '/api/v1/contentcontributors/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_61'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcontributors/getByEmail?email=...',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_62'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcontributors/getByProfileId?profileId=...',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_63'],
        ),
      },
    ],
  },
  {
    key: 'types',
    label: exampleText(
      E['content.examples.routes_api_explorer_page_svelte_64'],
    ),
    icon: '⚙️',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v1/contentcontributiontypes',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_65'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcontributiontypes',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_66'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcontributiontypes/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_67'],
        ),
      },
      {
        method: 'PUT',
        path: '/api/v1/contentcontributiontypes/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_68'],
        ),
      },
      {
        method: 'DELETE',
        path: '/api/v1/contentcontributiontypes/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_69'],
        ),
      },
    ],
  },
  {
    key: 'references',
    label: exampleText(
      E['content.examples.routes_api_explorer_page_svelte_70'],
    ),
    icon: '🔗',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v1/contentreferences',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_71'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentreferences',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_72'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentreferences/attach',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_73'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentreferences/[id]',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_74'],
        ),
      },
    ],
  },
  {
    key: 'reviews',
    label: exampleText(
      E['content.examples.routes_api_explorer_page_svelte_75'],
    ),
    icon: '📋',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v1/contentreviews',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_76'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentreviews/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_77'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcorrections',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_78'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcorrections/{id}',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_79'],
        ),
      },
      {
        method: 'POST',
        path: '/api/v1/contentcorrections/issue',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_80'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentcorrections/listForContent?contentId=...',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_81'],
        ),
      },
      {
        method: 'GET',
        path: '/api/v1/contentversions/{id}/transparency',
        description: exampleText(
          E['content.examples.routes_api_explorer_page_svelte_82'],
        ),
      },
    ],
  },
]);

const activeGroupData = $derived(
  groups.find((g) => g.key === activeGroup) || groups[0],
);

function methodColor(method: string): string {
  switch (method) {
    case 'GET':
      return '#10b981';
    case 'POST':
      return '#3b82f6';
    case 'PUT':
      return '#f59e0b';
    case 'DELETE':
      return '#ef4444';
    default:
      return '#6b7280';
  }
}

function canTry(endpoint: Endpoint): boolean {
  return endpoint.method === 'GET' && !endpoint.path.includes('{id}');
}

async function handleTry(endpoint: Endpoint) {
  tryEndpoint = endpoint;
  tryLoading = true;
  tryResult = null;
  tryError = null;

  try {
    const res = await fetch(endpoint.path);
    const data = await res.json();
    tryResult = JSON.stringify(data, null, 2);
  } catch (err) {
    tryError = err instanceof Error ? err.message : String(err);
  } finally {
    tryLoading = false;
  }
}

function closeTry() {
  tryEndpoint = null;
  tryResult = null;
  tryError = null;
}
</script>

<div class="smrt-api-explorer__root" data-smrt-component="ApiExplorer">
  <div class="smrt-api-explorer__header" data-smrt-part="header">
    <h1>{exampleText(E["content.examples.routes_api_explorer_page_svelte_1"])}</h1>
    <p>{exampleText(E["content.examples.routes_api_explorer_page_svelte_2"])} {groups.reduce((n, g) => n + g.endpoints.length, 0)} {exampleText(E["content.examples.routes_api_explorer_page_svelte_3"])}</p>
  </div>

  <div class="smrt-api-explorer__layout" data-smrt-part="body">
    <aside class="smrt-api-explorer__nav" data-smrt-part="nav">
      {#each groups as group}
        <Button
          variant="ghost"
          class={`group-btn${activeGroup === group.key ? ' group-btn--active' : ''}`}
          aria-pressed={activeGroup === group.key}
          onclick={() => { activeGroup = group.key; closeTry(); }}
        >
          <span class="smrt-api-explorer__icon" data-smrt-part="icon">{group.icon}</span>
          <span class="smrt-api-explorer__label" data-smrt-part="label">{group.label}</span>
          <span class="smrt-api-explorer__count" data-smrt-part="count">{group.endpoints.length}</span>
        </Button>
      {/each}
    </aside>

    <div class="smrt-api-explorer__panel" data-smrt-part="panel">
      <h2>{activeGroupData.icon} {activeGroupData.label}</h2>

      <div class="smrt-api-explorer__list" data-smrt-part="list">
        {#each activeGroupData.endpoints as endpoint}
          <div class="smrt-api-explorer__row" data-smrt-part="row">
            <span class="smrt-api-explorer__badge" data-smrt-part="badge" style="background: {methodColor(endpoint.method)}">{endpoint.method}</span>
            <code class="smrt-api-explorer__path" data-smrt-part="meta">{endpoint.path}</code>
            <span class="smrt-api-explorer__desc" data-smrt-part="description">{endpoint.description}</span>
            {#if canTry(endpoint)}
              <Button variant="ghost" size="sm" class="try-btn" onclick={() => void handleTry(endpoint)}>{exampleText(E["content.examples.routes_api_explorer_page_svelte_4"])}</Button>
            {/if}
          </div>
        {/each}
      </div>

      {#if tryEndpoint}
        <div class="smrt-api-explorer__try-panel" data-smrt-part="group">
          <div class="smrt-api-explorer__try-header" data-smrt-part="actions">
            <span class="smrt-api-explorer__badge" data-smrt-part="badge" style="background: {methodColor(tryEndpoint.method)}">{tryEndpoint.method}</span>
            <code>{tryEndpoint.path}</code>
            <Button variant="ghost" size="sm" class="close-btn" onclick={closeTry} aria-label={exampleText(E["content.examples.routes_api_explorer_page_svelte_5"])} title={exampleText(E["content.examples.routes_api_explorer_page_svelte_6"])}>✕</Button>
          </div>
          {#if tryLoading}
            <p class="smrt-api-explorer__try-loading" data-smrt-part="status">{exampleText(E["content.examples.routes_api_explorer_page_svelte_7"])}</p>
          {:else if tryError}
            <pre class="smrt-api-explorer__try-error" data-smrt-part="error">{tryError}</pre>
          {:else if tryResult}
            <pre class="smrt-api-explorer__try-result" data-smrt-part="panel">{tryResult}</pre>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-api-explorer__root {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }
  .smrt-api-explorer__header {
    padding: 1rem 0;
  }
  .smrt-api-explorer__header h1 {
    margin: 0 0 0.5rem 0;
  }
  .smrt-api-explorer__header p {
    margin: 0 auto;
    max-width: 600px;
  }
  .smrt-api-explorer__layout {
    display: grid;
    grid-template-columns: 200px 1fr;
    gap: 1rem;
    align-items: start;
  }
  .smrt-api-explorer__nav {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    position: sticky;
    top: 70px;
  }
  .smrt-api-explorer__nav :global(.group-btn) {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.6rem 0.75rem;
    cursor: pointer;
  }
  .smrt-api-explorer__label {
    flex: 1;
  }
  .smrt-api-explorer__count {
    padding: 0.1rem 0.4rem;
  }
  .smrt-api-explorer__panel {
    padding: 1.5rem;
  }
  .smrt-api-explorer__panel h2 {
    margin: 0 0 1rem 0;
  }
  .smrt-api-explorer__list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .smrt-api-explorer__row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.5rem 0.75rem;
    flex-wrap: wrap;
  }
  .smrt-api-explorer__badge {
    display: inline-flex;
    align-items: center;
    padding: 0.15rem 0.45rem;
    min-width: 3rem;
    justify-content: center;
  }
  .smrt-api-explorer__path {
    word-break: break-all;
  }
  .smrt-api-explorer__desc {
    flex: 1;
  }
  .smrt-api-explorer__row :global(.try-btn) {
    padding: 0.2rem 0.6rem;
    cursor: pointer;
  }
  .smrt-api-explorer__try-panel {
    margin-top: 1rem;
    overflow: hidden;
  }
  .smrt-api-explorer__try-header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.6rem 0.75rem;
  }
  .smrt-api-explorer__try-header code {
    flex: 1;
  }
  .smrt-api-explorer__try-header :global(.close-btn) {
    cursor: pointer;
    padding: 0.2rem 0.4rem;
  }
  .smrt-api-explorer__try-loading {
    padding: 1rem;
    margin: 0;
  }
  .smrt-api-explorer__try-result, .smrt-api-explorer__try-error {
    margin: 0;
    padding: 1rem;
    max-height: 400px;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }
  @media (max-width: 768px) {
    .smrt-api-explorer__layout {
      grid-template-columns: 1fr;
    }
    .smrt-api-explorer__nav {
      flex-direction: row;
      overflow-x: auto;
      flex-wrap: nowrap;
      position: static;
    }
    .smrt-api-explorer__nav :global(.group-btn) {
      white-space: nowrap;
    }
  }
}

@layer smrt.theme {
  .smrt-api-explorer__header {
    text-align: center;
  }
  .smrt-api-explorer__header h1 {
    font-size: var(--smrt-typography-headline-large-size, 2rem);
    font-weight: var(--smrt-typography-weight-bold, 800);
  }
  .smrt-api-explorer__header p {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-large-size, 1.05rem);
  }
  .smrt-api-explorer__nav :global(.group-btn) {
    border: none;
    border-radius: 0.5rem;
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-large-size, 0.8125rem);
    text-align: left;
    transition: background 0.15s;
  }
  .smrt-api-explorer__nav :global(.group-btn:hover) {
    background: var(--smrt-color-surface-variant);
  }
  .smrt-api-explorer__nav :global(.group-btn.group-btn--active) {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-api-explorer__icon {
    font-size: var(--smrt-typography-title-medium-size, 1rem);
  }
  .smrt-api-explorer__count {
    background: var(--smrt-color-surface-variant);
    border-radius: var(--smrt-radius-full);
    font-size: var(--smrt-typography-label-small-size, 0.7rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-api-explorer__nav :global(.group-btn.group-btn--active .smrt-api-explorer__count) {
    background: color-mix(in srgb, var(--smrt-color-shadow) 8%, transparent);
  }
  .smrt-api-explorer__panel {
    background: var(--smrt-color-surface);
    border: var(--smrt-hairline);
    border-radius: 1rem;
    box-shadow: var(--smrt-elevation-3, 0 2px 8px color-mix(in srgb, var(--smrt-color-shadow) 4%, transparent));
  }
  .smrt-api-explorer__panel h2 {
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
  }
  .smrt-api-explorer__row {
    border-radius: 0.5rem;
    background: var(--smrt-color-surface-container-low);
    font-size: var(--smrt-typography-body-medium-size, 0.8125rem);
  }
  .smrt-api-explorer__badge {
    border-radius: 0.25rem;
    color: white;
    font-size: var(--smrt-typography-label-small-size, 0.6875rem);
    font-weight: var(--smrt-typography-weight-bold, 700);
    font-family: var(--smrt-font-family-mono, monospace);
  }
  .smrt-api-explorer__path {
    font-size: var(--smrt-typography-body-medium-size, 0.8125rem);
    color: var(--smrt-color-on-surface);
  }
  .smrt-api-explorer__desc {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    text-align: right;
  }
  .smrt-api-explorer__row :global(.try-btn) {
    border: 1px solid var(--smrt-color-primary);
    border-radius: 0.25rem;
    background: transparent;
    color: var(--smrt-color-primary);
    font-size: var(--smrt-typography-label-small-size, 0.6875rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    transition: all 0.15s;
  }
  .smrt-api-explorer__row :global(.try-btn:hover) {
    background: var(--smrt-color-primary);
    color: white;
  }
  .smrt-api-explorer__try-panel {
    border: var(--smrt-hairline);
    border-radius: 0.75rem;
  }
  .smrt-api-explorer__try-header {
    background: var(--smrt-color-surface-container-low);
    border-bottom: var(--smrt-hairline);
  }
  .smrt-api-explorer__try-header code {
    font-size: var(--smrt-typography-body-medium-size, 0.8125rem);
  }
  .smrt-api-explorer__try-header :global(.close-btn) {
    border: none;
    background: none;
    font-size: var(--smrt-typography-title-medium-size, 1rem);
    color: var(--smrt-color-on-surface-variant);
    border-radius: 0.25rem;
  }
  .smrt-api-explorer__try-header :global(.close-btn:hover) {
    background: var(--smrt-color-surface-variant);
  }
  .smrt-api-explorer__try-loading {
    text-align: center;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-api-explorer__try-result, .smrt-api-explorer__try-error {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    line-height: var(--smrt-typography-body-small-line-height, 1.5);
  }
  .smrt-api-explorer__try-error {
    color: var(--smrt-color-error);
    background: var(--smrt-color-error-container);
  }
  .smrt-api-explorer__try-result {
    background: var(--smrt-color-surface-container-lowest);
  }
}

</style>
