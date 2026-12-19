<template>
            <div v-if="currentView === 'apiconfig' || pageOriginHold.includes('apiconfig')" class="management-view apiw-page">
                <settings-page-header title="API 连接与服务" @back="goBack">
                    <template #icon>
                        <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"></path>
                        </svg>
                    </template>
                    <button type="button" @pointerdown="syncApiKeyInput" @click="checkAllStatuses"
                        class="flex-shrink-0 rounded-xl border border-gray-200 bg-white p-2.5 text-primary-600 shadow-sm transition-all hover:bg-gray-50 active:scale-95"
                        title="立即检测连接状态" aria-label="立即检测连接状态">
                        <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15">
                            </path>
                        </svg>
                    </button>
                </settings-page-header>

                <!-- Wizard: provider → key → models, one card, numbered steps
                     joined by a connector line (方案 B 连接向导流). -->
                <h3 class="settings-group-caption">连接 · 三步</h3>
                <div class="apiw-card">
                    <!-- Step 1: provider chips -->
                    <div class="apiw-step" :class="{ 'is-done': apiwStep1Done }">
                        <span class="apiw-step-num">
                            <svg v-if="apiwStep1Done" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3.4" d="M5 13l4 4L19 7"></path>
                            </svg>
                            <template v-else>1</template>
                        </span>
                        <div class="apiw-step-head">
                            <span class="apiw-step-title">API 提供商</span>
                            <span class="apiw-step-state" :class="{ 'is-ok': apiwProviderState.ok }">
                                <span class="apiw-state-dot" :class="{ 'is-bad': apiwProviderState.bad }"></span>{{ apiwProviderState.text }}
                            </span>
                        </div>
                        <div ref="chipsEl" class="apiw-chips" :class="{ 'stagger-batch': staggerOpen }" role="group" aria-label="API 提供商"
                            @pointerdown="onChipsPointerDown" @pointermove="onChipsPointerMove"
                            @pointerup="onChipsPointerUp" @pointercancel="onChipsPointerUp"
                            @click.capture="onChipsClickCapture" @animationend="endStaggerOnLast($event)" @animationstart.capture="endStaggerOnStart">
                            <button v-for="(provider, i) in builtinProviderOptions" :key="provider.id"
                                :style="{ '--stagger-i': i }"
                                type="button" @click="onChipTap($event, provider, 'builtin')"
                                @pointerdown="onChipPressStart($event, provider, 'builtin')"
                                @contextmenu.prevent="onChipContextMenu($event, provider, 'builtin')"
                                :class="['apiw-chip', selectedApiProvider.id === provider.id ? 'is-on' : '']">
                                <span class="apiw-chip-icon">
                                    <img v-if="provider.icon" :src="provider.icon" :alt="provider.name"
                                        class="h-[18px] w-[18px] object-contain"
                                        @error="$event.target.style.visibility = 'hidden'">
                                    <svg v-else class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                            d="M12 2a10 10 0 100 20 10 10 0 000-20zM2 12h20M12 2c2.5 2.7 4 6.2 4 10s-1.5 7.3-4 10c-2.5-2.7-4-6.2-4-10s1.5-7.3 4-10z">
                                        </path>
                                    </svg>
                                </span>
                                <span class="apiw-chip-name">{{ provider.name }}</span>
                                <span v-if="settings.apiProviderKeys && settings.apiProviderKeys[provider.id]"
                                    class="apiw-chip-key" title="已配置 Key"></span>
                            </button>
                            <button v-for="(provider, i) in customApiProviderOptions" :key="provider.id"
                                :style="{ '--stagger-i': builtinProviderOptions.length + i }"
                                type="button" @click="onChipTap($event, provider, 'custom')"
                                @pointerdown="onChipPressStart($event, provider, 'custom')"
                                @contextmenu.prevent="onChipContextMenu($event, provider, 'custom')"
                                :class="['apiw-chip', selectedApiProvider.id === provider.id ? 'is-on' : '']">
                                <span class="apiw-chip-icon">
                                    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                            d="M12 2a10 10 0 100 20 10 10 0 000-20zM2 12h20M12 2c2.5 2.7 4 6.2 4 10s-1.5 7.3-4 10c-2.5-2.7-4-6.2-4-10s1.5-7.3 4-10z">
                                        </path>
                                    </svg>
                                </span>
                                <span class="apiw-chip-name">{{ provider.name }}</span>
                                <span v-if="settings.apiProviderKeys && settings.apiProviderKeys[provider.id]"
                                    class="apiw-chip-key" title="已配置 Key"></span>
                            </button>
                            <!-- 新建自定义供应商（维护者 2026-12-01）：追加到
                                 settings.customApiProviders 并立即选中，URL 在下方输入框填写。 -->
                            <button type="button" @click="addCustomProvider"
                                class="apiw-chip apiw-chip--add" title="新建自定义供应商">
                                <span class="apiw-chip-icon">
                                    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14M5 12h14"></path>
                                    </svg>
                                </span>
                                <span class="apiw-chip-name">新建</span>
                            </button>
                        </div>
                        <!-- 长按/右键菜单：重命名 + 删除(动态)/隐藏(内置)。
                             两击确认；点空白或再次长按关闭。
                             Teleport 到 body：position:fixed 菜单留在滚动容器
                             内时，Android WebView 会把它当合成子层裁剪/错位
                             绘制（真机 2026-12-01），portal 出去与 ui-select
                             下拉同一拓扑，桌面/真机都正常。 -->
                        <teleport to="body">
                            <transition name="rph-chipmenu-fade">
                                <div v-if="chipMenu" class="apiw-menu-backdrop" @pointerdown="closeChipMenu" @contextmenu.prevent="closeChipMenu"></div>
                            </transition>
                            <transition name="rph-chipmenu">
                                <div v-if="chipMenu" class="apiw-chip-menu"
                                    :class="{ 'is-flip-x': chipMenu.flipX, 'is-flip-y': chipMenu.flipY }"
                                    :style="{ left: chipMenu.x + 'px', top: chipMenu.y + 'px' }" @contextmenu.prevent>
                                    <button type="button" class="apiw-menu-item" style="--item-i: 0" @click="menuRename">
                                        重命名
                                    </button>
                                    <button v-if="chipMenu.removable" type="button" style="--item-i: 1"
                                        :class="['apiw-menu-item is-danger', { 'is-armed': chipMenu.armed }]"
                                        @click="menuRemove">
                                        {{ chipMenu.armed ? (chipMenu.kind === 'builtin' ? '确认隐藏' : '确认删除') : (chipMenu.kind === 'builtin' ? '隐藏' : '删除') }}
                                    </button>
                                </div>
                            </transition>
                        </teleport>
                        <!-- 重命名编辑器（菜单触发，目标 id 记在 renameTargetId） -->
                        <div v-if="renameOpen" class="apiw-custom-actions">
                            <input v-model="renameDraft" class="apiw-rename-input" maxlength="24"
                                @keydown="onRenameKeydown" :placeholder="renameTargetName"
                                aria-label="供应商名称">
                            <button type="button" @click="commitRenameProvider" class="apiw-custom-action is-ok">保存</button>
                            <button type="button" @click="cancelRenameProvider" class="apiw-custom-action">取消</button>
                        </div>
                        <!-- 隐藏过的内置供应商：一键全部恢复 -->
                        <button v-if="hiddenProviderCount > 0 && !renameOpen" type="button"
                            @click="ctxRestoreHidden" class="apiw-restore-hidden">
                            恢复隐藏的供应商（{{ hiddenProviderCount }}）
                        </button>
                        <button type="button" v-if="selectedApiProvider.id === 'sta1n'"
                            @click="openExternal('https://cdn.sta1n.cn/keys')"
                            class="mt-2 ml-auto text-primary-600 hover:text-primary-700 hover:underline cursor-pointer transition-colors text-xs normal-case font-medium flex items-center hit-expand [--hit-out:-14px]">
                            <svg class="w-3 h-3 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14">
                                </path>
                            </svg>
                            获取API
                        </button>
                        <div v-if="isCustomApiProvider" class="relative mt-2">
                            <input v-model="settings.apiUrl" type="text" inputmode="url"
                                class="w-full h-12 bg-gray-50/60 border-2 border-gray-100 rounded-xl px-4 py-0 text-gray-800 font-medium focus:bg-white focus:border-primary-500 focus:ring-4 focus:ring-primary-100 focus:outline-none transition-all placeholder-gray-400 font-mono text-sm"
                                placeholder="https://your-api.example/v1">
                        </div>
                    </div>

                    <!-- Step 2: API key -->
                    <div class="apiw-step" :class="{ 'is-done': apiwStep2Done }">
                        <span class="apiw-step-num">
                            <svg v-if="apiwStep2Done" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3.4" d="M5 13l4 4L19 7"></path>
                            </svg>
                            <template v-else>2</template>
                        </span>
                        <div class="apiw-step-head">
                            <span class="apiw-step-title">API Key</span>
                            <span class="apiw-step-state" :class="{ 'is-ok': apiwKeyState.ok }">
                                <span class="apiw-state-dot"></span>{{ apiwKeyState.text }}
                            </span>
                        </div>
                        <div class="apiw-step-desc">仅保存在本机，不随对话发送。提供商切换后 Key 分开记忆。</div>
                        <div class="relative">
                            <input ref="apiKeyInput" v-model="settings.apiKey"
                                :type="apiKeyVisible ? 'text' : 'password'"
                                @input="syncApiKeyInput" @change="syncApiKeyInput"
                                @compositionend="syncApiKeyInput" @blur="syncApiKeyInput"
                                autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"
                                class="w-full h-12 bg-gray-50/60 border-2 border-gray-100 rounded-xl pl-4 pr-40 py-0 text-gray-800 font-medium focus:bg-white focus:border-primary-500 focus:ring-4 focus:ring-primary-100 focus:outline-none transition-all placeholder-gray-400 font-mono text-sm"
                                placeholder="sk-...">
                            <div
                                class="absolute right-1.5 top-0 bottom-0 flex items-center gap-1">
                                <button type="button" @click="pasteApiKeyFromClipboard"
                                    title="从剪贴板粘贴 API Key"
                                    class="w-9 h-9 rounded-lg bg-gray-50 hover:bg-gray-100 text-gray-500 border border-gray-200 flex items-center justify-center transition-all active:scale-95 flex-shrink-0 hit-expand [--hit-out:-4px]">
                                    <svg class="w-4 h-4" style="display:block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                            d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"></path>
                                    </svg>
                                </button>
                                <button type="button" @click="toggleApiKeyVisibility"
                                    :title="apiKeyVisible ? '隐藏 API Key' : '显示 API Key'"
                                    class="w-9 h-9 rounded-lg bg-gray-50 hover:bg-gray-100 text-gray-500 border border-gray-200 flex items-center justify-center transition-all active:scale-95 flex-shrink-0 hit-expand [--hit-out:-4px]">
                                    <svg v-if="!apiKeyVisible" class="w-4 h-4" style="display:block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                            d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"></path>
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                            d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"></path>
                                    </svg>
                                    <svg v-else class="w-4 h-4" style="display:block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                            d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"></path>
                                    </svg>
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- Step 3: models -->
                    <div class="apiw-step" :class="{ 'is-done': apiwStep3Done }">
                        <span class="apiw-step-num">
                            <svg v-if="apiwStep3Done" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3.4" d="M5 13l4 4L19 7"></path>
                            </svg>
                            <template v-else>3</template>
                        </span>
                        <div class="apiw-step-head">
                            <span class="apiw-step-title">选择模型</span>
                            <span v-if="!settings.visionModel" class="apiw-step-state is-bad">
                                <span class="apiw-state-dot is-bad"></span>识图未配置
                            </span>
                        </div>
                        <div class="apiw-model-rows">
                            <div class="apiw-rows-head">
                                <span class="apiw-rows-label">聊天 · 三槽位</span>
                                <span class="apiw-rows-note">已配置 {{ [settings.qualityModel, settings.balancedModel, settings.fastModel].filter(Boolean).length }} / 3 个槽位</span>
                            </div>
                            <button type="button" @click="openModelSelector('quickModels')" class="apiw-model-line">
                                <span class="apiw-model-label">质量</span>
                                <span class="apiw-model-value" :class="{ 'is-empty': !settings.qualityModel }">{{ settings.qualityModel || '点击选择 →' }}</span>
                            </button>
                            <button type="button" @click="openModelSelector('quickModels')" class="apiw-model-line">
                                <span class="apiw-model-label">均衡</span>
                                <span class="apiw-model-value" :class="{ 'is-empty': !settings.balancedModel }">{{ settings.balancedModel || '点击选择 →' }}</span>
                            </button>
                            <button type="button" @click="openModelSelector('quickModels')" class="apiw-model-line">
                                <span class="apiw-model-label">极速</span>
                                <span class="apiw-model-value" :class="{ 'is-empty': !settings.fastModel }">{{ settings.fastModel || '点击选择 →' }}</span>
                            </button>
                            <div class="apiw-rows-head apiw-rows-head--gap">
                                <span class="apiw-rows-label">识图</span>
                            </div>
                            <button type="button" @click="openModelSelector('visionModel')" class="apiw-model-line">
                                <span class="apiw-model-label">识图模型</span>
                                <span class="apiw-model-value" :class="{ 'is-empty': !settings.visionModel }">{{ settings.visionModel || '请选择模型' }}</span>
                            </button>
                        </div>
                        <button @pointerdown="syncApiKeyInput" @click="fetchModels(true)"
                            class="apiw-refresh-models"
                            title="刷新列表">
                            <svg class="w-5 h-5 mr-2" fill="none" stroke="currentColor"
                                viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15">
                                </path>
                            </svg>
                            刷新可用模型列表
                        </button>
                    </div>
                </div>

                <!-- Service status digest rows. The page visit silently probes
                     the API and (when the query switch is on) the balances, so
                     these rows are fresh without a manual refresh. -->
                <div class="apiw-section-row">
                    <h3 class="settings-group-caption">服务状态 · 打开页面自动检测</h3>
                    <button @pointerdown="syncApiKeyInput" @click="refreshBalances" :disabled="balancesLoading"
                        class="text-primary-600 hover:text-primary-700 hover:underline cursor-pointer transition-colors text-xs normal-case font-medium flex items-center hit-expand [--hit-out:-14px] disabled:opacity-50 disabled:cursor-default">
                        <svg :class="['w-3 h-3 mr-1', balancesLoading ? 'animate-spin' : '']" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M12 3v2m0 14v2m9-9h-2M5 12H3m13.66-6.66l-1.42 1.42M8.76 15.24l-1.42 1.42m10.32 0l-1.42-1.42M8.76 8.76L7.34 7.34">
                            </path>
                        </svg>
                        刷新余额
                    </button>
                </div>
                <div class="apiw-card">
                    <!-- General API Status -->
                    <div class="apiw-strip">
                        <div
                            :class="['apiw-strip-dot', apiStatus === 'connected' ? 'bg-green-500 shadow-green-200' : (apiStatus === 'checking' ? 'bg-yellow-400 animate-pulse shadow-yellow-200' : (apiStatus === 'error' ? 'bg-red-500 shadow-red-200' : 'bg-gray-300'))]"></div>
                        <div class="apiw-strip-body">
                            <div class="text-xs font-bold text-gray-700 truncate">API 接口</div>
                            <div class="apiw-strip-sub">{{ selectedApiProvider.name }}</div>
                        </div>
                        <span v-if="apiStatus === 'connected'"
                            class="apiw-strip-value">{{ apiLatency }}ms</span>
                    </div>
                    <!-- Image API Status -->
                    <div class="apiw-strip">
                        <div :class="['apiw-strip-dot',
                            imageGenStatus === 'connected' ? 'bg-green-500 shadow-green-200' :
                            imageGenStatus === 'checking' ? 'bg-yellow-400 animate-pulse shadow-yellow-200' :
                            imageGenStatus === 'error' ? 'bg-red-500 shadow-red-200' : 'bg-gray-300']"></div>
                        <div class="apiw-strip-body">
                            <div class="flex items-center gap-1.5 min-w-0 text-xs font-bold text-gray-700 truncate">
                                <span>生图服务</span>
                                <span class="text-gray-400">·</span>
                                <span class="text-gray-500 font-medium whitespace-nowrap">
                                    <span v-if="quotaLoading">获取中...</span>
                                    <span v-else-if="quotaError || !settings.imageGenKey">
                                        {{ settings.imageGenKey ? '查询失败' : '未配置密钥' }}
                                    </span>
                                    <span v-else>{{ quotaValue }} 次</span>
                                </span>
                            </div>
                        </div>
                        <span v-if="imageGenStatus === 'connected'"
                            class="apiw-strip-value">{{ imageGenLatency }}ms</span>
                    </div>
                    <!-- Account balance per configured provider (2026-11-25) -->
                    <div v-for="item in balanceRows" :key="item.id" class="apiw-strip">
                        <div :class="['apiw-strip-dot',
                            item.entry.status === 'ok'
                                ? (item.guardState === 'blocked' ? 'bg-red-500 shadow-red-200'
                                    : (item.guardState === 'warn' ? 'bg-amber-400 shadow-amber-200' : 'bg-green-500 shadow-green-200'))
                                : (item.entry.status === 'error' ? 'bg-red-500 shadow-red-200' : 'bg-gray-300')]"></div>
                        <div class="apiw-strip-body">
                            <div class="text-xs font-bold text-gray-700 truncate">
                                {{ item.label }} 余额
                            </div>
                            <div v-if="item.detail" class="text-[10px] text-gray-400 truncate">{{ item.detail }}</div>
                        </div>
                        <span :class="['apiw-strip-value whitespace-nowrap',
                            item.guardState === 'blocked' ? 'text-red-600' : (item.guardState === 'warn' ? 'text-amber-600' : 'text-primary-600')]">
                            {{ item.display }}
                        </span>
                    </div>
                </div>

                <!-- Advanced: everything low-frequency, collapsed by default,
                     one summary per header. -->
                <h3 class="settings-group-caption apiw-caption-gap">高级</h3>
                <div class="space-y-2.5">
                    <!-- 聊天参数（温度 / 输出长度上限 / 网络超时） -->
                    <!-- overflow-hidden 只在折叠时启用：展开后必须放开，否则卡内的说明气泡会被卡片边界切掉。 -->
                    <div :class="['settings-subsection-card', chatParamsOpen ? '' : 'overflow-hidden']">
                        <div class="flex items-center justify-between gap-3 pl-4 pr-3 py-1.5">
                            <button type="button" @click="chatParamsOpen = !chatParamsOpen"
                                class="flex flex-1 items-center rounded-lg py-1.5 text-xs font-bold text-gray-400 uppercase tracking-wider text-left transition-colors hover:text-gray-600 group">
                            <svg class="w-4 h-4 mr-2 text-gray-400 transition-colors group-hover:text-gray-600" fill="none"
                                stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M8 9v10m4-16v16m4-10v10M3 9h18M3 15h18">
                                </path>
                            </svg>
                            <span>聊天参数</span>
                            <span class="apiw-sub-summary">{{ chatParamsSummary }}</span>
                            <svg :class="['w-4 h-4 ml-1.5 text-gray-400 transition-all duration-300 group-hover:text-gray-600', chatParamsOpen ? 'rotate-180' : '']"
                                fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M19 9l-7 7-7-7"></path>
                            </svg>
                            </button>
                            <button type="button" @click="restoreChatParamsDefaults"
                                class="shrink-0 text-xs normal-case font-medium text-gray-400 hover:text-primary-600 transition-colors hit-expand [--hit-out:-14px]">
                                恢复默认
                            </button>
                        </div>
                        <div class="grid"
                            :style="{ gridTemplateRows: chatParamsOpen ? '1fr' : '0fr', transition: 'grid-template-rows var(--motion-base) var(--motion-standard)' }">
                            <div :class="['min-h-0', chatParamsOpen ? '' : 'overflow-hidden']">
                                <div class="flex flex-col gap-1 px-3 pb-3">
                                    <!-- 每行：标签 + 圈问号 + 数值 + 滑杆，同一行 -->
                                    <div class="flex items-center gap-2.5 rounded-xl bg-gray-50/60 border border-gray-100 px-3 py-2">
                                        <span class="relative flex w-[5.5rem] flex-none items-center">
                                            <label class="text-xs font-bold text-gray-500 truncate">温度</label>
                                            <button type="button"
                                                @click.stop="settingsHelpTopic = settingsHelpTopic === 'temperature' ? '' : 'temperature'"
                                                class="settings-help-trigger"
                                                :class="{ 'is-open': settingsHelpTopic === 'temperature' }"
                                                :aria-expanded="settingsHelpTopic === 'temperature'"
                                                aria-label="查看温度说明">
                                                <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                        d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                                </svg>
                                            </button>
                                            <div v-if="settingsHelpTopic === 'temperature'" class="settings-help-popover">
                                                <span class="settings-help-popover-content">越低越稳定保守，越高越发散有创意。角色扮演常用 0.8–1.1；需要严格遵守设定时调低。</span>
                                            </div>
                                        </span>
                                        <input v-model.number="settings.temperature" type="range" min="0" max="1" step="0.01"
                                            aria-label="温度"
                                            class="min-w-0 flex-1 touch-range cursor-pointer">
                                        <span class="w-9 flex-none text-right text-xs font-mono text-primary-600">{{ settings.temperature }}</span>
                                    </div>

                                    <div class="flex items-center gap-2.5 rounded-xl bg-gray-50/60 border border-gray-100 px-3 py-2">
                                        <span class="relative flex w-[5.5rem] flex-none items-center">
                                            <label class="text-xs font-bold text-gray-500 truncate">输出上限</label>
                                            <button type="button"
                                                @click.stop="settingsHelpTopic = settingsHelpTopic === 'maxOutputTokens' ? '' : 'maxOutputTokens'"
                                                class="settings-help-trigger"
                                                :class="{ 'is-open': settingsHelpTopic === 'maxOutputTokens' }"
                                                :aria-expanded="settingsHelpTopic === 'maxOutputTokens'"
                                                aria-label="查看输出长度上限说明">
                                                <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                        d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                                </svg>
                                            </button>
                                            <div v-if="settingsHelpTopic === 'maxOutputTokens'" class="settings-help-popover">
                                                <span class="settings-help-popover-content">单次回复的最大输出 token 数。推理型模型会先消耗一部分用于思考，设得太低可能出现「只有思考没有正文」。</span>
                                            </div>
                                        </span>
                                        <input v-model.number="settings.maxOutputTokens" type="range" min="256" max="8192" step="256"
                                            aria-label="输出长度上限"
                                            class="min-w-0 flex-1 touch-range cursor-pointer">
                                        <span class="w-9 flex-none text-right text-xs font-mono text-primary-600">{{ settings.maxOutputTokens }}</span>
                                    </div>

                                    <!-- 网络超时：低频设置，默认收起；4 个滑杆各 44px 触摸高度，
                                         全部常驻会把这张卡撑到 400px 以上。 -->
                                    <div class="mt-1 rounded-xl bg-gray-50/60 border border-gray-100 px-3 py-2">
                                        <div class="relative flex items-center gap-1">
                                            <button type="button" @click="timeoutsOpen = !timeoutsOpen"
                                                class="flex min-w-0 items-center gap-1 text-[11px] font-bold text-gray-400 uppercase tracking-wider transition-colors hover:text-gray-600"
                                                :aria-expanded="timeoutsOpen">
                                                <span>网络超时</span>
                                                <svg :class="['h-3 w-3 transition-transform duration-200', timeoutsOpen ? 'rotate-180' : '']"
                                                    fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                                                </svg>
                                            </button>
                                            <button type="button"
                                                @click.stop="settingsHelpTopic = settingsHelpTopic === 'requestTimeouts' ? '' : 'requestTimeouts'"
                                                class="settings-help-trigger"
                                                :class="{ 'is-open': settingsHelpTopic === 'requestTimeouts' }"
                                                :aria-expanded="settingsHelpTopic === 'requestTimeouts'"
                                                aria-label="查看网络超时说明">
                                                <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                        d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                                </svg>
                                            </button>
                                            <span v-if="!timeoutsOpen" class="ml-auto text-[10px] font-mono text-gray-400 truncate">
                                                {{ settings.requestFirstTokenTimeout }}s 首token
                                            </span>
                                            <span v-else class="ml-auto text-[10px] font-mono text-gray-400">秒</span>
                                            <!-- is-above：气泡向上展开，避免被下方折叠容器裁掉 -->
                                            <div v-if="settingsHelpTopic === 'requestTimeouts'" class="settings-help-popover is-above">
                                                <span class="settings-help-popover-content">
                                                    单位：秒（10–1800），改后下一次请求生效。推理模型或本地部署较慢时，优先调大「首 token 等待」。
                                                    <span class="mt-1 block">
                                                        <span v-for="item in requestTimeoutItems" :key="item.key" class="block">
                                                            · {{ item.label }}：{{ item.description }}
                                                        </span>
                                                    </span>
                                                </span>
                                            </div>
                                        </div>
                                        <div class="grid"
                                            :style="{ gridTemplateRows: timeoutsOpen ? '1fr' : '0fr', transition: 'grid-template-rows var(--motion-base) var(--motion-standard)' }">
                                            <div :class="['min-h-0', timeoutsOpen ? '' : 'overflow-hidden']">
                                                <div class="flex flex-col gap-1 pt-1">
                                                    <div v-for="item in requestTimeoutItems" :key="item.key" class="flex items-center gap-2.5">
                                                        <span class="w-[5.5rem] flex-none truncate text-[11px] font-bold text-gray-500">{{ item.label }}</span>
                                                        <input v-model.number="settings[item.key]" type="range" min="10" max="1800"
                                                            step="10" @change="normalizeRequestTimeout(item.key)"
                                                            :aria-label="item.label"
                                                            class="min-w-0 flex-1 touch-range cursor-pointer">
                                                        <span class="w-9 flex-none text-right text-[11px] font-mono text-primary-600 whitespace-nowrap">{{ settings[item.key] }}s</span>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- 余额提醒与阈值守卫（2026-11-25） -->
                    <!-- overflow-hidden 只在折叠时启用：它负责裁剪 grid-rows 动画溢出的内容，
                         但展开后必须放开，否则卡内的说明气泡会被卡片边界切掉。 -->
                    <div :class="['settings-subsection-card', balanceGuardOpen ? '' : 'overflow-hidden']">
                        <div class="flex items-center justify-between gap-3 pl-4 pr-3 py-1.5">
                            <button type="button" @click="balanceGuardOpen = !balanceGuardOpen"
                                class="flex flex-1 items-center rounded-lg py-1.5 text-xs font-bold text-gray-400 uppercase tracking-wider text-left transition-colors hover:text-gray-600 group">
                                <svg class="w-4 h-4 mr-2 text-gray-400 transition-colors group-hover:text-gray-600" fill="none"
                                    stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M3 10h18M7 15h4m-8 4h18a1 1 0 001-1V6a1 1 0 00-1-1H3a1 1 0 00-1 1v12a1 1 0 001 1z">
                                    </path>
                                </svg>
                                <span>余额提醒</span>
                                <span class="apiw-sub-summary">{{ balanceGuardModeLabel }}</span>
                                <svg :class="['w-4 h-4 ml-1.5 text-gray-400 transition-all duration-300 group-hover:text-gray-600', balanceGuardOpen ? 'rotate-180' : '']"
                                    fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M19 9l-7 7-7-7"></path>
                                </svg>
                            </button>
                            <button type="button" @click="restoreBalanceGuardDefaults"
                                class="shrink-0 text-xs normal-case font-medium text-gray-400 hover:text-primary-600 transition-colors hit-expand [--hit-out:-14px]">
                                恢复默认
                            </button>
                        </div>
                        <div class="grid"
                            :style="{ gridTemplateRows: balanceGuardOpen ? '1fr' : '0fr', transition: 'grid-template-rows var(--motion-base) var(--motion-standard)' }">
                            <div :class="['min-h-0', balanceGuardOpen ? '' : 'overflow-hidden']">
                                <div class="grid grid-cols-1 md:grid-cols-2 gap-4 px-4 pb-4 pt-1.5">
                                    <div class="bg-gray-50/60 p-4 rounded-xl border border-gray-100 hover:bg-white hover:border-gray-200 hover:shadow-sm transition-all duration-200 md:col-span-2">
                                        <label
                                            class="flex cursor-pointer items-center justify-between gap-2 text-xs font-bold text-gray-600 uppercase tracking-wider">
                                            <span class="relative flex items-center">
                                                <span>查询供应商余额</span>
                                                <button type="button"
                                                    @click.stop="settingsHelpTopic = settingsHelpTopic === 'providerBalanceQuery' ? '' : 'providerBalanceQuery'"
                                                    class="settings-help-trigger"
                                                    :class="{ 'is-open': settingsHelpTopic === 'providerBalanceQuery' }"
                                                    :aria-expanded="settingsHelpTopic === 'providerBalanceQuery'"
                                                    aria-label="查看余额查询说明">
                                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                            d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                                    </svg>
                                                </button>
                                                <div v-if="settingsHelpTopic === 'providerBalanceQuery'" class="settings-help-popover">
                                                    <span class="settings-help-popover-content">开启后会在启动与手动刷新时向已配置密钥的供应商查询账户余额。关闭则完全不出网，也不显示余额行。</span>
                                                </div>
                                            </span>
                                            <span class="relative inline-flex flex-none items-center">
                                                <input type="checkbox" v-model="settings.providerBalanceQueryEnabled"
                                                    class="settings-toggle-input sr-only" aria-label="查询供应商余额">
                                                <span class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                                            </span>
                                        </label>
                                    </div>
                                    <div class="bg-gray-50/60 p-4 rounded-xl border border-gray-100 hover:bg-white hover:border-gray-200 hover:shadow-sm transition-all duration-200 md:col-span-2">
                                        <div class="relative flex items-center mb-2">
                                            <label class="text-xs font-bold text-gray-600 uppercase tracking-wider">余额守卫</label>
                                            <button type="button"
                                                @click.stop="settingsHelpTopic = settingsHelpTopic === 'balanceGuard' ? '' : 'balanceGuard'"
                                                class="settings-help-trigger"
                                                :class="{ 'is-open': settingsHelpTopic === 'balanceGuard' }"
                                                :aria-expanded="settingsHelpTopic === 'balanceGuard'"
                                                aria-label="查看余额守卫说明">
                                                <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                        d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                                </svg>
                                            </button>
                                            <div v-if="settingsHelpTopic === 'balanceGuard'" class="settings-help-popover">
                                                <span class="settings-help-popover-content">余额来自各供应商的查询接口（DeepSeek / Moonshot / OpenRouter / SiliconFlow / STA1N 中转站），缓存超过 30 分钟不参与判断。默认关闭：余额更新有延迟，拦截可能误伤。</span>
                                            </div>
                                        </div>
                                        <div class="grid grid-cols-3 gap-1 rounded-xl bg-white border border-gray-200 p-1">
                                            <button v-for="option in balanceGuardModeOptions" :key="option.value"
                                                type="button" @click="settings.balanceGuardMode = option.value"
                                                :class="['min-h-[40px] rounded-lg text-[13px] font-bold transition-all active:scale-[0.98]',
                                                    settings.balanceGuardMode === option.value
                                                        ? 'bg-primary-50 text-primary-700 shadow-sm ring-1 ring-primary-100'
                                                        : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50']">
                                                {{ option.label }}
                                            </button>
                                        </div>
                                    </div>
                                    <div v-if="settings.balanceGuardMode !== 'off'"
                                        class="bg-gray-50/60 p-4 rounded-xl border border-gray-100 hover:bg-white hover:border-gray-200 hover:shadow-sm transition-all duration-200">
                                        <div class="relative flex items-center justify-between mb-2">
                                            <span class="relative flex items-center">
                                                <label class="text-xs font-bold text-gray-600 uppercase tracking-wider">提醒阈值</label>
                                                <button type="button"
                                                    @click.stop="settingsHelpTopic = settingsHelpTopic === 'balanceWarn' ? '' : 'balanceWarn'"
                                                    class="settings-help-trigger"
                                                    :class="{ 'is-open': settingsHelpTopic === 'balanceWarn' }"
                                                    :aria-expanded="settingsHelpTopic === 'balanceWarn'"
                                                    aria-label="查看提醒阈值说明">
                                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                            d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                                    </svg>
                                                </button>
                                                <div v-if="settingsHelpTopic === 'balanceWarn'" class="settings-help-popover">
                                                    <span class="settings-help-popover-content">余额低于此值时提示（按供应商币种）。</span>
                                                </div>
                                            </span>
                                            <span class="text-xs font-mono text-primary-600 bg-primary-50 px-1.5 py-0.5 rounded border border-primary-100">{{ settings.balanceWarnBelow }}</span>
                                        </div>
                                        <input v-model.number="settings.balanceWarnBelow" type="number" min="0" step="1"
                                            class="w-full bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-gray-700 text-sm focus:ring-2 focus:ring-primary-100 focus:border-primary-400 focus:outline-none transition-all shadow-sm">
                                    </div>
                                    <div v-if="settings.balanceGuardMode === 'block'"
                                        class="bg-gray-50/60 p-4 rounded-xl border border-gray-100 hover:bg-white hover:border-gray-200 hover:shadow-sm transition-all duration-200">
                                        <div class="relative flex items-center justify-between mb-2">
                                            <span class="relative flex items-center">
                                                <label class="text-xs font-bold text-gray-600 uppercase tracking-wider">停止阈值</label>
                                                <button type="button"
                                                    @click.stop="settingsHelpTopic = settingsHelpTopic === 'balanceBlock' ? '' : 'balanceBlock'"
                                                    class="settings-help-trigger"
                                                    :class="{ 'is-open': settingsHelpTopic === 'balanceBlock' }"
                                                    :aria-expanded="settingsHelpTopic === 'balanceBlock'"
                                                    aria-label="查看停止阈值说明">
                                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                            d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                                    </svg>
                                                </button>
                                                <div v-if="settingsHelpTopic === 'balanceBlock'" class="settings-help-popover">
                                                    <span class="settings-help-popover-content">余额低于此值后发送前会弹一次确认，可继续。</span>
                                                </div>
                                            </span>
                                            <span class="text-xs font-mono text-primary-600 bg-primary-50 px-1.5 py-0.5 rounded border border-primary-100">{{ settings.balanceBlockBelow }}</span>
                                        </div>
                                        <input v-model.number="settings.balanceBlockBelow" type="number" min="0" step="1"
                                            class="w-full bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-gray-700 text-sm focus:ring-2 focus:ring-primary-100 focus:border-primary-400 focus:outline-none transition-all shadow-sm">
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Generation Settings (Integrated) -->
                    <div class="settings-subsection-card overflow-hidden">
                        <div class="flex items-center justify-between gap-3 pl-4 pr-3 py-1.5">
                            <button type="button" @click="genSectionOpen = !genSectionOpen"
                                class="flex flex-1 items-center rounded-lg py-1.5 text-xs font-bold text-gray-400 uppercase tracking-wider text-left transition-colors hover:text-gray-600 group">
                                <svg class="w-4 h-4 mr-2 text-gray-400 transition-colors group-hover:text-gray-600" fill="none" stroke="currentColor"
                                    viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4">
                                    </path>
                                </svg>
                                <span>生图设置</span>
                                <span class="apiw-sub-summary">{{ imageGenSummary }}</span>
                                <svg :class="['w-4 h-4 ml-1.5 text-gray-400 transition-all duration-300 group-hover:text-gray-600', genSectionOpen ? 'rotate-180' : '']"
                                    fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M19 9l-7 7-7-7"></path>
                                </svg>
                            </button>
                            <button type="button" @click="restoreImageGenDefaults"
                                class="shrink-0 text-xs normal-case font-medium text-gray-400 hover:text-primary-600 transition-colors hit-expand [--hit-out:-14px]">
                                恢复默认
                            </button>
                            <button type="button" @click="openExternal('https://cdn.sta1n.cn/keys')"
                                class="text-primary-600 hover:text-primary-700 hover:underline cursor-pointer transition-colors text-xs normal-case font-medium">
                                获取生图密钥
                            </button>
                        </div>
                        <div class="grid"
                            :style="{ gridTemplateRows: genSectionOpen ? '1fr' : '0fr', transition: 'grid-template-rows var(--motion-base) var(--motion-standard)' }">
                            <div :class="['min-h-0', genSectionOpen ? '' : 'overflow-hidden']">
                                <div class="grid grid-cols-1 md:grid-cols-2 gap-4 px-4 pb-4 pt-1.5">
                            <!-- Image Key -->
                            <div
                                class="generation-setting-card">
                                <div class="relative mb-2 flex items-center justify-between gap-2">
                                    <span class="relative flex items-center">
                                        <label class="text-xs font-bold text-gray-600 uppercase tracking-wider">自动生图密钥</label>
                                        <button type="button"
                                            @click.stop="settingsHelpTopic = settingsHelpTopic === 'imageGenKey' ? '' : 'imageGenKey'"
                                            class="settings-help-trigger"
                                            :class="{ 'is-open': settingsHelpTopic === 'imageGenKey' }"
                                            :aria-expanded="settingsHelpTopic === 'imageGenKey'"
                                            aria-label="查看自动生图密钥说明">
                                            <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                    d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                            </svg>
                                        </button>
                                        <div v-if="settingsHelpTopic === 'imageGenKey'" class="settings-help-popover">
                                            <span class="settings-help-popover-content">推荐 STA1N 生图服务（nai.sta1n.cn）。密钥与聊天 API Key 分开保存，只用于生图请求。</span>
                                        </div>
                                    </span>
                                    <button type="button" @click="openExternal('https://cdn.sta1n.cn/keys')"
                                        class="shrink-0 text-primary-600 hover:underline cursor-pointer text-[10px] font-medium hit-expand [--hit-out:-10px]">获取密钥</button>
                                </div>
                                <secret-input v-model="settings.imageGenKey" placeholder="STA1N-..."
                                    input-class="w-full bg-white border border-gray-200 rounded-lg pl-3 pr-16 py-1.5 text-gray-700 text-sm focus:ring-2 focus:ring-primary-100 focus:border-primary-400 focus:outline-none transition-all shadow-sm" />
                            </div>

                            <!-- Image Model (生图版本) -->
                            <div
                                class="generation-setting-card">
                                <label
                                    class="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-2">生图版本</label>
                                <custom-select v-model="settings.imageModel" :options="imageModelOptions" :disabled="imageGenUnavailable"
                                    button-class="rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:border-primary-400 focus:ring-primary-100"
                                    menu-class="text-sm">
                                </custom-select>
                            </div>

                            <!-- Image Style -->
                            <div
                                class="generation-setting-card">
                                <label
                                    class="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-2">生图风格</label>
                                <custom-select v-model="settings.imageStyle" :options="availableImageStyleOptions" :disabled="imageGenUnavailable"
                                    button-class="rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:border-primary-400 focus:ring-primary-100"
                                    menu-class="text-sm">
                                </custom-select>
                                <textarea v-if="settings.imageStyle === 'custom'"
                                    v-model="settings.customImageArtists" rows="3"
                                    class="mt-3 w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-gray-700 text-sm focus:ring-2 focus:ring-primary-100 focus:border-primary-400 focus:outline-none transition-all shadow-sm resize-y custom-scrollbar"
                                    placeholder="输入自定义画师串"></textarea>
                            </div>

                            <!-- Image Size -->
                            <div
                                class="generation-setting-card">
                                <label
                                    class="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-2">生图比例</label>
                                <custom-select v-model="settings.imageSize" :options="imageSizeOptions" :disabled="imageGenUnavailable"
                                    button-class="rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:border-primary-400 focus:ring-primary-100"
                                    menu-class="text-sm">
                                </custom-select>
                            </div>

                            <!-- Image Count -->
                            <div
                                class="generation-setting-card">
                                <label
                                    class="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-2">期望生图数量</label>
                                <custom-select v-model="settings.imageGenCount" :options="imageGenCountOptions" :disabled="imageGenUnavailable"
                                    button-class="rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:border-primary-400 focus:ring-primary-100"
                                    menu-class="text-sm">
                                </custom-select>
                            </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Memory View -->
