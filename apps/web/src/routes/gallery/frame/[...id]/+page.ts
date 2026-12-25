import { error } from '@sveltejs/kit';

import type { ExampleVariant } from '@libcon/examples';

import { builderScenario } from '#lib/gallery/builder-scenarios';
import { resolveScreenFrame } from '#lib/gallery/frames';
import { parseScreenId } from '#lib/gallery/screen-id';

import type { PageLoad } from './$types';

export const load: PageLoad = ({ params, url }) => {
  const screen = parseScreenId(params.id);
  if (screen === null) error(404, 'Unknown gallery screen');
  const variant: ExampleVariant = url.searchParams.get('variant') === 'stress' ? 'stress' : 'base';
  if (screen.kind === 'room') {
    if (resolveScreenFrame(screen, variant) === undefined) {
      error(404, 'No example frame for that screen');
    }
  } else if (builderScenario(screen.scenario) === undefined) {
    error(404, 'No builder scenario for that screen');
  }
  return { screen, variant };
};
