<template>
                <!-- Input Area: a fixed bottom bar (2026-12-13). Until the status
                     dock review this was a floating island, a rounded acrylic
                     card with margins inside a transparent container; a sheet
                     stacked on it left that container's padding as a see-through
                     band that messages scrolled through. The composer is now the
                     bar itself: full width, flush with the bottom edge, an
                     opaque surface with a hairline on top, the rows inside
                     unchanged. It is chrome and no longer a material surface:
                     nothing may show through it, and the dock sheet (opaque
                     too) sits straight on its top edge. `input-island` stays
                     the name of the bar for the compensation rules. -->
                <div v-show="!isExternalInputFocused"
                    class="absolute bottom-0 left-0 right-0 w-full z-30 flex justify-center flex-shrink-0 transition-all duration-300 input-area-mobile input-island">
                    <div
                        class="relative w-full max-w-lg pointer-events-auto flex flex-col input-column">
                        <!-- Latest usage bar (inline panel toggle) -->
                        <div v-if="settings.showLatestUsageBar"
                            class="mx-1 mb-1 grid py-0.5 text-xs text-gray-500"
                            :title="latestMainTokenUsage ? '最近一次主对话请求的 Token' : '暂无用量：发送一次后显示'"
                            style="grid-template-columns: 4fr 3fr 4fr;">
                            <span class="flex min-w-0 items-center justify-center gap-1 whitespace-nowrap px-1" title="输入 Token">
                                <span class="h-1.5 w-1.5 flex-none rounded-full bg-primary-500"></span>
                                <span class="font-mono font-semibold tabular-nums text-gray-700">
                                    {{ latestMainTokenUsage ? formatLatestTokenCount(latestMainTokenUsage.inputTokens) : '—' }}</span>
                            </span>
                            <span class="flex min-w-0 items-center justify-center gap-1 whitespace-nowrap px-1" title="输出 Token">
                                <span class="h-1.5 w-1.5 flex-none rounded-full bg-yellow-400"></span>
                                <span class="font-mono font-semibold tabular-nums text-gray-700">
                                    {{ latestMainTokenUsage ? formatLatestTokenCount(latestMainTokenUsage.outputTokens) : '—' }}</span>
                            </span>
                            <span class="flex min-w-0 items-center justify-center gap-1 whitespace-nowrap px-1" title="合计 Token">
                                <span class="h-1.5 w-1.5 flex-none rounded-full bg-green-500"></span>
                                <span class="font-mono font-semibold tabular-nums text-gray-700">
                                    {{ latestMainTokenUsage ? formatLatestTokenCount(latestMainTokenUsage.totalTokens) : '—' }}</span>
                            </span>
                        </div>
                        <!-- Pending chat image attachments -->
                        <div v-if="pendingChatImages.length"
                            class="absolute left-3 bottom-[calc(100%+0.65rem)] z-[2] flex flex-nowrap gap-2.5 w-max max-w-[calc(100%-1.5rem)] overflow-x-auto py-1 pr-1">
                            <div v-for="image in pendingChatImages" :key="image.id"
                                class="relative w-24 h-24 md:w-[7.5rem] md:h-[7.5rem] flex-none overflow-hidden rounded-xl bg-transparent shadow-lg"
                                :title="image.status === 'ready' ? image.description : (image.error || '正在识别图片')">
                                <img :src="image.dataUrl" :alt="image.name" class="w-full h-full object-cover">
                                <div v-if="image.status !== 'ready'"
                                    :class="['absolute inset-0 flex flex-col items-center justify-center gap-1 text-[10px] font-semibold text-white', image.status === 'error' ? 'bg-red-700/75' : 'bg-slate-900/55']">
                                    <!-- 2026-12-01 (motion plan P0): the old
                                        generated-image-spinner classes had no
                                        CSS anywhere, so the "analyzing" state
                                        never visibly spun. animate-spin (and
                                        currentColor for the track) is the same
                                        recipe LoadingSpinner uses. -->
                                    <svg v-if="image.status === 'analyzing'"
                                        class="animate-spin text-white" style="width: 2.75rem; height: 2.75rem"
                                        viewBox="0 0 50 50" aria-label="正在识别图片">
                                        <circle cx="25" cy="25" r="20"
                                            fill="none" stroke="currentColor" stroke-width="2" opacity="0.9"></circle>
                                    </svg>
                                    <span v-else>识别失败</span>
                                </div>
                                <button type="button" @click.stop="removePendingChatImage(image.id)" title="移除图片"
                                    class="absolute top-1 right-1 z-[2] flex items-center justify-center w-5 h-5 rounded-full bg-slate-900/70 text-white shadow-sm hit-expand [--hit-out:-12px]"
                                    aria-label="移除图片">
                                    <svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"
                                            d="M6 18L18 6M6 6l12 12"></path>
                                    </svg>
                                </button>
                            </div>
                        </div>
                        
                        <!-- QQ 风格输入坞（2026-11-24）：上行 = 输入框 + 宽发送键；下行 = 扁平操作条 -->
                        <div class="relative w-full flex items-end gap-2">
                            <textarea rows="1" role="textbox" aria-multiline="true"
                                @input="handleChatInput" @compositionstart="handleChatCompositionStart"
                                @compositionend="handleChatCompositionEnd" @focus="handleChatInputFocus"
                                @blur="handleChatInputBlur" @keydown="handleChatInputKeydown"
                                @paste="handleChatInputPaste" placeholder="输入消息..."
                                class="chat-input-box flex-1 bg-gray-100/70 text-gray-800 rounded-xl px-3.5 py-2.5 min-h-[44px] md:min-h-[46px] max-h-[56px] md:max-h-[64px] focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-400/70 border border-transparent shadow-sm transition-all duration-150 chat-input-scrollbar resize-none overflow-y-auto whitespace-pre-wrap break-words text-[15px] leading-[1.4]"
                                ref="inputBox"></textarea>
                            <button v-if="!isConversationBusy" @pointerdown="prepareChatInputSend" @click="sendMessage"
                                :disabled="isRecognizingImages || pendingChatImages.some(image => image.status !== 'ready')"
                                class="flex-shrink-0 w-20 md:w-24 h-[44px] md:h-[46px] rounded-2xl bg-primary-600 text-white text-[15px] font-bold shadow-md transition-all md:hover:bg-primary-700 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
                                title="发送">发送</button>
                            <button v-else @click="stopGeneration"
                                class="flex-shrink-0 w-20 md:w-24 h-[44px] md:h-[46px] rounded-2xl bg-red-500 text-white text-[15px] font-bold shadow-md transition-all md:hover:bg-red-600 active:scale-[0.97]"
                                title="中止生成">停止</button>
                        </div>
                        <!-- 扁平操作条：无底色描边，均匀分布；开关类用主色点亮 -->
                        <div class="relative w-full flex items-center justify-between px-0.5 mt-1">
                            <!-- Composer actions: SendImage / AutoImage / Instruction / Context / Branch / QuickSettings -->
                            <button type="button" @click="requestChatImageSelection($refs.chatImageInput)" :disabled="isConversationBusy"
                                class="relative w-10 h-10 flex items-center justify-center rounded-xl text-gray-500 hover:text-primary-600 transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed hit-expand [--hit-out:-2px]"
                                :title="`发送图片（${pendingChatImages.length + pendingChatImageReadCount}/3）`">
                                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.375 12.739l-7.693 7.693a4.5 4.5 0 01-6.364-6.364l10.94-10.94a3 3 0 114.243 4.243L8.552 18.32a1.5 1.5 0 01-2.121-2.121l7.693-7.693"></path>
                                </svg>
                            </button>
                            <input ref="chatImageInput" type="file" accept="image/*" multiple class="hidden"
                                @change="handleChatImageSelection">
                            <button @click="toggleAutoImageGen" :disabled="imageGenUnavailable"
                                :class="[isAutoImageGenEnabled ? 'text-primary-600' : 'text-gray-500 hover:text-gray-700']"
                                class="w-10 h-10 flex items-center justify-center rounded-xl transition-all active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 hit-expand [--hit-out:-2px]"
                                :title="imageGenUnavailable ? '生图服务暂不可用' : '自动生图开关'">
                                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path>
                                </svg>
                            </button>
                            <div class="relative instruction-panel-container">
                                <button @click="showInstructionPanel = !showInstructionPanel"
                                    :class="[sysInstruction.trim() ? 'text-primary-600' : 'text-gray-500 hover:text-primary-600']"
                                    class="w-10 h-10 flex items-center justify-center rounded-xl transition-all active:scale-95 hit-expand [--hit-out:-2px]"
                                    title="单次系统指令">
                                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path>
                                    </svg>
                                </button>
                                <transition enter-active-class="transition-all duration-150 ease-out"
                                        enter-from-class="opacity-0 translate-y-2 scale-95"
                                        enter-to-class="opacity-100 translate-y-0 scale-100"
                                        leave-active-class="transition-all duration-100 ease-in"
                                        leave-from-class="opacity-100 translate-y-0 scale-100"
                                        leave-to-class="opacity-0 translate-y-2 scale-95">
                                        <div v-if="showInstructionPanel"
                                            class="absolute bottom-full left-0 mb-4 z-50 pointer-events-auto w-[250px] md:w-[320px] transform-gpu origin-bottom-left">
                                            <div
                                                class="quick-popover-surface border border-gray-200 shadow-xl rounded-2xl p-3 flex flex-col gap-2 ring-1 ring-black/5">
                                                <div class="flex justify-between items-center mb-1 px-1">
                                                    <span class="text-xs font-bold text-gray-600 flex items-center">
                                                        <svg class="w-3.5 h-3.5 mr-1 text-primary-500" fill="none"
                                                            stroke="currentColor" viewBox="0 0 24 24">
                                                            <path stroke-linecap="round" stroke-linejoin="round"
                                                                stroke-width="2"
                                                                d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z">
                                                            </path>
                                                        </svg>
                                                        临时指令
                                                    </span>
                                                    <button @click="showInstructionPanel = false"
                                                        class="text-gray-400 hover:text-red-500 transition-colors bg-gray-100 hover:bg-red-50 p-1 rounded-full hit-expand [--hit-out:-11px]">
                                                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor"
                                                            viewBox="0 0 24 24">
                                                            <path stroke-linecap="round" stroke-linejoin="round"
                                                                stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
                                                        </svg>
                                                    </button>
                                                </div>
                                                <textarea v-model="sysInstruction"
                                                    class="w-full h-20 p-2.5 text-sm text-gray-700 bg-gray-50/30 rounded-xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-primary-400 focus:bg-white transition-all shadow-inner resize-none custom-scrollbar"
                                                    placeholder="输入您想让AI遵守的临时规范指令... (随下次发送附带)"></textarea>
                                            </div>
                                        </div>
                                    </transition>
                            </div>
                            <button @click="showContextViewerModal = true"
                                class="w-10 h-10 flex items-center justify-center rounded-xl text-gray-500 hover:text-blue-600 transition-all active:scale-95 hit-expand [--hit-out:-2px]"
                                title="查看真实上下文请求">
                                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path>
                                </svg>
                            </button>
                            <button @click="openStoryBranchModal"
                                class="relative w-10 h-10 flex items-center justify-center rounded-xl text-gray-500 hover:text-blue-600 transition-all active:scale-95 hit-expand [--hit-out:-2px]"
                                :title="'剧情分支：' + (currentStoryBranch?.name || '主线')">
                                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <use href="#icon-story-branch"></use>
                                </svg>
                            </button>
                            <!-- Status dock entry, resident in the tool strip once this card has
                                 cards to tuck away (or the dock on): the first tap turns the dock on
                                 for the card and raises its bar, after that it opens and collapses
                                 the sheet, lit while open, with a dot when it is closed and a new
                                 card is waiting. Holding the button down (half a second, any
                                 slip cancels it) turns the dock off for the card — the tap never
                                 disables it, so without the hold enabling the dock left no way
                                 back out on the chat surface. The quick-settings switch stays as
                                 the second off path. -->
                            <button v-if="statusDockSettingVisible" type="button"
                                @click="onStatusDockEntryClick"
                                @pointerdown="onStatusDockEntryPointerDown"
                                @pointermove="onStatusDockEntryPointerMove"
                                @pointerup="endStatusDockEntryHold"
                                @pointerleave="endStatusDockEntryHold"
                                @pointercancel="endStatusDockEntryHold"
                                @contextmenu.prevent
                                :class="statusDockOpen ? 'text-primary-600' : 'text-gray-500 hover:text-gray-700'"
                                class="relative w-10 h-10 flex items-center justify-center rounded-xl transition-all active:scale-95 hit-expand [--hit-out:-2px]"
                                :title="!statusDockEnabled ? '开启这张卡的状态栏坞' : (statusDockOpen ? '收起状态栏坞' : '打开状态栏坞（长按关闭）')" aria-label="状态栏坞"
                                :aria-pressed="statusDockEnabled ? 'true' : 'false'">
                                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                    <use href="#icon-status-dock"></use>
                                </svg>
                                <span v-if="statusDockEntryDot" class="status-dock-entry-dot" aria-hidden="true"></span>
                            </button>
                            <div class="relative flex items-center">
                                <button @click.stop="showChatModelSelector = !showChatModelSelector"
                                    :class="[showChatModelSelector ? 'text-primary-600' : 'text-gray-500 hover:text-gray-700']"
                                    class="w-10 h-10 flex items-center justify-center rounded-xl transition-all active:scale-95 hit-expand [--hit-out:-2px]"
                                    title="快速设置" aria-label="快速设置">
                                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h5m4 0h7M9 4v4M4 12h10m4 0h2m-6-2v4M4 18h3m4 0h9m-13-2v4"></path>
                                    </svg>
                                </button>
                                <transition enter-active-class="transition-all duration-150 ease-out"
                                    enter-from-class="opacity-0 translate-y-2 scale-95"
                                    enter-to-class="opacity-100 translate-y-0 scale-100"
                                    leave-active-class="transition-all duration-100 ease-in"
                                    leave-from-class="opacity-100 translate-y-0 scale-100"
                                    leave-to-class="opacity-0 translate-y-2 scale-95">
                                    <div v-if="showChatModelSelector"
                                        class="absolute bottom-full right-0 mb-14 z-50 pointer-events-auto quick-settings-panel transform-gpu origin-bottom-right">
                                        <div @click.stop
                                            class="quick-popover-surface border border-gray-200 shadow-xl rounded-2xl p-3 flex flex-col gap-3 ring-1 ring-black/5">
                                            <!-- Model slots -->
                                            <div class="flex flex-col gap-1.5">
                                                <button v-for="(slot, slotIndex) in chatModelSlots" :key="slot.mode"
                                                    type="button" @click="selectChatModelSlot(slot)"
                                                    :disabled="!slot.model"
                                                    :class="['flex min-w-0 items-center gap-3 rounded-xl border px-3 py-3 text-left transition-all',
                                                        modelMode === slot.mode && slot.model
                                                            ? 'border-primary-300/50 bg-white text-primary-600 shadow-sm'
                                                            : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50',
                                                        !slot.model ? 'cursor-not-allowed opacity-45' : 'active:scale-[0.98]']">
                                                    <span class="flex-none text-xs font-bold">槽位 {{ slotIndex + 1 }}</span>
                                                    <span class="min-w-0 flex-1 truncate text-right text-xs font-mono"
                                                        :title="slot.providerLabel ? `${slot.providerLabel} · ${slot.model}` : slot.model"><template
                                                            v-if="slot.providerLabel"><span
                                                                class="font-sans text-[10px] text-gray-400">{{ slot.providerLabel }}
                                                            </span>· </template>{{ slot.model || '未配置' }}</span>
                                                    <svg v-if="modelMode === slot.mode && slot.model"
                                                        class="w-4 h-4 flex-none text-primary-600" fill="none"
                                                        stroke="currentColor" viewBox="0 0 24 24">
                                                        <path stroke-linecap="round" stroke-linejoin="round"
                                                            stroke-width="2" d="M5 13l4 4L19 7"></path>
                                                    </svg>
                                                </button>
                                            </div>
                                            <!-- Reasoning effort -->
                                            <div class="rounded-xl border border-gray-200 bg-white px-3 py-2.5">
                                                <div class="mb-2 flex items-center justify-between">
                                                    <span class="text-xs font-bold text-gray-500">推理强度</span>
                                                    <span class="text-xs font-semibold text-gray-500">{{ reasoningEffortLabel }}</span>
                                                </div>
                                                <input v-model.number="reasoningEffortSlider" type="range" min="0"
                                                    max="5" step="1" aria-label="推理强度"
                                                    class="w-full touch-range cursor-pointer">
                                            </div>
                                            <!-- Temperature -->
                                            <div class="border-t border-gray-100 pt-3">
                                                <div class="mb-2 flex items-center justify-between">
                                                    <span class="text-xs font-bold text-gray-500">温度</span>
                                                    <span
                                                        class="text-xs font-mono font-semibold text-gray-500 tabular-nums">
                                                        {{ Number(settings.temperature).toFixed(2) }}</span>
                                                </div>
                                                <input v-model.number="settings.temperature" type="range" min="0"
                                                    max="1" step="0.01" aria-label="温度"
                                                    class="w-full touch-range cursor-pointer">
                                            </div>
                                            <!-- Toggles -->
                                            <div class="flex flex-col gap-2 border-t border-gray-100 pt-3">
                                                <label
                                                    class="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-gray-50">
                                                    <span>流式输出</span>
                                                    <span class="relative inline-flex flex-none items-center">
                                                        <input type="checkbox" v-model="settings.stream"
                                                            class="settings-toggle-input sr-only" aria-label="流式输出">
                                                        <span
                                                            class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                                                    </span>
                                                </label>
                                                <label
                                                    class="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-gray-50">
                                                    <span>沉浸模式</span>
                                                    <span class="relative inline-flex flex-none items-center">
                                                        <input type="checkbox" v-model="settings.immersiveMode"
                                                            class="settings-toggle-input sr-only" aria-label="沉浸模式">
                                                        <span
                                                            class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                                                    </span>
                                                </label>
                                                <label
                                                    class="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-gray-50">
                                                    <span>最新用量</span>
                                                    <span class="relative inline-flex flex-none items-center">
                                                        <input type="checkbox" v-model="settings.showLatestUsageBar"
                                                            class="settings-toggle-input sr-only" aria-label="最新用量">
                                                        <span
                                                            class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                                                    </span>
                                                </label>
                                                <label
                                                    class="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-gray-50">
                                                    <span>文风过滤</span>
                                                    <span class="relative inline-flex flex-none items-center">
                                                        <input type="checkbox" v-model="settings.styleFilterEnabled"
                                                            class="settings-toggle-input sr-only" aria-label="文风过滤">
                                                        <span
                                                            class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                                                    </span>
                                                </label>
                                                <!-- Experimental, per card. Offered only while this card produces
                                                     cards (or has the dock on), see useStatusDock. -->
                                                <label v-if="statusDockSettingVisible"
                                                    class="flex cursor-pointer items-start justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 transition-colors hover:bg-gray-50">
                                                    <span class="flex min-w-0 flex-col gap-0.5 text-xs font-semibold text-gray-600">
                                                        <span class="flex items-center gap-1.5"><span
                                                            class="status-dock-badge">实验性</span>状态栏坞</span>
                                                        <span class="text-xs font-normal leading-relaxed text-gray-500">把本卡回复里的状态栏收进底部坞条，正文不再被挤走。只对这张卡生效。</span>
                                                    </span>
                                                    <span class="relative mt-1 inline-flex flex-none items-center">
                                                        <input type="checkbox" :checked="statusDockEnabled"
                                                            @change="toggleStatusDock()"
                                                            class="settings-toggle-input sr-only" aria-label="状态栏坞">
                                                        <span
                                                            class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                                                    </span>
                                                </label>
                                            </div>
                                        </div>
                                    </div>
                                </transition>
                            </div>
                        </div>

                    </div>
                </div>
