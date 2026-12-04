<script lang="ts">
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { formatLocalizedNumber } from '@happyvertical/smrt-ui/i18n/format';
  const i18n = useI18n();
  const { t } = i18n;

  function temperature(value: number) {
    return formatLocalizedNumber(value, { locale: i18n.locale, options: { maximumFractionDigits: 0 } });
  }

  // Local WeatherHeader shim — was previously imported from
  // `@happyvertical/smrt-svelte` but that package no longer ships the
  // component (it was removed before the 0.24.x baseline this template
  // pins). Inlining a minimal renderer here keeps the scaffold buildable
  // and gives consumers a starting point to customize.
  //
  // The shape of `forecast` follows what the caelus workflow writes into
  // the data layer; if your project pulls a different upstream, update
  // this component to match.
  type Forecast = {
    location?: string;
    summary?: string;
    temperatureC?: number;
    temperatureF?: number;
    iconUrl?: string;
  } | null | undefined;

  let { forecast }: { forecast: Forecast } = $props();
</script>

{#if forecast}
  <div class="weather-header" role="group" aria-label={t('static_site.weather.current')}>
    {#if forecast.iconUrl}
      <img src={forecast.iconUrl} alt="" class="icon" />
    {/if}
    {#if forecast.location}
      <span class="location">{forecast.location}</span>
    {/if}
    {#if forecast.summary}
      <span class="summary">{forecast.summary}</span>
    {/if}
    {#if typeof forecast.temperatureC === 'number' && Number.isFinite(forecast.temperatureC)}
      <span class="temp">{temperature(forecast.temperatureC)}{t('static_site.weather.celsius')}</span>
    {:else if typeof forecast.temperatureF === 'number' && Number.isFinite(forecast.temperatureF)}
      <span class="temp">{temperature(forecast.temperatureF)}{t('static_site.weather.fahrenheit')}</span>
    {/if}
  </div>
{/if}

<style>
  .weather-header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0;
    font-size: 0.875rem;
    color: var(--color-neutral-gray700, #4b5563);
  }
  .icon {
    width: 1.5rem;
    height: 1.5rem;
  }
  .location,
  .summary,
  .temp {
    line-height: 1.2;
  }
</style>
