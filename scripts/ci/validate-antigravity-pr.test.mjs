import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PrValidationError,
  resolveAuthorizedBaseChain,
  validateAndInspectPr,
  validatePullRequestMetadata,
} from './validate-antigravity-pr.mjs';

const REPO = 'prodxowner-png/PRODX-POS';
const MAIN_SHA = '5fa64ccd23d063964a0dedef87b1888d5940a4e9';
const BASE_PR_SHA = 'd189dbd08e5c7c2185ef44e750e7b965bf75f375';
const CHILD_PR_SHA = '1679b6a14b468770ec2ffb924341f1dbda7ed507';
const GRANDCHILD_PR_SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const STALE_SHA = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

function makePr(overrides = {}) {
  const number = overrides.number ?? 445;
  return {
    number,
    title: 'Sample PR',
    state: 'OPEN',
    url: `https://github.com/${REPO}/pull/${number}`,
    isCrossRepository: false,
    headRepositoryOwner: { login: 'prodxowner-png' },
    headRepository: { name: 'PRODX-POS' },
    headRefName: 'fix/prod-audit-remediation-20261209',
    headRefOid: BASE_PR_SHA,
    baseRefName: 'main',
    baseRefOid: MAIN_SHA,
    files: [],
    commits: [],
    statusCheckRollup: [],
    ...overrides,
  };
}

test('accepts an open same-repo PR targeting main directly', () => {
  const pr = makePr();
  const report = validateAndInspectPr({
    repo: REPO,
    prNumber: 445,
    expectedHeadSha: BASE_PR_SHA,
    expectedBaseRef: 'main',
    expectedBaseSha: MAIN_SHA,
    fetchPr: () => pr,
    findOpenPrsByHeadBranch: () => {
      throw new Error('should not query base PRs when targeting main');
    },
  });

  assert.equal(report.number, 445);
  assert.equal(report.rootBase, 'main');
  assert.equal(report.stackDepth, 0);
  assert.deepEqual(report.baseChain, []);
});

test('accepts an open same-repo PR targeting an authorized stacked base PR rooted at main', () => {
  const basePr = makePr({
    number: 445,
    headRefName: 'fix/prod-audit-remediation-20261209',
    headRefOid: BASE_PR_SHA,
    baseRefName: 'main',
    baseRefOid: MAIN_SHA,
  });
  const childPr = makePr({
    number: 451,
    headRefName: 'chore/prodx-skill-pack-hardening',
    headRefOid: CHILD_PR_SHA,
    baseRefName: 'fix/prod-audit-remediation-20261209',
    baseRefOid: BASE_PR_SHA,
  });

  const report = validateAndInspectPr({
    repo: REPO,
    prNumber: 451,
    expectedHeadSha: CHILD_PR_SHA,
    expectedBaseRef: 'fix/prod-audit-remediation-20261209',
    expectedBaseSha: BASE_PR_SHA,
    fetchPr: (number) => (number === childPr.number ? childPr : basePr),
    findOpenPrsByHeadBranch: (branch) => (branch === basePr.headRefName ? [basePr] : []),
  });

  assert.equal(report.number, 451);
  assert.equal(report.rootBase, 'main');
  assert.equal(report.stackDepth, 1);
  assert.equal(report.baseChain.length, 1);
  assert.equal(report.baseChain[0].number, 445);
  assert.equal(report.baseChain[0].headRefOid, BASE_PR_SHA);
});

