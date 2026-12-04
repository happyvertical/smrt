import '@happyvertical/smrt-ui/themes/styles/all.css';
import { mount } from 'svelte';
import HostFixture from './HostFixture.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('Missing test host');
mount(HostFixture, {
  target,
  props: {
    initialPackageScope: new URLSearchParams(location.search).has('package'),
  },
});
