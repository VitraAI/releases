// Every action a workflow uses is pinned to a full commit SHA with its exact
// release as a comment (`owner/repo@<sha> # vX.Y.Z`), and Dependabot is set to
// propose updates for them. Dependabot alerts cover only actions referenced by
// a version, not by a SHA, so pinned actions need Dependabot version updates
// (.github/dependabot.yml, github-actions) to receive new releases. Its update
// rewrites the SHA and the release named in the comment; a major-only comment
// (# v7) no longer says which release runs once the major tag moves.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const dir = new URL('../.github/', import.meta.url);
const workflows = readdirSync(new URL('workflows/', dir)).filter((f) => /\.ya?ml$/.test(f));

describe('GitHub Actions pins', () => {
  it('every action is pinned to a SHA with its release', () => {
    let seen = 0;
    for (const file of workflows) {
      const text = readFileSync(new URL(`workflows/${file}`, dir), 'utf8');
      text.split('\n').forEach((line, i) => {
        const m = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/.exec(line);
        if (!m || m[1].startsWith('./')) return;
        seen++;
        const where = `${file}:${i + 1}: ${line.trim()}`;
        assert.match(m[1], /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, where);
        assert.match(m[2], /^\s*#\s*v\d+\.\d+\.\d+\s*$/, where);
      });
    }
    assert.ok(seen > 0);
  });

  it('Dependabot proposes action updates', () => {
    const config = new URL('dependabot.yml', dir);
    assert.ok(existsSync(config), 'no .github/dependabot.yml');
    const entry = /-\s*package-ecosystem:\s*["']?github-actions["']?\s*\n((?:\s{4,}.*\n?)*)/.exec(
      readFileSync(config, 'utf8'),
    );
    assert.ok(entry, 'no github-actions entry');
    assert.match(entry[1], /directory:\s*["']?\/["']?\s/);
    assert.match(entry[1], /interval:\s*["']?(daily|weekly|monthly)/);
  });
});
