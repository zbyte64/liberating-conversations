import { error } from '@sveltejs/kit';

import { agentSkillFile } from '#lib/agent-skills';

import type { RequestHandler } from './$types';

/** Skill files name the instance's own origin, so they are built per request. */
export const prerender = false;

export const GET: RequestHandler = ({ params, url }) => {
  const text = agentSkillFile(params.path, url.origin);
  if (text === undefined) error(404, 'No such agent skill file');
  return new Response(text, {
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
};
