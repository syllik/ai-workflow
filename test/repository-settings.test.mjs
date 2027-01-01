import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { parse } from 'yaml';
import { DEFAULT_STANDARD_PATH, loadStandard, settingsFor, validateStandard } from '../scripts/repository/settings.mjs';

const standard = () => parse(readFileSync(DEFAULT_STANDARD_PATH, 'utf8'));

function withExample(overrides, extra = {}) {
  const value = standard();
  value.repositories = [{ repository: 'syllik/example', description: 'An example', homepage: '', topics: [], overrides, ...extra }];
  return validateStandard(value);
}

describe('repository standard', () => {
  test('the standard of this repository is valid', () => {
    assert.equal(loadStandard(DEFAULT_STANDARD_PATH).owner, 'syllik');
  });

  test('refuses unknown, missing and wrong values at each level', () => {
    const cases = [
      [(value) => { value.extra = 1; }, /standard\.extra: unknown key/u],
      [(value) => { value.defaults.merge.extra = true; }, /defaults\.merge\.extra: unknown key/u],
      [(value) => { delete value.defaults.actions.pinToCommit; }, /pinToCommit: missing/u],
      [(value) => { value.defaults.merge.squash = null; }, /merge\.squash: wrong value/u],
      [(value) => { value.defaults.labels[0].colour = 'x'; }, /labels\[0\]\.colour: unknown key/u],
      [(value) => { value.repositories[0].overrides = { publicOnly: { extra: null } }; }, /publicOnly\.extra: unknown key/u],
      [(value) => { value.repositories[0].repository = 'other/example'; }, /repository: wrong value/u],
      [(value) => { value.skip = ['syllik/..']; }, /skip\[0\]: wrong value/u],
      [(value) => { value.repositories[0].description = 'x'.repeat(121); }, /description: longer than 120/u],
      [(value) => { value.repositories[0].topics = ['one']; }, /topics: must be 6 to 12/u],
      [(value) => { value.repositories.push(value.repositories[0]); }, /repository: listed twice/u]
    ];
    for (const [change, message] of cases) {
      const value = standard();
      change(value);
      assert.throws(() => validateStandard(value), message);
    }
  });

  test('overrides are deep and null switches off', () => {
    const value = withExample({ features: { wiki: true }, security: null, publicOnly: { branchRules: { requiredCheck: null } } });
    const settings = settingsFor(value, 'syllik/example', false);
    assert.equal(settings.features.wiki, true);
    assert.equal(settings.features.issues, true);
    assert.equal(settings.security, null);
    assert.equal(settings.publicOnly.branchRules.requiredCheck, null);
    assert.equal(settings.publicOnly.branchRules.upToDateBranchRequired, null);
    assert.equal(settings.publicOnly.branchRules.linearHistory, true);
    assert.deepEqual(settings.texts, { description: 'An example', homepage: '', topics: [] });
    assert.equal(value.defaults.features.wiki, false);
  });

  test('a private repository has no public settings and no texts', () => {
    const settings = settingsFor(withExample({}), 'syllik/example', true);
    assert.equal(settings.publicOnly, null);
    assert.equal(settings.texts, null);
  });
});
