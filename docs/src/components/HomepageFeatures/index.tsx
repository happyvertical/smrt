import Heading from '@theme/Heading';
import type { ReactNode } from 'react';
import styles from './styles.module.css';

type FeatureItem = {
  eyebrow: string;
  title: string;
  description: ReactNode;
  mechanics: string;
};

const FeatureList: FeatureItem[] = [
  {
    eyebrow: '01 · Agent permissions',
    title: 'How do we control what an agent is allowed to do?',
    description: (
      <>
        In-app assistants and external agents act under real user or bot
        principals, row-level tenant isolation, and explicit{' '}
        <code>toolScopes</code>. High-risk calls can require a human sign-off in{' '}
        <code>@happyvertical/smrt-approvals</code> before anything executes.
      </>
    ),
    mechanics: 'smrt-users · smrt-app-mcp (toolScopes) · smrt-approvals',
  },
  {
    eyebrow: '02 · Built-in assistant & harness',
    title: 'Do we have to build our own in-app assistant and agent loop?',
    description: (
      <>
        No. Drop in the route-aware <code>&lt;AssistantDock&gt;</code> connected
        to mounted forms and tables, run multi-step supervised jobs with{' '}
        <code>@happyvertical/smrt-harness</code>, and schedule domain agents
        through <code>@happyvertical/smrt-agents</code>.
      </>
    ),
    mechanics: 'smrt-chat/svelte (AssistantDock) · smrt-harness · smrt-agents',
  },
  {
    eyebrow: '03 · Single typed contract',
    title: 'Building every feature twice—once for screens, once for AI',
    description: (
      <>
        Define an object once with <code>@smrt()</code>. Database schemas,
        allowlist-scoped REST endpoints, CLI commands, server MCP tools, browser
        WebMCP tools, and Svelte form actions all stay aligned from one
        manifest.
      </>
    ),
    mechanics: 'SmrtObject · @smrt({ api, mcp, ai, cli }) · smrt-svelte',
  },
  {
    eyebrow: '04 · Supervised UI staging',
    title: 'Agents changing data silently with no review or undo',
    description: (
      <>
        Browser agents never overwrite a user&apos;s open screen silently.{' '}
        <code>&lt;Form webmcp&gt;</code> records agent proposals into{' '}
        <code>ControlInteractionRegistry</code>, and{' '}
        <code>&lt;StagedControlReview&gt;</code> makes a person apply or undo
        every edit.
      </>
    ),
    mechanics:
      '<Form webmcp> · <StagedControlReview> · ControlInteractionRegistry',
  },
  {
    eyebrow: '05 · Observable AI & reflection',
    title: "Every AI call disappears into logs you can't learn from",
    description: (
      <>
        Every model call records structured usage rows in{' '}
        <code>_smrt_ai_usage</code> tied to runs, layered prompts, and
        evaluations. Compare prompt versions via <code>smrt ai:compare</code>{' '}
        and route feedback into human-approved directive updates.
      </>
    ),
    mechanics: '_smrt_ai_* · smrt-prompts · smrt-inference · smrt-personas',
  },
  {
    eyebrow: '06 · Zero SaaS plumbing',
    title: 'Months of SaaS plumbing before you build your actual product',
    description: (
      <>
        Start on embedded SQLite, DuckDB, or PGlite and deploy to PostgreSQL
        with checked schema parity, multi-tenant isolation, RBAC/RLS, durable
        jobs, and opt-in domain modules.
      </>
    ),
    mechanics:
      'smrt-tenancy · smrt db:migrate · smrt db:status --parity · smrt-jobs',
  },
];

function Feature({ eyebrow, title, description, mechanics }: FeatureItem) {
  return (
    <article className={styles.featureCard}>
      <span className={styles.eyebrow}>{eyebrow}</span>
      <Heading as="h3" className={styles.cardTitle}>
        {title}
      </Heading>
      <p className={styles.cardDescription}>{description}</p>
      <code className={styles.mechanics}>{mechanics}</code>
    </article>
  );
}

export default function HomepageFeatures(): ReactNode {
  return (
    <section className={styles.features}>
      <div className="container">
        <div className={styles.sectionHeader}>
          <span className={styles.sectionEyebrow}>Why smrt</span>
          <Heading as="h2">Problems smrt eliminates</Heading>
          <p className={styles.sectionLead}>
            Build software where people, your built-in assistant, and outside
            agents share one set of permissions, review gates, and domain rules.
          </p>
        </div>
        <div className={styles.grid}>
          {FeatureList.map((props) => (
            <Feature key={props.title} {...props} />
          ))}
        </div>
      </div>
    </section>
  );
}
