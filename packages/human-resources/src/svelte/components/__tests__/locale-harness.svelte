<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { EmployeeFormValues, EmployeeView } from '../../types.js';
import EmployeeForm from '../EmployeeForm.svelte';
import EmployeeList from '../EmployeeList.svelte';

let {
  store,
  onsubmit,
}: { store: I18nStore; onsubmit: (value: EmployeeFormValues) => void } =
  $props();
setI18nContext(store);
const employees: EmployeeView[] = [
  {
    id: 'employee-1',
    displayName: 'Ada Own Name',
    employeeNumber: 'E-100',
    position: 'Joiner',
    workerType: 'custom-worker-type',
    status: 'active',
    startedOn: '2025-04-01',
  },
];
</script>
<main lang={store.locale} dir={store.locale === 'ar' ? 'rtl' : 'ltr'}>
<EmployeeList {employees} />
<EmployeeForm {onsubmit} today="2025-04-01" />
</main>
