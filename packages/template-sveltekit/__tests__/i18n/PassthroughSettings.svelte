<script lang="ts">
// Stands in for the shell chrome (it needs the admin shell context).
let { children } = $props();
</script>
<main>{@render children?.()}</main>
