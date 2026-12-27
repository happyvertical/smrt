import Link from '@docusaurus/Link';
import Heading from '@theme/Heading';
import type { ReactNode } from 'react';
import styles from './styles.module.css';

type FeatureItem = {
  number: string;
  title: string;
  to: string;
  linkLabel: string;
  description: string;
};

const FeatureList: FeatureItem[] = [
  {
    number: '01',
    title: "Months of plumbing before you start the part that's yours",
    to: '/overview',
    linkLabel: 'Read the overview',
    description:
      'Accounts, roles, workspaces, orders, invoices, pages, media, email, chat, background jobs, and web, desktop, or mobile apps are already built to fit together—instead of gluing half a dozen separate libraries, services, and schemas together.',
  },
  {
    number: '02',
    title: 'Building everything twice — once for screens, once for agents',
    to: '/domains/core-data',
    linkLabel: 'Explore core data',
    description:
      'Describe a feature once. smrt turns it into your database table, the screens and forms people use, terminal commands, and the tools agents call—and every form comes with real actions so nothing drifts apart.',
  },
  {
    number: '03',
    title: '"How do we control what an agent is allowed to do?"',
    to: '/domains/agent-integration',
    linkLabel: 'See agent permissions',
    description:
      'An agent never gets free rein. Requests require sign-in by default, you choose which actions are exposed, every agent works as a real user or scoped bot account inside one workspace, and private fields stay hidden from AI prompts.',
  },
  {
    number: '04',
    title: "Agents changing data behind a person's back",
    to: '/domains/workflows-approvals',
    linkLabel: 'See workflows & approvals',
    description:
      'On a web page, an agent fills in the actual form on screen and stops so a person can look it over, click Apply, or Undo. On the server, sensitive actions can wait for someone to say yes—and every answer leaves a record.',
  },
  {
    number: '05',
    title: 'Building your own assistant and agent runner from scratch',
    to: '/domains/agent-integration',
    linkLabel: 'Explore assistant & runner',
    description:
      'smrt includes a built-in assistant that knows your data and procedures, turns screens into dashboards people can talk to, and operates opted-in forms, paired with a supervised background runner—while Claude, ChatGPT, browser agents, and CLIs connect through the same doors.',
  },
  {
    number: '06',
    title: "AI calls vanishing into logs you can't learn from",
    to: '/domains/ai-inference',
    linkLabel: 'Explore AI calls & evaluations',
    description:
      'Structured call, prompt, run, cost, and evaluation data is stored in your database—so you can govern spend, compare prompt and model evaluations on real runs, and review feedback before updating instructions (weight and adapter tuning is tracked on the roadmap / external studio).',
  },
];

function Feature({ number, title, to, linkLabel, description }: FeatureItem) {
  return (
    <Link to={to} className={styles.featureCard}>
      <span className={styles.eyebrow}>{number}</span>
      <Heading as="h3" className={styles.cardTitle}>
        {title}
      </Heading>
      <p className={styles.cardDescription}>{description}</p>
      <span className={styles.cardLink}>{linkLabel} -&gt;</span>
    </Link>
  );
}

export default function HomepageFeatures(): ReactNode {
  return (
    <section className={styles.features}>
      <div className="container">
        <div className={styles.sectionHeader}>
          <span className={styles.sectionEyebrow}>Why smrt</span>
          <Heading as="h2">Six headaches smrt takes off your plate.</Heading>
          <p className={styles.sectionLead}>
            Build agentic software where people, your built-in assistant, and
            outside agents work by the same rules.
          </p>
        </div>
        <div className={styles.grid}>
          {FeatureList.map((props) => (
            <Feature key={props.number} {...props} />
          ))}
        </div>
      </div>
    </section>
  );
}
