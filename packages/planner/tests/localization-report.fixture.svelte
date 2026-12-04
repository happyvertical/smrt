<script lang="ts">
import {untrack} from 'svelte';
import {setI18nContext,type I18nStore} from '@happyvertical/smrt-ui/i18n';
import ReportConfirmation from '../../reports/src/svelte/ReportConfirmation.svelte';
import {proposal as source,saved} from '../../reports/src/svelte/preview-data.js';
let {store,project=true}: {store:I18nStore;project?:boolean}=$props();
setI18nContext(untrack(()=>store));
const proposal={...source,spec:{...source.spec,description:'Original editorial description'}};
const displayDescription=$derived(project ? store.t('planner.copy.field_over_value_c6d57f',{field:'Total amount',value:'500'}) : undefined);
</script>
<ReportConfirmation {proposal} {displayDescription} confirm={async()=>saved} />
