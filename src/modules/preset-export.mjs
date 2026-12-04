// Preset export/import interop (2026-12-04): pure payload builders shared by the
// preset export modal (PresetsPanel → PresetExportModal) and the group-import
// path in app.mjs. No DOM access here so contract tests can import it directly.
//
// Selection model: an iterable of indices into the flat presets array
// (presets.value). Group rows in the modal derive their tri-state from the
// same indices.
//
// SillyTavern (酒馆) interop targets the chat-completion preset schema
// (prompts + prompt_order). Verified against SillyTavern's shipped default
// preset and its importer: scalar model params absent from an imported file
// are left untouched ("if (preset[key] !== undefined)"), so we only ship the
// prompt structure — never guessed model parameters.

export const PRESET_GROUP_EXPORT_TYPE = 'rp-hub-preset-groups';

// Standard ST marker prompts (identifier + display name) surrounding the
// exported content prompts, mirroring ST's own default preset.
const ST_MARKER_PROMPTS_BEFORE = [
    { identifier: 'worldInfoBefore', name: 'World Info (before)' },
    { identifier: 'charDescription', name: 'Char Description' },
    { identifier: 'charPersonality', name: 'Char Personality' },
    { identifier: 'scenario', name: 'Scenario' },
    { identifier: 'personaDescription', name: 'Persona Description' },
];
const ST_MARKER_PROMPTS_AFTER = [
    { identifier: 'worldInfoAfter', name: 'World Info (after)' },
    { identifier: 'dialogueExamples', name: 'Chat Examples' },
    { identifier: 'chatHistory', name: 'Chat History' },
];

const normalizeStRole = (role) => (['system', 'user', 'assistant'].includes(role) ? role : 'system');

// Sort picked presets group-major (groups array order, original array order
// inside a group) so merged exports read in the same order the app injects them.
const orderPresetsByGroup = (groups, presets, selectedIndices) => {
    const selected = new Set(selectedIndices || []);
    const picked = [];
    (presets || []).forEach((preset, index) => {
        if (selected.has(index)) picked.push(preset);
    });
    const groupOrder = new Map((groups || []).map((g, i) => [g.id, i]));
    return picked
        .map((preset, i) => ({ preset, i }))
        .sort((a, b) => {
            const ga = groupOrder.get(a.preset.group || 'default') ?? groupOrder.size;
            const gb = groupOrder.get(b.preset.group || 'default') ?? groupOrder.size;
            return ga - gb || a.i - b.i;
        })
        .map(({ preset }) => preset);
};

// --- RP-Hub group JSON (the app's own full-fidelity format) ---

export const buildPresetGroupExportPayload = (groups, presets, selectedIndices) => {
    const selected = new Set(selectedIndices || []);
    // Keep the flat presets order for round-trip fidelity: the import path
    // appends in file order, which preserves each group's internal order.
    const exportedPresets = (presets || [])
        .map((preset, index) => (selected.has(index) ? { ...preset } : null))
        .filter(Boolean);
    const usedGroupIds = new Set(exportedPresets.map(p => p.group || 'default'));
    const exportedGroups = (groups || [])
        .filter(group => usedGroupIds.has(group.id))
        .map(group => ({ ...group }));
    return { type: PRESET_GROUP_EXPORT_TYPE, groups: exportedGroups, presets: exportedPresets };
};

// Name of the single group the whole selection belongs to, or '' when the
// selection spans several groups / none.
export const getSingleSelectedGroupName = (groups, presets, selectedIndices) => {
    const groupIds = new Set(
        [...(selectedIndices || [])]
            .map(index => (presets || [])[index])
            .filter(Boolean)
            .map(preset => preset.group || 'default')
    );
    if (groupIds.size !== 1) return '';
    const groupId = [...groupIds][0];
    return (groups || []).find(group => group.id === groupId)?.name || '';
};

// --- SillyTavern (酒馆) chat-completion preset JSON ---

export const buildSillyTavernPresetPayload = (groups, presets, selectedIndices) => {
    const ordered = orderPresetsByGroup(groups, presets, selectedIndices);
    const stPrompts = [];
    const orderEntries = [];
    const pushMarker = ({ identifier, name }) => {
        stPrompts.push({ identifier, name, system_prompt: true, marker: true });
        orderEntries.push({ identifier, enabled: true });
    };
    ST_MARKER_PROMPTS_BEFORE.forEach(pushMarker);
    ordered.forEach((preset, n) => {
        // ST's own import convention for prompts without stable ids.
        const identifier = `import-${n}`;
        stPrompts.push({
            identifier,
            name: String(preset.name || `Preset ${n + 1}`),
            role: normalizeStRole(preset.role),
            content: String(preset.content || ''),
            system_prompt: true,
            marker: false,
        });
        orderEntries.push({ identifier, enabled: preset.enabled !== false });
    });
    ST_MARKER_PROMPTS_AFTER.forEach(pushMarker);
    return {
        prompts: stPrompts,
        prompt_order: [
            { character_id: 100000, order: orderEntries.slice() },
            { character_id: 100001, order: orderEntries.slice() },
        ],
    };
};

