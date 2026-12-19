// useActiveTools — active-tool definition state (architecture slimming B1b)
//
// Owns the definition side of the active-tool domain that used to live in
// app.mjs setup(): the stored tool list, the settings-panel visibility flag
// and the editor draft, plus the operations that read nothing but that list.
// normalizeActiveTools and getEnabledActiveTools are byte-identical to their
// app.mjs originals; the scan helpers are one-line bindings of the pure
// functions in active-tools-scan.mjs onto the stored list.
//
// Pattern contract (AGENTS.md §2.3, locked by tests/use-active-tools.test.mjs):
// - No deps bag: the composable takes nothing and imports the pure
//   active-tools modules directly.
// - app.mjs calls it exactly once per setup(), at the original declaration
//   site, and destructures the returned properties under their previous
//   names, so every identifier keeps its name and the provide("appContext")
//   ctx contract is unchanged.
// - The run-time side of the domain (continuation flags, result contexts,
//   the queue abort controller) stays in useChatState: it is created earlier
//   and read all along the generation path.
// - The tool editor flows (editActiveTool / saveActiveTool) orchestrate
//   toasts and the editor modal, so they stay in app.mjs.

import { ref, reactive } from 'vue';
import {
    getDefaultActiveToolDefinitions,
    normalizeActiveTool
} from '../modules/active-tools-definitions.mjs';
import {
    buildActiveToolCallFromUi as buildToolCallFromUi,
    findActiveToolCallsInAssistantMessage as findToolCallsInAssistantMessage,
    findActiveToolCallsInText as findToolCallsInText,
    findPendingActiveToolCallInText as findPendingToolCallInText
} from '../modules/active-tools-scan.mjs';

export function useActiveTools() {
    const activeTools = ref(getDefaultActiveToolDefinitions());

    const normalizeActiveTools = (items = activeTools.value) => {
        const normalized = [];
        (Array.isArray(items) ? items : [])
            .map(normalizeActiveTool)
            .filter(tool => tool && tool.callName)
            .forEach(tool => {
                const duplicateIndex = normalized.findIndex(item => item.id === tool.id || item.callName === tool.callName);
                if (duplicateIndex >= 0) {
                    normalized[duplicateIndex] = {
                        ...normalized[duplicateIndex],
                        enabled: normalized[duplicateIndex].enabled || tool.enabled
                    };
                    return;
                }
                normalized.push(tool);
            });
        getDefaultActiveToolDefinitions().forEach(defaultTool => {
            const hasDefaultTool = normalized.some(tool => tool.id === defaultTool.id || tool.callName === defaultTool.callName);
            if (!hasDefaultTool) normalized.push(defaultTool);
        });
        if (JSON.stringify(activeTools.value) !== JSON.stringify(normalized)) {
            activeTools.value = normalized;
        }
        return normalized;
    };

    const getEnabledActiveTools = () => normalizeActiveTools()
        .filter(tool => tool.enabled !== false && tool.callName);

    // Bound to the stored list. The scan helpers in active-tools-scan.mjs are
    // pure over the tools they are given; these keep the names app.mjs, the
    // pipeline and the sender already call.
    const findActiveToolCallsInText = (text) => findToolCallsInText(text, getEnabledActiveTools());
    const findActiveToolCallsInAssistantMessage = (message) => findToolCallsInAssistantMessage(message, getEnabledActiveTools());
    const findPendingActiveToolCallInText = (text) => findPendingToolCallInText(text, getEnabledActiveTools());
    const buildActiveToolCallFromUi = (toolUi) => buildToolCallFromUi(toolUi, getEnabledActiveTools());

    const showActiveToolSettings = ref(false);
    const editingActiveTool = reactive({ id: undefined, data: {} });

    return {
        activeTools,
        showActiveToolSettings,
        editingActiveTool,
        normalizeActiveTools,
        getEnabledActiveTools,
        findActiveToolCallsInText,
        findActiveToolCallsInAssistantMessage,
        findPendingActiveToolCallInText,
        buildActiveToolCallFromUi
    };
}
