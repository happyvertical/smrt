<script lang="ts">
import { P } from '../../i18n/strings.playground.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import Alert from '../../components/feedback/Alert.svelte';
import Checkbox from '../../components/forms/Checkbox.svelte';
import Input from '../../components/forms/Input.svelte';
import Select from '../../components/forms/Select.svelte';
import Switch from '../../components/forms/Switch.svelte';
import Tabs from '../../components/nav/Tabs.svelte';
import Badge from '../../components/ui/Badge.svelte';
import Button from '../../components/ui/Button.svelte';
import Card from '../../components/ui/Card.svelte';
import Chip from '../../components/ui/Chip.svelte';
import unstyledCss from '../../styles/unstyled.css?inline';

// Native checkbox, outside the catalogue, so the toggle itself is never stripped.
let styleless = $state(false);
let active = $state('overview');

// Svelte does not interpolate text inside a style element, so the stylesheet is
// appended to the document head imperatively while the toggle is on.
$effect(() => {
  if (!styleless) return;
  const style = document.createElement('style');
  style.setAttribute('data-smrt-styleless', '');
  style.textContent = unstyledCss;
  document.head.appendChild(style);
  return () => style.remove();
});
const tabs = $derived([
  { id: 'overview', label: t(P['ui.playground.overview']) },
  { id: 'activity', label: t(P['ui.playground.activity']) },
  { id: 'settings', label: t(P['ui.playground.settings']) },
]);
</script>



<div class="smrt-styleless-preview__root" data-smrt-component="StylelessPreview">
  <header>
    <div>
      <p class="smrt-styleless-preview__eyebrow" data-smrt-part="label">{t(P['ui.playground.styleless_mode'])}</p>
      <h4>{t(P['ui.playground.layout_kept_look_removed'])}</h4>
    </div>
    <label class="smrt-styleless-preview__toggle" data-smrt-part="label">
      <input type="checkbox" bind:checked={styleless} />{t(P['ui.playground.apply_unstyled_css'])}</label>
  </header>

  <p class="smrt-styleless-preview__note" data-smrt-part="description">{t(P['ui.playground.with_the_toggle_on_every_component_below_keeps_its_layout_and_loses_its_themed_look_the_page_chrome_'])}</p>

  <div class="smrt-styleless-preview__catalogue" data-smrt-part="body">
    <section>
      <h5>{t(P['ui.playground.buttons_and_badges'])}</h5>
      <div class="smrt-styleless-preview__row" data-smrt-part="row">
        <Button>{t(P['ui.playground.primary'])}</Button>
        <Button variant="secondary">{t(P['ui.playground.secondary'])}</Button>
        <Badge>{t(P['ui.playground.draft'])}</Badge>
        <Chip label={t(P['ui.playground.filter'])} />
      </div>
    </section>

    <section>
      <h5>{t(P['ui.playground.card'])}</h5>
      <Card>
        {#snippet header()}<strong>{t(P['ui.playground.workspace'])}</strong>{/snippet}
        <p>{t(P['ui.playground.card_body_text_keeps_its_spacing_and_flow'])}</p>
        {#snippet footer()}<Button size="sm">{t(P['ui.playground.open'])}</Button>{/snippet}
      </Card>
    </section>

    <section>
      <h5>{t(P['ui.playground.alert'])}</h5>
      <Alert title={t(P['ui.playground.information'])}>{t(P['ui.playground.the_index_refreshes_in_the_background'])}</Alert>
    </section>

    <section>
      <h5>{t(P['ui.playground.form_controls'])}</h5>
      <div class="smrt-styleless-preview__row" data-smrt-part="row">
        <Input name="styleless-name" placeholder={t(P['ui.playground.name'])} />
        <Select name="styleless-role">
          <option value="owner">{t(P['ui.playground.owner'])}</option>
          <option value="member">{t(P['ui.playground.member'])}</option>
        </Select>
        <Checkbox label={t(P['ui.playground.send_updates'])} />
        <Switch label={t(P['ui.playground.enable_alerts'])} />
      </div>
    </section>

    <section>
      <h5>{t(P['ui.playground.tabs'])}</h5>
      <Tabs {tabs} {active} onchange={(id) => (active = id)} />
    </section>
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-styleless-preview__root {
    display: grid;
    gap: var(--smrt-spacing-6);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-3);
    padding-bottom: var(--smrt-spacing-4);
  }
  h4, h5, p {
    margin: 0;
  }
  h5 {
    margin-bottom: var(--smrt-spacing-3);
  }
  .smrt-styleless-preview__toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
  }
  .smrt-styleless-preview__catalogue {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    gap: var(--smrt-spacing-5);
  }
  .smrt-styleless-preview__catalogue > section {
    display: grid;
    align-content: start;
    gap: var(--smrt-spacing-2);
  }
  .smrt-styleless-preview__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-3);
  }
}

@layer smrt.theme {
  .smrt-styleless-preview__root {
    color: var(--smrt-color-on-surface);
  }
  header {
    border-bottom: var(--smrt-hairline);
  }
  h4 {
    font: var(--smrt-typography-headline-small-font);
  }
  h5 {
    font: var(--smrt-typography-title-medium-font);
  }
  .smrt-styleless-preview__eyebrow {
    color: var(--smrt-color-primary);
    font: var(--smrt-typography-label-small-font);
    letter-spacing: .1em;
    text-transform: uppercase;
  }
  .smrt-styleless-preview__note {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-body-medium-font);
  }
}

</style>
