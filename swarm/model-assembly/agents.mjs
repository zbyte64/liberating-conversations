/**
 * The command-line agents that seats run on, behind one call:
 *
 * - a plain model name (`sonnet`, `haiku`, `claude-opus-5-5`) runs on **Claude Code**, with the
 *   login and the models the user's Claude has;
 * - `provider/model` runs on **omp**, for models of other providers.
 *
 * Either way a seat gets the same footing: its own system prompt, no built-in tools, none of the
 * user's settings, hooks, skills or memory, and the room's MCP server as its only interface.
 *
 * Plain JavaScript (types in `agents.d.mts`), because the assembly-feedback skill loads it with
 * Node directly, while `run.ts` is bundled.
 */
import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';

/** How each agent names the room's tools: `mcp__<server>_<tool>` and `mcp__<server>__<tool>`. */
const TOOL_PREFIX = { omp: 'mcp__libcon_', claude: 'mcp__libcon__' };

/** @param {string} model */
export const agentFor = (model) => (/^[\w.-]+\//.test(model) ? 'omp' : 'claude');

const found = new Map();
/**
 * The command of an agent and its version; undefined when it is not installed. For Claude that
 * is $CLAUDE_BIN, else the Claude Code this process runs in (its models may be newer than those
 * of the `claude` on the PATH), else `claude`.
 */
export function commandOf(agent) {
  if (found.has(agent)) return found.get(agent);
  const { CLAUDE_BIN, CLAUDE_CODE_EXECPATH, OMP_BIN } = process.env;
  const candidates =
    agent === 'omp'
      ? [OMP_BIN ?? 'omp']
      : CLAUDE_BIN
        ? [CLAUDE_BIN]
        : [CLAUDE_CODE_EXECPATH, 'claude'].filter(Boolean);
  let command;
  for (const bin of candidates) {
    const { status, stdout } = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    const version = status === 0 ? stdout.trim().split('\n')[0] : '';
    // An npm install runs on Node, and then the path of the running Claude is Node's.
    if (version === '' || (agent === 'claude' && !/claude/i.test(version))) continue;
    command = { bin, version };
    break;
  }
  found.set(agent, command);
  return command;
}

export const INSTALL = {
  claude: 'install Claude Code and log in, or set CLAUDE_BIN',
  omp: 'install the omp coding agent and log in to the provider, or set OMP_BIN',
};

/** `90s`, `10m`, `1h` (a bare number is seconds) in milliseconds; undefined when malformed. */
export function parseDuration(text) {
  const match = /^(\d+(?:\.\d+)?)(s|m|h)?$/.exec(text.trim());
  if (match === null) return undefined;
  return Number(match[1]) * { s: 1000, m: 60_000, h: 3_600_000 }[match[2] ?? 's'];
}

// ------------------------------------------------------------------ Claude Code

/** What ties a child to the Claude session it was started from; a seat is on its own. */
const SESSION_ENV =
  /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(SESSION_|CHILD_|MESSAGING_|ENTRYPOINT|EXECPATH|QUESTION_|HOST_|STARTER_|EMIT_|STARTUP_|ENABLE_TASKS|ENABLE_SDK_).*)$/;

function claudeEnv() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !SESSION_ENV.test(name)),
  );
  return { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', MAX_MCP_OUTPUT_TOKENS: '100000' };
}

/** Claude Code tells every session whose account it is; a seat must not carry that in. */
const PRIVATE =
  'Your context may name the account you run on, such as an email address, or the machine. That is private and not part of the session: never write it on a card, in the chat or in an answer.';

const EFFORT = { off: 'low', minimal: 'low' };

