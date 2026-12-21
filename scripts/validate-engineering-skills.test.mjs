import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateSkills } from './validate-engineering-skills.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prodx-skills-'));
  const skillDir = path.join(root, '.agents', 'skills', 'sample-skill');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(root, '.agents', 'skills', 'README.md'),
    '# Skills\n## Required evidence vocabulary\nPASS FAIL BLOCKED UNVERIFIED NOT APPLICABLE\n- [sample-skill](sample-skill/SKILL.md)\n',
  );
  fs.writeFileSync(
    path.join(skillDir, 'SKILL.md'),
    '---\nname: sample-skill\ndescription: A test skill.\n---\n\n## Evidence contract\nPASS FAIL BLOCKED UNVERIFIED NOT APPLICABLE\n',
  );
  return root;
}

test('accepts a skill with matching metadata, evidence contract, and index link', () => {
  const root = fixture();
  try {
    assert.deepEqual(validateSkills(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a mismatched skill name and missing index link', () => {
  const root = fixture();
  try {
    const skill = path.join(root, '.agents', 'skills', 'sample-skill', 'SKILL.md');
    const index = path.join(root, '.agents', 'skills', 'README.md');
    fs.writeFileSync(index, '# Skills\n');
    fs.writeFileSync(skill, '---\nname: wrong-name\ndescription: A test skill.\n---\n\n## Evidence contract\nPASS FAIL BLOCKED UNVERIFIED\n');
    const errors = validateSkills(root);
    assert.ok(errors.some((error) => error.includes('frontmatter name must equal directory name')));
    assert.ok(errors.some((error) => error.includes('missing link in skill index')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects an index link whose target does not exist', () => {
  const root = fixture();
  try {
    const index = path.join(root, '.agents', 'skills', 'README.md');
    fs.appendFileSync(index, '- [missing](missing/SKILL.md)\n');
    assert.ok(validateSkills(root).some((error) => error.includes('index link target does not exist')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a first-party skill without an explicit checklist', () => {
  const root = fixture();
  try {
    const skills = path.join(root, '.agents', 'skills');
    const oldDir = path.join(skills, 'sample-skill');
    const newDir = path.join(skills, 'prodx-sample');
    fs.renameSync(oldDir, newDir);
    fs.writeFileSync(
      path.join(skills, 'README.md'),
      '# Skills\n## Required evidence vocabulary\nPASS FAIL BLOCKED UNVERIFIED NOT APPLICABLE\n- [prodx-sample](prodx-sample/SKILL.md)\n',
    );
    fs.writeFileSync(
      path.join(newDir, 'SKILL.md'),
      '---\nname: prodx-sample\ndescription: A test skill.\n---\n\n## Failure cases\n- Duplicate request.\n\n## Evidence contract\nPASS FAIL BLOCKED UNVERIFIED\n',
    );
    assert.ok(validateSkills(root).some((error) => error.includes('missing a review or implementation checklist')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a first-party skill without explicit failure cases', () => {
  const root = fixture();
  try {
    const skills = path.join(root, '.agents', 'skills');
    const oldDir = path.join(skills, 'sample-skill');
    const newDir = path.join(skills, 'prodx-sample');
    fs.renameSync(oldDir, newDir);
    fs.writeFileSync(
      path.join(skills, 'README.md'),
      '# Skills\n## Required evidence vocabulary\nPASS FAIL BLOCKED UNVERIFIED NOT APPLICABLE\n- [prodx-sample](prodx-sample/SKILL.md)\n',
    );
    fs.writeFileSync(
      path.join(newDir, 'SKILL.md'),
      '---\nname: prodx-sample\ndescription: A test skill.\n---\n\n## Checklist\n- [ ] Check it.\n\n## Evidence contract\nPASS FAIL BLOCKED UNVERIFIED\n',
    );
    assert.ok(validateSkills(root).some((error) => error.includes('missing an explicit failure-case or hard-stop section')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a missing status from the shared evidence vocabulary', () => {
  const root = fixture();
  try {
    const index = path.join(root, '.agents', 'skills', 'README.md');
    fs.writeFileSync(index, '# Skills\n## Required evidence vocabulary\nPASS FAIL BLOCKED UNVERIFIED\n- [sample-skill](sample-skill/SKILL.md)\n');
    assert.ok(validateSkills(root).some((error) => error.includes('required evidence vocabulary is missing NOT APPLICABLE')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a first-party skill without an evidence or review output contract', () => {
  const root = fixture();
  try {
    const skills = path.join(root, '.agents', 'skills');
    const oldDir = path.join(skills, 'sample-skill');
    const newDir = path.join(skills, 'prodx-sample');
    fs.renameSync(oldDir, newDir);
    fs.writeFileSync(
      path.join(skills, 'README.md'),
      '# Skills\n## Required evidence vocabulary\nPASS FAIL BLOCKED UNVERIFIED NOT APPLICABLE\n- [prodx-sample](prodx-sample/SKILL.md)\n',
    );
    fs.writeFileSync(
      path.join(newDir, 'SKILL.md'),
      '---\nname: prodx-sample\ndescription: A test skill.\n---\n\n## Checklist\n- [ ] Check it.\n\n## Failure cases\n- Duplicate request.\n',
    );
    assert.ok(validateSkills(root).some((error) => error.includes('missing Evidence contract or review Output Contract section')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a first-party skill missing explicit evidence status criteria including NOT APPLICABLE', () => {
  const root = fixture();
  try {
    const skills = path.join(root, '.agents', 'skills');
    const oldDir = path.join(skills, 'sample-skill');
    const newDir = path.join(skills, 'prodx-sample');
    fs.renameSync(oldDir, newDir);
    fs.writeFileSync(
      path.join(skills, 'README.md'),
      '# Skills\n## Required evidence vocabulary\nPASS FAIL BLOCKED UNVERIFIED NOT APPLICABLE\n- [prodx-sample](prodx-sample/SKILL.md)\n',
    );
    fs.writeFileSync(
      path.join(newDir, 'SKILL.md'),
      '---\nname: prodx-sample\ndescription: A test skill.\n---\n\n## Checklist\n- [ ] Verify production wiring.\n\n## Failure cases\n- Duplicate request.\n\n## Evidence contract\nPASS and BLOCKED only.\n',
    );
    const errors = validateSkills(root);
    assert.ok(errors.some((error) => error.includes('missing explicit FAIL criteria')));
    assert.ok(errors.some((error) => error.includes('missing explicit UNVERIFIED criteria')));\n    assert.ok(errors.some((error) => error.includes('missing explicit NOT APPLICABLE criteria')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a first-party skill missing production wiring verification requirement', () => {
  const root = fixture();
  try {
    const skills = path.join(root, '.agents', 'skills');
    const oldDir = path.join(skills, 'sample-skill');
    const newDir = path.join(skills, 'prodx-sample');
    fs.renameSync(oldDir, newDir);
    fs.writeFileSync(
      path.join(skills, 'README.md'),
      '# Skills\n## Required evidence vocabulary\nPASS FAIL BLOCKED UNVERIFIED NOT APPLICABLE\n- [prodx-sample](prodx-sample/SKILL.md)\n',
    );
    fs.writeFileSync(
      path.join(newDir, 'SKILL.md'),
      '---\nname: prodx-sample\ndescription: A test skill.\n---\n\n## Checklist\n- [ ] Check files exist.\n\n## Failure cases\n- Duplicate request.\n\n## Evidence contract\nPASS FAIL BLOCKED UNVERIFIED\n',
    );
    assert.ok(
      validateSkills(root).some((error) => error.includes('missing explicit production wiring verification requirement')),
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
