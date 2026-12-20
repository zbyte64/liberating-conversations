import { describe, expect, it } from 'vitest';

import { agentSkillFile, agentSkillFiles, agentSkills } from '../src/lib/agent-skills';

const ORIGIN = 'https://meet.example.test';

describe('agent skills served to outside agents', () => {
  it('serves the design, facilitate and steward skills with their front-matter descriptions', () => {
    expect(agentSkills.map((skill) => skill.name)).toEqual([
      'libcon-design',
      'libcon-facilitate',
      'libcon-steward',
    ]);
    for (const skill of agentSkills) expect(skill.description).toMatch(/^Use when /);
  });

  it('resolves every relative link inside a served skill to another served file', () => {
    for (const path of agentSkillFiles) {
      const dir = path.slice(0, path.lastIndexOf('/') + 1);
      const text = agentSkillFile(path, ORIGIN) ?? '';
      for (const link of text.matchAll(/\]\((?<target>[^)#:\s]+\.md)\)/g)) {
        const target = link.groups?.target ?? '';
        expect(agentSkillFiles, `${path} → ${target}`).toContain(
          new URL(target, `${ORIGIN}/${dir}`).pathname.slice(1),
        );
      }
    }
  });

  it('binds <origin> to the serving instance', () => {
    const text = agentSkillFile('libcon-facilitate/SKILL.md', ORIGIN);
    expect(text).toContain(`${ORIGIN}/agent.md`);
    expect(text).not.toContain('<origin>');
  });

  it('serves nothing outside the skill files', () => {
    expect(agentSkillFile('libcon-design/../../../package.json', ORIGIN)).toBeUndefined();
    expect(agentSkillFile('impeccable/SKILL.md', ORIGIN)).toBeUndefined();
  });
});
