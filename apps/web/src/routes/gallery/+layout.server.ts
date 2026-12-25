import { error } from '@sveltejs/kit';
import { dev } from '$app/env';
import type { LayoutServerLoad } from './$types';

// The design review gallery is a development tool: it imports the example sessions and
// renders every structure frame. Production builds answer 404 and never link to it.
export const prerender = false;

export const load: LayoutServerLoad = () => {
  if (!dev) error(404, 'Not found');
  return {};
};
