/**
 * The agent skills (`.omp/skills/libcon-*`) served to outside agents under
 * `/agent/skills/<skill>/<file>`. The repo copy is the single source: agents working in this
 * repo discover it in place, and the web app bundles the same files at build time.
 */

/** URL prefix the skill files are served under; relative links inside a skill resolve there. */
export const AGENT_SKILLS_PATH = '/agent/skills';

const sources = import.meta.glob<string>('../../../../.omp/skills/libcon-*/**/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const SKILL_ROOT = '../../../../.omp/skills/';

/** Skill file path (`libcon-design/SKILL.md`) → markdown, with `<origin>` placeholders intact. */
const files = new Map(
  Object.entries(sources).map(([path, text]) => [path.slice(SKILL_ROOT.length), text]),
);

/** Every served skill file path, skill entry points first, then references, each sorted. */
export const agentSkillFiles: readonly string[] = [...files.keys()].sort(
  (a, b) =>
    Number(!a.endsWith('/SKILL.md')) - Number(!b.endsWith('/SKILL.md')) || a.localeCompare(b),
);

/** One skill file with `<origin>` bound to the instance serving it, or `undefined`. */
export function agentSkillFile(path: string, origin: string): string | undefined {
  return files.get(path)?.replaceAll('<origin>', origin);
}

/** A skill's name and one-line description, read from its SKILL.md front matter. */
export interface AgentSkillSummary {
  readonly name: string;
  readonly description: string;
}

export const agentSkills: readonly AgentSkillSummary[] = agentSkillFiles
  .filter((path) => path.endsWith('/SKILL.md'))
  .map((path) => {
    const text = files.get(path) ?? '';
    const field = (key: string) =>
      new RegExp(`^${key}:\\s*"?(.*?)"?\\s*$`, 'm').exec(text.split('\n---', 1)[0] ?? '')?.[1] ??
      '';
    return { name: field('name'), description: field('description') };
  });
