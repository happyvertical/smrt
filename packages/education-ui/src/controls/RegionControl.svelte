<script lang="ts">
import type { ActivityLocatedItem } from '@happyvertical/smrt-education/activity';
import type { Snippet } from 'svelte';
import ChoiceControl from './ChoiceControl.svelte';
import SpatialBoard from './SpatialBoard.svelte';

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
  label="Map"
  {renderFigure}
  {review}
  {disabled}
  actionName={(item) => item.label}
  isActive={(item) => ids.includes(item.id)}
  onpick={toggle}
/>
<ChoiceControl label="Map regions" {options} {ids} {disabled} {review} multiple onchange={onchange} />
