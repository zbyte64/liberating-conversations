/**
 * MCP tools for inviting members and guests, binding member codes, and host moderation.
 */
import { randomBytes } from 'node:crypto';

import { z } from 'zod';

import { commandFields } from '@libcon/protocol';
import { invitedPeerId, seatHash, seatSecretFromBytes } from '@libcon/engine';

import { RELAY_RULE, type McpContext } from './shared.js';

export function registerInviteTools(ctx: McpContext): void {
  const { peer, server, run, ok } = ctx;

  server.registerTool(
    'invite_member',
    {
      title: 'Invite a member',
      description:
        'Mint a personal member and a private member code (host:admit). Returns { peer, name, code, link }: the 64-hex code is the person’s secret (give it privately, never in shared storage or chat); link is the personal invite link, or null in headless mode where no relay serves the room.',
      inputSchema: { name: commandFields.name },
    },
    async ({ name }) => {
      const code = seatSecretFromBytes(new Uint8Array(randomBytes(32)));
      const seat = seatHash(code);
      const memberPeer = invitedPeerId(seat);
      const trimmed = name.trim();
      const result = await run({ type: 'inviteMember', name: trimmed, seat });
      if (!result.ok) return result.result;
      return ok({
        peer: memberPeer,
        name: trimmed,
        code,
        link: peer.personalLink(code),
      });
    },
  );

  server.registerTool(
    'invite_guest',
    {
      title: 'Invite a guest respondent',
      description:
        'Invite someone outside the room to answer one artifact of the current step (host:admit). Returns { peer, name, code, link }: the 64-hex code is the guest’s secret (give it privately); link is the one-artifact guest link (#k=…&g=…), or null in headless mode. The guest sees only the ask, their own answer and an optional read-back of public values (readBack: an artifact id in the same step, or { stepId, artifactId }). Guests are never part of groups, quorums or counts and their answers are marked external. Deliver the ask through the person’s channel pointer-only.',
      inputSchema: {
        name: commandFields.name,
        artifactId: commandFields.artifactId,
        readBack: z
          .union([
            z.string(),
            z.object({
              stepId: commandFields.stepId.optional(),
              artifactId: commandFields.artifactId,
            }),
          ])
          .optional(),
      },
    },
    async ({ name, artifactId, readBack }) => {
      const stepId = peer.view.stepId;
      if (stepId === '') {
        return {
          isError: true,
          content: [{ type: 'text', text: 'invite_guest refused: no step is running' }],
        };
      }
      const code = seatSecretFromBytes(new Uint8Array(randomBytes(32)));
      const seat = seatHash(code);
      const guestPeer = invitedPeerId(seat);
      const trimmed = name.trim();
      const normalizedReadBack =
        readBack === undefined
          ? undefined
          : typeof readBack === 'string'
            ? { stepId, artifactId: readBack }
            : { stepId: readBack.stepId ?? stepId, artifactId: readBack.artifactId };
      const result = await run({
        type: 'inviteGuest',
        name: trimmed,
        seat,
        stepId,
        artifactId,
        ...(normalizedReadBack !== undefined ? { readBack: normalizedReadBack } : {}),
      });
      if (!result.ok) return result.result;
      return ok({
        peer: guestPeer,
        name: trimmed,
        code,
        link: peer.guestLink(code),
      });
    },
  );

  server.registerTool(
    'give_consent',
    {
      title: 'Record a guest’s consent',
      description:
        'Record a guest respondent’s consent to the consent sentence (relay; pass onBehalfOf with the guest’s peer id). Record consent only from the guest’s own recorded answer — never assume it from silence or a message you drafted. ' +
        RELAY_RULE,
      inputSchema: { onBehalfOf: commandFields.relayFor },
    },
    async ({ onBehalfOf }) => {
      const result = await run({ type: 'giveConsent', relayFor: onBehalfOf });
      return result.ok ? ok({ consented: onBehalfOf }) : result.result;
    },
  );

  server.registerTool(
    'member_for_code',
    {
      title: 'Find a member by code',
      description:
        'Resolve a member code pasted from the Artifact page to { peer, name } when seatHash(code) matches a roster member’s seat; otherwise an error. Use it to bind a contributor to the right member; never guess a binding.',
      inputSchema: { code: z.string().min(1) },
    },
    async ({ code }) => {
      const trimmed = code.trim();
      if (trimmed === '') {
        return {
          isError: true,
          content: [{ type: 'text', text: 'member_for_code refused: the code is empty' }],
        };
      }
      const seat = seatHash(trimmed);
      const member = peer.state.roster.find((candidate) => candidate.seat === seat);
      if (member === undefined) {
        return {
          isError: true,
          content: [
            { type: 'text', text: 'member_for_code refused: no roster member matches that code' },
          ],
        };
      }
      return ok({ peer: member.peer, name: member.name });
    },
  );
}

export function registerHostTools(ctx: McpContext): void {
  const { peer, server, run, ok } = ctx;

  server.registerTool(
    'admit_peer',
    {
      title: 'Admit a peer',
      description: 'Admit somebody waiting in the lobby (host:admit).',
      inputSchema: {
        peer: commandFields.peer,
        capabilities: commandFields.capabilities.optional(),
      },
    },
    async ({ peer: waiting, capabilities }) => {
      const result = await run({
        type: 'admit',
        peer: waiting,
        ...(capabilities !== undefined ? { capabilities } : {}),
      });
      return result.ok ? ok({ admitted: waiting }) : result.result;
    },
  );

  server.registerTool(
    'deny_peer',
    {
      title: 'Deny a peer',
      description: 'Refuse somebody waiting in the lobby (host:admit).',
      inputSchema: { peer: commandFields.peer },
    },
    async ({ peer: waiting }) => {
      const result = await run({ type: 'deny', peer: waiting });
      return result.ok ? ok({ denied: waiting }) : result.result;
    },
  );

  server.registerTool(
    'rotate_knock_link',
    {
      title: 'Rotate the knock-only link',
      description:
        'Retire the published knock-only link by starting a new knock epoch (host:admit, ADR 0070). Existing full invite links keep working; the old #n= link stops.',
      inputSchema: {},
    },
    async () => {
      const result = await run({ type: 'rotateKnockLink' });
      return result.ok ? ok({ knockEpoch: peer.state.knockEpoch }) : result.result;
    },
  );

  server.registerTool(
    'grant',
    {
      title: 'Grant scopes',
      description:
        'Give an admitted peer capabilities (host:grant; you cannot grant what you lack).',
      inputSchema: { peer: commandFields.peer, capabilities: commandFields.capabilities.min(1) },
    },
    async ({ peer: target, capabilities }) => {
      const result = await run({ type: 'grant', peer: target, capabilities });
      return result.ok ? ok({ granted: capabilities, to: target }) : result.result;
    },
  );

  server.registerTool(
    'revoke',
    {
      title: 'Revoke scopes',
      description: 'Take capabilities back from a peer (host:grant); it applies immediately.',
      inputSchema: { peer: commandFields.peer, capabilities: commandFields.capabilities.min(1) },
    },
    async ({ peer: target, capabilities }) => {
      const result = await run({ type: 'revoke', peer: target, capabilities });
      return result.ok ? ok({ revoked: capabilities, from: target }) : result.result;
    },
  );

  server.registerTool(
    'kick',
    {
      title: 'Remove a peer',
      description: 'Remove somebody from the session (host:kick); they are banned for the room.',
      inputSchema: { peer: commandFields.peer },
    },
    async ({ peer: target }) => {
      const result = await run({ type: 'kick', peer: target });
      return result.ok ? ok({ kicked: target }) : result.result;
    },
  );
}
