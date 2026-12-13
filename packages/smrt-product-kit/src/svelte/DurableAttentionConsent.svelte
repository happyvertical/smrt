<script lang="ts">
import type { DurableAttentionConsentProps } from './durable-attention-props.js';

export type Props = DurableAttentionConsentProps;

let { consent, labels }: Props = $props();
const headingId = $props.id();
</script>

<section aria-labelledby={headingId} data-smrt-component="DurableAttentionConsent">
  <h2 id={headingId}>{labels.heading}</h2>
  <dl>
    <dt>{labels.client}</dt>
    <dd>{consent.clientName}</dd>
    <dt>{labels.company}</dt>
    <dd>{consent.companyName}</dd>
  </dl>
  <p>{labels.readOnlyPurpose}</p>
  <p>{labels.duration(consent.expiresInSeconds)}</p>
  <p>{labels.survivesLogoutAndCompanySwitch}</p>
  <!-- Native POST to this page preserves the original authorization query. -->
  <form method="post">
    <input type="hidden" name="ticket" value={consent.ticket} />
    <button type="submit" name="decision" value="deny">{labels.cancel}</button>
    <button type="submit" name="decision" value="approve">{labels.approve}</button>
  </form>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.5rem 1rem;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  form {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }
}
</style>
