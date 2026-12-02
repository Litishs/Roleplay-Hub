// Contract: panel components carry a single element root so index.html's
// fallthrough attributes reach the DOM.
//
// index.html mounts every management view as a component tag carrying
// `data-page-view="<view>"` and `:class="pageEnterFxClass('<view>')"`. Both
// reach the rendered DOM only through Vue attribute fallthrough, which
// requires a single element root: a multi-root (fragment) component silently
// drops them. When that happens the P2 page-transition machinery cannot find
// the mover (`shellEl` queries `[data-page-view="..."]`), every narrow-screen
// push falls into the 800ms arm-timeout path, and lifting `rph-page-pending`
// restarts every `.management-view` mount fadeIn from opacity 0 — the
// "page flashes once when opened" defect (found 2026-12-02 on the memory
// view, which had a second root-level modal).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '@vue/compiler-dom';

const VIEWS_DIR = fileURLToPath(new URL('../src/components/views/', import.meta.url));

// Every component mounted from index.html with fallthrough attrs that the
// transition machinery depends on (data-page-view + pageEnterFxClass), plus
// the hub panels whose v-show relies on fallthrough.
const PANELS = [
    'CharacterPanel.vue', 'GeneratorPanel.vue', 'SquarePanel.vue', 'NovelPanel.vue',
    'SettingsPanel.vue', 'PluginsPanel.vue', 'PresetsPanel.vue', 'UiTemplatePanel.vue',
    'RegexPanel.vue', 'ToolsPanel.vue', 'UsageStatsPanel.vue', 'ApiConfigPage.vue',
    'MemoryPanel.vue', 'AboutPanel.vue', 'WorkshopHubPanel.vue', 'ExtensionsHubPanel.vue'
];

for (const file of PANELS) {
    test(`panel ${file} keeps a single element root (fallthrough safe)`, () => {
        const source = readFileSync(VIEWS_DIR + file, 'utf8');
        const match = source.match(/<template>([\s\S]*)<\/template>/);
        assert.ok(match, `${file}: template block found`);
        const ast = parse(match[1], { comments: true });
        // NodeTypes: ELEMENT = 1 (comments are type 3 and do not block
        // fallthrough; text/interpolation roots would).
        const elementRoots = ast.children.filter((n) => n.type === 1);
        const others = ast.children.filter((n) => n.type !== 1 && n.type !== 3);
        assert.strictEqual(others.length, 0, `${file}: non-element, non-comment root nodes found`);
        assert.strictEqual(
            elementRoots.length, 1,
            `${file}: has ${elementRoots.length} element roots — Vue drops the index.html ` +
            `data-page-view/class fallthrough on fragments, which breaks the page ` +
            `transition machinery (shellEl lookup, pageEnterFxClass binding). Keep ` +
            `modals and drawers INSIDE the root element.`
        );
    });
}

test('the arm timeout parks the enter binding in the done phase', async () => {
    // When the async chunk never mounts within the 800ms arm cap, the slide
    // is abandoned. The pageEnterFx binding must land on page-in-done there:
    // a stale 'hold' would keep the panel at opacity 0 forever, and lifting
    // rph-page-pending with no class swap would restart the bare panel's
    // mount fadeIn from opacity 0 (the flash this contract guards).
    const app = readFileSync(fileURLToPath(new URL('../src/modules/app.mjs', import.meta.url)), 'utf8');
    const timeoutBranch = app.match(/if \(direction === 'push' && !enterEl\) \{[\s\S]*?endPageFx\(\);[\s\S]*?return;\s*\}/);
    assert.ok(timeoutBranch, 'app.mjs: arm timeout branch found');
    assert.match(timeoutBranch[0], /pageEnterFx\.phase = 'done';/, 'timeout branch parks pageEnterFx.phase on done');
});