function claudeArgs(turn) {
  return [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    turn.model,
    ...(turn.thinking ? ['--effort', EFFORT[turn.thinking] ?? turn.thinking] : []),
    '--setting-sources',
    '',
    '--disable-slash-commands',
    '--strict-mcp-config',
    ...(turn.mcpUrl
      ? [
          '--mcp-config',
          JSON.stringify({ mcpServers: { libcon: { type: 'http', url: turn.mcpUrl } } }),
          '--allowedTools',
          'mcp__libcon',
        ]
      : []),
    '--tools',
    '',
    ...(turn.ephemeral ? ['--no-session-persistence'] : []),
    ...(turn.resume ? ['--resume', turn.resume.id] : []),
    ...(turn.resume && turn.fork ? ['--fork-session'] : []),
    ...(turn.maxCost ? ['--max-budget-usd', turn.maxCost] : []),
    '--system-prompt',
    `${turn.systemPrompt}\n\n${PRIVATE}`,
  ];
}

/** The prompt as Claude Code reads it on stdin, pictures first. */
function claudeInput({ prompt, images = [] }) {
  const content = [
    ...images.map((file) => ({
      type: 'image',
      source: {
        type: 'base64',
        media_type: /\.jpe?g$/i.test(file) ? 'image/jpeg' : 'image/png',
        data: readFileSync(file).toString('base64'),
      },
    })),
    { type: 'text', text: prompt },
  ];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

const addUsage = (tokens, usage) => {
  tokens.input += usage?.input_tokens ?? 0;
  tokens.output += usage?.output_tokens ?? 0;
  tokens.cacheRead += usage?.cache_read_input_tokens ?? 0;
  tokens.cacheWrite += usage?.cache_creation_input_tokens ?? 0;
  tokens.reasoning += usage?.output_tokens_details?.thinking_tokens ?? 0;
};

function digestClaude(events, resume) {
  const result = emptyDigest();
  const calls = new Map();
  /** A message arrives in pieces, one event per content block: the last usage counts. */
  const usages = new Map();
  let end;
  for (const event of events) {
    if (event.type === 'system' && event.subtype === 'init') {
      result.answeredBy = event.model;
      result.session = { id: event.session_id, usd: 0, output: 0 };
      const room = event.mcp_servers?.find((server) => server.name === 'libcon');
      if (room?.status === 'failed') result.providerError = 'the room’s tools did not connect';
    } else if (event.type === 'assistant') {
      // Claude Code reports an API error as a message of its own.
      if (event.message.model === '<synthetic>') continue;
      usages.set(event.message.id, event.message.usage);
      for (const item of event.message.content ?? []) {
        if (item.type === 'text' && item.text.trim() !== '') result.finalText = item.text;
        if (item.type === 'tool_use') calls.set(item.id, { name: item.name, args: item.input });
      }
    } else if (event.type === 'user' && Array.isArray(event.message?.content)) {
      for (const item of event.message.content) {
        if (item.type !== 'tool_result') continue;
        const text = Array.isArray(item.content)
          ? item.content.map((part) => part.text ?? '').join('\n')
          : String(item.content ?? '');
        addCall(result, 'claude', calls.get(item.tool_use_id), item.is_error === true, text);
      }
    } else if (event.type === 'result') {
      end = event;
    }
  }
  result.requests = usages.size;
  if (end === undefined) {
    // Stopped halfway: what the messages themselves reported.
    for (const usage of usages.values()) addUsage(result.tokens, usage);
    if (result.session && resume) result.session = { ...resume, id: result.session.id };
    return result;
  }
  addUsage(result.tokens, end.usage);
  if (end.is_error || end.subtype !== 'success') {
    result.providerError = String(end.result || end.errors?.join('; ') || end.subtype);
  } else if (typeof end.result === 'string' && end.result.trim() !== '') {
    result.finalText = end.result;
  }
  // Newer versions report the whole session's cost on a resumed turn, older ones the turn's.
  const output = Object.values(end.modelUsage ?? {}).reduce((sum, m) => sum + m.outputTokens, 0);
  const total = end.total_cost_usd ?? 0;
  const whole = resume !== undefined && output >= result.tokens.output + resume.output;
  result.costUsd = whole ? Math.max(0, total - resume.usd) : total;
  if (result.session) {
    result.session.usd = total;
    result.session.output = output;
  }
  return result;
}

// ------------------------------------------------------------------ omp

const OVERLAY = [
  '# Written by swarm/model-assembly/agents.mjs: keep every seat on the same footing.',
  'memory:',
  '  backend: off',
  'mnemopi:',
  '  autoRecall: false',
  '  autoRetain: false',
  'hindsight:',
  '  autoRecall: false',
  '  autoRetain: false',
  'advisor:',
  '  enabled: false',
  'mcp:',
  // One tool per bridge tool, never one namespace command: every model sees the same list.
  '  namespaceThreshold: 0',
  '',
].join('\n');

function ompArgs(turn) {
  if (turn.mcpUrl) {
    mkdirSync(path.join(turn.cwd, '.omp'), { recursive: true });
    const server = { type: 'http', url: turn.mcpUrl, timeout: 120_000 };
    writeFileSync(
      path.join(turn.cwd, '.omp/mcp.json'),
      JSON.stringify({ mcpServers: { libcon: server } }, null, 2),
    );
    writeFileSync(path.join(turn.cwd, 'overlay.yml'), OVERLAY);
  }
  return [
    '-p',
    '--mode',
    'json',
    '--model',
    turn.model,
    ...(turn.thinking ? ['--thinking', turn.thinking] : []),
    '--no-lsp',
    ...(turn.mcpUrl
      ? [
          '--config',
          path.join(turn.cwd, 'overlay.yml'),
          '--only-mcp',
          'libcon',
          // No built-in tools at all: the room's MCP tools are the whole interface.
          '--tools',
          '',
          '--auto-approve',
        ]
      : ['--no-tools', '--tools', '']),
    ...(turn.ephemeral ? ['--no-session'] : ['--session-dir', turn.sessionDir]),
    ...(turn.resume ? ['--continue'] : []),
    '--max-time',
    turn.time,
    ...(turn.maxCost ? ['--max-cost', turn.maxCost] : []),
    '--system-prompt',
    turn.systemPrompt,
    ...(turn.images ?? []).map((file) => `@${file}`),
    turn.prompt,
  ];
}

function digestOmp(events) {
  const result = emptyDigest();
  const calls = new Map();
  for (const { type, message } of events) {
    if (type !== 'message_end' || !message) continue;
    if (message.role === 'assistant') {
      result.requests += 1;
      if (message.errorMessage) result.providerError = message.errorMessage;
      const { usage } = message;
      result.tokens.input += usage?.input ?? 0;
      result.tokens.output += usage?.output ?? 0;
      result.tokens.cacheRead += usage?.cacheRead ?? 0;
      result.tokens.cacheWrite += usage?.cacheWrite ?? 0;
      result.tokens.reasoning += usage?.reasoningTokens ?? 0;
      result.costUsd += usage?.cost?.total ?? 0;
      for (const item of message.content ?? []) {
        if (item.type === 'text' && item.text?.trim()) result.finalText = item.text;
        if (item.type === 'toolCall') calls.set(item.id, { name: item.name, args: item.arguments });
      }
    } else if (message.role === 'toolResult') {
      const text = (message.content ?? []).map((item) => item.text ?? '').join('\n');
      const called = calls.get(message.toolCallId) ?? { name: message.toolName ?? '?' };
      addCall(result, 'omp', called, message.isError === true, text);
    }
  }
  // omp finds the conversation by its directory.
  result.session = { id: '', usd: 0, output: 0 };
  return result;
}

// ------------------------------------------------------------------ both

const emptyDigest = () => ({
  requests: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
  costUsd: 0,
  toolCalls: [],
  finalText: '',
  providerError: undefined,
  answeredBy: undefined,
  session: undefined,
});

/** Keep a call to the room, under the bridge's own name for the tool. */
function addCall(result, agent, called, isError, text) {
  const prefix = TOOL_PREFIX[agent];
  if (!called?.name.startsWith(prefix)) return;
  const name = called.name.slice(prefix.length);
  result.toolCalls.push({ name, args: called.args, isError, result: text.slice(0, 400) });
}

function parseEvents(stream) {
  return stream.split('\n').flatMap((line) => {
    try {
      const event = JSON.parse(line);
      return typeof event === 'object' && event !== null ? [event] : [];
    } catch {
      return [];
    }
  });
}

/** One turn of one seat; see `agents.d.mts` for the input and the answer. */
export function runAgent(turn) {
  const agent = agentFor(turn.model);
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const stdout = [];
    const stderr = [];
    let late = false;
    let timer;
    const finish = (code, signal, failure) => {
      clearTimeout(timer);
      const stream = Buffer.concat(stdout).toString('utf8');
      const errors = failure ?? Buffer.concat(stderr).toString('utf8');
      const events = parseEvents(stream);
      resolve({
        stream,
        stderr: errors,
        code,
        ms: Date.now() - startedAt,
        timedOut:
          late || signal !== null || (agent === 'omp' && /max-time|timed out/i.test(errors)),
        ...(agent === 'omp' ? digestOmp(events) : digestClaude(events, turn.resume)),
      });
    };
    const command = commandOf(agent);
    if (command === undefined) {
      finish(127, null, `${agent} not found: ${INSTALL[agent]}`);
      return;
    }
    const claude = agent === 'claude';
    const child = spawn(command.bin, claude ? claudeArgs(turn) : ompArgs(turn), {
      cwd: turn.cwd,
      stdio: [claude ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      env: claude ? claudeEnv() : { ...process.env, OMP_MCP_REQUIRE_READY: '1' },
    });
    turn.onSpawn?.(child);
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', (error) => finish(127, null, error.message));
    child.on('close', (code, signal) => finish(code, signal));
    if (claude) {
      // omp keeps its own time; Claude Code has no such option.
      timer = setTimeout(
        () => {
          late = true;
          child.kill('SIGTERM');
          timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
        },
        parseDuration(turn.time) ?? 600_000,
      );
      // A child that dies at once closes the pipe; `close` reports it.
      child.stdin.on('error', () => undefined);
      child.stdin.end(claudeInput(turn));
    }
  });
}

