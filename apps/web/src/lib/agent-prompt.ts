/**
 * The copyable prompt the facilitator hands an AI assistant so it can join the room through the
 * MCP bridge. The instructions URL is on this instance's origin; the invite link holds the room
 * key, so it stays private to the facilitator and the assistant.
 */
export interface AgentPromptOptions {
  /** The origin this page is running on (no trailing slash required). */
  readonly origin: string;
  /** The full invite link, including the key fragment. */
  readonly invite: string;
  /** The agent's display name; blank falls back to "Agent". */
  readonly name: string;
}

export function agentPrompt({ origin, invite, name }: AgentPromptOptions): string {
  const trimmed = name.trim();
  const displayName = trimmed === '' ? 'Agent' : trimmed;
  const base = origin.replace(/\/+$/, '');
  return [
    `Join my Liberating Conversations room as an AI agent named "${displayName}".`,
    `Read the instructions first: ${base}/agent.md`,
    `Invite link (private: it holds the room key): ${invite}`,
    'Once you are in, call wait_for_instruction, do what the facilitator asks, and answer with reply_to_facilitator. Keep waiting for the next instruction until the session ends.',
  ].join('\n');
}
