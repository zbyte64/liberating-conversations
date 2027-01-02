/**
 * The tool input contract, checked for every tool there is: a field a tool does not take is
 * refused, and a field it takes is used. Both lists come from the code, so a new tool is covered
 * the moment it is registered.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { fakeRoom } from '../../transport/test/fake-relay.js';
import { connectInProcess } from '../src/client.js';
import { strictInput, strictSchema } from '../src/mcp/strict-input.js';
import { BridgePeer } from '../src/peer.js';

const MCP_DIR = fileURLToPath(new URL('../src/mcp/', import.meta.url));

type JsonSchema = Record<string, unknown>;

/** Every object schema in a JSON Schema that would let an unknown property through. */
function openObjects(schema: unknown, path: string): string[] {
  if (Array.isArray(schema))
    return schema.flatMap((entry, i) => openObjects(entry, `${path}/${i}`));
  if (schema === null || typeof schema !== 'object') return [];
  const node = schema as JsonSchema;
  const open =
    node['type'] === 'object' && node['additionalProperties'] === undefined ? [path] : [];
  return [
    ...open,
    ...Object.entries(node).flatMap(([key, value]) => openObjects(value, `${path}/${key}`)),
  ];
}

// An assembly's bridge has tools a people room does not (seats, joining a commitment).
describe.each(['people', 'agents'] as const)(
  'the input contract of every tool (%s)',
  (assembly) => {
    let peer: BridgePeer;
    let client: Client;
    beforeAll(async () => {
      peer = await BridgePeer.start({
        host: true,
        invite: {
          roomId: `strict-${assembly}`,
          roomKey: 'a'.repeat(43),
          relayUrl: `ws://relay.test/room/strict-${assembly}`,
          origin: 'http://app.test',
        },
        name: 'Claude',
        scope: [],
        relay: true,
        ...(assembly === 'agents' ? { assembly } : {}),
        webSocket: fakeRoom().factory,
      });
      client = await connectInProcess(peer, 'strict-client');
    });
    afterAll(async () => {
      await client.close();
      peer.close();
    });

    it('says in its schema, at every depth, that it takes no other field', async () => {
      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(70);
      expect(tools.flatMap((tool) => openObjects(tool.inputSchema, tool.name))).toEqual([]);
    });

    it('refuses an unknown field and names it', async () => {
      const { tools } = await client.listTools();
      const silent: string[] = [];
      for (const { name } of tools) {
        const result = await client.callTool({ name, arguments: { zzUnknown: 1 } });
        const text = JSON.stringify(result.content);
        if (result.isError !== true || !text.includes('zzUnknown')) silent.push(name);
      }
      expect(silent).toEqual([]);
    });

    it('tells the caller which fields the tool does take', async () => {
      const result = await client.callTool({
        name: 'vote',
        arguments: { artifactId: 'votes', noteFor: 'n', weight: 30 },
      });
      expect(result.isError).toBe(true);
      const text = JSON.stringify(result.content);
      expect(text).toContain('unknown field');
      expect(text).toContain('weight');
      expect(text).toContain('allocation');
    });
  },
);

/** Each `registerTool` call in the sources: its name, the fields it declares and those it reads. */
function registrations(): Array<{ name: string; declared: string[]; read: string[] | undefined }> {
  const found: Array<{ name: string; declared: string[]; read: string[] | undefined }> = [];
  for (const file of readdirSync(MCP_DIR)) {
    const source = ts.createSourceFile(
      file,
      readFileSync(`${MCP_DIR}${file}`, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'registerTool' &&
        node.arguments[0] !== undefined &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const name = node.arguments[0].text;
        const [, config, handler] = node.arguments;
        if (config === undefined || !ts.isObjectLiteralExpression(config)) {
          throw new Error(`${name}: write the tool's settings as an object literal`);
        }
        const input = config.properties.find(
          (entry): entry is ts.PropertyAssignment =>
            ts.isPropertyAssignment(entry) && entry.name.getText() === 'inputSchema',
        )?.initializer;
        if (input !== undefined && !ts.isObjectLiteralExpression(input)) {
          throw new Error(`${name}: write inputSchema as an object literal`);
        }
        const declared = (input?.properties ?? []).map((entry) => {
          if (entry.name === undefined) throw new Error(`${name}: inputSchema spreads a value`);
          return entry.name.getText();
        });
        if (handler === undefined || !ts.isArrowFunction(handler)) {
          throw new Error(`${name}: write the handler in place`);
        }
        const first = input === undefined ? undefined : handler.parameters[0]?.name;
        const read =
          first === undefined
            ? []
            : ts.isObjectBindingPattern(first)
              ? first.elements.map((entry) => (entry.propertyName ?? entry.name).getText())
              : undefined;
        found.push({ name, declared, read });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

describe('a field a tool declares', () => {
  it('is read by the tool', () => {
    const tools = registrations();
    expect(tools.length).toBeGreaterThan(70);
    // Lint reports a read field nothing uses; this finds the one that is never read at all.
    for (const { name, declared, read } of tools) {
      expect({ name, fields: read?.toSorted() }).toEqual({ name, fields: declared.toSorted() });
    }
  });
});

describe('closing a schema', () => {
  it('reaches objects inside arrays, unions, records and optional fields', () => {
    const inner = z.object({ a: z.string() });
    const input = strictInput({
      list: z.array(inner).readonly().optional(),
      either: z.union([z.string(), inner]).optional(),
      map: z.record(z.string(), inner).optional(),
    });
    for (const value of [
      { list: [{ a: 'x', b: 1 }] },
      { either: { a: 'x', b: 1 } },
      { map: { k: { a: 'x', b: 1 } } },
    ]) {
      expect(input.safeParse(value).success).toBe(false);
    }
    expect(input.safeParse({ list: [{ a: 'x' }], either: 'y', map: {} }).success).toBe(true);
    // The shared schema itself keeps ignoring what it does not know, as the wire needs.
    expect(inner.safeParse({ a: 'x', b: 1 }).success).toBe(true);
  });

  it('keeps checks and descriptions, and refuses a kind it does not know', () => {
    const text = strictInput({ text: z.string().min(2).describe('the words') });
    expect(text.safeParse({ text: 'a' }).success).toBe(false);
    expect(JSON.stringify(z.toJSONSchema(text))).toContain('the words');
    expect(() => strictSchema(z.map(z.string(), z.string()))).toThrow(/map/);
  });
});
