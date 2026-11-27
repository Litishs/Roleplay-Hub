// Dependency-audit contract: pins the decisions that made the weekly
// "Dependency audit" workflow actionable again (it ran red on 2026-10-05).
//
//   1. @capacitor/android >= 7.6.9 — CVE-2026-103922 lets remote content load
//      at the app origin through the internal HTTP proxy path, and it is a
//      native-layer hole that ships inside the APK, so a floor (or lockfile)
//      dropped back below the fix silently reopens it.
//   2. @huggingface/transformers is a build-time dependency — the app runs the
//      vendored assets/vendor/transformers copy at runtime, so the npm package
//      only serves as a source of files.  In `dependencies` it put its Node-only
//      sharp/onnxruntime-node tree into the audit's production scope.
//   3. The prod job passes --omit=dev, and a second job scans the full tree at
//      high severity.  The dev toolchain used to keep a full-tree scan red
//      (Tailwind 3's braces/chokidar/micromatch chain, plus high advisories in
//      vite 8.2.0-8.2.2 and happy-dom <=21.0.3); after the 2026-11-27 upgrades
//      every remaining dev-tree finding is moderate, so the full scan stays
//      green below the high threshold.
//   4. vite >= 8.4.0 and happy-dom >= 21.0.4 — the first versions clearing the
//      dev-only high advisories (GHSA in vite 8.2.0-8.2.2, happy-dom <=21.0.3);
//      a dropped floor silently reopens the blind spot the dev job exists for.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

const MIN_CAPACITOR_ANDROID = [7, 6, 9];
const MIN_VITE = [8, 4, 0];
const MIN_HAPPY_DOM = [21, 0, 4];

const parseVersion = (value, label) => {
    const match = String(value).match(/(\d+)\.(\d+)\.(\d+)/);
    assert.ok(match, `cannot read a version out of ${label} "${value}"`);
    return [Number(match[1]), Number(match[2]), Number(match[3])];
};

const atLeast = (actual, floor) => {
    for (let index = 0; index < floor.length; index++) {
        if (actual[index] !== floor[index]) return actual[index] > floor[index];
    }
    return true;
};

test('the declared Capacitor Android range never drops below the advisory fix', async () => {
    const pkg = JSON.parse(await read('../package.json'));
    const range = pkg.dependencies['@capacitor/android'];
    assert.ok(range, '@capacitor/android must stay a runtime dependency — it is the native shell');
    assert.ok(atLeast(parseVersion(range, '@capacitor/android range'), MIN_CAPACITOR_ANDROID),
        `@capacitor/android range "${range}" resolves below 7.6.9, the fix for the critical ` +
        'WebView proxy-path advisory (CVE-2026-103922)');
});

test('the installed Capacitor Android is at or above the advisory fix', async () => {
    const lock = JSON.parse(await read('../package-lock.json'));
    const installed = lock.packages['node_modules/@capacitor/android']?.version;
    assert.ok(installed, 'package-lock.json must pin @capacitor/android — npm ci installs from it');
    assert.ok(atLeast(parseVersion(installed, 'locked @capacitor/android'), MIN_CAPACITOR_ANDROID),
        `the lockfile pins @capacitor/android ${installed}, below the 7.6.9 fix for CVE-2026-103922`);
});

test('the removed embedding runtime leaves no build-time dependency behind', async () => {
    const pkg = JSON.parse(await read('../package.json'));
    // v6 L3 removed the on-device embedding stack: no runtime, dev or
    // lockfile trace of @huggingface/transformers may remain.
    assert.ok(!pkg.dependencies['@huggingface/transformers']);
    assert.ok(!pkg.devDependencies['@huggingface/transformers']);
    const lock = JSON.parse(await read('../package-lock.json'));
    assert.ok(!Object.keys(lock.packages || {}).some(key => key.includes('@huggingface/transformers')));
});

test('the dependency audit workflow scans production dependencies only', async () => {
    const workflow = await read('../.github/workflows/npm-audit.yml');
    assert.match(workflow, /run:\s*npm audit --omit=dev --audit-level=high/,
        'the audit step must run `npm audit --omit=dev --audit-level=high`; dropping --omit=dev pulls the ' +
        'dev-only Tailwind toolchain back into the scan, which can only be cleared by a Tailwind 4 migration');
});

test('the dependency audit workflow also scans the full tree at high severity', async () => {
    const workflow = await read('../.github/workflows/npm-audit.yml');
    assert.match(workflow, /run:\s*npm audit --audit-level=high\b/,
        'a second audit job must run `npm audit --audit-level=high` without --omit=dev so dev-only ' +
        'high advisories (the vite/happy-dom blind spot of 2026-11) fail the weekly scan');
});

test('the dev toolchain keeps the versions that cleared the high advisories', async () => {
    const pkg = JSON.parse(await read('../package.json'));
    const lock = JSON.parse(await read('../package-lock.json'));
    for (const [name, floor] of [['vite', MIN_VITE], ['happy-dom', MIN_HAPPY_DOM]]) {
        const range = pkg.devDependencies?.[name];
        assert.ok(range, `${name} must stay a devDependency — the build and tests rely on it`);
        assert.ok(atLeast(parseVersion(range, `${name} range`), floor),
            `${name} range "${range}" resolves below ${floor.join('.')}, the first version clearing ` +
            'its high-severity advisory; downgrading reopens the dev audit blind spot');
        const installed = lock.packages[`node_modules/${name}`]?.version;
        assert.ok(installed, `package-lock.json must pin ${name} — npm ci installs from it`);
        assert.ok(atLeast(parseVersion(installed, `locked ${name}`), floor),
            `the lockfile pins ${name} ${installed}, below the ${floor.join('.')} advisory fix`);
    }
});
