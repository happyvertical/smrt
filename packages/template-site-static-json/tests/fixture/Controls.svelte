<script>
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { siteSnapshot } from '../../template/src/lib/i18n/catalog.js';
  const i18n = useI18n();
</script>
<button onclick={() => {
  i18n.snapshot = { locale: 'es', messages: {
    ...siteSnapshot('es').messages,
    'static_site.weather.current': 'Tiempo actual',
    'static_site.home.latest': 'Noticias de la comunidad '.repeat(12),
    'static_site.home.empty': 'Todavía no hay noticias. '.repeat(12),
    'static_site.home.title': '{siteName} - Noticias',
  } };
  document.documentElement.dir = 'rtl';
}}>Expand RTL fixture</button>
