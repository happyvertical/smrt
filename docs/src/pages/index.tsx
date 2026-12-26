import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import CodeBlock from '@theme/CodeBlock';
import Heading from '@theme/Heading';
import Layout from '@theme/Layout';
import clsx from 'clsx';
import { type ReactNode, useState } from 'react';
import HomepageFeatures from '../components/HomepageFeatures';
import styles from './index.module.css';

type SurfaceTab = {
  id: string;
  label: string;
  summary: string;
  language: string;
  code: string;
};

const MODEL_SNIPPET = `import { SmrtObject, smrt } from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

@TenantScoped()
@smrt({
  api: { include: ['list', 'get', 'create'] },
  mcp: { include: ['list', 'get', 'summarize'] },
  ai: { callable: ['summarize'] },
  cli: true,
})
export class Product extends SmrtObject {
  @tenantId()
  tenantId: string = '';
  name: string = '';
  price: number = 0; // integer minor units
  summary: string = '';

  async summarize(): Promise<string> {
    return this.do(\`Summarize \${this.name} for an approval review.\`);
  }
}`;

const SURFACE_TABS: SurfaceTab[] = [
  {
    id: 'mcp',
    label: 'Permissions & Server MCP',
    summary:
      'Bind external agents to verified user or bot principals, per-tool scopes, an immutable approval ledger, and persistent audit logs.',
    language: 'typescript',
    code: `import { ApprovalService, createApprovalMcpGate } from '@happyvertical/smrt-approvals';
import { createSmrtMcpAuditStore } from '@happyvertical/smrt-app-mcp/audit-store';
import { mountMcpAppRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import { Product } from '$lib/objects/Product.js';
import { runtime } from '$lib/server/smrt.js';

export const POST = mountMcpAppRoute({
  runtime,
  models: [Product],
  principalKinds: ['human', 'agent'],
  requiredScopes: [],
  toolScopes: { product_list: ['products.read'], product_get: ['products.read'], product_summarize: ['products.ai'] },
  confirmTools: ['product_summarize'],
  approvals: {
    async check(request) {
      const db = await runtime.database();
      return createApprovalMcpGate({ service: new ApprovalService({ db }) }).check(request);
    },
  },
  auditSink: createSmrtMcpAuditStore({ smrtOptions: () => ({ db: runtime.databaseConfig() }) }),
});`,
  },
  {
    id: 'webmcp',
    label: 'Staged Browser Review',
    summary:
      'Browser assistants stage edits into ControlInteractionRegistry; people review every change and click Apply, Clear, or Undo.',
    language: 'svelte',
    code: `<script lang="ts">
  import { Form } from '@happyvertical/smrt-svelte/forms';
  import { FormGroup, Input } from '@happyvertical/smrt-ui/forms';
</script>

<!-- Exposes product-editor_stage_changes and renders StagedControlReview -->
<Form webmcp formId="product-editor">
  <FormGroup label="Product name" id="name">
    <Input name="name" bind:value={name} />
  </FormGroup>
</Form>`,
  },
  {
    id: 'assistant',
    label: 'Built-in Assistant & Harness',
    summary:
      'Host a route-aware <AssistantDock> inside your app shell and run multi-step supervised work through smrt-harness (Preview).',
    language: 'typescript',
    code: `// 1. In-app assistant hosted in AppShell / ShellDockTool:
//    import { installWebMcpPageToolRegistry } from '@happyvertical/smrt-web/webmcp-page-tools';
//    import { ShellDockTool } from '@happyvertical/smrt-svelte/workspace';
//    import { AssistantDock } from '@happyvertical/smrt-chat/svelte';
//    const pageTools = installWebMcpPageToolRegistry(); // call before tool registration
//    <ShellDockTool id="assistant" label="Assistant">
//      {#snippet render()}<AssistantDock {transport} {registry} {pageTools} />{/snippet}
//    </ShellDockTool>

// 2. Scoped background orchestration (@happyvertical/smrt-harness, Preview):
import { HarnessRegistry, HarnessOrchestrator, HeadlessForeman } from '@happyvertical/smrt-harness';

const orchestrator = new HarnessOrchestrator({
  registry,
  foreman: new HeadlessForeman({ ai, db, readOnlyTools }),
  runs: { db, supervisorId, usageTracking: true, authorize: authorizeLocalRun },
  artifacts: artifactStore,
  transport,
  authorize: resolveLiveJobAuthority,
});`,
  },
  {
    id: 'rest',
    label: 'Allowlist REST & Forms',
    summary:
      'Allowlist-driven endpoints and progressive SvelteKit forms enforce the exact same principals, tenant isolation, and field policies.',
    language: 'svelte',
    code: `<script lang="ts">
  import { enhance } from '$app/forms';
  import { Form } from '@happyvertical/smrt-svelte/forms';
  import { FormGroup, Input } from '@happyvertical/smrt-ui/forms';
</script>

<!-- Generated REST: GET /api/products, GET /api/products/:id, POST /api/products -->
<Form method="POST" action="?/create" enhance={enhance}>
  <FormGroup label="Product name" id="name">
    <Input name="name" required />
  </FormGroup>
  <button type="submit">Save product</button>
</Form>`,
  },
  {
    id: 'db',
    label: 'Database & Migrations',
    summary:
      'Start on SQLite, DuckDB, or PGlite and deploy to PostgreSQL with explicit schema parity and zero runtime DDL.',
    language: 'bash',
    code: `# Generate manifest and apply migrations explicitly
pnpm vite build --ssr src/product.ts
pnpm smrt db:migrate
pnpm smrt db:status --parity`,
  },
  {
    id: 'cli',
    label: 'Branded CLI',
    summary:
      'Expose discovered model actions as a distributable CLI or stdio MCP bridge for local and remote operators.',
    language: 'bash',
    code: `# Generated operator commands from @smrt({ cli: true })
smrt product:list
smrt product:create --name "Field Recorder" --price 29999`,
  },
];

