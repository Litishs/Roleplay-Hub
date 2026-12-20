// Contract: the About detail page (AboutPanel, 2026-12-02) is wired end to
// end. It follows the ApiConfigPage pattern — a settings-tab detail view
// mounted from index.html with transition fallthrough attrs — so every piece
// below is load-bearing: drop the index.html tag (or the registration, or the
// VIEW_TAB mapping) and the entry row either renders nothing, lands in the
// wrong tab, or loses the push/pop transition and system-back handling.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const read = (path) => readFileSync(fileURLToPath(new URL('../' + path, import.meta.url)), 'utf8');

test('index.html mounts the about panel with transition fallthrough attrs', () => {
    const html = read('index.html');
    const tag = html.match(/<about-panel[^>]*><\/about-panel>/);
    assert.ok(tag, 'about-panel tag present in index.html');
    assert.match(tag[0], /data-page-view="about"/, 'transition machinery needs data-page-view');
    assert.match(tag[0], /currentView === 'about'/);
    assert.match(tag[0], /pageOriginHold\.includes\('about'\)/);
    assert.match(tag[0], /pageEnterFxClass\('about'\)/);
});

test('app.mjs registers the about panel as an async chunk', () => {
    const app = read('src/modules/app.mjs');
    assert.match(app, /const AsyncAboutPanel = defineAsyncComponent\(\(\) => import\('\.\.\/components\/views\/AboutPanel\.vue'\)\);/,
        'panels load as separate chunks on first navigation — keep the async import');
    assert.match(app, /AboutPanel: AsyncAboutPanel,/, 'PascalCase registration missing');
    assert.match(app, /'about-panel': AsyncAboutPanel,/, 'kebab-case alias missing');
});

test('about is a settings-tab detail view (push/pop + system back)', () => {
    const nav = read('src/modules/tab-navigation.mjs');
    assert.match(nav, /about: 'settings'/, 'VIEW_TAB must map about to the settings tab');
});

test('settings links to the about page', () => {
    const panel = read('src/components/views/SettingsPanel.vue');
    assert.match(panel, /currentView = 'about'/, 'settings entry row must navigate to the about view');
});

test('AboutPanel reuses the shared flows instead of bespoke ones', () => {
    const panel = read('src/components/views/AboutPanel.vue');
    // Update check rides the shared checker state (same badge data as the
    // settings footer card), not a second fetch path.
    assert.match(panel, /checkForUpdates\(true\)/);
    assert.match(panel, /from "\.\.\/\.\.\/modules\/update-checker\.mjs"/,
        'repo coordinates come from update-checker.mjs (single source of truth)');
    // External links go through the Capacitor Browser handoff first (same as
    // openReleasePage), window.open is only the desktop fallback.
    assert.match(panel, /Capacitor\?\.Plugins\?\.Browser/);
    // Header must use the shared detail-page recipe with a back action.
    assert.match(panel, /<settings-page-header title="关于" @back="goBack">/);
});

test('AboutPanel keeps the attribution complete', () => {
    const panel = read('src/components/views/AboutPanel.vue');
    // CC BY-NC 4.0 requires naming the original author, stating the license,
    // and marking the modifications — the license section covers all three.
    assert.match(panel, /STA1N/, 'original author attribution missing');
    assert.match(panel, /CC BY-NC 4\.0/, 'license identifier missing');
    assert.match(panel, /同源并行/, 'parallel-lineage framing missing');
    assert.match(panel, /注明已修改/, 'modification notice missing');
    // The upstream author's repo is reachable from the 项目 group.
    assert.match(panel, /UPSTREAM_REPO_URL = "https:\/\/github\.com\/STA1N156\/RP-Hub"/,
        'upstream repository URL missing');
    assert.match(panel, /@click="openExternal\(UPSTREAM_REPO_URL\)"/,
        'upstream repository row missing');
});

test('the update announcement lives on the About page, not the settings footer', () => {
    // The 检查更新 row expands into the announcement (auto-expanded when an
    // update lands), replacing both the retired footer card and the plain
    // link row (2026-12-02).
    const panel = read('src/components/views/AboutPanel.vue');
    const settings = read('src/components/views/SettingsPanel.vue');
    assert.match(panel, /@click="toggleUpdateSection"/, 'row toggles the announcement section');
    assert.match(panel, /aria-controls="about-update-panel"/, 'expansion is a settings-collapse like the changelog');
    assert.match(panel, /@click="dismissUpdateCard"/, '今日不再提示 collapses the section for today');
    assert.doesNotMatch(settings, /UpdateChecker/, 'the settings footer card is gone');
});

