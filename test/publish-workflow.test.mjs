// The announce job of .github/workflows/publish.yml (UNI-2824): the manual
// `repost` input reaches the shell only as data and must name a tracked release,
// and only the step that posts sees the Slack token. The "Pick releases to
// announce" script is read from the workflow and run as Actions runs it
// (bash --noprofile --norc -eo pipefail) in a scratch Git repository.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8');
const lines = workflow.split('\n');

/** The lines of the step whose `- name:` is `name`. */
function step(name) {
  const start = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.notEqual(start, -1, `no step "${name}"`);
  const indent = lines[start].indexOf('-');
  let end = start + 1;
  while (end < lines.length) {
    const l = lines[end];
    const at = l.search(/\S/);
    if (at !== -1 && (at < indent || (at === indent && l.trim().startsWith('- ')))) break;
    end++;
  }
  return lines.slice(start, end);
}

/** The `run: |` script of a step, dedented. */
function script(stepLines) {
  const i = stepLines.findIndex((l) => /^\s*run: \|\s*$/.test(l));
  assert.notEqual(i, -1, 'no run: | block');
  const body = stepLines.slice(i + 1);
  const indent = body.find((l) => l.trim()).search(/\S/);
  return body.map((l) => l.slice(indent)).join('\n');
}

/** Every `run:` script in the workflow, one string each. */
function allScripts() {
  const out = [];
  lines.forEach((l, i) => {
    const m = /^(\s*)(?:- )?run: (.*)$/.exec(l);
    if (!m) return;
    if (m[2].trim() !== '|') return out.push(m[2]);
    const body = [];
    for (let j = i + 1; j < lines.length; j++) {
      const at = lines[j].search(/\S/);
      if (at !== -1 && at <= m[1].length) break;
      body.push(lines[j]);
    }
    out.push(body.join('\n'));
  });
  return out;
}

describe('publish.yml announce job', () => {
  let repo;
  const pick = script(step('Pick releases to announce'));

  before(() => {
    repo = mkdtempSync(join(tmpdir(), 'releases-pick-'));
    const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    mkdirSync(join(repo, 'releases'));
    for (const id of ['26.10.24', '26.08.21.2'])
      writeFileSync(join(repo, 'releases', `${id}.json`), '{}\n');
    git('add', 'releases');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'releases');
    // A release file that exists but is not tracked is not a release.
    writeFileSync(join(repo, 'releases', '26.12.31.json'), '{}\n');
  });
  after(() => rmSync(repo, { recursive: true, force: true }));

  function runPick(repostId) {
    const output = join(repo, `output-${Math.random().toString(36).slice(2)}`);
    writeFileSync(output, '');
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', pick], {
      cwd: repo,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: repo, REPOST_ID: repostId, GITHUB_OUTPUT: output },
    });
    return { status: r.status, out: r.stdout + r.stderr, output: readFileSync(output, 'utf8') };
  }

  it('no workflow script interpolates a dispatch input', () => {
    for (const s of allScripts()) {
      assert.doesNotMatch(s, /\$\{\{\s*(github\.event\.)?inputs\./, s);
    }
  });

  it('only the Post to Slack step sees the Slack token', () => {
    const uses = lines.filter((l) => l.includes('secrets.SLACK_BOT_TOKEN'));
    assert.equal(uses.length, 1);
    assert.ok(step('Post to Slack').some((l) => l.includes('secrets.SLACK_BOT_TOKEN')));
  });

  it('with no repost input, every tracked release is a candidate', () => {
    const r = runPick('');
    assert.equal(r.status, 0, r.out);
    assert.equal(r.output, 'ids=26.08.21.2 26.10.24\n');
  });

  for (const id of ['26.10.24', '26.08.21.2']) {
    it(`repost ${id} posts that release again`, () => {
      const r = runPick(id);
      assert.equal(r.status, 0, r.out);
      assert.equal(r.output, `ids=${id}\nforce=1\n`);
    });
  }

  for (const id of [
    '26.12.31',
    '26.13.40',
    '../package',
    '26.10.24 26.08.21.2',
    '26.10.24\n26.08.21.2',
    '$(touch PWNED)',
    '26.10.24"; touch PWNED; echo "',
    '`touch PWNED`',
  ]) {
    it(`repost ${JSON.stringify(id)} stops before anything is posted`, () => {
      const r = runPick(id);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /Select a tracked release ID in YY\.MM\.DD or YY\.MM\.DD\.N format\./);
      assert.equal(r.output, '');
      assert.equal(existsSync(join(repo, 'PWNED')), false);
    });
  }
});