// --- Markdown (human-readable, non-reimportable) ---

const ROLE_LABELS = { system: '系统', user: 'User', assistant: 'AI' };

const longestBacktickRun = (text) => (String(text).match(/`+/g) || [])
    .reduce((max, run) => Math.max(max, run.length), 0);

export const buildPresetMarkdown = (groups, presets, selectedIndices) => {
    const ordered = orderPresetsByGroup(groups, presets, selectedIndices);
    const byGroup = new Map();
    ordered.forEach(preset => {
        const groupId = preset.group || 'default';
        if (!byGroup.has(groupId)) byGroup.set(groupId, []);
        byGroup.get(groupId).push(preset);
    });
    const groupName = (groupId) =>
        (groups || []).find(group => group.id === groupId)?.name || groupId;
    const lines = [
        '# RP-Hub 预设导出',
        '',
        `> 导出时间：${new Date().toLocaleString()}`,
        '',
    ];
    byGroup.forEach((groupPresets, groupId) => {
        lines.push(`## ${groupName(groupId)}`, '');
        groupPresets.forEach(preset => {
            const fence = '`'.repeat(Math.max(3, longestBacktickRun(preset.content) + 1));
            lines.push(`### ${preset.name || '未命名预设'}`, '');
            lines.push(
                `角色：${ROLE_LABELS[normalizeStRole(preset.role)]} ｜ 启用：${preset.enabled !== false ? '是' : '否'}`,
                '',
                fence,
                String(preset.content || ''),
                fence,
                ''
            );
        });
    });
    return lines.join('\n');
};

// --- SillyTavern preset import (ST file → single group structure) ---

export const isSillyTavernPresetFile = (data) => !!data && typeof data === 'object'
    && !Array.isArray(data.presets) && !Array.isArray(data.groups)
    && Array.isArray(data.prompts) && data.prompts.length > 0;

export const convertSillyTavernPresetToGroups = (data, groupName = '酒馆预设') => {
    const promptsById = new Map();
    (data.prompts || []).forEach(prompt => {
        if (prompt?.identifier) promptsById.set(prompt.identifier, prompt);
    });
    // prompt_order holds both the sequence and the enabled flags; ST ships a
    // global (100000) and a default-character (100001) list — prefer the latter.
    let orderedEntries = null;
    if (Array.isArray(data.prompt_order)) {
        const picked = data.prompt_order.find(entry => entry?.character_id === 100001)
            || data.prompt_order.find(entry => entry?.character_id === 100000)
            || data.prompt_order[0];
        if (picked && Array.isArray(picked.order)) orderedEntries = picked.order;
    }
    let items;
    if (orderedEntries) {
        const seen = new Set();
        items = orderedEntries
            .map(entry => {
                seen.add(entry?.identifier);
                const prompt = promptsById.get(entry?.identifier);
                return prompt ? { ...prompt, enabled: entry.enabled !== false } : null;
            })
            .filter(Boolean);
        // Prompts missing from the order list are appended so no content is lost.
        (data.prompts || []).forEach(prompt => {
            if (prompt?.identifier && !seen.has(prompt.identifier) && !prompt.marker) items.push(prompt);
        });
    } else {
        items = (data.prompts || []).filter(prompt => prompt && !prompt.marker);
    }
    // Markers are ST insertion points (chat history / world info...), not prompts.
    const groupPresets = items
        .filter(prompt => !prompt.marker)
        .map(prompt => ({
            name: String(prompt.name || prompt.identifier || '导入预设'),
            content: String(prompt.content ?? ''),
            role: normalizeStRole(prompt.role),
            enabled: prompt.enabled !== false,
        }))
        .filter(preset => preset.content.trim());
    const groupId = `group_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return {
        type: PRESET_GROUP_EXPORT_TYPE,
        groups: [{ id: groupId, name: groupName, builtin: false, enabled: false }],
        presets: groupPresets.map(preset => ({ ...preset, group: groupId })),
    };
};

// --- Shared filename helpers ---

export const sanitizeFileBaseName = (name) => String(name || '')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 60);