test('the settings entry advertises a pending update on the right', () => {
    // Maintainer request (2026-12-03): with an update available the 关于 row
    // shows the green 有新版本 badge instead of the plain version value.
    const settings = read('src/components/views/SettingsPanel.vue');
    assert.match(settings, /v-if="updateAvailable && latestVersionName" class="settings-accordion-badge settings-accordion-badge--ok">有新版本</);
    assert.match(settings, /v-else-if="appVersionName" class="settings-accordion-value font-mono">v\{\{ appVersionName \}\}</);
});

test('AboutPanel renders the changelog in-app instead of jumping', () => {
    const panel = read('src/components/views/AboutPanel.vue');
    assert.match(panel, /toggleChangelog/, 'changelog row expands in place');
    assert.match(panel, /fetchReleases/, 'release list comes from the shared checker module');
    assert.match(panel, /v-html="renderReleaseNotesHtml\(release\.body\)"/, 'notes reuse the sanitized renderer');
    assert.match(panel, /releasesState === 'failed'/, 'failure state must offer a retry, not a dead end');
    // Per-release collapse (2026-12-03): five full notes at once made the
    // section absurdly tall — notes open one release at a time.
    assert.match(panel, /toggleRelease\(release\.tag_name\)/, 'each release header toggles its own notes');
    assert.match(panel, /expandedRelease\.value === tag \? null : tag/, 'only one release stays expanded');
});

test('hero shows the real launcher icon without a placeholder block', () => {
    const panel = read('src/components/views/AboutPanel.vue');
    // Runtime relative path on purpose: build-web packs assets/img wholesale
    // and a template asset URL would resolve against the SFC directory.
    assert.match(panel, /APP_ICON_SRC = "assets\/img\/app-icon\.png"/, 'icon must come from the packed assets/img directory');
    assert.match(panel, /<img :src="APP_ICON_SRC"/, 'the launcher icon renders as an img');
    assert.doesNotMatch(panel, /M8 10h8M8 14h5/, 'the placeholder chat-bubble glyph is gone');
    assert.doesNotMatch(panel, /bg-primary-600 shadow-md/, 'no colored tile block behind the icon');
});

test('about rows keep their description line on narrow screens', () => {
    // The settings compaction hides .settings-accordion-description on phones;
    // on the About page that line IS the content (repo URL, email), so the
    // page opts back in the same way the hub rows do (2026-12-02 device check).
    const panel = read('src/components/views/AboutPanel.vue');
    assert.match(panel, /class="management-view about-page"/, 'page must carry the about-page opt-in class');
    const styles = read('assets/css/styles.css');
    assert.match(styles, /\.about-page \.settings-accordion-description\s*\{\s*display: block;\s*\}/,
        'the narrow-screen compaction must not eat the about rows second line');
});

test('contact info displays in-app; email copies instead of a mailto jump', () => {
    const panel = read('src/components/views/AboutPanel.vue');
    assert.match(panel, /c18207139661@outlook\.com/, 'contact email missing');
    assert.doesNotMatch(panel, /mailto:/, 'email must be displayed in-app, not a mailto jump');
    assert.match(panel, /copyContact/, 'email row copies via tap');
    assert.match(panel, /writeClipboardText/, 'clipboard writes go through the native-first helper');
    assert.match(panel, /开发者.*?Litishs/s, 'developer shown inline like the reference');
});

test('a failed update check surfaces inline instead of a fake success toast', () => {
    // Batch C2 (2026-12-05): checkForUpdate returns { hasUpdate: false, error }
    // on fetch failure — that must not read as "already latest" (the manual
    // check even fired a success toast). The About card shows the inline
    // error line and the existing button doubles as the retry.
    const app = read('src/modules/app.mjs');
    const uistate = read('src/composables/useUiState.mjs');
    // (arch slimming C1: the check logic lives in useAppUpdate)
    const appUpdate = read('src/composables/useAppUpdate.mjs');
    assert.match(uistate, /const updateCheckError = ref\(false\);/, 'error flag declared in useUiState');
    assert.match(uistate, /updateCheckError,\n {8}downloadingUpdate,/, 'error flag exported from useUiState');
    assert.match(appUpdate, /updateCheckError\.value = Boolean\(result\.error\);/, 'the composable captures result.error');
    assert.match(appUpdate, /else if \(showResult && !result\.error\)/, 'success toast suppressed on error');
    assert.match(appUpdate, /catch \(error\) \{\s*\n\s*updateCheckError\.value = true;/, 'throw path also flags the error');
    assert.match(app, /checkingUpdate, updateCheckError, updateAvailable,/, 'error flag exposed to the template');
    const panel = read('src/components/views/AboutPanel.vue');
    assert.match(panel, /v-if="updateCheckError"[^>]*>检查失败，请检查网络后重试</, 'inline error line on the update card');
    assert.match(panel, /@click="checkForUpdates\(true\)"/, 'existing re-check button doubles as retry');
});
