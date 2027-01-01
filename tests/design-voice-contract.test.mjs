// Design-voice contract (design system line, 2027-01-01). The maintainer's
// UI rulings are pinned here as ratchets: each rule counts a shape the design
// voice forbids. A file outside its baseline table must be clean, and a listed
// file may only go down — when you clear a file, lower or drop its entry
// instead of leaving a stale ceiling. New exceptions are not granted.
//
//   R1 every <svg> carries viewBox (24-grid paths clip without it)
//   R2 an icon-only button has an accessible name (aria-label / title), be it
//      a bare <button> or an icon-only RphButton
//   R3 the segmented switch is not hand-assembled (SegmentedControl owns it)
//   R4 no visible border inside a settings-group / settings-group-card block
//   R5 no native alert / confirm / prompt — toast + confirmAction only
//   R6 modals are not hand-built (ModalShell owns the chrome)
//
// The rulings behind each rule are recorded in the local design-system notes.
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseSfc } from '@vue/compiler-sfc';
import { parse as parseTpl, NodeTypes } from '@vue/compiler-dom';

const SRC_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const { ELEMENT, ATTRIBUTE, DIRECTIVE, TEXT, INTERPOLATION } = NodeTypes;

// Baselines: src-relative file → allowed site count. Only ever lower or drop
// entries; adding a file means asking the maintainer for an exception.
const BASELINE = {
    viewBox: {
        'components/common/ToastNotification.vue': 1,
        'components/settings/DataManager.vue': 3,
        'components/views/CharacterPanel.vue': 2,
        'components/views/MemoryPanel.vue': 2,
        'components/views/PresetsPanel.vue': 3,
        'components/views/RegexPanel.vue': 1,
        'components/views/ToolsPanel.vue': 1,
        'components/views/UiTemplatePanel.vue': 2,
        'components/views/UsageStatsPanel.vue': 1,
        'components/views/WorldInfoPanel.vue': 1
    },
    unnamedIconButtons: {
        'components/chat/MessageInput.vue': 1,
        'components/common/ModalDialog.vue': 3,
        'components/views/CharacterPanel.vue': 2,
        'components/views/MemoryPanel.vue': 1,
        'components/views/PresetExportModal.vue': 1,
        'components/views/PresetsPanel.vue': 1,
        'components/views/WorldInfoPanel.vue': 2,
        'components/worldinfo/ActiveToolEditorModal.vue': 1,
        'components/worldinfo/CharacterEditorModal.vue': 1,
        'components/worldinfo/ExportSelectModal.vue': 1
    },
    handBuiltSegmented: {},
    borderedInsideGroup: {
        'components/views/PresetsPanel.vue': 1,
        'components/views/SettingsPanel.vue': 3
    },
    nativeDialogs: {},
    // Thirteen hand-built backdrops remain; each one that moves onto
    // ModalShell drops its entry.
    handBuiltModal: {
        'components/views/CharacterPanel.vue': 1,
        'components/views/MemoryPanel.vue': 1,
        'components/views/PresetExportModal.vue': 1,
        'components/views/PresetsPanel.vue': 1,
        'components/views/WorldInfoPanel.vue': 1,
        'components/worldinfo/ActiveToolEditorModal.vue': 1,
        'components/worldinfo/AutoImageGenModal.vue': 1,
        'components/worldinfo/CharacterEditorModal.vue': 1,
        'components/worldinfo/CharacterExportModal.vue': 1,
        'components/worldinfo/ChatImportConfirmModal.vue': 1,
        'components/worldinfo/ExportSelectModal.vue': 1,
        'components/worldinfo/ImportPreviewModal.vue': 1,
        'components/worldinfo/NoMemoryNeededModal.vue': 1
    }
};

// The one file allowed to assemble the segmented switch itself.
const SEGMENTED_CONTROL = 'components/ui/SegmentedControl.vue';

const collectFiles = async (dir, exts, out = []) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const child = join(dir, entry.name);
        if (entry.isDirectory()) await collectFiles(child, exts, out);
        else if (exts.some(ext => entry.name.endsWith(ext))) out.push(child);
    }
    return out.sort();
};

