<script>
  import Layout from '../../template/src/routes/+layout.svelte';
  import Home from '../../template/src/routes/+page.svelte';

  let { layoutData, pageData } = $props();
</script>

<Layout data={layoutData}>
  <Home data={pageData} />
</Layout>
