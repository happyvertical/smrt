<script lang="ts">
import { P } from '../../i18n/strings.playground.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import PermissionPicker from '../../components/permissions/PermissionPicker.svelte';

const permissions = [
  { slug: 'projects.read', name: 'View projects', category: 'Projects' },
  { slug: 'projects.update', name: 'Update projects', category: 'Projects' },
  {
    slug: 'tenant.settings.read',
    name: 'View workspace settings',
    description: 'Review the active workspace configuration.',
    category: 'Workspace',
  },
  {
    slug: 'tenant.settings.manage',
    name: 'Manage workspace settings',
    category: 'Workspace',
  },
];
</script>

<form>
  <PermissionPicker
    {permissions}
    selected={['projects.read', 'tenant.settings.read']}
    description={t(P['ui.playground.choose_the_capabilities_assigned_to_this_role'])}
  />
</form>
