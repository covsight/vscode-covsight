import { parseWaiverFile } from '../WaiverFile';

describe('parseWaiverFile', () => {
  it('reads the waivers', () => {
    const file = parseWaiverFile('{"waivers":[{"id":"a","scope_pattern":"cg/*"}]}', '/w.json');
    expect(file.ok && file.waivers.waivers.map((waiver) => [waiver.id, waiver.scopePattern])).toEqual([['a', 'cg/*']]);
  });

  it.each([
    ['nonsense', 'not a waiver file, which is JSON'],
    ['null', 'it has no "waivers" list'],
    ['[]', 'it has no "waivers" list'],
    ['{"waiver":[]}', 'it has no "waivers" list'],
    ['{"waivers":[{"id":"a","scope_pattern":"x"},{"id":"b"}]}', 'waiver 2 has no "scope_pattern"'],
    ['{"waivers":[{"scope_pattern":"x"}]}', 'waiver 1 has no "id"'],
    ['{"waivers":[null]}', 'waiver 1 has no "id"'],
    ['{"waivers":[{"id":"a","scope_pattern":"x","kind":"maybe"}]}', 'unknown kind "maybe"'],
  ])('refuses %s', (text, message) => {
    const file = parseWaiverFile(text, '/w.json');
    expect(file).toMatchObject({ ok: false, message: expect.stringContaining(message) as string });
    expect(!file.ok && file.message).toMatch(/^\/w\.json: /);
  });
});
