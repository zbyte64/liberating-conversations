import { describe, expect, it } from 'vitest';

import { MCP_BRIDGE_STATUS, type Capability } from '../src/index.js';

describe('@libcon/mcp-bridge package skeleton', () => {
  it('reports that it is a skeleton', () => {
    expect(MCP_BRIDGE_STATUS).toBe('skeleton');
  });

  it('lists the grantable non-host capability scopes', () => {
    const scopes: Capability[] = ['observe', 'contribute', 'organize', 'facilitate', 'design'];
    expect(scopes).toContain('facilitate');
  });
});
