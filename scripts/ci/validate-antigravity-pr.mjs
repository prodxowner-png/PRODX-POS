#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_ALLOWED_ROOT_BASE = 'main';
export const DEFAULT_MAX_STACK_DEPTH = 3;

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA_PATTERN = /^[0-9a-f]{40}$/;
const PR_NUMBER_PATTERN = /^[1-9][0-9]*$/;
const REF_FORBIDDEN_PATTERN = /[\s\u0000-\u001f\u007f]/;

export class PrValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PrValidationError';
    this.code = code;
  }
}

export function isValidRepoName(repo) {
  return typeof repo === 'string' && REPO_PATTERN.test(repo);
}

export function isValidSha(sha) {
  return typeof sha === 'string' && SHA_PATTERN.test(sha);
}

export function parsePrNumber(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && PR_NUMBER_PATTERN.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  throw new PrValidationError('INVALID_PR_NUMBER', `Invalid pull request number: ${String(value)}`);
}

function assertValidRefName(refName, fieldName) {
  if (typeof refName !== 'string' || refName.length === 0 || REF_FORBIDDEN_PATTERN.test(refName)) {
    throw new PrValidationError('INVALID_METADATA', `Invalid or missing ${fieldName}.`);
  }
}

function getHeadRepoFullName(pr) {
  const owner = pr?.headRepositoryOwner?.login;
  const name = pr?.headRepository?.name;
  if (typeof owner !== 'string' || owner.length === 0 || typeof name !== 'string' || name.length === 0) {
    throw new PrValidationError('INVALID_REPOSITORY_METADATA', 'PR metadata is missing headRepositoryOwner.login or headRepository.name.');
  }
  const fullName = `${owner}/${name}`;
  if (!isValidRepoName(fullName)) {
    throw new PrValidationError('INVALID_REPOSITORY_METADATA', `Malformed head repository metadata: ${fullName}`);
  }
  return fullName;
}

export function validatePullRequestMetadata(pr, options) {
  const {
    repo,
    expectedPrNumber,
    expectedHeadSha,
    expectedBaseRef,
    expectedBaseSha,
  } = options ?? {};

  if (!isValidRepoName(repo)) {
    throw new PrValidationError('INVALID_REPOSITORY_METADATA', `Invalid target repository: ${String(repo)}`);
  }
  if (!pr || typeof pr !== 'object') {
    throw new PrValidationError('INVALID_METADATA', 'PR metadata payload must be a JSON object.');
  }

  const prNumber = parsePrNumber(pr.number);
  if (expectedPrNumber !== undefined && expectedPrNumber !== null && expectedPrNumber !== '') {
    const parsedExpected = parsePrNumber(expectedPrNumber);
    if (prNumber !== parsedExpected) {
      throw new PrValidationError(
        'PR_NUMBER_MISMATCH',
        `Expected PR #${parsedExpected}, but metadata returned PR #${prNumber}.`,
      );
    }
  }

  if (pr.state !== 'OPEN') {
    throw new PrValidationError('PR_NOT_OPEN', `PR #${prNumber} is not OPEN (state=${String(pr.state)}).`);
  }

  if (pr.isCrossRepository === true) {
    throw new PrValidationError('FORK_PR_REJECTED', `PR #${prNumber} is marked cross-repository (fork PRs are forbidden).`);
  }

  const headRepo = getHeadRepoFullName(pr);
  if (headRepo !== repo) {
    throw new PrValidationError(
      'FORK_PR_REJECTED',
      `PR #${prNumber} head repository (${headRepo}) does not match target repository (${repo}).`,
    );
  }

  if (pr.url !== undefined && pr.url !== null) {
    const expectedUrl = `https://github.com/${repo}/pull/${prNumber}`;
    if (pr.url !== expectedUrl) {
      throw new PrValidationError(
        'INVALID_REPOSITORY_METADATA',
        `PR #${prNumber} URL (${String(pr.url)}) does not match expected repository URL (${expectedUrl}).`,
      );
    }
  }

  assertValidRefName(pr.headRefName, 'headRefName');
  assertValidRefName(pr.baseRefName, 'baseRefName');
  if (pr.headRefName === pr.baseRefName) {
    throw new PrValidationError('INVALID_METADATA', `PR #${prNumber} headRefName and baseRefName must differ.`);
  }

  if (!isValidSha(pr.headRefOid)) {
    throw new PrValidationError('INVALID_SHA', `PR #${prNumber} has invalid headRefOid: ${String(pr.headRefOid)}`);
  }
  if (!isValidSha(pr.baseRefOid)) {
    throw new PrValidationError('INVALID_SHA', `PR #${prNumber} has invalid baseRefOid: ${String(pr.baseRefOid)}`);
  }

  if (expectedHeadSha) {
    if (!isValidSha(expectedHeadSha)) {
      throw new PrValidationError('INVALID_SHA', `Expected head SHA is malformed: ${String(expectedHeadSha)}`);
    }
    if (pr.headRefOid !== expectedHeadSha) {
      throw new PrValidationError(
        'STALE_HEAD_SHA',
        `PR #${prNumber} head SHA (${pr.headRefOid}) does not match expected SHA (${expectedHeadSha}).`,
      );
    }
  }

  if (expectedBaseRef) {
    assertValidRefName(expectedBaseRef, 'expectedBaseRef');
    if (pr.baseRefName !== expectedBaseRef) {
      throw new PrValidationError(
        'BASE_REF_MISMATCH',
        `PR #${prNumber} base branch (${pr.baseRefName}) does not match expected base branch (${expectedBaseRef}).`,
      );
    }
  }

  if (expectedBaseSha) {
    if (!isValidSha(expectedBaseSha)) {
      throw new PrValidationError('INVALID_SHA', `Expected base SHA is malformed: ${String(expectedBaseSha)}`);
    }
    if (pr.baseRefOid !== expectedBaseSha) {
      throw new PrValidationError(
        'STALE_BASE_SHA',
        `PR #${prNumber} base SHA (${pr.baseRefOid}) does not match expected base SHA (${expectedBaseSha}).`,
      );
    }
  }

  return {
    number: prNumber,
    headRepo,
    headRefName: pr.headRefName,
    headRefOid: pr.headRefOid,
    baseRefName: pr.baseRefName,
    baseRefOid: pr.baseRefOid,
  };
}

