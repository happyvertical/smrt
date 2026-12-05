<script lang="ts">
import { M as B } from '../../lib/component-messages.js';

/**
 * Demo page showing SMRT "Define Once, Consume Everywhere" vision
 * Progressive customization: Auto-generated → Custom components
 */

import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import AutoForm from '../../lib/components/auto-generated/AutoForm.svelte';
import ProductCard from '../../lib/components/ProductCard.svelte';
import ProductForm from '../../lib/components/ProductForm.svelte';
import { M } from '../../lib/i18n.js';
import type { ProductData } from '../../lib/types';

const { t } = useI18n();

let currentTab = $state<'auto' | 'custom' | 'comparison'>('auto');

// Sample data for demonstration
const sampleProduct: ProductData = $state({
  name: 'Sample Widget',
  description: 'A demonstration product for the SMRT framework',
  category: 'Electronics',
  manufacturer: 'SMRT Industries',
  model: 'SW-2024',
  specifications: {
    weight: '2.5kg',
    dimensions: '10x8x3cm',
    warranty: '2 years',
  },
  tags: ['demo', 'widget', 'smrt'],
});

let autoFormData = $state({ ...sampleProduct });
let customFormData = $state({ ...sampleProduct });

function handleAutoSubmit(data: ProductData) {
  autoFormData = { ...data };
}

function handleCustomSubmit(data: ProductData) {
  customFormData = { ...data };
}
</script>

