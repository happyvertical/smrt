import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import CodeBlock from '@theme/CodeBlock';
import Heading from '@theme/Heading';
import Layout from '@theme/Layout';
import clsx from 'clsx';
import { type ReactNode, useState } from 'react';
import HomepageFeatures from '../components/HomepageFeatures';
import styles from './index.module.css';

type BuildingBlock = {
  label: string;
  to: string;
};

type SharedWiringItem = {
  step: string;
  label: string;
  to: string;
};

type DomainCard = {
  title: string;
  to: string;
  summary: string;
};

type SurfaceTab = {
  id: string;
  label: string;
  summary: string;
  language: string;
  code: string;
};

const BUILDING_BLOCKS: BuildingBlock[] = [
  { label: 'Accounts, roles & workspaces', to: '/domains/core-data' },
  {
    label: 'Orders, invoices, sales & projects',
    to: '/domains/operations-modules',
  },
  { label: 'Pages, media, email & chat', to: '/domains/content-comms' },
  { label: 'Schedules, jobs & approvals', to: '/domains/workflows-approvals' },
  { label: 'Web, desktop & mobile shells', to: '/domains/ui-platforms' },
];

const SHARED_WIRING: SharedWiringItem[] = [
  { step: '01', label: 'SQLite, DuckDB & Postgres', to: '/domains/core-data' },
  {
    step: '02',
    label: 'Forms with staged human review',
    to: '/domains/ui-platforms',
  },
  {
    step: '03',
    label: 'Built-in assistant & agent runner',
    to: '/domains/agent-integration',
  },
  {
    step: '04',
    label: 'Opt-in API, CLI, MCP & WebMCP',
    to: '/domains/agent-integration',
  },
  {
    step: '05',
    label: 'One permission check & AI run history',
    to: '/domains/ai-inference',
  },
];

const DOMAINS: DomainCard[] = [
  {
    title: 'Core data, accounts & storage',
    to: '/domains/core-data',
    summary:
      'Define your data models once, keep each workspace isolated, store secrets safely, and run on local databases in development before deploying to PostgreSQL.',
  },
  {
    title: 'AI calls, prompts & inference',
    to: '/domains/ai-inference',
    summary:
      'Save every prompt version, model call, cost, and quality score in your database, route across providers with spend limits, and review proposed instruction updates.',
  },
  {
    title: 'Agent integration',
    to: '/domains/agent-integration',
    summary:
      'A built-in assistant that knows your data and procedures, turns screens into dashboards people can talk to, and operates opted-in forms—paired with a supervised background runner and unified permissions.',
  },
  {
    title: 'Workflows, jobs & approvals',
    to: '/domains/workflows-approvals',
    summary:
      'Durable background jobs, multi-step AI workflows, signed webhooks, and human approval queues that pause sensitive actions until someone says yes.',
  },
  {
    title: 'Content, media & communications',
    to: '/domains/content-comms',
    summary:
      'Optional building blocks for pages, digital assets, video, voice, chat rooms, email and messaging, knowledge facts, and websites.',
  },
  {
    title: 'Operations modules',
    to: '/domains/operations-modules',
    summary:
      'Opt-in modules for orders, invoices, ledgers, sales, subscriptions, projects, bookings, support, inventory, and events—switch on only what your software needs.',
  },
  {
    title: 'Web, desktop & mobile UI',
    to: '/domains/ui-platforms',
    summary:
      'Shared UI components, progressive forms, reactive browser data, desktop wrappers, and mobile shells built on one set of screens and permissions.',
  },
];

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

export default function Home(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  const [activeSurface, setActiveSurface] = useState<string>('mcp');
  const currentTab =
    SURFACE_TABS.find((tab) => tab.id === activeSurface) ?? SURFACE_TABS[0];

  return (
    <Layout
      title={siteConfig.title}
      description="smrt is a TypeScript framework for agentic software — a brain for your application and dashboards people can talk to, where people, your built-in assistant, and outside agents share the same rules."
    >
      <header className={styles.heroBanner}>
        <div className="container">
          <div className={styles.heroInner}>
            <span className={styles.heroEyebrow}>
              TypeScript framework for agentic software · MIT licensed
            </span>
            <Heading as="h1" className={styles.heroTitle}>
              Build agentic software — a brain for your app, and dashboards
              people can talk to.
            </Heading>
            <p className={styles.heroSubtitle}>
              Instead of bolting a chat widget onto half a dozen disconnected
              libraries, smrt refactors the wheel: logins, permissions,
              commerce, content, messaging, workflows, and UI across web,
              desktop, and mobile already fit together—so your built-in
              assistant knows your data and procedures, operates opted-in forms,
              and plays by the same rules as people and outside agents.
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

        <section className={styles.boxSection}>
          <div className="container">
            <div className={styles.sectionHeader}>
              <span className={styles.sectionEyebrow}>One foundation</span>
              <Heading as="h2">
                What&apos;s in the box — and the shared wiring every part
                inherits
              </Heading>
              <p className={styles.sectionLead}>
                Compose only the parts your software needs. Every building block
                and custom feature inherits the same shared wiring—keeping
                package lists and readiness badges inside each domain guide.
              </p>
            </div>

            <div className={styles.wiringGrid}>
              <div className={styles.wiringColumn}>
                <Heading as="h3" className={styles.wiringColumnTitle}>
                  Ready-to-compose building blocks
                </Heading>
                <ul className={styles.buildingBlockList}>
                  {BUILDING_BLOCKS.map((item) => (
                    <li key={item.to}>
                      <Link to={item.to} className={styles.buildingBlockLink}>
                        <span>{item.label}</span>
                        <span className={styles.buildingBlockArrow}>-&gt;</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              <div className={styles.wiringColumn}>
                <Heading as="h3" className={styles.wiringColumnTitle}>
                  Shared wiring every part inherits
                </Heading>
                <ol
                  className={styles.wiringStrip}
                  aria-label="Shared wiring every part inherits"
                >
                  {SHARED_WIRING.map((item) => (
                    <li key={item.step}>
                      <Link to={item.to} className={styles.wiringStripLink}>
                        <span className={styles.wiringStep}>{item.step}</span>
                        <span className={styles.wiringLabel}>{item.label}</span>
                        <span className={styles.buildingBlockArrow}>-&gt;</span>
                      </Link>
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            <div className={styles.domainsGrid}>
              {DOMAINS.map((domain) => (
                <Link
                  key={domain.to}
                  to={domain.to}
                  className={styles.domainCard}
                >
                  <Heading as="h3" className={styles.domainTitle}>
                    {domain.title}
                  </Heading>
                  <p className={styles.domainSummary}>{domain.summary}</p>
                  <span className={styles.domainLink}>
                    Read domain guide -&gt;
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.surfacesSection}>
          <div className="container">
            <div className={styles.sectionHeader}>
              <span className={styles.sectionEyebrow}>
                See it in code -&gt; One @smrt() model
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

        <section className={styles.startSection}>
          <div className="container">
            <div className={styles.startBox}>
              <div>
                <Heading as="h2">Ready in five minutes</Heading>
                <p className={styles.sectionLead}>
                  Start a new app from the terminal, read the plain-English
                  overview, or browse the brand assets and design rules.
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
