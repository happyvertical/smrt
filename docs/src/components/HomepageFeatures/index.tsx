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
    eyebrow: '01 · Single source of truth',
    title: 'Stop rewriting interfaces per surface',
    description: (
      <>
        Define a class extending <code>SmrtObject</code> with{' '}
        <code>@smrt()</code> once. smrt derives SQLite, PostgreSQL, and DuckDB
        schemas, allowlist-scoped REST endpoints, branded CLI commands, MCP
        tools, and reactive browser collections from the same manifest.
      </>
    ),
    mechanics:
      'SmrtObject · @smrt({ api, mcp, cli }) · @happyvertical/smrt-web',
  },
  {
    eyebrow: '02 · Governed AI operations',
    title: 'Stop flying blind on AI calls and prompts',
    description: (
      <>
        Every call writes a usage row in <code>_smrt_ai_usage</code> linked to
        runs, opt-in transcripts, and evaluations. Route quality tiers across
        ordered fallback chains and compare prompt versions with{' '}
        <code>smrt ai:compare</code>.
      </>
    ),
    mechanics:
      '_smrt_ai_* · @happyvertical/smrt-prompts · @happyvertical/smrt-inference',
  },
  {
    eyebrow: '03 · Supervised agent boundaries',
    title: 'Stop letting agents edit UI without review',
    description: (
      <>
        smrt separates read-only dev knowledge (<code>smrt-dev-mcp</code>) from
        principal-bound server MCP (<code>smrt-app-mcp</code>) and browser
        WebMCP. <code>&lt;Form webmcp&gt;</code> stages edits for explicit human
        apply or undo in <code>&lt;StagedControlReview&gt;</code>.
      </>
    ),
    mechanics:
      'smrt-dev-mcp · smrt-app-mcp · <Form webmcp> · <StagedControlReview>',
  },
  {
    eyebrow: '04 · Isolation & schema parity',
    title: 'Stop fighting tenant leaks and DB drift',
    description: (
      <>
        Run in-process SQLite, DuckDB, or PGlite in tests and deploy to
        PostgreSQL with row-level tenancy, package-qualified STI discriminators,
        explicit migrations, and zero runtime application DDL.
      </>
    ),
    mechanics:
      '@happyvertical/smrt-tenancy · @happyvertical/smrt-vitest · smrt db:status --parity',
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
            One typed model graph keeps data, permissions, AI telemetry, and
            human-supervised agent tools aligned as your application grows.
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
