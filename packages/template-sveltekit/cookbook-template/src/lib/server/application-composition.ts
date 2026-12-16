import { app } from 'virtual:smrt-cookbook-app';

/** Tenant bootstrap uses the same initial policy as the application. */
export function appCookbook(_root: string) {
  return Promise.resolve(app.cookbook);
}
