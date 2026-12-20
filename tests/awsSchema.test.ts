import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Amplify generates create/update/delete/get/list/on... operations for every model. A custom operation with
 * the same name typechecks but fails the deploy ("cannot redeclare field"), so it is caught here instead.
 */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const schema = read('amplify/data/resource.ts');
const namesOf = (kinds: string) =>
  [...schema.matchAll(new RegExp(`^ {4}(\\w+): a\\s*\\.(?:${kinds})\\(`, 'gm'))].map((m) => m[1]);
const models = namesOf('model');
const operations = namesOf('query|mutation|subscription');

const plural = (m: string) => (m.endsWith('y') ? `${m.slice(0, -1)}ies` : m.endsWith('s') ? `${m}es` : `${m}s`);
const generated = new Set(
  models.flatMap((m) =>
    [`create${m}`, `update${m}`, `delete${m}`, `get${m}`, `list${m}`, `list${plural(m)}`, `onCreate${m}`, `onUpdate${m}`, `onDelete${m}`].map(
      (n) => n.toLowerCase(),
    ),
  ),
);

describe('AWS schema', () => {
  it('finds the models and custom operations', () => {
    expect(models.length).toBeGreaterThanOrEqual(17);
    expect(operations.length).toBeGreaterThanOrEqual(60);
  });

  it('has no custom operation named like a generated one', () => {
    expect(operations.filter((o) => generated.has(o.toLowerCase()))).toEqual([]);
  });

  it('keeps personal records to their owner and admins', () => {
    for (const model of ['User', 'VolunteerProfile', 'ListingPrivate']) {
      // From the model's name to the blank line that ends it, then its access rule.
      const block = schema.match(new RegExp(`^ {4}${model}: a\\s*\\.model\\([\\s\\S]*?\\r?\\n\\r?\\n`, 'm'))![0];
      const rule = block.slice(block.indexOf('.authorization('));
      expect(rule, model).toContain('allow.owner()');
      expect(rule, model).not.toMatch(/authenticated|publicApiKey|organisation|donor|volunteer/);
    }
  });

  it('only calls operations that exist from the website', () => {
    const called = [...read('src/lib/api.aws.ts').matchAll(/\b(?:query|mutate)(?:<[^()]*?>)?\(\s*'(\w+)'/g)].map((m) => m[1]);
    expect(called.length).toBeGreaterThanOrEqual(40);
    expect(called.filter((c) => !operations.includes(c))).toEqual([]);
  });
});

describe('AWS function events', () => {
  it('reads the operation name from the event Amplify really sends', async () => {
    const { operationName } = await import('../amplify/functions/shared/lambdaUtils');
    const amplifyEvent = { typeName: 'Query', fieldName: 'getMe', arguments: {}, identity: null, source: null, request: {}, prev: null };
    expect(operationName(amplifyEvent as never)).toBe('getMe');
    expect(operationName({ info: { fieldName: 'getMe' } } as never)).toBe('getMe');
  }, 30_000); // loads the AWS SDK, which is slow on a busy computer

  it('every operation handled by a function has a case in it', () => {
    const handlers = { secureApi: read('amplify/functions/secure-api/handler.ts'), aiAssist: read('amplify/functions/ai-assist/handler.ts') };
    const routed = [...schema.matchAll(/^ {4}(\w+): a\s*\.(?:query|mutation)\([\s\S]*?\.handler\(a\.handler\.(?:function\((\w+)\)|custom)/gm)].filter((m) => m[2]);
    expect(routed.length).toBeGreaterThanOrEqual(60);
    expect(routed.filter((m) => !handlers[m[2] as keyof typeof handlers].includes(`case '${m[1]}'`)).map((m) => m[1])).toEqual([]);
  });
});