export function resolveAuthorizedBaseChain({
  pr,
  repo,
  expectedPrNumber,
  expectedHeadSha,
  expectedBaseRef,
  expectedBaseSha,
  allowedRootBase = DEFAULT_ALLOWED_ROOT_BASE,
  maxStackDepth = DEFAULT_MAX_STACK_DEPTH,
  findOpenPrsByHeadBranch,
}) {
  assertValidRefName(allowedRootBase, 'allowedRootBase');
  if (!Number.isInteger(maxStackDepth) || maxStackDepth < 0) {
    throw new PrValidationError('INVALID_CONFIG', `Invalid maxStackDepth: ${String(maxStackDepth)}`);
  }

  const target = validatePullRequestMetadata(pr, {
    repo,
    expectedPrNumber: expectedPrNumber ?? pr?.number,
    expectedHeadSha,
    expectedBaseRef,
    expectedBaseSha,
  });

  const baseChain = [];
  const visitedPrNumbers = new Set([target.number]);
  const visitedBranches = new Set([target.headRefName]);

  let current = target;
  let depth = 0;

  while (current.baseRefName !== allowedRootBase) {
    depth += 1;
    if (depth > maxStackDepth) {
      throw new PrValidationError(
        'STACK_DEPTH_EXCEEDED',
        `Stacked PR chain exceeds maximum depth of ${maxStackDepth} without reaching ${allowedRootBase}.`,
      );
    }

    if (visitedBranches.has(current.baseRefName)) {
      throw new PrValidationError(
        'STACK_CYCLE_DETECTED',
        `Cycle detected in stacked PR base branches at "${current.baseRefName}".`,
      );
    }

    if (typeof findOpenPrsByHeadBranch !== 'function') {
      throw new PrValidationError(
        'UNEXPECTED_BASE_BRANCH',
        `PR #${current.number} targets "${current.baseRefName}" instead of "${allowedRootBase}" and no base-PR resolver is available.`,
      );
    }

    const candidates = findOpenPrsByHeadBranch(current.baseRefName);
    if (!Array.isArray(candidates)) {
      throw new PrValidationError(
        'INVALID_METADATA',
        `Base PR lookup for branch "${current.baseRefName}" did not return an array.`,
      );
    }

    const matchingBranchPrs = candidates.filter(
      (candidate) => candidate && candidate.headRefName === current.baseRefName,
    );

    if (matchingBranchPrs.length === 0) {
      throw new PrValidationError(
        'UNEXPECTED_BASE_BRANCH',
        `PR #${current.number} targets unexpected base branch "${current.baseRefName}" with no open same-repository base PR.`,
      );
    }

    const authorizedSameRepoPrs = [];
    let sawForkCandidate = false;
    let sawClosedCandidate = false;
    let metadataFailure = null;

    for (const candidate of matchingBranchPrs) {
      if (candidate.state !== 'OPEN') {
        sawClosedCandidate = true;
        continue;
      }
      if (candidate.isCrossRepository === true) {
        sawForkCandidate = true;
        continue;
      }
      try {
        const candidateHeadRepo = getHeadRepoFullName(candidate);
        if (candidateHeadRepo !== repo) {
          sawForkCandidate = true;
          continue;
        }
        const validatedBase = validatePullRequestMetadata(candidate, {
          repo,
          expectedPrNumber: candidate.number,
        });
        authorizedSameRepoPrs.push(validatedBase);
      } catch (err) {
        metadataFailure = err;
      }
    }

    if (authorizedSameRepoPrs.length === 0) {
      if (sawForkCandidate) {
        throw new PrValidationError(
          'FORK_BASE_PR_REJECTED',
          `Base branch "${current.baseRefName}" for PR #${current.number} belongs to a fork or unauthorized repository.`,
        );
      }
      if (sawClosedCandidate) {
        throw new PrValidationError(
          'CLOSED_BASE_PR_REJECTED',
          `Base branch "${current.baseRefName}" for PR #${current.number} has no OPEN base PR.`,
        );
      }
      if (metadataFailure) {
        throw metadataFailure;
      }
      throw new PrValidationError(
        'UNEXPECTED_BASE_BRANCH',
        `PR #${current.number} targets unexpected base branch "${current.baseRefName}".`,
      );
    }

    if (authorizedSameRepoPrs.length > 1) {
      throw new PrValidationError(
        'AMBIGUOUS_BASE_PR',
        `Base branch "${current.baseRefName}" matches ${authorizedSameRepoPrs.length} open same-repository PRs; expected exactly 1.`,
      );
    }

    const basePr = authorizedSameRepoPrs[0];
    if (visitedPrNumbers.has(basePr.number)) {
      throw new PrValidationError(
        'STACK_CYCLE_DETECTED',
        `Cycle detected in stacked PR chain at PR #${basePr.number}.`,
      );
    }

    if (basePr.headRefOid !== current.baseRefOid) {
      throw new PrValidationError(
        'STALE_BASE_SHA',
        `PR #${current.number} baseRefOid (${current.baseRefOid}) does not match base PR #${basePr.number} headRefOid (${basePr.headRefOid}).`,
      );
    }

    baseChain.push({
      number: basePr.number,
      headRefName: basePr.headRefName,
      headRefOid: basePr.headRefOid,
      baseRefName: basePr.baseRefName,
      baseRefOid: basePr.baseRefOid,
    });

    visitedPrNumbers.add(basePr.number);
    visitedBranches.add(basePr.headRefName);
    current = basePr;
  }

  return {
    authorized: true,
    rootBase: allowedRootBase,
    stackDepth: depth,
    baseChain,
    target,
  };
}

