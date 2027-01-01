// Shared SFC loader for component mount tests (design system line, 2027-01-01).
// Lifted from tests/component-mount.test.mjs, which documents the approach and
// keeps its own copy: happy-dom supplies the DOM globals, each .vue is
// compiled at test time with vue/compiler-sfc into a plain component object
// bound to THE SAME Vue instance as @vue/test-utils. Deliberately no Vite —
// its module graph would resolve `vue` to a second instance and break
// reactivity across the boundary.
//
// Importing this module registers the happy-dom globals, so import it before
// anything else in the test file imports 'vue'.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

// happy-dom's GlobalRegistrator replaces the global timers with Window-level
// ones that lack `.unref()`, which some Node tooling calls. Preserve the
// Node originals and restore them right after registration.
const nodeTimers = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    queueMicrotask: globalThis.queueMicrotask
};
GlobalRegistrator.register();
Object.assign(globalThis, nodeTimers);

export const vue = await import('vue');
export const { mount } = await import('@vue/test-utils');
const { parse, compileTemplate } = await import('vue/compiler-sfc');

// Compile an options-API SFC (optionally importing helpers from "vue") into a
// component object bound to the single shared Vue instance.
// `repoPath` is relative to the repository root, e.g. 'src/components/ui/RphButton.vue'.
export function loadComponent(repoPath) {
    const filename = fileURLToPath(new URL(`../../${repoPath}`, import.meta.url));
    const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename });
    assert.ok(descriptor.template?.content, `${repoPath} must have a template`);
    assert.ok(descriptor.script || descriptor.scriptSetup, `${repoPath} must have a script`);

    let scriptCode = descriptor.script?.content || descriptor.scriptSetup?.content || '';
    const vueImport = scriptCode.match(/import\s*\{([^}]+)\}\s*from\s*["']vue["'];?/);
    let vueDestructure = '';
    if (vueImport) {
        // "a as b, c" → "a: b, c"
        vueDestructure = 'const { ' + vueImport[1].trim().replace(/\bas\b/g, ':') + ' } = _vue;';
        scriptCode = scriptCode.replace(vueImport[0], '');
    }
    scriptCode = scriptCode.replace(/export\s+default\s+/, 'const component = ');

    const template = compileTemplate({
        id: repoPath,
        filename,
        source: descriptor.template.content
    });
    assert.equal(template.errors.length, 0, `template compile errors: ${template.errors.join('; ')}`);
    // The generated render module imports helpers from "vue" — convert the
    // import statement into a destructuring bound to the shared instance.
    let renderCode = template.code.replace(/export\s+(function|const)\s+render/, 'function render');
    const tplImport = renderCode.match(/import\s*\{([^}]+)\}\s*from\s*["']vue["'];?/);
    let tplDestructure = '';
    if (tplImport) {
        tplDestructure = 'const { ' + tplImport[1].trim().replace(/\bas\b/g, ':') + ' } = _vue;';
        renderCode = renderCode.replace(tplImport[0], '');
    }

    const component = new Function('_vue', `
        ${vueDestructure}
        ${tplDestructure}
        ${scriptCode}
        ${renderCode}
        component.render = render;
        return component;
    `)(vue);
    return component;
}
