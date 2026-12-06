<script lang="ts">
import { P } from '../../i18n/strings.playground.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import {
  CountrySelect,
  CurrencySelect,
  Form,
  FormGroup,
  ProvinceSelect,
} from '../../components/forms/index.js';
import Button from '../../components/ui/Button.svelte';

let currency = $state('CAD');
let country = $state('CA');
let province = $state('ON');
let submitted = $state('');
</script>
<div class="smrt-code-selectors-preview__root" data-smrt-component="CodeSelectorsPreview">
  <p>{t(P['ui.playground.localized_country_and_currency_choices_province_choices_cover_canada_and_the_united_states_other_cou'])}</p>
  <Form onsubmit={(event) => { submitted = JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))); }}>
    <FormGroup label={t(P['ui.playground.currency'])}><CurrencySelect name="currency" bind:value={currency} /></FormGroup>
    <FormGroup label={t(P['ui.playground.country'])}><CountrySelect name="country" bind:value={country} /></FormGroup>
    <FormGroup label={t(P['ui.playground.province_state'])}><ProvinceSelect name="province" {country} bind:value={province} /></FormGroup>
    <Button type="submit">{t(P['ui.playground.inspect_values'])}</Button>
  </Form>
  <output aria-label={t(P['ui.playground.submitted_codes'])}>{submitted}</output>
</div>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-code-selectors-preview__root {
    display: grid;
    gap: 1rem;
    max-width: 40rem;
  }
  output {
    overflow-wrap: anywhere;
  }
}

@layer smrt.theme {
  .smrt-code-selectors-preview__root {
    color: var(--smrt-color-on-surface);
  }
}

</style>
