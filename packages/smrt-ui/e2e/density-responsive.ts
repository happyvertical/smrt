import { mount } from 'svelte';
import { isValidPreset } from '../src/themes/presets.js';

const target = document.getElementById('app')!;
const params = new URLSearchParams(location.search);
switch (params.get('surface')) {
  case 'preset': {
    const { default: Preset } = await import('./preset-density.svelte');
    const preset = params.get('preset') ?? '';
    const density = params.get('density');
    mount(Preset, {
      target,
      props: {
        preset: isValidPreset(preset) ? preset : 'native',
        density: density === 'compact' || density === 'touch' ? density : 'comfortable',
        inlineVariables: params.has('inline'),
      },
    });
    break;
  }
  case 'nested': {
    const inlineVariables = params.has('inline');
    if (!inlineVariables) await import('../src/themes/styles/native.css');
    const { default: NestedDensity } = await import('./nested-density.svelte');
    mount(NestedDensity, { target, props: { inlineVariables } });
    break;
  }
  case 'layout': {
    const { default: Layout } = await import('./page-layout.svelte');
    mount(Layout, { target });
    break;
  }
  case 'toolbar': {
    const { default: Toolbar } = await import(
      '../src/components/data/__tests__/toolbar-density.fixture.svelte',
    );
    const density = params.get('density');
    mount(Toolbar, {
      target,
      props: {
        density: density === 'touch' || density === 'inherit' ? density : 'comfortable',
      },
    });
    break;
  }
  case 'table': {
    const { default: Table } = await import(
      '../src/components/data/__tests__/responsive-table.fixture.svelte',
    );
    mount(Table, {
      target,
      props: {
        mode: params.get('mode') === 'scroll' ? 'scroll' : 'hide-columns',
      },
    });
    break;
  }
  case 'pager': {
    const { default: Pager } = await import(
      '../src/components/data/__tests__/pager-density.fixture.svelte',
    );
    mount(Pager, {
      target,
      props: { target: params.get('target') ?? '48px' },
    });
    break;
  }
  case 'segments': {
    const { default: Segments } = await import(
      '../src/components/forms/__tests__/segmented-posting.fixture.svelte',
    );
    mount(Segments, {
      target,
      props: {
        required: true,
        initial: params.get('initial') ?? 'one',
        named: !params.has('nameless'),
        outerDisabled: params.has('outerDisabled'),
      },
    });
    break;
  }
  case 'capture': {
    // No camera API, so CameraCapture renders its opt-in file-input picker,
    // which shares the `.action` sizing rule with the live-camera buttons.
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined,
    });
    const { default: Capture } = await import(
      '../src/components/forms/__tests__/capture-touch.fixture.svelte'
    );
    mount(Capture, {
      target,
      props: {
        density: params.get('density') === 'touch' ? 'touch' : 'comfortable',
        target: params.get('target') ?? '48px',
      },
    });
    break;
  }
  case 'choices': {
    const { default: Choices } = await import('./choice-posting.svelte');
    mount(Choices, { target });
    break;
  }
  case 'permissions': {
    const { default: PermissionPickerFixture } = await import(
      './permission-picker.svelte'
    );
    mount(PermissionPickerFixture, {
      target,
      props: {
        scheme: params.get('scheme') === 'dark' ? 'dark' : 'light',
        nativeContract: params.get('native-contract') === 'true',
      },
    });
    break;
  }
  default: {
    const { default: Density } = await import(
      '../src/components/forms/__tests__/touch-density.fixture.svelte',
    );
    mount(Density, {
      target,
      props: {
        density:
          params.get('density') === 'comfortable' ? 'comfortable' : 'touch',
        target: params.get('target') ?? '48px',
      },
    });
  }
}
