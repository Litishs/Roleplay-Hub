// Capacitor plugin presence contract (re-established 2026-11-28 after the
// real-device smoke test caught the 2026-11-27 removal as a regression).
//
// Lesson from the failed removal: the audit grepped for `Plugins.App` /
// `Plugins.Browser` and missed the OPTIONAL-CHAINING form
// `window.Capacitor?.Plugins?.App`. The guarded references are real usage:
//   - App (app.mjs ~9688): the entire hardware back-button stack (confirm
//     modal -> overlay dismissal -> goBack -> tab fallback -> minimize) AND
//     the appStateChange background-flush hooks are registered inside
//     `if (nativeApp?.addListener)`. Without the plugin the back key exits
//     the app from every layer and background writes stop flushing.
//   - Browser (app.mjs update checker + 万相广场 external open,
//     ApiConfig.vue openExternal): guarded `if (browser)` falls back to
//     window.open, which cannot leave the Capacitor WebView, so external
//     links silently do nothing.
// Keep this contract green: removing either plugin again must go through a
// real-device back-key + external-link verification, not a grep.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

const REQUIRED_PLUGINS = ['@capacitor/app', '@capacitor/browser'];

test('the in-use Capacitor plugins stay in the npm manifests', async () => {
    const pkg = JSON.parse(await read('../package.json'));
    const lock = JSON.parse(await read('../package-lock.json'));
    for (const name of REQUIRED_PLUGINS) {
        assert.ok(pkg.dependencies?.[name],
            `${name} must stay a dependency - app.mjs consumes it via Capacitor?.Plugins`);
        assert.ok(Object.keys(lock.packages || {}).some(key => key.endsWith(`node_modules/${name}`)),
            `package-lock.json must carry ${name}`);
    }
});

test('the generated android gradle files keep wiring the required plugins', async () => {
    const settings = await read('../android/capacitor.settings.gradle');
    const build = await read('../android/app/capacitor.build.gradle');
    for (const [label, source] of [['capacitor.settings.gradle', settings], ['capacitor.build.gradle', build]]) {
        for (const name of REQUIRED_PLUGINS) {
            const module = name.replace('@capacitor/', 'capacitor-');
            assert.ok(source.includes(`':${module}'`),
                `${label} must wire ${module} - re-run cap sync if it drifted`);
        }
    }
    // The Capacitor core and the filesystem plugin must stay wired too.
    assert.match(settings, /capacitor-android/, 'the Capacitor runtime module stays');
    assert.match(settings, /capacitor-filesystem/, 'the filesystem plugin stays');
});

test('the optional-chain plugin consumers keep their guarded references', async () => {
    const app = await read('../src/modules/app.mjs');
    // Back-button stack + background flush gate on the App plugin.
    assert.match(app, /Capacitor\?\.Plugins\?\.App/,
        'app.mjs must keep the Capacitor?.Plugins?.App gate (back stack + appStateChange flush)');
    // Browser handoff for in-app update page and external links.
    assert.match(app, /Capacitor\?\.Plugins\?\.Browser/,
        'app.mjs must keep the Capacitor?.Plugins?.Browser handoff');
    // 2026-12-26: the 获取API link (and its handoff) moved into the provider detail.
    const apiProviderDetail = await read('../src/components/api/ApiProviderDetail.vue');
    assert.match(apiProviderDetail, /Capacitor\?\.Plugins\?\.Browser/,
        'ApiProviderDetail.vue must keep the Capacitor?.Plugins?.Browser handoff');
});