</template>

<script>
import { inject, ref, computed, onBeforeUnmount, onMounted } from "vue";
import { endStaggerWindow, staggerWindowOpen } from "../../modules/stagger-entrance.mjs";
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
import { RPHubCustomSelect as CustomSelect } from "../../modules/ui-select.mjs";
import SecretInput from "../common/SecretInput.vue";
import { RPHRuntimePolicy } from "../../modules/runtime-policy.mjs";
import { CHAT_PARAMS_CARD_DEFAULTS, IMAGE_GEN_CARD_DEFAULTS, BALANCE_GUARD_CARD_DEFAULTS } from "../../composables/useSettingsState.mjs";
import { formatBalance, evaluateBalanceGuard, isBalanceStale } from "../../modules/provider-balance.mjs";
// 2026-08-28 Phase 1.6: shared components are declared locally now that the
// app-level global registration workaround has been removed. Anything used by
// the collapsible sub-panels must be registered here (local registration is
// not inherited by child templates).

// appContext carries a mix of refs and plain values depending on the module
// that created them; read either shape without assuming one (same helper as
// SettingsPanel.vue).
const readCtx = (value) => (value && typeof value === 'object' && 'value' in value ? value.value : value);

// 网络超时配置项的展示定义（默认值单一来源是 runtime-policy.limits.requestTimeout）。
// `description` 只出现在「网络超时」的圈问号气泡里。文案刻意压到一行内：四条
// 说明并排会撑出 230px 高的气泡，被外层折叠容器裁掉。
const requestTimeoutItems = [
    { key: 'requestFirstByteTimeout', label: '首字节等待', description: '等服务器响应头' },
    { key: 'requestFirstTokenTimeout', label: '首 token 等待', description: '等模型开口，推理模型建议 120–300s' },
    { key: 'requestStreamIdleTimeout', label: '流式空闲', description: '多久没新内容算中断' },
    { key: 'requestTotalTimeout', label: '单次生成总时长', description: '整轮上限' }
];

