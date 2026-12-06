<script lang="ts">
import { presentModelLabel } from '../i18n/models.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();
const numberFormat = $derived(new Intl.NumberFormat(i18n.locale));
// Executable examples and syntax remain unchanged in every language.
const syntax = { apiPath: '/api' };

import { Disclosure } from '@happyvertical/smrt-ui/ui';
import type { CatalogModel } from '../catalog/types.ts';

interface ConnectToolsProps {
  /** Models to describe, with the app's narrowed surfaces already applied. */
  models: CatalogModel[];
}

let { models }: ConnectToolsProps = $props();

const exposed = $derived(models.filter((m) => m.exposed));
</script>

<section class="smrt-connect-tools__root" aria-label={i18n.t(M["planner.copy.connect_other_tools_4461c4"])} data-smrt-component="ConnectTools">
<Disclosure title={i18n.t(M["planner.copy.connect_other_tools_4461c4"])}>
  <p class="smrt-connect-tools__lede" data-smrt-part="description">
    {i18n.t(M["planner.copy.for_connecting_other_software_or_an_ai_assistant_to_thi_408c42"])}
  </p>

  {#each exposed as model (model.id)}
    <article>
      <h3>{presentModelLabel(model, i18n)}</h3>
      <div class="smrt-connect-tools__grid" data-smrt-part="grid">
        <div>
          <h4>{i18n.t(M["planner.copy.rest_routes_66054d"])} <span>{numberFormat.format(model.rest.length)}</span></h4>
          <ul>
            {#each model.rest as route (route.method + route.path)}
              <li><code><b>{route.method}</b> {syntax.apiPath}{route.path}</code></li>
            {:else}
              <li class="smrt-connect-tools__none" data-smrt-part="empty">{i18n.t(M["planner.copy.none_dc937b"])}</li>
            {/each}
          </ul>
        </div>
        <div>
          <h4>{i18n.t(M["planner.copy.mcp_tools_1a32c9"])} <span>{numberFormat.format(model.mcp.length)}</span></h4>
          <ul>
            {#each model.mcp as tool (tool.name)}
              <li><code>{tool.name}</code></li>
            {:else}
              <li class="smrt-connect-tools__none" data-smrt-part="empty">{i18n.t(M["planner.copy.none_dc937b"])}</li>
            {/each}
          </ul>
        </div>
        <div>
          <h4>{i18n.t(M["planner.copy.cli_commands_a13cc6"])} <span>{numberFormat.format(model.cli.length)}</span></h4>
          <ul>
            {#each model.cli as command (command.name)}
              <li><code>{command.name}</code></li>
            {:else}
              <li class="smrt-connect-tools__none" data-smrt-part="empty">{i18n.t(M["planner.copy.none_dc937b"])}</li>
            {/each}
          </ul>
        </div>
        <div>
          <h4>
            {i18n.t(M["planner.copy.methods_869662"])} <span>{numberFormat.format(model.methods.filter((m) => m.aiCallable).length)}</span>
            {i18n.t(M["planner.copy.ai_callable_eae039"])}
          </h4>
          <ul>
            {#each model.methods as method (method.name)}
              <li>
                <code>{method.name}({method.parameters.join(', ')})</code>
                {#if method.aiCallable}<mark>{i18n.t(M["planner.copy.ai_11fb68"])}</mark>{/if}
              </li>
            {:else}
              <li class="smrt-connect-tools__none" data-smrt-part="empty">{i18n.t(M["planner.copy.none_dc937b"])}</li>
            {/each}
          </ul>
        </div>
      </div>
    </article>
  {:else}
    <p>{i18n.t(M["planner.copy.this_app_exposes_no_generated_rest_mcp_or_cli_surface_8a2710"])}</p>
  {/each}
</Disclosure>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-connect-tools__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  h3,
  h4,
  p {
    margin: 0;
  }
  article {
    display: grid;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-4);
  }
  .smrt-connect-tools__grid {
    display: grid;
    gap: var(--smrt-spacing-4);
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  }
  h4 span {
    padding: 0 var(--smrt-spacing-2);
  }
  ul {
    display: grid;
    gap: var(--smrt-spacing-1);
    margin: var(--smrt-spacing-2) 0 0;
    padding: 0;
    list-style: none;
  }
  code {
    overflow-wrap: anywhere;
  }
  mark {
    padding: 0 var(--smrt-spacing-1);
  }
}

@layer smrt.theme {
  .smrt-connect-tools__lede {
    color: var(--smrt-color-on-surface-variant);
  }
  article {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
  }
  h4 {
    font: var(--smrt-typography-title-small-font);
    letter-spacing: var(--smrt-typography-title-small-tracking);
    color: var(--smrt-color-on-surface-variant);
  }
  h4 span {
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-surface-variant);
  }
  code {
    font-size: 0.85rem;
  }
  .smrt-connect-tools__none {
    color: var(--smrt-color-on-surface-variant);
  }
  mark {
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-tertiary-container);
    color: var(--smrt-color-on-tertiary-container);
    font-size: 0.75rem;
  }
}

</style>
