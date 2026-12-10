import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const paths = [
    '../src/lib/apiClient.ts',
    '../src/features/auth/api/auth.ts',
    '../src/features/auth/hooks/useOAuthLogin.ts',
];
const sources = await Promise.all(paths.map(path => readFile(new URL(path, import.meta.url), 'utf8')));
const source = sources.map((text, index) => text
    .replace(/^import .*;\r?\n/gm, '')
    .replace(/export \{[\s\S]*?\};/g, '')
    .replace('export default ', '')
    .replace('import.meta.env.VITE_BASE_SERVER_URL', '"https://chat.test"')
    .replace(index === 1 ? /^const BASE_URL = .*;\r?\n/ : /$^/, '')
).join('\n');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });

function setup(fetch: typeof globalThis.fetch, timeoutImmediately = false) {
    const state: unknown[] = [];
    const delays: number[] = [];
    const location = { href: '' };
    const hook = runInNewContext(`${outputText}\nuseOAuthLogin();`, {
        fetch, AbortController, window: { location },
        setTimeout: (callback: () => void, delay: number) => {
            if (delay === 1_000) { delays.push(delay); callback(); }
            else if (timeoutImmediately) callback();
            return 1;
        },
        clearTimeout: () => {},
        useRef: (current: unknown) => ({ current }),
        useState: (initial: unknown) => {
            const index = state.length;
            state.push(initial);
            return [initial, (value: unknown) => { state[index] = value; }];
        },
        useAuth: () => ({ logout: async () => {} }),
    });
    return { hook, state, delays, location };
}

test('Google login waits for health and ignores simultaneous clicks', async () => {
    let complete!: (response: Response) => void;
    let calls = 0;
    const app = setup(async (url, options) => {
        calls += 1;
        assert.equal(url, 'https://chat.test/health');
        assert.equal(options?.cache, 'no-store');
        return new Promise(resolve => { complete = resolve; });
    });
    const pending = app.hook.loginWithGoogle();
    await app.hook.loginWithGoogle();
    assert.equal(calls, 1);
    assert.equal(app.location.href, '');
    assert.equal(app.state[0], true);
    complete(Response.json({ ok: true }));
    await pending;
    assert.equal(app.location.href, 'https://chat.test/api/auth/google');
    assert.equal(app.state[0], false);
});

test('network and HTTP failures retry before successful redirect', async () => {
    let calls = 0;
    const app = setup(async () => {
        calls += 1;
        if (calls === 1) throw new TypeError('offline');
        return Response.json({ ok: calls === 3 }, { status: calls === 2 ? 503 : 200 });
    });
    await app.hook.loginWithGoogle();
    assert.equal(calls, 3);
    assert.equal(app.delays.length, 2);
    assert.equal(app.location.href, 'https://chat.test/api/auth/google');
});

test('exhausted retries show an error without refresh or redirect; next click clears it', async () => {
    let ready = false;
    const urls: string[] = [];
    const app = setup(async url => {
        urls.push(String(url));
        return Response.json({ ok: ready }, { status: ready ? 200 : 401 });
    });
    await app.hook.loginWithGoogle();
    assert.equal(urls.length, 3);
    assert.ok(urls.every(url => url.endsWith('/health')));
    assert.equal(app.location.href, '');
    assert.equal(app.state[0], false);
    assert.equal(app.state[1], 'Unable to connect to the server. Please try again.');
    ready = true;
    await app.hook.loginWithGoogle();
    assert.equal(app.state[1], null);
    assert.equal(app.location.href, 'https://chat.test/api/auth/google');
});

test('aborted health requests exhaust retries without starting OAuth', async () => {
    let calls = 0;
    const app = setup(async (_url, options) => {
        calls += 1;
        options?.signal?.throwIfAborted();
        assert.fail('request should be aborted');
    }, true);
    await app.hook.loginWithGoogle();
    assert.equal(calls, 3);
    assert.equal(app.location.href, '');
    assert.equal(app.state[0], false);
    assert.equal(typeof app.state[1], 'string');
});
