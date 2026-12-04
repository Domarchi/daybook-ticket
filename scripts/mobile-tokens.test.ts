import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { colors } from '../mobile/src/theme/tokens';

/**
 * The mobile app cannot import `@daybook/design` CSS, so it keeps a typed copy of the colours. This test is what
 * keeps that copy honest: any colour the app declares must be the family's value, in both themes.
 */
const design = JSON.parse(
  readFileSync(new URL('../node_modules/@daybook/design/src/tokens.json', import.meta.url), 'utf8'),
) as Record<'light' | 'dark', Record<string, string>>;

const kebab = (name: string) => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);

for (const scheme of ['light', 'dark'] as const) {
  test(`mobile colours match @daybook/design (${scheme})`, () => {
    const names = Object.keys(colors[scheme]) as (keyof (typeof colors)[typeof scheme])[];
    assert.ok(names.length >= 30, 'the mobile palette lost colours');
    for (const name of names) {
      const token = kebab(name);
      assert.ok(token in design[scheme], `@daybook/design has no ${scheme} token "${token}"`);
      assert.equal(colors[scheme][name], design[scheme][token], `${scheme} ${token} drifted from @daybook/design`);
    }
  });
}

test('both mobile themes declare the same colours', () => {
  assert.deepEqual(Object.keys(colors.light).sort(), Object.keys(colors.dark).sort());
});
