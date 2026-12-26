<template>
    <!-- Provider detail: connection status, the key editor and the model
         list. Rendered inside ApiProviderPane's right column (a drill-in view
         on phones, the sticky pane from md up). Reads the pane composable
         through the narrowed "providerPane" context; never appContext. -->
    <div v-if="pane.detail" class="mp-detail" data-provider-detail>
        <!-- Pane header (md+ only: phones get the drill-in title bar instead) -->
        <div v-if="pane.isWide" class="mp-dhead">
            <span class="mp-ava mp-ava--lg">
                <img v-if="pane.detail.icon" :src="pane.detail.icon" alt="" class="mp-ava-img"
                    @error="$event.target.style.visibility = 'hidden'">
                <template v-else>{{ initial }}</template>
            </span>
            <div class="mp-meta">
                <div class="mp-dtitle">
                    {{ pane.detail.name }}
                    <small class="mp-badge">{{ pane.detail.builtin ? '内置' : '自定义' }}</small>
                </div>
                <div class="mp-dsub">{{ pane.detail.provider.apiUrl || '' }}</div>
            </div>
        </div>

        <!-- Connection -->
        <section class="apiw-card mp-sec">
            <div class="mp-stline">
                <span :class="['mp-dot', 'mp-dot--lg', pane.status.dot, { 'animate-pulse': pane.status.dot === 'check' }]" aria-hidden="true"></span>
                <b class="mp-sttext">{{ pane.status.text }}</b>
                <button type="button" class="mp-link" @pointerdown="pane.syncApiKeyInput" @click="pane.recheck()">
                    {{ pane.status.checked ? '重新检测' : '检测' }}
                </button>
            </div>
            <div v-if="pane.detailBalance" class="mp-stsub">{{ pane.detailBalance }}</div>
            <div v-if="pane.status.dot === 'err'" class="mp-stwarn">
                <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M12 9v4m0 4h.01M10.29 3.86l-8.02 13.9A1.99 1.99 0 004 21h16a1.99 1.99 0 001.71-3.14l-8.02-13.9a1.99 1.99 0 00-3.42 0z"></path>
                </svg>
                <span>模型列表仍保留在本地，但请求会失败。检查 Key 或余额后重新检测。</span>
            </div>
            <div v-else-if="!pane.detail.hasKey" class="mp-stwarn">
                <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M12 9v4m0 4h.01M10.29 3.86l-8.02 13.9A1.99 1.99 0 004 21h16a1.99 1.99 0 001.71-3.14l-8.02-13.9a1.99 1.99 0 00-3.42 0z"></path>
                </svg>
                <span>尚未填写 Key，填写后才能获取模型列表。</span>
            </div>
        </section>

        <!-- Key (and the URL for custom providers) -->
        <section class="apiw-card mp-sec">
            <label class="mp-flabel" for="mp-api-key">API Key</label>
            <div class="relative">
                <input id="mp-api-key" ref="apiKeyInput" v-model="pane.settings.apiKey"
                    :type="pane.apiKeyVisible ? 'text' : 'password'"
                    @input="pane.syncApiKeyInput" @change="pane.syncApiKeyInput"
                    @compositionend="pane.syncApiKeyInput" @blur="pane.syncApiKeyInput"
                    autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"
                    class="w-full h-12 bg-gray-50/60 border-2 border-gray-100 rounded-xl pl-4 pr-40 py-0 text-gray-800 font-medium focus:bg-white focus:border-primary-500 focus:ring-4 focus:ring-primary-100 focus:outline-none transition-all placeholder-gray-400 font-mono text-sm"
                    placeholder="sk-...">
                <div class="absolute right-1.5 top-0 bottom-0 flex items-center gap-1">
                    <button type="button" @click="pane.pasteApiKeyFromClipboard" aria-label="从剪贴板粘贴 API Key"
                        title="从剪贴板粘贴 API Key"
                        class="w-9 h-9 rounded-lg bg-gray-50 hover:bg-gray-100 text-gray-500 border border-gray-200 flex items-center justify-center transition-all active:scale-95 flex-shrink-0 hit-expand [--hit-out:-4px]">
                        <svg class="w-4 h-4" style="display:block" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"></path>
                        </svg>
                    </button>
                    <button type="button" @click="pane.toggleApiKeyVisibility"
                        :title="pane.apiKeyVisible ? '隐藏 API Key' : '显示 API Key'"
                        :aria-label="pane.apiKeyVisible ? '隐藏 API Key' : '显示 API Key'"
                        class="w-9 h-9 rounded-lg bg-gray-50 hover:bg-gray-100 text-gray-500 border border-gray-200 flex items-center justify-center transition-all active:scale-95 flex-shrink-0 hit-expand [--hit-out:-4px]">
                        <svg v-if="!pane.apiKeyVisible" class="w-4 h-4" style="display:block" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"></path>
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"></path>
                        </svg>
                        <svg v-else class="w-4 h-4" style="display:block" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"></path>
                        </svg>
                    </button>
                </div>
            </div>
            <template v-if="!pane.detail.builtin">
                <label class="mp-flabel mp-flabel--gap" for="mp-api-url">API 地址</label>
                <input id="mp-api-url" v-model="pane.settings.apiUrl" type="text" inputmode="url"
                    class="w-full h-12 bg-gray-50/60 border-2 border-gray-100 rounded-xl px-4 py-0 text-gray-800 font-medium focus:bg-white focus:border-primary-500 focus:ring-4 focus:ring-primary-100 focus:outline-none transition-all placeholder-gray-400 font-mono text-sm"
                    placeholder="https://your-api.example/v1">
            </template>
            <button v-if="pane.detail.id === 'sta1n'" type="button"
                @click="openExternal('https://cdn.sta1n.cn/keys')"
                class="mt-2 ml-auto text-primary-600 hover:text-primary-700 hover:underline cursor-pointer transition-colors text-xs normal-case font-medium flex items-center hit-expand [--hit-out:-14px]">
                <svg class="w-3 h-3 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"></path>
                </svg>
                获取API
            </button>
            <p class="mp-help">仅保存在本机，不随对话发送。供应商之间 Key 分开记忆。</p>
        </section>

        <!-- Models -->
        <section class="apiw-card mp-sec">
            <div class="mp-ch">
                <span class="mp-ch-t">模型 <small>已启用 {{ pane.detail.enabledCount }} / {{ pane.detail.modelCount }}</small></span>
                <button type="button" class="mp-btn mp-btn--mini border border-gray-200 bg-white text-gray-700" @click="pane.openAddModel()">
                    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14M5 12h14"></path>
                    </svg>
                    添加模型
                </button>
            </div>
            <div v-if="pane.modelRows.length" class="mp-mlist">
                <div v-for="row in pane.modelRows" :key="row.id" :class="['mp-mrow', { 'is-off': !row.on }]">
                    <div class="mp-mmeta">
                        <div :class="['mp-mname', { 'is-mono': !row.alias }]" :title="row.id">{{ row.label }}</div>
                        <div v-if="row.alias || row.vision || row.uses.length" class="mp-tags">
                            <span v-if="row.alias" class="mp-tag is-id">{{ row.id }}</span>
                            <span v-if="row.vision" class="mp-tag">视觉</span>
                            <span v-for="use in row.uses" :key="use" class="mp-tag is-use">{{ use }}</span>
                        </div>
                    </div>
                    <button type="button" class="mp-ibtn" title="编辑模型" :aria-label="`编辑 ${row.label}`" @click="pane.openEdit(row.id)">
                        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"></path>
                        </svg>
                    </button>
                    <!-- The switch decides whether the entry shows up in the pickers -->
                    <label class="mp-sw" :title="row.on ? '在选择列表里停用' : '在选择列表里启用'">
                        <input type="checkbox" :checked="row.on" class="settings-toggle-input sr-only"
                            :aria-label="`${row.on ? '在选择列表里停用 ' : '在选择列表里启用 '}${row.label}`"
                            @change="pane.togglePoolEntry(pane.detail.id, row.id)">
                        <span class="relative inline-flex flex-none items-center"><span class="settings-toggle settings-toggle--compact settings-toggle--solid"></span></span>
                    </label>
                </div>
            </div>
            <div v-else class="mp-empty">
                <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"></path>
                </svg>
                <b>还没有可用模型</b>
                <p v-if="!pane.detail.hasKey">填写 API Key 后可以获取模型列表；接口不提供列表时也可以手动输入模型名。</p>
                <p v-else>添加后会出现在聊天输入框的模型列表里，随时切换。</p>
                <button type="button" class="mp-btn bg-primary-600 hover:bg-primary-700 text-white" @click="pane.openAddModel()">添加模型</button>
                <button v-if="pane.detail.hasKey" type="button" class="mp-link" @click="pane.openAddModel({ focusManual: true })">手动输入模型名</button>
            </div>
        </section>
    </div>
</template>

<script>
import { computed, inject } from "vue";

export default {
    setup() {
        // The reactive useProviderPane instance, provided by ApiConfigPage.vue.
        const pane = inject("providerPane");
        const initial = computed(() => String(pane.detail?.name || '').trim().charAt(0).toUpperCase());
        const openExternal = async (url) => {
            const browser = window.Capacitor?.Plugins?.Browser;
            if (browser) await browser.open({ url });
            else window.open(url, '_blank', 'noopener,noreferrer');
        };
        return { pane, initial, openExternal };
    }
};
</script>
