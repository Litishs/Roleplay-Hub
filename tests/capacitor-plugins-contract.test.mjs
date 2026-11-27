// Unused Capacitor plugin contract (2026-11-27 audit, native P1): the app
// never imported @capacitor/app or @capacitor/browser from JS, yet every
// `cap sync` wired both native modules into the Gradle build. They are
// removed from the npm dependencies and from every tracked generated file.
//
// Keep this contract green: a plugin re-added by an accidental `npm install`
// plus `cap sync` would ship its native module and change back-button
// handling (@capacitor/app owns it) without anyone noticing.
// Maintainer action after merging: run android:sync and verify the system
// back button / back gesture on a real device.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

const REMOVED_PLUGINS = ['@capacitor/app', '@capacitor/browser'];

test('the unused Capacitor plugins are gone from the npm manifests', async () => {
    const pkg = JSON.parse(await read('../package.json'));
    const lock = JSON.parse(await read('../package-lock.json'));
    for (const name of REMOVED_PLUGINS) {
        assert.ok(!pkg.dependencies?.[name] && !pkg.devDependencies?.[name],
            `${name} must not be a dependency - it had zero JS-side usage`);
        assert.ok(!Object.keys(lock.packages || {}).some(key => key.endsWith(`node_modules/${name}`)),
            `package-lock.json must not carry ${name}`);
    }
});

test('the generated android gradle files no longer wire the removed plugins', async () => {
    const settings = await read('../android/capacitor.settings.gradle');
    const build = await read('../android/app/capacitor.build.gradle');
    for (const [label, source] of [['capacitor.settings.gradle', settings], ['capacitor.build.gradle', build]]) {
        for (const name of REMOVED_PLUGINS) {
            const module = name.replace('@capacitor/', 'capacitor-');
            assert.ok(!source.includes(module),
                `${label} must not reference ${module} - regenerate with cap sync only after the npm dep returns on purpose`);
        }
    }
    // The Capacitor core and the one plugin actually used must stay wired.
    assert.match(settings, /capacitor-android/, 'the Capacitor runtime module stays');
    assert.match(settings, /capacitor-filesystem/, 'the filesystem plugin stays');
});

test('no source file imports the removed plugins', async () => {
    const source = await read('../src/modules/app.mjs');
    for (const name of REMOVED_PLUGINS) {
        assert.ok(!source.includes(name), `app.mjs must not import ${name}`);
    }
});