const timeoutDefaultsSeconds = {
    requestFirstByteTimeout: RPHRuntimePolicy.limits.requestTimeout.firstByteMs / 1000,
    requestFirstTokenTimeout: RPHRuntimePolicy.limits.requestTimeout.firstTokenMs / 1000,
    requestStreamIdleTimeout: RPHRuntimePolicy.limits.requestTimeout.streamIdleMs / 1000,
    requestTotalTimeout: RPHRuntimePolicy.limits.requestTimeout.totalMs / 1000
};

// 输入失焦时的兜底校验：非法回退默认，合法 clamp 到 [10, 1800] 秒。
// 发送侧 runtime-policy.resolveRequestTimeouts 还有二次封顶，双保险。
const normalizeRequestTimeout = (key, settings) => {
    const value = Number(settings[key]);
    const minimum = RPHRuntimePolicy.limits.requestTimeoutMinSeconds;
    const maximum = RPHRuntimePolicy.limits.requestTimeoutMaxSeconds;
    settings[key] = Number.isFinite(value)
        ? Math.min(maximum, Math.max(minimum, Math.round(value)))
        : timeoutDefaultsSeconds[key];
};

export default {
  components: { SettingsPageHeader, CustomSelect, SecretInput },
    setup() {
        const ctx = inject("appContext");
                // Motion plan P4: stagger runs once per surface ("api-chips"). The window
        // closes when the last item finishes (animationend) or via the 700ms
        // fallback scheduled when the batch actually starts animating — CSS
        // animations wait for first display on v-show surfaces, so neither event
        // fires while the view is still hidden.
        const staggerOpen = ref(staggerWindowOpen('api-chips'));
        let staggerTimer = 0;
        const endStagger = () => {
            if (!staggerOpen.value) return;
            clearTimeout(staggerTimer);
            staggerOpen.value = false;
            endStaggerWindow('api-chips');
        };
        const endStaggerOnStart = () => {
            if (!staggerOpen.value || staggerTimer) return;
            staggerTimer = setTimeout(endStagger, 700);
        };
        const endStaggerOnLast = (event) => {
            if (!staggerOpen.value || !event.currentTarget) return;
            const children = event.currentTarget.children;
            if (children.length && event.target === children[children.length - 1]) endStagger();
        };
        // Provider chips pan: touch pans the row natively, but a mouse has no
        // affordance (the scrollbar is hidden by design) — drag-to-scroll makes
        // the row pannable with a pointer in the desktop preview too. Touch and
        // pen inputs are left to native scrolling.
        const chipsEl = ref(null);
        const chipsDrag = { active: false, moved: false, startX: 0, startLeft: 0, pointerId: null };
        const onChipsPointerDown = (event) => {
            if (event.pointerType !== 'mouse' || event.button !== 0 || !chipsEl.value) return;
            chipsDrag.active = true;
            chipsDrag.moved = false;
            chipsDrag.startX = event.clientX;
            chipsDrag.startLeft = chipsEl.value.scrollLeft;
            chipsDrag.pointerId = event.pointerId;
            // Pointer capture is deferred to the first slop-crossing move: taking
            // it on pointerdown would retarget the following click to the row,
            // and plain chip taps would never reach their button.
        };
        const onChipsPointerMove = (event) => {
            // Any real movement cancels a pending touch long-press.
            if (pressTimer && pressPoint && Math.hypot(event.clientX - pressPoint.x, event.clientY - pressPoint.y) > 8) {
                cancelChipPress();
            }
            if (!chipsDrag.active || event.pointerId !== chipsDrag.pointerId || !chipsEl.value) return;
            const delta = event.clientX - chipsDrag.startX;
            // A 6px slop separates a pan from a shaky click.
            if (!chipsDrag.moved && Math.abs(delta) > 6) {
                chipsDrag.moved = true;
                chipsEl.value.setPointerCapture?.(chipsDrag.pointerId);
                chipsEl.value.classList.add('is-dragging');
            }
            if (chipsDrag.moved) chipsEl.value.scrollLeft = chipsDrag.startLeft - delta;
        };
        const onChipsPointerUp = (event) => {
            cancelChipPress();
            // Reset the pan state unconditionally: a stale `moved` flag would
            // swallow the next legit chip click via the capture handler.
            chipsDrag.active = false;
            chipsDrag.moved = false;
            chipsEl.value?.classList.remove('is-dragging');
        };
        // A pan is not a tap: swallow the click that follows a drag so the chip
        // under the release point does not get selected.
        const onChipsClickCapture = (event) => {
            if (chipsDrag.moved) {
                event.stopPropagation();
                event.preventDefault();
                chipsDrag.moved = false;
            }
        };
        // Long-press / right-click menu on provider chips (2026-12-01): rename
        // every provider, delete dynamic entries, hide built-ins. Touch holds
        // 500ms; a mouse right-clicks. The rename editor still lives under the
        // chips and keys off a composition-aware keydown handler.
        const chipMenu = ref(null);
        const renameOpen = ref(false);
        const renameDraft = ref('');
        const renameTargetId = ref('');
        const renameTargetName = ref('');
        let pressTimer = null;
        let pressPoint = null;
        let suppressNextClick = false;
        let menuArmTimer = null;
        const cancelChipPress = () => {
            if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
        };
        const openChipMenu = (provider, kind, x, y) => {
            suppressNextClick = true;
            const maxX = window.innerWidth - 150;
            const maxY = window.innerHeight - 110;
            const clampedX = Math.max(8, Math.min(x, maxX));
            const clampedY = Math.max(8, Math.min(y, maxY));
            chipMenu.value = {
                id: provider.id,
                name: provider.name,
                kind,
                // The fixed 自定义 slot is part of the manual-URL flow and
                // cannot be removed; built-ins hide, dynamic entries delete.
                removable: !(kind === 'custom' && provider.id === 'custom'),
                x: clampedX,
                y: clampedY,
                // Continuity spec pattern f: the menu grows out of the press
                // point. When the clamp pulled it away from the press, the
                // growth origin flips to the clamped edge instead.
                flipX: x > maxX,
                flipY: y > maxY,
                armed: false
            };
        };
        const closeChipMenu = () => {
            if (menuArmTimer) { clearTimeout(menuArmTimer); menuArmTimer = null; }
            chipMenu.value = null;
            // The click guard only needs to survive until the pointerup that
            // follows the long-press; once the menu closes for any other
            // reason the next chip tap must go through.
            suppressNextClick = false;
        };
        const onChipPressStart = (event, provider, kind) => {
            if (event.pointerType === 'mouse') return; // mouse uses right-click
            pressPoint = { x: event.clientX, y: event.clientY };
            cancelChipPress();
            pressTimer = setTimeout(() => {
                pressTimer = null;
                closeChipMenu();
                openChipMenu(provider, kind, pressPoint ? pressPoint.x : event.clientX, pressPoint ? pressPoint.y : event.clientY);
            }, 500);
        };
        const onChipContextMenu = (event, provider, kind) => {
            if (event.pointerType && event.pointerType !== 'mouse') return; // touch long-press opens it already
            closeChipMenu();
            openChipMenu(provider, kind, event.clientX, event.clientY);
        };
        const onChipTap = (event, provider, kind) => {
            if (suppressNextClick) { suppressNextClick = false; return; }
            ctx?.selectApiProvider?.(provider);
        };
        const menuRename = () => {
            if (!chipMenu.value) return;
            renameTargetId.value = chipMenu.value.id;
            renameTargetName.value = chipMenu.value.name;
            renameDraft.value = chipMenu.value.name;
            closeChipMenu();
            renameOpen.value = true;
        };
        const menuRemove = () => {
            if (!chipMenu.value) return;
            if (!chipMenu.value.armed) {
                chipMenu.value = { ...chipMenu.value, armed: true };
                if (menuArmTimer) clearTimeout(menuArmTimer);
                menuArmTimer = setTimeout(() => {
                    if (chipMenu.value) chipMenu.value = { ...chipMenu.value, armed: false };
                }, 3500);
                return;
            }
            if (menuArmTimer) clearTimeout(menuArmTimer);
            ctx?.removeProvider?.(chipMenu.value.id);
            closeChipMenu();
        };
        const hiddenProviderCount = computed(() => (
            Array.isArray(ctx?.settings?.hiddenApiProviders) ? ctx.settings.hiddenApiProviders.length : 0
        ));
        const ctxRestoreHidden = () => {
            ctx?.restoreHiddenProviders?.();
        };
        const cancelRenameProvider = () => {
            renameOpen.value = false;
            renameDraft.value = '';
        };
        const commitRenameProvider = () => {
            // ctx-hopping like the old ApiConfig: these actions live on
            // appContext, not in this file's lexical scope.
            if (ctx?.renameProvider?.(renameTargetId.value, renameDraft.value)) {
                renameOpen.value = false;
                renameDraft.value = '';
            }
        };
        const onRenameKeydown = (event) => {
            if (event.isComposing) return;
            if (event.key === 'Enter') {
                event.preventDefault();
                commitRenameProvider();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                cancelRenameProvider();
            }
        };
        const openExternal = async (url) => {
            const browser = window.Capacitor?.Plugins?.Browser;
            if (browser) await browser.open({ url });
            else window.open(url, '_blank', 'noopener,noreferrer');
        };
        // Chat params now live under 高级 with everything else collapsed:
        // the standalone page leads with the wizard, so no card may open by
        // default (方案 B §1: 高级默认全收起).
        const chatParamsOpen = ref(false);
        const genSectionOpen = ref(false);
        // 网络超时默认收起：四个滑杆是低频设置，常驻会把卡片撑到 400px 以上。
        // 折叠时标题行右侧仍显示「首 token 等待」，最常调的那一项保持可见。
        const timeoutsOpen = ref(false);
        // 余额提醒默认折叠：它是可选的保护措施，不该和核心生成选项抢位置。
        const balanceGuardOpen = ref(false);
        const balanceGuardModeOptions = [
            { value: 'off', label: '关闭' },
            { value: 'warn', label: '仅提醒' },
            { value: 'block', label: '提醒并拦截' }
        ];
        const balanceGuardModeLabel = computed(() => (
            balanceGuardModeOptions.find(option => option.value === ctx?.settings?.balanceGuardMode)?.label || '关闭'
        ));
        // Collapsed-header summaries: the plan's 段头右侧当前值摘要.
        const chatParamsSummary = computed(() => (
            `温度 ${ctx?.settings?.temperature ?? ''} · 输出 ${ctx?.settings?.maxOutputTokens ?? ''}`
        ));
        const imageGenSummary = computed(() => {
            const label = (ctx?.imageModelOptions || []).find(option => option.value === ctx?.settings?.imageModel)?.label
                || ctx?.settings?.imageModel || '';
            return `${label} · ${ctx?.settings?.imageGenCount ?? ''} 张`;
        });
        // Wizard step completion: a step is done when its deliverable exists.
        // Step 1 also accepts a live "connected" probe (provider picked but the
        // key map may lag one save behind).
        const apiwSelectedProvider = computed(() => readCtx(ctx?.selectedApiProvider) || {});
        const apiwStep1Done = computed(() => {
            const keys = ctx?.settings?.apiProviderKeys || {};
            return Boolean(keys[apiwSelectedProvider.value.id]) || readCtx(ctx?.apiStatus) === 'connected';
        });
        const apiwStep2Done = computed(() => Boolean(ctx?.settings?.apiKey));
        const apiwStep3Done = computed(() => [ctx?.settings?.qualityModel, ctx?.settings?.balancedModel, ctx?.settings?.fastModel].filter(Boolean).length > 0);
        const apiwProviderState = computed(() => {
            const status = readCtx(ctx?.apiStatus);
            if (status === 'connected') return { text: `${apiwSelectedProvider.value.name || ''} · 已连接`, ok: true, bad: false };
            if (status === 'checking') return { text: '检测中', ok: false, bad: false };
            if (status === 'error') return { text: '连接失败', ok: false, bad: true };
            return { text: '未检测', ok: false, bad: false };
        });
        const apiwKeyState = computed(() => (
            ctx?.settings?.apiKey ? { text: '已配置', ok: true } : { text: '未配置', ok: false }
        ));
        const restoreBalanceGuardDefaults = () => {
            if (!ctx?.settings) return;
            Object.assign(ctx.settings, BALANCE_GUARD_CARD_DEFAULTS);
            ctx.showToast?.('余额提醒已恢复默认（关闭）', 'success');
        };
        // 余额行以「缓存里实际有余额的供应商」为准，而不是以供应商目录为准：
        // 自定义项指向已知 host（如 api.moonshot.cn）时目录里只有「自定义」这个名字，
        // 而余额能力来自 host。以缓存 key 遍历，两种来源都能显示。
        const balanceRows = computed(() => {
            // 关闭查询后不再展示任何余额行：残留的旧数字比没有数字更容易误导。
            if (!ctx?.settings?.providerBalanceQueryEnabled) return [];
            const balances = ctx?.providerBalances || {};
            return Object.keys(balances).map(providerId => {
                const entry = balances[providerId] || {};
                const guardState = evaluateGuardState(entry, ctx?.settings);
                return {
                    id: providerId,
                    // 缓存条目自带 label（写入时由 profile 决定）；老数据没有则退回目录名。
                    label: entry.label || ctx?.getProviderDisplayName?.(providerId) || providerId,
                    entry,
                    guardState,
                    display: formatBalance(entry),
                    detail: buildBalanceDetail(entry)
                };
            });
        });
        // 判定复用 provider-balance 的纯函数：守卫与 UI 必须用同一套阈值语义，
        // 否则「红色显示」和「发送被拦」会在边界值上给出相反答案。
        const evaluateGuardState = (entry, settings) => {
            if (entry?.status !== 'ok' || entry?.unlimited) return 'off';
            const verdict = evaluateBalanceGuard({
                amount: entry?.amount,
                mode: settings?.balanceGuardMode,
                warnBelow: settings?.balanceWarnBelow,
                blockBelow: settings?.balanceBlockBelow
            });
            return verdict.state;
        };
        // 第二行只放供应商给的可解释信息，不臆造汇率或合计。
        const buildBalanceDetail = (entry) => {
            if (!entry) return '';
            if (entry.status === 'unsupported') return '该供应商未开放余额查询';
            if (entry.status === 'no-key') return '填入密钥后可查询';
            if (entry.status === 'error') return '查询失败，显示上次结果';
            if (entry.status === 'exhausted') return '供应商报告余额不足';
            const parts = [];
            // 陈旧值必须自己承认陈旧：否则用户会把半小时前的数字当成实时余额。
            if (isBalanceStale(entry)) parts.push('数据已过期');
            if (entry.unlimited) parts.push('无额度上限');
            if (Number.isFinite(entry.used)) parts.push(`已用 ${formatBalance({ amount: entry.used, currency: entry.currency })}`);
            if (Number.isFinite(entry.limit)) parts.push(`额度 ${formatBalance({ amount: entry.limit, currency: entry.currency })}`);
            if (Number.isFinite(entry.toppedUp)) parts.push(`充值 ${formatBalance({ amount: entry.toppedUp, currency: entry.currency })}`);
            if (Number.isFinite(entry.granted)) parts.push(`赠送 ${formatBalance({ amount: entry.granted, currency: entry.currency })}`);
            if (Number.isFinite(entry.voucher)) parts.push(`代金券 ${formatBalance({ amount: entry.voucher, currency: entry.currency })}`);
            return parts.join(' · ');
        };
        const refreshBalances = () => {
            ctx?.refreshAllProviderBalances?.({ silent: false });
        };
        // 恢复默认：把当前卡片承载的设置项重置为 useSettingsState 导出的默认值。
        // 只动偏好项——imageGenKey 是凭据，刻意不在 IMAGE_GEN_CARD_DEFAULTS 里，保留不动。
        const restoreChatParamsDefaults = () => {
            if (!ctx?.settings) return;
            Object.assign(ctx.settings, CHAT_PARAMS_CARD_DEFAULTS);
            ctx.showToast?.('聊天参数已恢复默认', 'success');
        };
        const restoreImageGenDefaults = () => {
            if (!ctx?.settings) return;
            Object.assign(ctx.settings, IMAGE_GEN_CARD_DEFAULTS);
            ctx.showToast?.('生图设置已恢复默认，密钥保留', 'success');
        };
        // Copy is display-only convenience: the key still lives in settings and
        // goes through the same secret storage. Never log the value.
        return {
            ...(ctx || {}),
            staggerOpen,
            endStaggerOnStart,
            endStaggerOnLast,
            openExternal,
            chipsEl,
            onChipsPointerDown,
            onChipsPointerMove,
            onChipsPointerUp,
            onChipsClickCapture,
            chipMenu,
            onChipPressStart,
            onChipContextMenu,
            onChipTap,
            closeChipMenu,
            menuRename,
            menuRemove,
            renameOpen,
            renameDraft,
            renameTargetName,
            cancelRenameProvider,
            commitRenameProvider,
            onRenameKeydown,
            hiddenProviderCount,
            ctxRestoreHidden,
            chatParamsOpen,
            timeoutsOpen,
            genSectionOpen,
            balanceGuardOpen,
            balanceGuardModeOptions,
            balanceGuardModeLabel,
            chatParamsSummary,
            imageGenSummary,
            apiwSelectedProvider,
            apiwStep1Done,
            apiwStep2Done,
            apiwStep3Done,
            apiwProviderState,
            apiwKeyState,
            restoreBalanceGuardDefaults,
            balanceRows,
            refreshBalances,
            requestTimeoutItems,
            normalizeRequestTimeout: (key) => normalizeRequestTimeout(key, ctx?.settings),
            restoreChatParamsDefaults,
            restoreImageGenDefaults
        };
    }
};
</script>