</template>

<script>
import { inject, ref } from "vue";
export default {
  setup() {
    const ctx = inject("appContext");

    // Long-press on the status dock entry turns the dock off for this card.
    // The entry's tap only opens/collapses the sheet once the dock is on, and
    // the quick-settings switch is the only other off path — without this
    // hold, enabling the dock left no obvious way back out of the state.
    // Half a second to fire; a slip past the slop cancels it, and the flag
    // swallows the click that follows a completed hold so the sheet does not
    // re-open over the toast. The hold only exists while the dock is on; the
    // tap remains the only way in.
    const STATUS_DOCK_OFF_HOLD_MS = 500;
    const STATUS_DOCK_HOLD_SLOP_PX = 10;
    const statusDockHoldFired = ref(false);
    let statusDockHoldTimer = null;
    let statusDockHoldOrigin = null;

    const endStatusDockEntryHold = () => {
      if (statusDockHoldTimer) { clearTimeout(statusDockHoldTimer); statusDockHoldTimer = null; }
      statusDockHoldOrigin = null;
    };

    const onStatusDockEntryPointerDown = (event) => {
      statusDockHoldFired.value = false;
      if (!ctx || !ctx.statusDockEnabled?.value) return;
      endStatusDockEntryHold();
      statusDockHoldOrigin = { x: event.clientX, y: event.clientY };
      statusDockHoldTimer = setTimeout(() => {
        statusDockHoldTimer = null;
        statusDockHoldOrigin = null;
        statusDockHoldFired.value = true;
        ctx.toggleStatusDock();
        ctx.showToast?.('已关闭状态栏坞，卡片回到正文', 'info');
      }, STATUS_DOCK_OFF_HOLD_MS);
    };

    const onStatusDockEntryPointerMove = (event) => {
      if (!statusDockHoldTimer || !statusDockHoldOrigin) return;
      const dx = event.clientX - statusDockHoldOrigin.x;
      const dy = event.clientY - statusDockHoldOrigin.y;
      if (dx * dx + dy * dy >= STATUS_DOCK_HOLD_SLOP_PX * STATUS_DOCK_HOLD_SLOP_PX) {
        endStatusDockEntryHold();
      }
    };

    const onStatusDockEntryClick = () => {
      // A completed hold already acted; swallow the tap that follows it.
      if (statusDockHoldFired.value) { statusDockHoldFired.value = false; return; }
      if (!ctx) return;
      if (ctx.statusDockEnabled.value) ctx.toggleStatusDockSheet();
      else {
        ctx.toggleStatusDock();
        // Teach the way back out at the moment of need: the tap never
        // disables the dock, only this hold (or quick settings) does.
        ctx.showToast?.('状态栏坞已开启，长按按钮可关闭', 'info');
      }
    };

    return {
      ...(ctx || {}),
      onStatusDockEntryPointerDown,
      onStatusDockEntryPointerMove,
      endStatusDockEntryHold,
      onStatusDockEntryClick
    };
  }
};
</script>