const rel = file => relative(SRC_ROOT, file).replace(/\\/g, '/');

const childrenOf = node => node.children || (node.branches || []).flatMap(branch => branch.children || []);

// Depth-first descendants; `stop` elements are yielded but not entered (a
// nested container owns its own chrome).
function* descendants(node, stop = () => false) {
    for (const child of childrenOf(node)) {
        if (child.type === ELEMENT) {
            if (stop(child)) continue;
            yield child;
        }
        yield* descendants(child, stop);
    }
}

const prop = (node, name) => node.props.find(p => p.type === ATTRIBUTE && p.name === name);
const classesOf = node => `${prop(node, 'class')?.value?.content || ''} ${node.props.find(p => p.type === DIRECTIVE && p.name === 'class')?.exp?.content || ''}`;
const isNamed = node => ['aria-label', 'title'].some(name => prop(node, name) || node.props.some(p => p.type === DIRECTIVE && p.name === 'bind' && p.arg?.content === name));

function textOf(node) {
    let text = '';
    const visit = current => {
        for (const child of childrenOf(current)) {
            if (child.type === TEXT) text += child.content;
            else if (child.type === INTERPOLATION) text += child.content?.content || '';
            else if (child.type !== ELEMENT || child.tag !== 'svg') visit(child);
        }
    };
    visit(node);
    return text.trim();
}

