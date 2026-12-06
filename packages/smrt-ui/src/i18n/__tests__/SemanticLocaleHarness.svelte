<script lang="ts">
import ConfidenceBadge from '../../components/display/ConfidenceBadge.svelte';
import ToastViewport from '../../components/feedback/ToastViewport.svelte';
import { createToaster } from '../../components/feedback/toast.js';
import Combobox from '../../components/forms/Combobox.svelte';
import FilePicker from '../../components/forms/FilePicker.svelte';
import RangeSlider from '../../components/forms/RangeSlider.svelte';
import SegmentedControl from '../../components/forms/SegmentedControl.svelte';
import Slider from '../../components/forms/Slider.svelte';
import ColorSchemeToggle from '../../themes/components/ColorSchemeToggle.svelte';
import ThemeSwitcher from '../../themes/components/ThemeSwitcher.svelte';
import ThemeProvider from '../../themes/ThemeProvider.svelte';
import { messageCatalog } from '../catalog.js';
import { createI18nContext, setI18nContext } from '../context.svelte.js';

function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
  };
}
const notifications = createToaster({ duration: 0 });
notifications.show({ message: 'Caller notification' });
notifications.show({
  message: 'Please fill out this field.',
  messageKey: 'ui.form_validation.required',
  title: 'Theme',
  titleKey: 'ui.theme_switcher.label',
  action: { label: 'Close modal', labelKey: 'ui.modal.close', run() {} },
});
const store = setI18nContext(createI18nContext(snapshot('es')));
</script>
<button onclick={()=>store.snapshot=snapshot(store.locale==='es'?'en':'es')}>Switch</button>
<ConfidenceBadge confidence={82} />
<ConfidenceBadge confidence={25} aria-label="Caller confidence" />
<Combobox label="Caller choice" options={[{value:'a',label:'Caller A'}]} required />
<SegmentedControl label="Caller segments" options={[{value:'a',label:'Caller option'}]} required />
<ThemeProvider><ColorSchemeToggle variant="segmented" /><ThemeSwitcher /><ThemeSwitcher label="Caller theme" /></ThemeProvider>

<Slider label="Caller quantity" value={12.5} step={0.1} showInput unit="kg" />
<RangeSlider label="Caller range" value={{min:12.5,max:25.5}} step={0.1} unit="kg" />
<FilePicker label="Caller files" multiple />
<ToastViewport toaster={notifications} />