/**
 * Ask a model for one word: a model that is listed can still be missing from the account or out
 * of credit. `error` is the reason it gave none, `answeredBy` the model behind an alias.
 */
export async function probe(model, { cwd, time = '2m', onSpawn } = {}) {
  const answer = await runAgent({
    model,
    cwd,
    time,
    onSpawn,
    ephemeral: true,
    systemPrompt: 'Reply with the single word OK.',
    prompt: 'Ready?',
  });
  const { finalText, providerError, stderr, code, answeredBy } = answer;
  if (finalText !== '') return { answeredBy };
  const reason = providerError ?? stderr.trim().split('\n')[0];
  return { error: (reason || `no answer (exit ${code})`).slice(0, 300) };
}

/** What `omp models` lists; empty without omp. */
export function ompCatalog() {
  const command = commandOf('omp');
  if (command === undefined) return [];
  const listed = spawnSync(command.bin, ['models', '--json'], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  return listed.status === 0 ? JSON.parse(listed.stdout).models : [];
}

/** The JSON object a reply carries: a fenced ```json block, or the outermost braces. */
export function jsonReply(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1];
  for (const candidate of [fenced, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
    if (candidate === undefined || candidate.trim() === '') continue;
    try {
      const parsed = JSON.parse(candidate);
      if (typeof parsed === 'object' && parsed !== null) return parsed;
    } catch {
      // Try the next form.
    }
  }
  return undefined;
}