// border / border-t / border-gray-200 count; border-transparent, border-0,
// border-t-0 and border-none do not.
const VISIBLE_BORDER = /(?<![\w-])(?:border(?:-(?!(?:transparent|none)\b|0\b|[trblxy]-0\b)[\w-]*)?|divide-[xy])(?![\w-])/;
const NATIVE_DIALOG = /(^|[^.\w$])(alert|confirm|prompt)\s*\(/g;
// Blank out comments while keeping every line, so "the prompt (" in prose
// is not a call and line numbers stay true.
const blankComments = source => source
    .replace(/\/\*[\s\S]*?\*\//g, block => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const isGroup = node => /settings-group(-card)?(?![\w-])/.test(classesOf(node));
// A nested white rounded card owns its own chrome, like a nested group.
const isCard = node => {
    const classes = classesOf(node);
    return /\bbg-white\b/.test(classes) && /\brounded-/.test(classes) && (VISIBLE_BORDER.test(classes) || /\bshadow(-sm|-md|-lg)?\b/.test(classes));
};
const isField = node => ['input', 'textarea', 'select'].includes(node.tag) || /\binput\b/.test(classesOf(node));
// A hand-drawn control (custom checkbox, radio…) owns its ring like an input
// owns its border — it is not a divider inside the block.
const isControl = node => isField(node) || node.props.some(p => p.type === ATTRIBUTE && p.name === 'role');
// A hand-built modal backdrop: a fixed full-screen overlay that centers a
// panel. New modals go through ModalShell; ModalDialog and ConfirmDialog are
// the sanctioned resident hosts.
const isModalBackdrop = node => {
    const classes = classesOf(node);
    return /\bfixed\b/.test(classes) && /\binset-0\b/.test(classes) && /\bjustify-center\b/.test(classes) && /\bbg-(black|gray-900)\//.test(classes);
};
const SHELL_OWNERS = new Set(['components/ui/ModalShell.vue', 'components/common/ModalDialog.vue', 'components/common/ConfirmDialog.vue']);

const sites = { viewBox: {}, unnamedIconButtons: {}, handBuiltSegmented: {}, borderedInsideGroup: {}, nativeDialogs: {}, handBuiltModal: {} };
const parseErrors = [];
const record = (rule, file, line) => {
    (sites[rule][file] ||= []).push(line);
};

for (const file of await collectFiles(SRC_ROOT, ['.vue'])) {
    const source = await readFile(file, 'utf8');
    const { descriptor, errors } = parseSfc(source);
    if (errors.length) parseErrors.push(`${rel(file)}: ${errors[0].message}`);
    const template = descriptor.template;
    for (const block of [descriptor.script, descriptor.scriptSetup]) {
        if (!block) continue;
        const base = block.loc.start.line - 1;
        for (const match of blankComments(block.content).matchAll(NATIVE_DIALOG)) {
            record('nativeDialogs', rel(file), base + block.content.slice(0, match.index).split('\n').length);
        }
    }
    if (!template) continue;
    const offset = template.loc.start.line - 1;
    for (const node of descendants(parseTpl(template.content))) {
        const line = offset + node.loc.start.line;
        if (node.tag === 'svg' && !prop(node, 'viewBox') && !node.props.some(p => p.type === DIRECTIVE && p.name === 'bind' && /^view-?box$/i.test(p.arg?.content || ''))) {
            record('viewBox', rel(file), line);
        }
        if (/\bsegmented-switch__indicator\b/.test(classesOf(node)) && rel(file) !== SEGMENTED_CONTROL) {
            record('handBuiltSegmented', rel(file), line);
        }
        // A bare <button> with only an svg inside, or an icon-only RphButton.
        const iconOnlyButton = node.tag === 'button'
            ? !textOf(node) && [...descendants(node)].some(child => child.tag === 'svg')
            : /^rph-button$/i.test(node.tag) && node.props.some(p => p.type === ATTRIBUTE && p.name === 'icon-only' && p.value?.content !== 'false');
        if (iconOnlyButton && !isNamed(node)) {
            record('unnamedIconButtons', rel(file), line);
        }
        if (isModalBackdrop(node) && !SHELL_OWNERS.has(rel(file))) record('handBuiltModal', rel(file), line);
        if (isGroup(node)) {
            for (const child of descendants(node, inner => isGroup(inner) || isCard(inner))) {
                if (!isControl(child) && VISIBLE_BORDER.test(classesOf(child))) record('borderedInsideGroup', rel(file), offset + child.loc.start.line);
            }
        }
    }
}

// R5 also covers plain modules: a native dialog there is just as off-voice.
for (const file of await collectFiles(SRC_ROOT, ['.mjs', '.js'])) {
    const source = await readFile(file, 'utf8');
    for (const match of blankComments(source).matchAll(NATIVE_DIALOG)) {
        record('nativeDialogs', rel(file), source.slice(0, match.index).split('\n').length);
    }
}

const assertRatchet = (rule, label) => {
    const baseline = BASELINE[rule];
    const problems = [];
    for (const [file, lines] of Object.entries(sites[rule])) {
        const allowed = baseline[file] || 0;
        const where = `src/${file}:${lines.join(',')}`;
        if (lines.length > allowed) problems.push(`${where} has ${lines.length}, allowed ${allowed}`);
        else if (lines.length < allowed) problems.push(`${where} is down to ${lines.length}; lower its baseline from ${allowed}`);
    }
    for (const [file, allowed] of Object.entries(baseline)) {
        if (!sites[rule][file]) problems.push(`src/${file} is clean; drop its baseline of ${allowed}`);
    }
    assert.deepEqual(problems, [], `${label} — ratchet, the number only goes down:\n${problems.join('\n')}`);
};

test('every SFC template parses', () => {
    assert.deepEqual(parseErrors, [], `design-voice scan could not parse:\n${parseErrors.join('\n')}`);
});

test('R1 every svg carries a viewBox', () => {
    assertRatchet('viewBox', 'R1 svg viewBox');
});

test('R2 icon-only buttons have an accessible name', () => {
    assertRatchet('unnamedIconButtons', 'R2 unnamed icon button');
});

test('R3 the segmented switch is not hand-assembled', () => {
    assertRatchet('handBuiltSegmented', 'R3 hand-built segmented switch');
});

test('R4 no visible border inside a settings group', () => {
    assertRatchet('borderedInsideGroup', 'R4 bordered inside a settings group');
});

test('R5 no native alert / confirm / prompt', () => {
    assertRatchet('nativeDialogs', 'R5 native dialog call');
});

test('R6 modals are not hand-built', () => {
    assertRatchet('handBuiltModal', 'R6 hand-built modal backdrop');
});