type DomainCard = {
  title: string;
  to: string;
  badges: Array<{ label: string; tone: 'stable' | 'preview' | 'experimental' }>;
  summary: string;
};

const DOMAINS: DomainCard[] = [
  {
    title: 'Core model, tenancy & storage',
    to: '/domains/core-data',
    badges: [{ label: 'Stable', tone: 'stable' }],
    summary:
      'Typed SmrtObject persistence, STI discriminators, @crossPackageRef, row-level tenancy, secrets, and local-to-Postgres parity.',
  },
  {
    title: 'AI calls, prompts & inference',
    to: '/domains/ai-inference',
    badges: [
      { label: 'Stable', tone: 'stable' },
      { label: 'Preview', tone: 'preview' },
    ],
    summary:
      'Per-call _smrt_ai_usage ledgers, runs, evaluations, layered prompt overrides, tier fallback chains, and governed persona reflection.',
  },
  {
    title: 'Agent integration',
    to: '/domains/agent-integration',
    badges: [
      { label: 'Stable', tone: 'stable' },
      { label: 'Preview', tone: 'preview' },
    ],
    summary:
      'Built-in AssistantDock & smrt-harness, unified user/bot permissions, staged WebMCP review, and three separate trust boundaries.',
  },
  {
    title: 'Workflows, jobs & approvals',
    to: '/domains/workflows-approvals',
    badges: [
      { label: 'Stable', tone: 'stable' },
      { label: 'Preview', tone: 'preview' },
      { label: 'Experimental', tone: 'experimental' },
    ],
    summary:
      'Durable background jobs, scoped harness orchestration, signed webhooks, and revision-bound single-use approval ledgers.',
  },
  {
    title: 'Content, media & communications',
    to: '/domains/content-comms',
    badges: [
      { label: 'Stable', tone: 'stable' },
      { label: 'Preview', tone: 'preview' },
    ],
    summary:
      'Optional packages for versioned documents, digital assets, video, voice, chat rooms, multi-channel messaging, and sites.',
  },
  {
    title: 'Operations modules',
    to: '/domains/operations-modules',
    badges: [
      { label: 'Stable', tone: 'stable' },
      { label: 'Preview', tone: 'preview' },
      { label: 'Experimental', tone: 'experimental' },
    ],
    summary:
      'Opt-in commerce, ledgers, sales, subscriptions, projects, support, inventory, and events—switch on only what your app needs.',
  },
  {
    title: 'Browser, desktop & mobile UI',
    to: '/domains/ui-platforms',
    badges: [
      { label: 'Stable', tone: 'stable' },
      { label: 'Preview', tone: 'preview' },
      { label: 'Experimental', tone: 'experimental' },
    ],
    summary:
      'Svelte 5 primitives (smrt-ui, smrt-svelte), reactive browser stores, runtime profiles, desktop sidecars, and mobile contracts.',
  },
];

