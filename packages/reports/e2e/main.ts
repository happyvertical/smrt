import { mount } from 'svelte';
import Harness from './DomainHarness.svelte';
mount(Harness, { target: document.getElementById('app')! });
