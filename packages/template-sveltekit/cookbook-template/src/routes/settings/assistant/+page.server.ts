import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// The assistant tools and shared help point owners at `/settings/assistant`
// (the shell's own Assistant settings). The cookbook runtime keeps its
// Connect AI choices on Settings, so send the owner there instead of a 404.
export const load: PageServerLoad = () => {
  redirect(307, '/settings#connect-ai');
};
