<script lang="ts">
import TransactionPrint from '#lib/components/TransactionPrint.svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
</script>

  <TransactionPrint
    document={data.document}
    kind={data.kind}
    issues={data.issues}
    paper={data.paper}
    paperHrefs={data.paperHrefs}
    backHref={data.backHref}
  />
