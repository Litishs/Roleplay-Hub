<template>
    <div>
                                        <div class="flex items-center justify-between mb-4">
                                            <div>
                                                <div class="text-sm font-bold text-gray-700">启用语音朗读</div>
                                                <div class="text-[10px] text-gray-400 mt-0.5">使用语音引擎朗读角色回复。</div>
                                            </div>
                                            <label class="relative inline-flex items-center cursor-pointer">
                                                <input type="checkbox" v-model="settings.ttsEnabled" class="settings-toggle-input sr-only">
                                                <div class="settings-toggle"></div>
                                            </label>
                                        </div>
    
                                        <div v-if="settings.ttsEnabled" class="space-y-4 animate-fade-in">
                                            <!-- 语音引擎：选择朗读服务 -->
                                            <div>
                                                <label class="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-2 ml-1">语音引擎</label>
                                                <div class="grid grid-cols-2 gap-2">
                                                    <button type="button" @click="selectTtsService('system')"
                                                        :class="['p-3 rounded-xl border-2 text-left transition-all', settings.ttsService === 'system' ? 'border-teal-400 bg-teal-50/60' : 'border-gray-100 hover:border-gray-200']">
                                                        <div class="text-sm font-bold" :class="settings.ttsService === 'system' ? 'text-teal-700' : 'text-gray-700'">系统语音</div>
                                                        <div class="text-[10px] text-gray-400 mt-0.5">Android 系统引擎，无需下载</div>
                                                    </button>
                                                    <button type="button" @click="selectTtsService('cloud')"
                                                        :class="['p-3 rounded-xl border-2 text-left transition-all', settings.ttsService === 'cloud' ? 'border-teal-400 bg-teal-50/60' : 'border-gray-100 hover:border-gray-200']">
                                                        <div class="text-sm font-bold" :class="settings.ttsService === 'cloud' ? 'text-teal-700' : 'text-gray-700'">云端 API</div>
                                                        <div class="text-[10px] text-gray-400 mt-0.5">OpenAI 兼容接口，按量计费</div>
                                                    </button>
                                                </div>
                                            </div>

                                            <!-- 引擎设置：所选引擎的专属选项 -->
                                            <div>
                                                <label class="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-2 ml-1">引擎设置</label>
                                                <div v-if="settings.ttsService === 'system'" class="bg-gray-50/60 p-3 rounded-xl border border-gray-100">
                                                    <div class="flex items-center justify-between">
                                                        <span class="text-xs font-medium text-gray-500">引擎状态</span>
                                                        <span class="text-xs font-bold" :class="ttsStatus.available ? 'text-emerald-600' : 'text-red-500'">{{ ttsStatusLabel }}</span>
                                                    </div>
                                                </div>
                                                <div v-else class="bg-gray-50/60 p-3 rounded-xl border border-gray-100 space-y-3">
                                                    <div class="flex items-center justify-between">
                                                        <span class="text-xs font-medium text-gray-500">引擎状态</span>
                                                        <span class="text-xs font-bold" :class="ttsStatus.available ? 'text-emerald-600' : 'text-red-500'">{{ ttsStatusLabel }}</span>
                                                    </div>
                                                    <div>
                                                        <label class="block text-xs font-medium text-gray-500 mb-1">服务商</label>
                                                        <custom-select v-model="settings.ttsCloudProviderId" :options="ttsCloudProviderSelectOptions"
                                                            @change="onTtsCloudProviderChange"
                                                            button-class="w-full bg-white border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-700"
                                                            menu-class="text-xs"></custom-select>
                                                    </div>
                                                    <div>
                                                        <label class="block text-xs font-medium text-gray-500 mb-1">Base URL</label>
                                                        <input type="text" inputmode="url" v-model.trim="settings.ttsCloudBaseUrl" placeholder="https://api.example.com/v1"
                                                            class="w-full bg-white border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-teal-300">
                                                    </div>
                                                    <div>
                                                        <label class="block text-xs font-medium text-gray-500 mb-1">API Key</label>
                                                        <secret-input v-model="settings.ttsCloudApiKey" placeholder="sk-...（留空表示无密钥端点）"
                                                            input-class="w-full bg-white border border-gray-200 rounded-lg px-2 pr-16 py-1.5 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-teal-300" />
                                                        <div class="text-[10px] text-gray-400 mt-0.5">密钥经系统安全存储加密，不入备份。</div>
                                                    </div>
                                                    <div>
                                                        <label class="block text-xs font-medium text-gray-500 mb-1">模型</label>
                                                        <custom-select v-if="ttsCloudModelOptions.length" v-model="settings.ttsCloudModel"
                                                            :options="ttsCloudModelOptions"
                                                            button-class="w-full bg-white border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-700"
                                                            menu-class="text-xs"></custom-select>
                                                        <input v-else type="text" v-model.trim="settings.ttsCloudModel" placeholder="tts-1"
                                                            class="w-full bg-white border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-teal-300">
                                                    </div>
                                                    <div>
                                                        <div class="relative flex items-center mb-1">
                                                            <label class="text-xs font-medium text-gray-500">音色</label>
                                                            <button type="button"
                                                                @click.stop="settingsHelpTopic = settingsHelpTopic === 'ttsVoiceOverride' ? '' : 'ttsVoiceOverride'"
                                                                class="settings-help-trigger"
                                                                :class="{ 'is-open': settingsHelpTopic === 'ttsVoiceOverride' }"
                                                                :aria-expanded="settingsHelpTopic === 'ttsVoiceOverride'"
                                                                aria-label="查看音色覆盖说明">
                                                                <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                                        d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                                                </svg>
                                                            </button>
                                                            <div v-if="settingsHelpTopic === 'ttsVoiceOverride'" class="settings-help-popover">
                                                                <span class="settings-help-popover-content">角色设置里的「角色音色」填写相同格式的音色 id，可按角色覆盖这里的默认音色。</span>
                                                            </div>
                                                        </div>
                                                        <custom-select v-if="ttsCloudVoiceOptions.length" v-model="settings.ttsCloudVoice"
                                                            :options="ttsCloudVoiceOptions"
                                                            button-class="w-full bg-white border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-700"
                                                            menu-class="text-xs"></custom-select>
                                                        <input v-else type="text" v-model.trim="settings.ttsCloudVoice" placeholder="音色 id，取决于服务商"
                                                            class="w-full bg-white border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-teal-300">
                                                    </div>
                                                    <div>
                                                        <div class="flex justify-between items-center mb-1.5">
                                                            <label class="text-xs font-medium text-gray-500">语速</label>
                                                            <span class="text-xs font-mono text-teal-600 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-100">{{ (Number(settings.ttsCloudSpeed) || 1).toFixed(2) }}</span>
                                                        </div>
                                                        <input type="range" v-model.number="settings.ttsCloudSpeed" min="0.25" max="4" step="0.05"
                                                            class="w-full touch-range cursor-pointer">
                                                    </div>
                                                    <div class="relative">
                                                        <button type="button"
                                                            @click.stop="settingsHelpTopic = settingsHelpTopic === 'ttsCloudEngine' ? '' : 'ttsCloudEngine'"
                                                            class="text-[10px] text-gray-400 hover:text-teal-600 transition-colors flex items-center gap-1 hit-expand [--hit-out:-10px]"
                                                            :aria-expanded="settingsHelpTopic === 'ttsCloudEngine'"
                                                            aria-label="查看云端语音引擎说明">
                                                            <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                                    d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                                            </svg>
                                                            云端合成说明
                                                        </button>
                                                        <div v-if="settingsHelpTopic === 'ttsCloudEngine'" class="settings-help-popover">
                                                            <span class="settings-help-popover-content">通过 OpenAI 兼容的 /audio/speech 接口合成，按句分段请求、顺序播放；合成失败自动回落系统语音。</span>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            </div>
    
                                            <!-- 朗读偏好：所有引擎通用 -->
                                            <div class="space-y-4">
                                                <label class="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-2 ml-1">朗读偏好</label>
                                                <div class="flex items-center justify-between">
                                                    <div>
                                                        <div class="text-sm font-bold text-gray-700">自动朗读</div>
                                                        <div class="text-[10px] text-gray-400 mt-0.5">角色回复生成完成后自动朗读，新发送消息时自动停止。</div>
                                                    </div>
                                                    <label class="relative inline-flex items-center cursor-pointer">
                                                        <input type="checkbox" v-model="settings.ttsAutoPlay" class="settings-toggle-input sr-only">
                                                        <div class="settings-toggle"></div>
                                                    </label>
                                                </div>
                                                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                    <div>
                                                        <div class="flex justify-between items-center mb-1.5">
                                                            <label class="text-xs font-medium text-gray-500">语速</label>
                                                            <span class="text-xs font-mono text-teal-600 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-100">{{ (Number(settings.ttsRate) || 1).toFixed(2) }}</span>
                                                        </div>
                                                        <input type="range" v-model.number="settings.ttsRate" min="0.5" max="2" step="0.05"
                                                            class="w-full touch-range cursor-pointer">
                                                    </div>
                                                    <div>
                                                        <div class="flex justify-between items-center mb-1.5">
                                                            <label class="text-xs font-medium text-gray-500">音调</label>
                                                            <span class="text-xs font-mono text-teal-600 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-100">{{ (Number(settings.ttsPitch) || 1).toFixed(2) }}</span>
                                                        </div>
                                                        <input type="range" v-model.number="settings.ttsPitch" min="0.5" max="2" step="0.05"
                                                            :disabled="settings.ttsService === 'cloud'"
                                                            :class="['w-full touch-range cursor-pointer', settings.ttsService === 'cloud' ? 'opacity-40' : '']">
                                                        <div v-if="settings.ttsService === 'cloud'" class="text-[10px] text-gray-400 mt-0.5">云端引擎不支持音调调节。</div>
                                                    </div>
                                                </div>
                                                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                    <div>
                                                        <label class="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-2 ml-1">朗读内容</label>
                                                        <custom-select v-model="ttsReadMode" :options="ttsReadModeOptions"
                                                            button-class="w-full bg-gray-50/60 border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-700"
                                                            menu-class="text-sm"></custom-select>
                                                    </div>
                                                    <div>
                                                        <label class="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-2 ml-1">最长朗读字数</label>
                                                        <div class="flex items-center gap-2">
                                                            <input type="number" inputmode="numeric" v-model.number="settings.ttsMaxChars" min="100" max="5000" step="100"
                                                                class="w-full bg-gray-50/60 border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-teal-300 focus:bg-white transition-all">
                                                            <span class="text-[10px] text-gray-400">字</span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <label class="flex items-center p-3 rounded-xl border-2 border-transparent hover:border-gray-100 hover:bg-gray-50 transition-all cursor-pointer group">
                                                    <input type="checkbox" v-model="settings.ttsSkipActions" class="rounded accent-teal-500 mr-2.5">
                                                    <span class="text-sm font-medium text-gray-600 group-hover:text-gray-900 transition-colors">跳过动作叙述（*…* 行）</span>
                                                </label>
                                                <div class="flex items-center justify-between p-3 rounded-xl bg-gray-50/60 border border-gray-100">
                                                    <span class="text-xs text-gray-500">朗读效果受所选引擎与语速音调影响。</span>
                                                    <button type="button" @click="testTtsVoice"
                                                        class="px-3 py-1.5 text-xs font-bold text-white bg-teal-500 hover:bg-teal-600 rounded-lg shadow-sm transition-all active:scale-95 hit-expand [--hit-out:-4px]">
                                                        测试朗读
                                                    </button>
                                                </div>
                                            </div>
                                    </div>
</template>

<script>
import { computed, inject } from "vue";
import SecretInput from "../common/SecretInput.vue";
import { RPHubCustomSelect as CustomSelect } from "../../modules/ui-select.mjs";
export default {
    components: { SecretInput, CustomSelect },
    setup() {
        const ctx = inject("appContext");
        // 原生 <select> 在 Android 上唤起系统选择弹窗，与全应用风格脱节
        // （2026-12-06 真机反馈）——统一走 CustomSelect。ctx 里的选项是
        // ref/computed，这里换算成 CustomSelect 需要的 {value,label} 形状。
        const unwrap = (source) => (Array.isArray(source) ? source : (source?.value || []));
        const ttsCloudProviderSelectOptions = computed(() =>
            unwrap(ctx?.ttsCloudProviderOptions).map(provider => ({ value: provider.id, label: provider.name })));
        const ttsReadModeOptions = [
            { value: 'full', label: '全文朗读' },
            { value: 'dialogue', label: '只读台词（引号内容）' }
        ];
        return { ...(ctx || {}), ttsCloudProviderSelectOptions, ttsReadModeOptions };
    }
};
</script>
