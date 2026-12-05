<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import type {
  EmployeeFormValues,
  EmployeeView,
  PersonQualificationView,
} from '../../types.js';
import EmployeeForm from '../EmployeeForm.svelte';
import EmployeeList from '../EmployeeList.svelte';
import PersonQualifications from '../PersonQualifications.svelte';

const defaultEmployees: EmployeeView[] = [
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
const {
  store,
  onsubmit,
  employees = defaultEmployees,
  qualifications,
  onSelectEmployee,
  onSelectQualification,
}: {
  store: I18nStore;
  onsubmit?: (value: EmployeeFormValues) => void;
  employees?: EmployeeView[];
  qualifications?: PersonQualificationView[];
  onSelectEmployee?: (id: string) => void;
  onSelectQualification?: (id: string) => void;
} = $props();
setI18nContext(untrack(() => store));
</script>
<main lang={store.locale} dir={store.locale === 'ar' ? 'rtl' : 'ltr'}>
<EmployeeList {employees} onselect={onSelectEmployee} />
{#if qualifications}
  <PersonQualifications {qualifications} onselect={onSelectQualification} />
{/if}
{#if onsubmit}
  <EmployeeForm {onsubmit} today="2025-04-01" />
{/if}
</main>