export function validateAndInspectPr({
  repo,
  prNumber,
  expectedHeadSha,
  expectedBaseRef,
  expectedBaseSha,
  allowedRootBase = DEFAULT_ALLOWED_ROOT_BASE,
  maxStackDepth = DEFAULT_MAX_STACK_DEPTH,
  fetchPr,
  findOpenPrsByHeadBranch,
}) {
  const parsedPrNumber = parsePrNumber(prNumber);
  const initialPr = fetchPr(parsedPrNumber);

  const resolution = resolveAuthorizedBaseChain({
    pr: initialPr,
    repo,
    expectedPrNumber: parsedPrNumber,
    expectedHeadSha,
    expectedBaseRef,
    expectedBaseSha,
    allowedRootBase,
    maxStackDepth,
    findOpenPrsByHeadBranch,
  });

  // Re-fetch to prevent TOCTOU drift between validation and report inspection.
  const recheckedPr = fetchPr(parsedPrNumber);
  validatePullRequestMetadata(recheckedPr, {
    repo,
    expectedPrNumber: parsedPrNumber,
    expectedHeadSha: resolution.target.headRefOid,
    expectedBaseRef: resolution.target.baseRefName,
    expectedBaseSha: resolution.target.baseRefOid,
  });

  // Re-fetch every stacked base PR as well. Rechecking only the leaf PR leaves
  // a TOCTOU window in which a parent can close or move after chain validation.
  for (const base of resolution.baseChain) {
    const recheckedBasePr = fetchPr(base.number);
    const validatedBase = validatePullRequestMetadata(recheckedBasePr, {
      repo,
      expectedPrNumber: base.number,
      expectedHeadSha: base.headRefOid,
      expectedBaseRef: base.baseRefName,
      expectedBaseSha: base.baseRefOid,
    });
    if (validatedBase.headRefName !== base.headRefName) {
      throw new PrValidationError(
        'STALE_BASE_REF',
        `Base PR #${base.number} head branch changed during validation.`,
      );
    }
  }

  return {
    number: recheckedPr.number,
    title: recheckedPr.title ?? '',
    state: recheckedPr.state,
    headRefName: recheckedPr.headRefName,
    headRefOid: recheckedPr.headRefOid,
    baseRefName: recheckedPr.baseRefName,
    baseRefOid: recheckedPr.baseRefOid,
    rootBase: resolution.rootBase,
    stackDepth: resolution.stackDepth,
    baseChain: resolution.baseChain,
    files: Array.isArray(recheckedPr.files) ? recheckedPr.files : [],
    commits: Array.isArray(recheckedPr.commits) ? recheckedPr.commits : [],
    statusCheckRollup: Array.isArray(recheckedPr.statusCheckRollup) ? recheckedPr.statusCheckRollup : [],
  };
}