test('accepts a multi-level stacked PR chain within maxStackDepth', () => {
  const basePr = makePr({
    number: 445,
    headRefName: 'fix/base',
    headRefOid: BASE_PR_SHA,
    baseRefName: 'main',
    baseRefOid: MAIN_SHA,
  });
  const midPr = makePr({
    number: 451,
    headRefName: 'chore/mid',
    headRefOid: CHILD_PR_SHA,
    baseRefName: 'fix/base',
    baseRefOid: BASE_PR_SHA,
  });
  const leafPr = makePr({
    number: 452,
    headRefName: 'chore/leaf',
    headRefOid: GRANDCHILD_PR_SHA,
    baseRefName: 'chore/mid',
    baseRefOid: CHILD_PR_SHA,
  });

  const byBranch = new Map([
    ['fix/base', [basePr]],
    ['chore/mid', [midPr]],
  ]);

  const result = resolveAuthorizedBaseChain({
    pr: leafPr,
    repo: REPO,
    expectedHeadSha: GRANDCHILD_PR_SHA,
    findOpenPrsByHeadBranch: (branch) => byBranch.get(branch) ?? [],
  });

  assert.equal(result.authorized, true);
  assert.equal(result.stackDepth, 2);
  assert.deepEqual(
    result.baseChain.map((entry) => entry.number),
    [451, 445],
  );
});

test('rejects an unexpected base branch with no open same-repository base PR', () => {
  const pr = makePr({
    number: 451,
    headRefName: 'chore/prodx-skill-pack-hardening',
    headRefOid: CHILD_PR_SHA,
    baseRefName: 'untracked/random-branch',
    baseRefOid: BASE_PR_SHA,
  });

  assert.throws(
    () =>
      resolveAuthorizedBaseChain({
        pr,
        repo: REPO,
        findOpenPrsByHeadBranch: () => [],
      }),
    (err) => err instanceof PrValidationError && err.code === 'UNEXPECTED_BASE_BRANCH',
  );
});

test('rejects a stacked PR whose base PR is closed or merged', () => {
  const closedBasePr = makePr({
    number: 445,
    state: 'CLOSED',
    headRefName: 'fix/closed-base',
    headRefOid: BASE_PR_SHA,
  });
  const childPr = makePr({
    number: 451,
    headRefName: 'chore/child',
    headRefOid: CHILD_PR_SHA,
    baseRefName: 'fix/closed-base',
    baseRefOid: BASE_PR_SHA,
  });

  assert.throws(
    () =>
      resolveAuthorizedBaseChain({
        pr: childPr,
        repo: REPO,
        findOpenPrsByHeadBranch: () => [closedBasePr],
      }),
    (err) => err instanceof PrValidationError && err.code === 'CLOSED_BASE_PR_REJECTED',
  );
});

test('rejects a stacked PR when baseRefOid does not match base PR headRefOid', () => {
  const basePr = makePr({
    number: 445,
    headRefName: 'fix/base',
    headRefOid: BASE_PR_SHA,
  });
  const childPr = makePr({
    number: 451,
    headRefName: 'chore/child',
    headRefOid: CHILD_PR_SHA,
    baseRefName: 'fix/base',
    baseRefOid: STALE_SHA,
  });

  assert.throws(
    () =>
      resolveAuthorizedBaseChain({
        pr: childPr,
        repo: REPO,
        findOpenPrsByHeadBranch: () => [basePr],
      }),
    (err) => err instanceof PrValidationError && err.code === 'STALE_BASE_SHA',
  );
});

test('rejects a stacked PR cycle and stack depth overflow', () => {
  const prA = makePr({
    number: 501,
    headRefName: 'branch-a',
    headRefOid: BASE_PR_SHA,
    baseRefName: 'branch-b',
    baseRefOid: CHILD_PR_SHA,
  });
  const prB = makePr({
    number: 502,
    headRefName: 'branch-b',
    headRefOid: CHILD_PR_SHA,
    baseRefName: 'branch-a',
    baseRefOid: BASE_PR_SHA,
  });

  assert.throws(
    () =>
      resolveAuthorizedBaseChain({
        pr: prA,
        repo: REPO,
        findOpenPrsByHeadBranch: (branch) => (branch === 'branch-b' ? [prB] : [prA]),
      }),
    (err) => err instanceof PrValidationError && err.code === 'STACK_CYCLE_DETECTED',
  );

  const prDepth1 = makePr({
    number: 601,
    headRefName: 'depth-1',
    headRefOid: BASE_PR_SHA,
    baseRefName: 'main',
    baseRefOid: MAIN_SHA,
  });
  const prDepth2 = makePr({
    number: 602,
    headRefName: 'depth-2',
    headRefOid: CHILD_PR_SHA,
    baseRefName: 'depth-1',
    baseRefOid: BASE_PR_SHA,
  });

  assert.throws(
    () =>
      resolveAuthorizedBaseChain({
        pr: prDepth2,
        repo: REPO,
        maxStackDepth: 0,
        findOpenPrsByHeadBranch: () => [prDepth1],
      }),
    (err) => err instanceof PrValidationError && err.code === 'STACK_DEPTH_EXCEEDED',
  );
});

