<script lang="ts">
import InvoicePreparation from '#lib/components/InvoicePreparation.svelte';
import TransactionPrint from '#lib/components/TransactionPrint.svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
</script>

{#if data.draftInvoice}
  {#key `${data.draftInvoice.sale.model}/${data.draftInvoice.sale.id}`}
    <InvoicePreparation
      {...data.draftInvoice}
      paper={data.paper}
      backHref={data.backHref}
    />
  {/key}
{:else}
  <TransactionPrint
    document={data.document}
    kind={data.kind}
    issues={data.issues}
    paper={data.paper}
    paperHrefs={data.paperHrefs}
    backHref={data.backHref}
  />
{/if}