function ghJson(args) {
  const raw = execFileSync('gh', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(raw);
}

function createGhClient(repo) {
  const prFields = [
    'number',
    'title',
    'state',
    'url',
    'isCrossRepository',
    'headRepositoryOwner',
    'headRepository',
    'headRefName',
    'headRefOid',
    'baseRefName',
    'baseRefOid',
    'files',
    'commits',
    'reviews',
    'statusCheckRollup',
  ].join(',');

  const listFields = [
    'number',
    'state',
    'url',
    'isCrossRepository',
    'headRepositoryOwner',
    'headRepository',
    'headRefName',
    'headRefOid',
    'baseRefName',
    'baseRefOid',
  ].join(',');

  return {
    fetchPr(prNumber) {
      return ghJson(['pr', 'view', String(prNumber), '--repo', repo, '--json', prFields]);
    },
    findOpenPrsByHeadBranch(branchName) {
      return ghJson([
        'pr',
        'list',
        '--repo',
        repo,
        '--state',
        'open',
        '--head',
        branchName,
        '--limit',
        '100',
        '--json',
        listFields,
      ]);
    },
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      throw new PrValidationError('INVALID_CLI_ARGS', `Unexpected argument: ${token}`);
    }
    const key = token.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PrValidationError('INVALID_CLI_ARGS', `Missing value for --${key}`);
    }
    args[key] = value;
    i += 1;
  }
  return args;
}

function main() {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    const repo = args.repo || process.env.REPO || process.env.GITHUB_REPOSITORY || '';
    const prNumber = args.pr || process.env.EVENT_PR || '';
    const expectedHeadSha = args['expected-head-sha'] || process.env.EVENT_HEAD_SHA || '';
    const expectedBaseRef = args['expected-base-ref'] || process.env.EVENT_BASE_REF || '';
    const expectedBaseSha = args['expected-base-sha'] || process.env.EVENT_BASE_SHA || '';
    const allowedRootBase = args['allowed-root-base'] || DEFAULT_ALLOWED_ROOT_BASE;
    const maxStackDepth = args['max-stack-depth']
      ? Number.parseInt(args['max-stack-depth'], 10)
      : DEFAULT_MAX_STACK_DEPTH;

    if (!isValidRepoName(repo)) {
      throw new PrValidationError('INVALID_REPOSITORY_METADATA', `Invalid repository: ${String(repo)}`);
    }

    const client = createGhClient(repo);
    const report = validateAndInspectPr({
      repo,
      prNumber,
      expectedHeadSha: expectedHeadSha || undefined,
      expectedBaseRef: expectedBaseRef || undefined,
      expectedBaseSha: expectedBaseSha || undefined,
      allowedRootBase,
      maxStackDepth,
      fetchPr: client.fetchPr,
      findOpenPrsByHeadBranch: client.findOpenPrsByHeadBranch,
    });

    if (args.report) {
      fs.writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }

    if (args['github-output']) {
      const lines = [
        `number=${report.number}`,
        `head_sha=${report.headRefOid}`,
        `base_ref=${report.baseRefName}`,
        `base_sha=${report.baseRefOid}`,
        `root_base=${report.rootBase}`,
        `stack_depth=${report.stackDepth}`,
      ];
      fs.appendFileSync(args['github-output'], `${lines.join('\n')}\n`, 'utf8');
    }

    const chainSummary = report.baseChain.length
      ? ` via stacked base chain ${report.baseChain.map((item) => `#${item.number}(${item.headRefName})`).join(' -> ')} -> ${report.rootBase}`
      : ` directly targeting ${report.rootBase}`;

    console.log(
      `PASS: validated PR #${report.number} (${report.headRefName}@${report.headRefOid})${chainSummary}.`,
    );
    console.log('Validated PR metadata and base dependency chain; captured check rollup for reporting only.');
    console.log('No PR-controlled application source was executed.');
  } catch (error) {
    const code = error instanceof PrValidationError ? error.code : 'UNEXPECTED_ERROR';
    console.error(`FAIL [${code}]: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main();
}