<div class="smrt-demo-page__root" data-smrt-component="DemoPage">
  <header class="smrt-demo-page__header" data-smrt-part="header">
    <h1>{t(M['products.demo_page.title'])}</h1>
    <p class="smrt-demo-page__subtitle" data-smrt-part="meta">
      {t(M['products.demo_page.subtitle'])}
    </p>
  </header>

  <nav class="smrt-demo-page__nav" data-smrt-part="nav">
    <Button
      variant={currentTab === 'auto' ? 'primary' : 'secondary'}
      onclick={() => currentTab = 'auto'}
    >
      {t(B["products.demo_page.auto_generated_ca381d"])}
    </Button>
    <Button
      variant={currentTab === 'custom' ? 'primary' : 'secondary'}
      onclick={() => currentTab = 'custom'}
    >
      {t(M['products.demo_page.custom_components_tab'])}
    </Button>
    <Button
      variant={currentTab === 'comparison' ? 'primary' : 'secondary'}
      onclick={() => currentTab = 'comparison'}
    >
      {t(B["products.demo_page.side_by_side"])}
    </Button>
  </nav>

  <main class="smrt-demo-page__content" data-smrt-part="body">
    {#if currentTab === 'auto'}
      <section class="smrt-demo-page__section" data-smrt-part="group">
        <h2>{t(M['products.demo_page.auto_generated_heading'])}</h2>
        <p class="smrt-demo-page__section-description" data-smrt-part="meta">
          {t(M['products.demo_page.auto_generated_description'])}
        </p>

        <div class="smrt-demo-page__grid" data-smrt-part="list">
          <div class="smrt-demo-page__column" data-smrt-part="item">
            <h3>{t(M['products.demo_page.generated_form_heading'])}</h3>
            <AutoForm
              data={autoFormData}
              title={t(M['products.demo_page.auto_form_title'])}
              onSubmit={handleAutoSubmit}
              onChange={(data) => autoFormData = { ...data }}
            />
          </div>

          <div class="smrt-demo-page__column" data-smrt-part="item">
            <h3>{t(M['products.demo_page.generated_display_heading'])}</h3>
            <ProductCard
              product={autoFormData}
              onEdit={() => {}}
            />
          </div>
        </div>
      </section>

    {:else if currentTab === 'custom'}
      <section class="smrt-demo-page__section" data-smrt-part="group">
        <h2>{t(M['products.demo_page.custom_components_heading'])}</h2>
        <p class="smrt-demo-page__section-description" data-smrt-part="meta">
          {t(M['products.demo_page.custom_components_description'])}
        </p>

        <div class="smrt-demo-page__grid" data-smrt-part="list">
          <div class="smrt-demo-page__column" data-smrt-part="item">
            <h3>{t(M['products.demo_page.custom_form_heading'])}</h3>
            <ProductForm
              product={customFormData}
              onSubmit={handleCustomSubmit}
            />
          </div>

          <div class="smrt-demo-page__column" data-smrt-part="item">
            <h3>{t(M['products.demo_page.custom_display_heading'])}</h3>
            <ProductCard
              product={customFormData}
              onEdit={() => {}}
            />
          </div>
        </div>
      </section>

    {:else if currentTab === 'comparison'}
      <section class="smrt-demo-page__section" data-smrt-part="group">
        <h2>{t(M['products.demo_page.progressive_heading'])}</h2>
        <p class="smrt-demo-page__section-description" data-smrt-part="meta">
          {t(M['products.demo_page.progressive_description'])}
        </p>

        <div class="smrt-demo-page__comparison-grid" data-smrt-part="list">
          <div class="smrt-demo-page__comparison-column" data-smrt-part="item">
            <h3>{t(B["products.demo_page.auto_generated_deb2a3"])}</h3>
            <div class="smrt-demo-page__feature-list" data-smrt-part="list">
              <div class="smrt-demo-page__feature" data-smrt-part="item">{t(M['products.demo_page.feature_zero_config'])}</div>
              <div class="smrt-demo-page__feature" data-smrt-part="item">{t(M['products.demo_page.feature_instant_ui'])}</div>
              <div class="smrt-demo-page__feature" data-smrt-part="item">{t(M['products.demo_page.feature_type_safe'])}</div>
              <div class="smrt-demo-page__feature" data-smrt-part="item">{t(M['products.demo_page.feature_prototyping'])}</div>
            </div>
            <AutoForm
              data={autoFormData}
              title={t(M['products.demo_page.simple_auto_form_title'])}
              readonly={true}
            />
          </div>

          <div class="smrt-demo-page__comparison-column" data-smrt-part="item">
            <h3>{t(M['products.demo_page.custom_components_label'])}</h3>
            <div class="smrt-demo-page__feature-list" data-smrt-part="list">
              <div class="smrt-demo-page__feature" data-smrt-part="item">{t(M['products.demo_page.feature_tailored_ux'])}</div>
              <div class="smrt-demo-page__feature" data-smrt-part="item">{t(M['products.demo_page.feature_business_workflows'])}</div>
              <div class="smrt-demo-page__feature" data-smrt-part="item">{t(M['products.demo_page.feature_advanced_interactions'])}</div>
              <div class="smrt-demo-page__feature" data-smrt-part="item">{t(B["products.demo_page.production_ready"])}</div>
            </div>
            <ProductForm
              product={customFormData}
              readonly={true}
            />
          </div>
        </div>
      </section>
    {/if}
  </main>

  <footer class="smrt-demo-page__footer" data-smrt-part="footer">
    <div class="smrt-demo-page__framework-info" data-smrt-part="body">
      <h4>{t(M['products.demo_page.benefits_heading'])}</h4>
      <ul>
        <li><strong>{t(M['products.demo_page.benefit_define_once_label'])}</strong> {t(M['products.demo_page.benefit_define_once_text'])}</li>
        <li><strong>{t(M['products.demo_page.benefit_auto_generate_label'])}</strong> {t(M['products.demo_page.benefit_auto_generate_text'])}</li>
        <li><strong>{t(M['products.demo_page.benefit_progressive_label'])}</strong> {t(M['products.demo_page.benefit_progressive_text'])}</li>
        <li><strong>{t(M['products.demo_page.benefit_type_safety_label'])}</strong> {t(M['products.demo_page.benefit_type_safety_text'])}</li>
        <li><strong>{t(M['products.demo_page.benefit_multiple_consumption_label'])}</strong> {t(M['products.demo_page.benefit_multiple_consumption_text'])}</li>
      </ul>
    </div>
  </footer>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-demo-page__root {
    min-height: 100vh;
  }
  .smrt-demo-page__header {
    padding: 2rem 1rem;
    margin-bottom: 2rem;
  }
  .smrt-demo-page__header h1 {
    margin: 0 0 0.5rem 0;
  }
  .smrt-demo-page__subtitle {
    margin: 0;
  }
  .smrt-demo-page__nav {
    display: flex;
    justify-content: center;
    gap: 1rem;
    margin-bottom: 2rem;
    padding: 0 1rem;
  }
  .smrt-demo-page__content {
    padding: 0 1rem 2rem;
  }
  .smrt-demo-page__section {
    max-width: 1200px;
    margin: 0 auto;
    padding: 2rem;
    margin-bottom: 2rem;
  }
  .smrt-demo-page__section-description {
    margin-bottom: 2rem;
  }
  .smrt-demo-page__grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2rem;
  }
  .smrt-demo-page__column h3 {
    margin-bottom: 1rem;
  }
  .smrt-demo-page__comparison-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2rem;
  }
  .smrt-demo-page__comparison-column {
    padding: 1.5rem;
  }
  .smrt-demo-page__comparison-column h3 {
    margin-bottom: 1rem;
  }
  .smrt-demo-page__feature-list {
    margin-bottom: 1.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .smrt-demo-page__footer {
    padding: 2rem;
    margin-top: 2rem;
  }
  .smrt-demo-page__framework-info {
    max-width: 800px;
    margin: 0 auto;
  }
  .smrt-demo-page__framework-info h4 {
    margin-bottom: 1rem;
  }
  .smrt-demo-page__framework-info ul {
    list-style: none;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
    gap: 0.75rem;
  }
  .smrt-demo-page__framework-info li {
    padding: 0.75rem;
  }
  @media (max-width: 768px) {
    .smrt-demo-page__grid,
    .smrt-demo-page__comparison-grid {
      grid-template-columns: 1fr;
    }
    .smrt-demo-page__nav {
      flex-direction: column;
      align-items: center;
    }
  }
}

