import { describe, expect, it } from 'vitest';

import { TRANSPORT_STATUS, type TransportPath } from '../src/index.js';

describe('@libcon/transport package skeleton', () => {
  it('reports that it is a skeleton', () => {
    expect(TRANSPORT_STATUS).toBe('skeleton');
  });

  it('knows the two connection paths', () => {
    const paths: TransportPath[] = ['webrtc', 'relay'];
    expect(paths).toHaveLength(2);
  });
});
