<script lang="ts">
import { plannerCount } from '../i18n/count.js';
import {
  presentPackageDescription,
  presentPackageLabel,
} from '../i18n/packages.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

// One package: its models, dependencies and the tools that connect to it.
// The static app's `/packages/[id]/` route and the mounted `Planner`'s
// `#/packages/<id>/` both render this, so a feature's package link resolves
// in either.
import { exposedModels, getPackage } from '../catalog/index.ts';
import { presentModelLabel } from '../i18n/models.js';
import { appHref } from '../planner/app.svelte.ts';
import ConnectTools from './ConnectTools.svelte';

interface PackagePageProps {
  /** The catalog package id (`commerce`). */
  id: string;
  /** Where "Unknown package" leads back to. */
  backHref?: string;
}

let { id, backHref }: PackagePageProps = $props();

const pkg = $derived(getPackage(id));
</script>

{#if pkg}
  <main data-smrt-component="PackagePage">
    <header>
      <h1>{presentPackageLabel(pkg.id, i18n)}</h1>
      <p class="smrt-package-page__meta" data-smrt-part="meta"><code>{pkg.packageName}@{pkg.version}</code></p>
      <p>{presentPackageDescription(pkg, i18n)}</p>
      {#if pkg.dependencies.length}
        <p class="smrt-package-page__meta" data-smrt-part="meta">
          {i18n.t(M["planner.copy.needs_771ff6"])}
          {#each pkg.dependencies as dependency, i (dependency)}
            {#if i > 0},
            {/if}<a href={appHref(`/packages/${dependency}/`)}>{presentPackageLabel(dependency, i18n)}</a>
          {/each}
        </p>
      {/if}
    </header>

    <section>
      <h2>{i18n.t(M["planner.copy.models_d17d2d"])}</h2>
      <ul>
        {#each exposedModels(pkg) as model (model.id)}
          <li>
            <a href={appHref(`/m/${pkg.id}/${model.name}/`)}>{presentModelLabel(model, i18n)}</a>
            <span class="smrt-package-page__meta" data-smrt-part="meta">{plannerCount(model.fields.filter((f) => !f.system).length, 'fields', i18n.locale, i18n.t)}</span>
          </li>
        {/each}
      </ul>
    </section>

    <ConnectTools models={pkg.models} />
  </main>
{:else}
  <main data-smrt-component="PackagePage">
    <h1>{i18n.t(M["planner.copy.unknown_package_beb74b"])}</h1>
    <p>{i18n.t(M["planner.copy.no_package_is_called_2c983a"])} <code>{id}</code>.{#if backHref} <a href={backHref}>{i18n.t(M["planner.copy.back_to_the_planner_0438af"])}</a>{/if}</p>
  </main>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  main {
    display: grid;
    gap: var(--smrt-spacing-6);
    width: min(100%, 72rem);
    margin-inline: auto;
    padding: var(--smrt-spacing-6);
  }
  header,
  section {
    display: grid;
    gap: var(--smrt-spacing-2);
    justify-items: start;
  }
  h1,
  h2,
  p {
    margin: 0;
  }
  ul {
    display: grid;
    gap: var(--smrt-spacing-1);
    margin: 0;
    padding-left: var(--smrt-spacing-5);
  }
}

@layer smrt.theme {
  .smrt-package-page__meta {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