@layer smrt.theme {
  .smrt-demo-page__root {
    background: linear-gradient(
      135deg,
      var(--smrt-color-primary) 0%,
      var(--smrt-color-primary-container) 100%
    );
    color: var(--smrt-color-on-surface);
  }
  .smrt-demo-page__header {
    text-align: center;
    background: color-mix(in srgb, var(--smrt-color-surface) 95%, transparent);
  }
  .smrt-demo-page__header h1 {
    font-size: var(--smrt-typography-display-medium-size, 2.5rem);
    font-weight: var(--smrt-typography-weight-bold, 700);
    color: var(--smrt-color-on-surface);
  }
  .smrt-demo-page__subtitle {
    font-size: var(--smrt-typography-body-large-size, 1.125rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-demo-page__section {
    background: color-mix(in srgb, var(--smrt-color-surface) 95%, transparent);
    border-radius: var(--smrt-radius-xl, 1rem);
  }
  .smrt-demo-page__section-description {
    font-size: var(--smrt-typography-body-large-size, 1rem);
    color: var(--smrt-color-on-surface-variant);
    text-align: center;
  }
  .smrt-demo-page__column h3 {
    text-align: center;
    color: var(--smrt-color-on-surface);
  }
  .smrt-demo-page__comparison-column {
    background: var(--smrt-color-surface-container-low);
    border-radius: var(--smrt-radius-md, 0.5rem);
    border: var(--smrt-hairline);
  }
  .smrt-demo-page__comparison-column h3 {
    text-align: center;
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
  }
  .smrt-demo-page__feature {
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    color: var(--smrt-color-on-surface);
  }
  .smrt-demo-page__footer {
    background: color-mix(in srgb, var(--smrt-color-surface) 95%, transparent);
  }
  .smrt-demo-page__framework-info {
    text-align: center;
  }
  .smrt-demo-page__framework-info h4 {
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    color: var(--smrt-color-on-surface);
  }
  .smrt-demo-page__framework-info li {
    background: var(--smrt-color-surface-container);
    border-radius: var(--smrt-radius-sm, 0.375rem);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
  }
  @media (max-width: 768px) {
    .smrt-demo-page__header h1 {
      font-size: var(--smrt-typography-headline-large-size, 2rem);
    }
  }
}

</style>