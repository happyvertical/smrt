<script>
  import '../../template/src/app.css';
  import SiteLocaleProvider from '../../template/src/lib/i18n/SiteLocaleProvider.svelte';
  import WeatherHeader from '../../template/src/lib/components/WeatherHeader.svelte';
  import Home from '../../template/src/routes/+page.svelte';
  import Controls from './Controls.svelte';
  let { initialLocale = 'en', populated = false } = $props();
  let locale = $state(initialLocale);
  const data = $derived({
    siteConfig: { name: 'Community', description: 'Editorial description' },
    articles: populated ? [{ title: 'Original article', description: 'Editorial content', category: 'news', slug: 'story', publish_date: '2026-01-02T01:00:00Z' }] : [],
    pagination: { totalPages: 1 }, timeZone: 'America/Edmonton',
  });
</script>
<button onclick={() => locale = locale === 'en' ? 'es' : 'en'}>Switch fixture locale</button>
<SiteLocaleProvider {locale}>
  <Controls />
  <WeatherHeader forecast={{ location: 'Edmonton', summary: 'Upstream clear', temperatureC: 1234.5 }} />
  <WeatherHeader forecast={{ temperatureF: 72.4 }} />
  <WeatherHeader forecast={{ temperatureC: 'invalid' }} />
  <WeatherHeader forecast={null} />
  <Home {data} />
</SiteLocaleProvider>
