<script lang="ts">
import type { ActivityLocatedItem } from '@happyvertical/smrt-education/activity';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import { L } from '../i18n/control-messages.js';
import ChoiceControl from './ChoiceControl.svelte';
import SpatialBoard from './SpatialBoard.svelte';

const { t } = useI18n();

let {
  options,
  ids,
  disabled,
  review,
  renderFigure,
  onchange,
}: {
  options: ActivityLocatedItem[];
  ids: string[];
  disabled: boolean;
  review: boolean;
  renderFigure?: Snippet;
  onchange: (ids: string[]) => void;
} = $props();

function toggle(item: ActivityLocatedItem) {
  onchange(
    options
      .filter((option) =>
        option.id === item.id
          ? !ids.includes(item.id)
          : ids.includes(option.id),
      )
      .map((option) => option.id),
  );
}
</script>

<SpatialBoard
  items={options}
  label={t(L['education-ui.controls.region.map'])}
  keyLabel={t(L['education-ui.controls.region.key'])}
  {renderFigure}
  {review}
  {disabled}
  actionName={(item, index) => t(L['education-ui.controls.region.marker'], { index, label: item.label })}
  isActive={(item) => ids.includes(item.id)}
  onpick={toggle}
/>
<ChoiceControl label={t(L['education-ui.controls.region.label'])} {options} {ids} {disabled} {review} multiple onchange={onchange} />
