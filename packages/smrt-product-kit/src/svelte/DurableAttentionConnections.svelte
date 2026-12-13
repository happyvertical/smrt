<script lang="ts">
import type { DurableAttentionConnectionsProps } from './durable-attention-props.js';

export type Props = DurableAttentionConnectionsProps;

let { clientName, connections, labels }: Props = $props();
const headingId = $props.id();
</script>

<section aria-labelledby={headingId} data-smrt-component="DurableAttentionConnections">
  <h2 id={headingId}>{labels.heading}</h2>
  {#if connections.length === 0}
    <p>{labels.empty}</p>
  {:else}
    <p>{clientName}</p>
    <ul>
      {#each connections as connection (connection.id)}
        {@const company = connection.companyName ?? labels.unavailableCompany}
        <li>
          <strong>{company}</strong>
          <dl>
            {#if connection.createdAt}
              <dt>{labels.created}</dt>
              <dd><time datetime={connection.createdAt}>{labels.formatDate(connection.createdAt)}</time></dd>
            {/if}
            <dt>{labels.expires}</dt>
            <dd><time datetime={connection.expiresAt}>{labels.formatDate(connection.expiresAt)}</time></dd>
            {#if connection.revokedAt}
              <dt>{labels.revoked}</dt>
              <dd><time datetime={connection.revokedAt}>{labels.formatDate(connection.revokedAt)}</time></dd>
            {/if}
          </dl>
          {#if !connection.revokedAt}
            <form method="post">
              <input type="hidden" name="grantId" value={connection.id} />
              <button type="submit">{labels.revoke(company)}</button>
            </form>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  ul {
    display: grid;
    gap: 1rem;
  }
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.25rem 0.75rem;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
}
</style>