test('rejects ambiguous multiple open base PRs for the same base branch', () => {
  const base1 = makePr({ number: 701, headRefName: 'fix/shared', headRefOid: BASE_PR_SHA });
  const base2 = makePr({ number: 702, headRefName: 'fix/shared', headRefOid: BASE_PR_SHA });
  const child = makePr({
    number: 703,
    headRefName: 'chore/child',
    headRefOid: CHILD_PR_SHA,
    baseRefName: 'fix/shared',
    baseRefOid: BASE_PR_SHA,
  });

  assert.throws(
    () =>
      resolveAuthorizedBaseChain({
        pr: child,
        repo: REPO,
        findOpenPrsByHeadBranch: () => [base1, base2],
      }),
    (err) => err instanceof PrValidationError && err.code === 'AMBIGUOUS_BASE_PR',
  );
});

test('rejects fork PRs directly and when used as a stacked base', () => {
  const forkPr = makePr({
    number: 451,
    isCrossRepository: true,
    headRepositoryOwner: { login: 'external-attacker' },
    headRepository: { name: 'PRODX-POS' },
  });

  assert.throws(
    () => validatePullRequestMetadata(forkPr, { repo: REPO, expectedPrNumber: 451 }),
    (err) => err instanceof PrValidationError && err.code === 'FORK_PR_REJECTED',
  );

  const spoofedFlagFork = makePr({
    number: 451,
    isCrossRepository: false,
    headRepositoryOwner: { login: 'external-attacker' },
    headRepository: { name: 'PRODX-POS' },
  });

  assert.throws(
    () => validatePullRequestMetadata(spoofedFlagFork, { repo: REPO, expectedPrNumber: 451 }),
    (err) => err instanceof PrValidationError && err.code === 'FORK_PR_REJECTED',
  );

  const forkBasePr = makePr({
    number: 445,
    isCrossRepository: true,
    headRepositoryOwner: { login: 'external-attacker' },
    headRepository: { name: 'PRODX-POS' },
    headRefName: 'fix/fork-base',
    headRefOid: BASE_PR_SHA,
  });
  const childOnFork = makePr({
    number: 451,
    headRefName: 'chore/child',
    headRefOid: CHILD_PR_SHA,
    baseRefName: 'fix/fork-base',
    baseRefOid: BASE_PR_SHA,
  });

  assert.throws(
    () =>
      resolveAuthorizedBaseChain({
        pr: childOnFork,
        repo: REPO,
        findOpenPrsByHeadBranch: () => [forkBasePr],
      }),
    (err) => err instanceof PrValidationError && err.code === 'FORK_BASE_PR_REJECTED',
  );
});

test('rejects closed and merged PRs', () => {
  for (const state of ['CLOSED', 'MERGED']) {
    const pr = makePr({ number: 451, state });
    assert.throws(
      () => validatePullRequestMetadata(pr, { repo: REPO, expectedPrNumber: 451 }),
      (err) => err instanceof PrValidationError && err.code === 'PR_NOT_OPEN',
    );
  }
});