export default function Home(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  const [activeSurface, setActiveSurface] = useState<string>('mcp');
  const currentTab =
    SURFACE_TABS.find((tab) => tab.id === activeSurface) ?? SURFACE_TABS[0];

  return (
    <Layout
      title={siteConfig.title}
      description="smrt is an agentic TypeScript framework where people, a built-in assistant, and external agents share typed data, screens, and human-reviewed permissions."
    >
      <header className={styles.heroBanner}>
        <div className="container">
          <div className={styles.heroInner}>
            <span className={styles.heroEyebrow}>
              Agentic application framework · TypeScript · MIT
            </span>
            <Heading as="h1" className={styles.heroTitle}>
              People, assistants, and external agents under one permission
              model.
            </Heading>
            <p className={styles.heroSubtitle}>
              smrt gives your product a typed domain core where human users, a
              built-in in-app assistant, and outside MCP or WebMCP agents share
              the same permissions, tenant boundaries, and staged review gates.
            </p>
            <div className={styles.heroActions}>
              <Link
                className={clsx('button button--lg', styles.primaryBtn)}
                to="/overview"
              >
                Start building
              </Link>
              <Link
                className={clsx('button button--lg', styles.secondaryBtn)}
                to="/domains/agent-integration"
              >
                Agent &amp; permission model
              </Link>
            </div>
            <div className={styles.cliPill}>
              <code>npx -y @happyvertical/smrt-cli kitchen my-app</code>
            </div>
          </div>
        </div>
      </header>

      <main>
        <HomepageFeatures />

        <section className={styles.surfacesSection}>
          <div className="container">
            <div className={styles.sectionHeader}>
              <span className={styles.sectionEyebrow}>
                Permission-first design -&gt; One @smrt() model
              </span>
              <Heading as="h2">
                Explicit AI opt-in, scoped tools, and built-in review
              </Heading>
              <p className={styles.sectionLead}>
                A model never becomes agent-writable just because it exists. Opt
                into AI methods and MCP tools on your class, then bind every
                caller to real permissions, staged form review, and approval
                ledgers.
              </p>
            </div>

            <div className={styles.surfacesGrid}>
              <div className={styles.modelColumn}>
                <div className={styles.panelLabel}>Model + AI/agent opt-in</div>
                <CodeBlock language="typescript">{MODEL_SNIPPET}</CodeBlock>
              </div>

              <div className={styles.surfaceColumn}>
                <div
                  className={styles.tabBar}
                  role="tablist"
                  aria-label="Generated smrt surfaces"
                >
                  {SURFACE_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={tab.id === currentTab.id}
                      className={clsx(
                        styles.tabButton,
                        tab.id === currentTab.id && styles.tabButtonActive,
                      )}
                      onClick={() => setActiveSurface(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div className={styles.surfacePanel} role="tabpanel">
                  <p className={styles.surfaceSummary}>{currentTab.summary}</p>
                  <CodeBlock language={currentTab.language}>
                    {currentTab.code}
                  </CodeBlock>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className={styles.domainsSection}>
          <div className="container">
            <div className={styles.sectionHeader}>
              <span className={styles.sectionEyebrow}>Platform domains</span>
              <Heading as="h2">Explore capabilities by domain</Heading>
              <p className={styles.sectionLead}>
                Start from the three core platform layers, then add optional
                workflow, content, operations, or native platform packages with
                clear readiness badges.
              </p>
            </div>

            <div className={styles.domainsGrid}>
              {DOMAINS.map((domain) => (
                <Link
                  key={domain.to}
                  to={domain.to}
                  className={styles.domainCard}
                >
                  <div className={styles.domainHeader}>
                    <Heading as="h3" className={styles.domainTitle}>
                      {domain.title}
                    </Heading>
                    <div className={styles.badgeRow}>
                      {domain.badges.map((badge) => (
                        <span
                          key={badge.label}
                          className={clsx(styles.badge, styles[badge.tone])}
                        >
                          {badge.label}
                        </span>
                      ))}
                    </div>
                  </div>
                  <p className={styles.domainSummary}>{domain.summary}</p>
                  <span className={styles.domainLink}>
                    Read domain guide -&gt;
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.startSection}>
          <div className="container">
            <div className={styles.startBox}>
              <div>
                <Heading as="h2">Ready in five minutes</Heading>
                <p className={styles.sectionLead}>
                  Scaffold a SvelteKit app with <code>smrt-cli</code>, connect
                  read-only <code>smrt-dev-mcp</code> to your coding agent, or
                  browse the brand assets and architecture docs.
                </p>
              </div>
              <div className={styles.startLinks}>
                <Link
                  className={clsx('button button--lg', styles.primaryBtn)}
                  to="/overview"
                >
                  Quick start &amp; overview
                </Link>
                <Link
                  className={clsx('button button--lg', styles.secondaryBtn)}
                  to="/brand"
                >
                  Brand &amp; Design Pack
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}
