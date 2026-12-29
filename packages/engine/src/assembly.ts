/**
 * Agent assemblies (ADR 0073): a room kind fixed at creation where agents are the members who
 * decide and people are watchers.
 *
 * One predicate, {@link isAssemblyMember}, decides who takes part: `member.agent` in an
 * assembly and `!member.agent` otherwise. The safety boundaries (host handover, deputy
 * election, guests, `agents-excluded`, relay) stay keyed on the agent flag (see the audit
 * comments at each site).
 */
import { charterOf } from './charter.js';
import type {
  ArtifactPlan,
  LsStringPlan,
  PendingKnock,
  SessionMember,
  SessionState,
  StructurePlan,
} from './model.js';

/** The only assembly room kind (ADR 0073 §1). */
export const ASSEMBLY_KIND = 'agents' as const;
export type AssemblyKind = typeof ASSEMBLY_KIND;

/** Whether the room is an agent assembly. */
export function isAgentAssembly(state: Pick<SessionState, 'assembly'>): boolean {
  return state.assembly === ASSEMBLY_KIND;
}

/**
 * Whether this member is one of the room's deciding members (ADR 0073 §2): an agent in an
 * assembly, a person in a people room. Every participation rule routes through here.
 */
export function isAssemblyMember(
  state: Pick<SessionState, 'assembly'>,
  member: Pick<SessionMember, 'agent'>,
): boolean {
  return isAgentAssembly(state) ? member.agent === true : member.agent !== true;
}

/** Whether this member is a watcher in an assembly (a person admitted to an agent assembly). */
export function isWatcher(
  state: Pick<SessionState, 'assembly'>,
  member: Pick<SessionMember, 'agent'>,
): boolean {
  return isAgentAssembly(state) && member.agent !== true;
}

/** The noun for the room's deciding members, singular or plural. */
export function memberNoun(state: Pick<SessionState, 'assembly'>, count: number): string {
  if (isAgentAssembly(state)) return count === 1 ? 'agent' : 'agents';
  return count === 1 ? 'person' : 'people';
}

/** The phrase every consent tally, decision card and activity line uses (ADR 0073 §6). */
export function agreementPhrase(state: Pick<SessionState, 'assembly'>, count: number): string {
  return `agreed by ${count} ${memberNoun(state, count)}`;
}

/**
 * The string validator for an assembly (ADR 0073 §2): an assembly cannot keep the
 * `agents-excluded` promise, because agents are the members, so no carried structure may
 * declare such a step. Returns the refusal detail, or undefined when the string fits.
 */
export function assemblyStringIssue(
  state: Pick<SessionState, 'assembly'>,
  structures: readonly StructurePlan[] | Pick<LsStringPlan, 'structures'>,
): string | undefined {
  if (!isAgentAssembly(state)) return undefined;
  const list: readonly StructurePlan[] = Array.isArray(structures)
    ? structures
    : (structures as Pick<LsStringPlan, 'structures'>).structures;
  for (const structure of list) {
    for (const step of structure.steps) {
      if (step.visibility === 'agents-excluded') {
        return `${structure.title} step ${step.id} is agents-excluded, which an agent assembly cannot run: use a visibility: group assembly variant`;
      }
    }
  }
  return undefined;
}

/** The model id length ceiling on an assembly knock (ADR 0073 §4). */
export const ASSEMBLY_MODEL_MAX = 120;

/**
 * Why a knock cannot be admitted to this room (ADR 0073 §4): in an assembly an agent member
 * must declare a model (1–120 characters), and with the charter's `oneSeatPerModel` a second
 * member with the same declared model is refused `seat-taken`. Undefined when admission may
 * proceed.
 */
export function assemblyAdmissionIssue(
  state: Pick<SessionState, 'assembly' | 'roster' | 'outputs' | 'artifacts'>,
  knock: Pick<PendingKnock, 'peer' | 'agent' | 'model'>,
): { readonly reason: 'invalid' | 'seat-taken'; readonly detail: string } | undefined {
  if (!isAgentAssembly(state) || knock.agent !== true) return undefined;
  const model = knock.model?.trim() ?? '';
  if (model === '' || model.length > ASSEMBLY_MODEL_MAX) {
    return {
      reason: 'invalid',
      detail: `an assembly member declares a model of 1 to ${ASSEMBLY_MODEL_MAX} characters`,
    };
  }
  if (
    charterOf(state)?.oneSeatPerModel === true &&
    state.roster.some(
      (member) =>
        member.peer !== knock.peer && member.agent === true && member.model?.trim() === model,
    )
  ) {
    return { reason: 'seat-taken', detail: `${model} already has a seat in this assembly` };
  }
  return undefined;
}

/**
 * Whether an artifact declaration holds its values in this room (ADR 0073 §5): an explicit
 * `held: true`, or, in an assembly, a `choice` step that defaults to held answers so no agent
 * reads another's answer before giving its own.
 */
export function artifactHeldIn(
  state: Pick<SessionState, 'assembly'>,
  declared: Pick<ArtifactPlan, 'kind' | 'held'>,
): boolean {
  if (declared.held === true) return true;
  return isAgentAssembly(state) && declared.kind === 'choice' && declared.held !== false;
}

/**
 * When a held artifact opens in this room: its declared `reveal`, or in an assembly `'gate'`
 * for a choice that defaults to held (revealed together when the gate closes; on a sync step
 * the gate is the step end).
 */
export function artifactRevealIn(
  state: Pick<SessionState, 'assembly'>,
  declared: Pick<ArtifactPlan, 'kind' | 'reveal'>,
): 'release' | 'step-end' | 'gate' | 'never' | undefined {
  if (declared.reveal !== undefined) return declared.reveal;
  if (isAgentAssembly(state) && declared.kind === 'choice') return 'gate';
  return undefined;
}