test('rejects stale head SHA on initial check and on TOCTOU re-check', () => {
  const pr = makePr({ number: 451, headRefOid: CHILD_PR_SHA });

  assert.throws(
    () =>
      validatePullRequestMetadata(pr, {
        repo: REPO,
        expectedPrNumber: 451,
        expectedHeadSha: STALE_SHA,
      }),
    (err) => err instanceof PrValidationError && err.code === 'STALE_HEAD_SHA',
  );

  let fetchCount = 0;
  assert.throws(
    () =>
      validateAndInspectPr({
        repo: REPO,
        prNumber: 451,
        expectedHeadSha: CHILD_PR_SHA,
        fetchPr: () => {
          fetchCount += 1;
          return fetchCount === 1
            ? makePr({ number: 451, headRefOid: CHILD_PR_SHA })
            : makePr({ number: 451, headRefOid: STALE_SHA });
        },
        findOpenPrsByHeadBranch: () => [],
      }),
    (err) => err instanceof PrValidationError && err.code === 'STALE_HEAD_SHA',
  );
});

test('rejects a stacked base PR that closes or moves during the TOCTOU re-check', () => {
  const basePr = makePr({ number: 445 });
  const childPr = makePr({
    number: 451,
    headRefName: 'chore/prodx-skill-pack-hardening',
    headRefOid: CHILD_PR_SHA,
    baseRefName: basePr.headRefName,
    baseRefOid: basePr.headRefOid,
  });

  assert.throws(
    () => validateAndInspectPr({
      repo: REPO,
      prNumber: childPr.number,
      fetchPr: (number) => number === childPr.number
        ? childPr
        : makePr({ number: basePr.number, state: 'CLOSED' }),
      findOpenPrsByHeadBranch: () => [basePr],
    }),
    (err) => err instanceof PrValidationError && err.code === 'PR_NOT_OPEN',
  );

  assert.throws(
    () => validateAndInspectPr({
      repo: REPO,
      prNumber: childPr.number,
      fetchPr: (number) => number === childPr.number
        ? childPr
        : makePr({ number: basePr.number, headRefOid: STALE_SHA }),
      findOpenPrsByHeadBranch: () => [basePr],
    }),
    (err) => err instanceof PrValidationError && err.code === 'STALE_HEAD_SHA',
  );
});

test('rejects invalid repository metadata, malformed SHAs, URL mismatch, and invalid PR numbers', () => {
  assert.throws(
    () => validatePullRequestMetadata(makePr(), { repo: 'not-a-valid-repo' }),
    (err) => err instanceof PrValidationError && err.code === 'INVALID_REPOSITORY_METADATA',
  );

  assert.throws(
    () =>
      validatePullRequestMetadata(
        makePr({ headRepositoryOwner: null, headRepository: { name: 'PRODX-POS' } }),
        { repo: REPO },
      ),
    (err) => err instanceof PrValidationError && err.code === 'INVALID_REPOSITORY_METADATA',
  );

  assert.throws(
    () =>
      validatePullRequestMetadata(
        makePr({ number: 451, url: 'https://github.com/other-org/PRODX-POS/pull/451' }),
        { repo: REPO, expectedPrNumber: 451 },
      ),
    (err) => err instanceof PrValidationError && err.code === 'INVALID_REPOSITORY_METADATA',
  );

  assert.throws(
    () =>
      validatePullRequestMetadata(makePr({ headRefOid: 'not-a-sha' }), { repo: REPO }),
    (err) => err instanceof PrValidationError && err.code === 'INVALID_SHA',
  );

  assert.throws(
    () =>
      validatePullRequestMetadata(makePr({ number: 999 }), {
        repo: REPO,
        expectedPrNumber: 451,
      }),
    (err) => err instanceof PrValidationError && err.code === 'PR_NUMBER_MISMATCH',
  );

  assert.throws(
    () =>
      validatePullRequestMetadata(makePr({ headRefName: 'main', baseRefName: 'main' }), {
        repo: REPO,
      }),
    (err) => err instanceof PrValidationError && err.code === 'INVALID_METADATA',
  );
});
