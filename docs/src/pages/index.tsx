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

@smrt({
  api: { include: ['list', 'get', 'create'] },
  mcp: { include: ['list', 'get'] },
  cli: true,
})
export class Product extends SmrtObject {
  name: string = '';
  price: number = 0.0; // integer minor units or decimal
  quantity: number = 0; // integer schema column
}`;

const SURFACE_TABS: SurfaceTab[] = [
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
    id: 'rest',
    label: 'REST API',
    summary:
      'Allowlist-driven endpoints enforce request principals, tenant isolation, and field policies on every route.',
    language: 'typescript',
    code: `// Generated from @smrt({ api: { include: ['list', 'get', 'create'] } })
GET  /api/products
GET  /api/products/:id
POST /api/products`,
  },
  {
    id: 'ui',
    label: 'Browser UI & Forms',
    summary:
      'Progressive SvelteKit forms and reactive TanStack DB-backed collections stay aligned with server rules.',
    language: 'svelte',
    code: `<script lang="ts">
  import { enhance } from '$app/forms';
  import { Form } from '@happyvertical/smrt-svelte/forms';
  import { FormGroup, Input } from '@happyvertical/smrt-ui/forms';
</script>

<Form method="POST" action="?/create" enhance={enhance}>
  <FormGroup label="Product name" id="name">
    <Input name="name" required />
  </FormGroup>
  <button type="submit">Save product</button>
</Form>`,
  },
  {
    id: 'webmcp',
    label: 'Browser WebMCP',
    summary:
      'Browser agents stage edits into ControlInteractionRegistry; people review and apply them explicitly.',
    language: 'svelte',
    code: `<script lang="ts">
  import { Form } from '@happyvertical/smrt-svelte/forms';
  import { FormGroup, Input } from '@happyvertical/smrt-ui/forms';
</script>

<Form webmcp formId="product-editor">
  <FormGroup label="Product name" id="name">
    <Input name="name" bind:value={name} />
  </FormGroup>
</Form>`,
  },
  {
    id: 'mcp',
    label: 'App MCP',
    summary:
      'Mount a stateless Streamable HTTP MCP server bound to verified session principals and explicit model allowlists.',
    language: 'typescript',
    code: `import { mountMcpAppRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import { Product } from '$lib/objects/Product.js';
import { runtime } from '$lib/server/smrt.js';

export const POST = mountMcpAppRoute({
  runtime,
  models: [Product],
  requiredScopes: ['products.read'],
  effects: ['read'],
});`,
  },
  {
    id: 'cli',
    label: 'Branded CLI',
    summary:
      'Expose discovered model actions as a distributable CLI or stdio MCP bridge for local and remote operators.',
    language: 'bash',
    code: `# Generated operator commands from @smrt({ cli: true })
smrt product:list
smrt product:create --name "Field Recorder" --price 299.99`,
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
      'Three separate planes: read-only dev MCP, principal-bound server MCP & CLI, and human-supervised browser WebMCP.',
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
      'Durable background jobs, checkpointed AI workflows, signed outbound webhooks, and explicitly badged experimental approval ledgers.',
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
  const [activeSurface, setActiveSurface] = useState<string>('db');
  const currentTab =
    SURFACE_TABS.find((tab) => tab.id === activeSurface) ?? SURFACE_TABS[0];

  return (
    <Layout
      title={siteConfig.title}
      description="smrt is a TypeScript framework for agentic software. Define an application object once with @smrt() and expose persistence, REST, CLI, MCP, and browser UI under one set of permissions."
    >
      <header className={styles.heroBanner}>
        <div className="container">
          <div className={styles.heroInner}>
            <span className={styles.heroEyebrow}>
              TypeScript framework · MIT licensed
            </span>
            <Heading as="h1" className={styles.heroTitle}>
              One typed model for people and agents.
            </Heading>
            <p className={styles.heroSubtitle}>
              Define an application object once with <code>@smrt()</code>. smrt
              generates the database schema, REST routes, CLI commands, MCP
              tools, and browser screens—under one set of permissions.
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
                to="/domains"
              >
                Explore domains
              </Link>
            </div>
            <div className={styles.cliPill}>
              <code>npx -y @happyvertical/smrt-cli kitchen my-app</code>
            </div>
          </div>
        </div>
      </header>

      <main>
        <section className={styles.surfacesSection}>
          <div className="container">
            <div className={styles.sectionHeader}>
              <span className={styles.sectionEyebrow}>
                One @smrt() model -&gt; 6 surfaces
              </span>
              <Heading as="h2">Define once, expose deliberately</Heading>
              <p className={styles.sectionLead}>
                A model does not become publicly writable just because it
                exists. Each <code>@smrt()</code> declaration chooses which
                surfaces to publish and under which permissions.
              </p>
            </div>

            <div className={styles.surfacesGrid}>
              <div className={styles.modelColumn}>
                <div className={styles.panelLabel}>Application model</div>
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

        <HomepageFeatures />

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
