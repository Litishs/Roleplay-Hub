<template>
                <!-- Chat Messages -->
                <div ref="chatContainer" @click="showChatModelSelector = false"
                    @scroll="handleChatScroll"
                    class="chat-scroll-bottom flex-1 overflow-y-auto overflow-x-hidden px-2 pt-14 md:pt-16 relative z-0 space-y-14 md:space-y-16 transition-all duration-500"
                    :class="!settings.useCharacterBackground || !currentCharacter || !currentCharacter?.avatar || !currentCharacterAvatar ? 'bg-gray-50' : ''">
                    <div v-if="summaryProgress" class="mx-auto max-w-2xl px-2 -mt-8 md:-mt-10">
                        <div :class="['flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold shadow-sm border',
                            summaryProgress.status === 'failed' ? 'bg-rose-50 border-rose-200 text-rose-700'
                            : summaryProgress.status === 'running' ? 'bg-white border-primary-100 text-primary-700'
                            : 'bg-white border-emerald-100 text-emerald-700']">
                            <span v-if="summaryProgress.status === 'running'"
                                class="inline-block w-3 h-3 border-2 border-primary-400 border-t-transparent rounded-full animate-spin flex-shrink-0"></span>
                            <span class="truncate">
                                <template v-if="summaryProgress.status === 'running'">正在总结 第 {{ summaryProgress.fromTurn }}–{{ summaryProgress.toTurn }} 轮…</template>
                                <template v-else-if="summaryProgress.status === 'failed'">第 {{ summaryProgress.fromTurn }}–{{ summaryProgress.toTurn }} 轮总结失败，稍后自动重试</template>
                                <template v-else>已总结 第 {{ summaryProgress.fromTurn }}–{{ summaryProgress.toTurn }} 轮</template>
                            </span>
                            <button v-if="summaryProgress.status === 'failed'" type="button"
                                @click="retryRollingSummary"
                                class="ml-auto flex-shrink-0 px-2 py-0.5 rounded-lg bg-rose-100 text-rose-700 hover:bg-rose-200 transition-colors hit-expand [--hit-out:-10px]">
                                重试
                            </button>
                            <button v-else type="button" @click="clearSummaryProgress"
                                class="ml-auto flex-shrink-0 px-1.5 text-gray-400 hover:text-gray-600 transition-colors hit-expand [--hit-out:-14px]">
                                ✕
                            </button>
                        </div>
                    </div>
                    <!-- v6 §20: legacy adoption visibility strip. Shows while
                         this conversation's old memory is being carried into
                         the ledger, then a short green confirmation. -->
                    <div v-if="memoryMigrationFlash || memoryMigrationRunningHere"
                        class="mx-auto max-w-2xl px-2 -mt-8 md:-mt-10">
                        <div :class="['flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold shadow-sm border',
                            memoryMigrationFlash ? 'bg-white border-emerald-100 text-emerald-700' : 'bg-white border-primary-100 text-primary-700']">
                            <span v-if="!memoryMigrationFlash"
                                class="inline-block w-3 h-3 border-2 border-primary-400 border-t-transparent rounded-full animate-spin flex-shrink-0"></span>
                            <span class="truncate">
                                <template v-if="memoryMigrationFlash">
                                    旧记忆已过继到账本：{{ migrationFlashText }}（逐条原子落盘，退出不丢）
                                </template>
                                <template v-else>正在过继本会话旧记忆…（可续，退出不丢）</template>
                            </span>
                            <button v-if="memoryMigrationFlash" type="button" @click="dismissMemoryMigrationFlash"
                                class="ml-auto flex-shrink-0 px-1.5 text-gray-400 hover:text-gray-600 transition-colors hit-expand [--hit-out:-14px]">
                                ✕
                            </button>
                        </div>
                    </div>
                    <!-- Story recap: offers a plot review at the top of the chat once rolling summaries are ready (session-scoped collapse) -->
                    <div v-if="currentCharacter && chatRecapText && !recapDismissed"
                        class="mx-auto max-w-2xl px-2 -mt-8 md:-mt-10">
                        <div class="rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs shadow-sm">
                            <div class="flex items-center gap-2 text-primary-600 font-bold">
                                <svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <use href="#icon-book"></use>
                                </svg>
                                <span>前情提要</span>
                                <button type="button" @click="recapExpanded = !recapExpanded"
                                    class="ml-auto text-primary-600 hover:text-primary-700 transition-colors hit-expand [--hit-out:-14px]">
                                    {{ recapExpanded ? '收起' : '展开' }}
                                </button>
                                <button type="button" @click="recapDismissed = true"
                                    class="text-gray-400 hover:text-gray-600 transition-colors hit-expand [--hit-out:-14px]" title="本次会话不再显示">✕</button>
                            </div>
                            <p v-if="recapExpanded" class="mt-1.5 text-gray-700 leading-relaxed whitespace-pre-line">{{ chatRecapText }}</p>
                            <p v-else class="mt-1 text-gray-500 truncate">{{ chatRecapText }}</p>
                        </div>
                    </div>
                    <div v-if="!currentCharacter"
                        class="flex flex-col items-center justify-center h-full text-gray-500">
                        <div class="w-24 h-24 bg-gray-200 rounded-full mb-4 flex items-center justify-center">
                            <svg class="w-12 h-12 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z">
                                </path>
                            </svg>
                        </div>
                        <p class="mb-4 font-medium">请先选择或创建一个角色卡</p>
                        <button @click="currentView = 'characters'"
                            class="px-6 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors shadow-sm font-bold">
                            前往角色管理
                        </button>
                    </div>
                    <div v-else-if="chatHistory.length === 0"
                        class="flex flex-col items-center justify-center h-full text-gray-400 opacity-60">
                        <img v-if="characterAvatarUrl" :src="characterAvatarUrl" class="w-24 h-24 rounded-full mb-4 opacity-50 grayscale">
                        <div v-else
                            class="w-24 h-24 rounded-full mb-4 opacity-50 bg-gradient-to-br from-primary-500 to-primary-600 flex items-center justify-center text-4xl font-bold text-white">
                            {{ characterInitial }}
                        </div>
                        <p>开始与 {{ currentCharacter.name }} 对话吧</p>
                    </div>

                    <template v-if="currentCharacter && chatHistory.length > 0">
                    <div v-if="chatTopSpacerHeight > 0" aria-hidden="true" :style="{ height: chatTopSpacerHeight + 'px' }"></div>
                    <template v-for="({ msg, index }, displayIndex) in displayedChatMessages" :key="msg.id || index">
                    <div ref="messageElements"
                        :data-role="msg.role"
                        :data-chat-index="index"
                        v-show="!(msg.role === 'assistant' && index === chatHistory.length - 1 && isThinking && !(msg.reasoning || parseMessageCot(msg).cot || parseMessageCot(msg).main || (msg.toolCalls && msg.toolCalls.length)))"
                        :class="['flex w-full scroll-reveal-container', settings.immersiveMode ? 'immersive-message-row' : '', msg.isSelf ? 'justify-end' : 'justify-start', msg.skipReveal ? 'reveal-active' : (settings.immersiveMode ? 'scroll-reveal-center' : (msg.isSelf ? 'scroll-reveal-right' : 'scroll-reveal-left'))]"
                        :style="{ transitionDelay: (displayIndex % 5) * 50 + 'ms' }">
                        <div
                            :class="['flex md:max-w-[75%] lg:max-w-[70%]', settings.immersiveMode ? 'immersive-message-shell max-w-full' : 'max-w-[99%]', messageUsesWideLayout(msg) ? 'w-full' : '', msg.isSelf ? 'flex-row-reverse' : 'flex-row']">
                            <!-- Avatar, with the floor number under it (2026-12-15, the
                                 maintainer's call). The number is the message's index + 1,
                                 the same count the status dock's floor chip shows, so the
                                 two always agree. The gap to the bubble sits on this
                                 container, not the avatar, so the number centres on the
                                 avatar itself (with the margin on the avatar it centred on
                                 avatar-plus-gap and sat 3px off). In immersive mode the
                                 avatar column is hidden and the number moves to the top
                                 edge of the bubble (below). -->
                            <div v-show="!settings.immersiveMode"
                                :class="['flex flex-col items-center flex-shrink-0 select-none',
                                    msg.role === 'user' ? (msg.isSelf ? 'ml-1.5' : 'mr-1.5') : 'mr-1.5',
                                    msg.shouldAnimate ? 'animate-message-fade-in' : '']">
                                <div v-if="msg.role === 'user'"
                                    class="w-9 h-9 rounded-full overflow-hidden shadow-sm transition-transform">
                                    <img v-if="messageAvatarUrl(msg)"
                                        :src="messageAvatarUrl(msg)" class="w-full h-full object-cover">
                                    <img v-else-if="legacyAvatarUrl(msg)" :src="legacyAvatarUrl(msg)"
                                        class="w-full h-full object-cover"
                                        title="Fallback to user avatar for legacy messages">
                                    <div v-else
                                        class="w-full h-full bg-gradient-to-br from-primary-500 to-primary-600 flex items-center justify-center text-xs text-white">
                                        {{ (msg.name || user.name || 'U').charAt(0) }}
                                    </div>
                                </div>
                                <div v-if="!characterAvatarUrl"
                                    class="w-9 h-9 rounded-full bg-gradient-to-br from-primary-500 to-primary-600 flex items-center justify-center text-xs font-bold text-white border border-gray-200 shadow-sm transition-transform">
                                    {{ characterInitial }}
                                </div>
                                <img v-else :src="characterAvatarUrl"
                                    class="w-9 h-9 rounded-full object-cover border border-gray-200 shadow-sm transition-transform">
                                <span class="msg-floor-num" aria-hidden="true">{{ index + 1 }}</span>
                            </div>

                            <div
                                :class="['flex flex-col min-w-0', settings.immersiveMode ? 'immersive-message-column' : '', messageUsesWideLayout(msg) ? 'flex-1 w-full' : '', msg.isSelf ? 'items-end' : 'items-start']">
                                <!-- In immersive mode the avatar column is gone, so the floor
                                     number rides the top edge of the text column instead,
                                     aligned to the bubble's side (the column's items-start/end
                                     does the aligning). A quiet marker: it is there for
                                     reference, not to be read line by line. -->
                                <span v-if="settings.immersiveMode" class="msg-floor-num msg-floor-num--immersive"
                                    aria-hidden="true">{{ index + 1 }}</span>
                                <!-- Name + candidate switcher. The switcher used to sit inside the
                                     action bar, but 7 items at the 44px touch pitch cannot fit a phone
                                     width on one line. It rides the name row's free space instead: the
                                     bar stays aligned to the bubble's left edge with every action one tap
                                     away, and the bubble swipe gesture is unchanged. -->
                                <div v-if="!settings.immersiveMode || (msg.role === 'assistant' && index === chatHistory.length - 1 && msg.swipes && msg.swipes.length > 1 && !isConversationBusy)"
                                    :class="['flex items-center gap-2 mb-1 select-none', settings.immersiveMode ? 'w-fit' : 'w-full', msg.isSelf ? 'flex-row-reverse' : '']">
                                    <div v-show="!settings.immersiveMode"
                                        :class="['text-[10px] font-bold text-gray-600 px-1.5 py-0.5 rounded-md bg-white/50 backdrop-blur-sm border border-white/20 w-fit shadow-sm truncate max-w-[150px] md:max-w-[250px] msg-name-tag rph-acrylic-wide', msg.shouldAnimate ? 'animate-message-fade-in' : '']">
                                        {{ msg.name || (msg.role === 'user' ? user.name : (currentCharacter?.name || 'Unknown')) }}
                                    </div>
                                    <div v-if="msg.role === 'assistant' && index === chatHistory.length - 1 && msg.swipes && msg.swipes.length > 1 && !isConversationBusy"
                                        :class="['message-switcher', settings.immersiveMode ? '' : 'ml-auto']">
                                        <button type="button" @click="swipePrev(index)"
                                            :disabled="msg.activeSwipeIndex <= 0"
                                            class="message-switcher-button"
                                            title="上一个候选" aria-label="上一个候选">
                                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"></path>
                                            </svg>
                                        </button>
                                        <span class="message-action-swipe-counter">{{ msg.activeSwipeIndex + 1 }}/{{ msg.swipes.length }}</span>
                                        <button type="button" @click="swipeNext(index)"
                                            :disabled="msg.activeSwipeIndex >= msg.swipes.length - 1"
                                            class="message-switcher-button"
                                            title="下一个候选" aria-label="下一个候选">
                                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                                            </svg>
                                        </button>
                                    </div>
                                </div>
                                <!-- Message Bubble -->
                                <div class="group relative"
                                    :class="{'w-full': messageUsesWideLayout(msg)}"
                                    @touchstart="onBubbleTouchStart($event, index)"
                                    @touchcancel="onBubbleTouchCancel($event, index)">
                                    <div
                                        :class="['p-0 rounded-2xl shadow-sm text-sm md:text-base leading-relaxed overflow-hidden',
                                        msg.shouldAnimate && !(msg.role === 'assistant' && msg.reasoning) ? 'animate-message-in' : '',
                                        messageUsesWideLayout(msg) ? 'w-full' : '',
                                        msg.role === 'user' ? (msg.isSelf ? 'bg-blue-50/85 text-gray-900 shadow-[0_4px_12px_rgba(59,130,246,0.1)] border border-primary-300/50' : 'bg-white/70 text-gray-800 border border-white/40 shadow-card') :
                                        msg.role === 'system' ? 'bg-red-50/70 text-red-800 border border-red-200/40' :
                                        msg.isError ? 'bg-red-50/80 text-red-800 border border-red-300/50' :
                                        'bg-white/70 text-gray-800 border border-white/40 shadow-card',
                                        'backdrop-blur-md glass-stabilize msg-bubble-glass']">

                                        <!-- Attached image thumbnails (user messages) -->
                                        <div v-if="msg.role === 'user' && Array.isArray(msg.imageAttachments) && msg.imageAttachments.length"
                                            :class="['grid gap-1.5 p-1.5', msg.imageAttachments.length === 1 ? 'grid-cols-1 w-fit' : 'grid-cols-2 w-[min(24rem,78vw)]']">
                                            <img v-for="(image, imageIndex) in msg.imageAttachments" :key="imageIndex"
                                                :src="image.dataUrl" :alt="`图片 ${imageIndex + 1}`"
                                                :class="['block rounded-xl bg-white', msg.imageAttachments.length === 1 ? 'justify-self-start w-auto max-w-[min(24rem,78vw)] h-auto max-h-[26rem] object-contain' : ('w-full ' + (msg.imageAttachments.length === 3 && imageIndex === 0 ? 'col-span-2 h-48 object-cover' : 'h-36 object-cover'))]" />
                                        </div>

                                        <div v-if="msg.isEditing_Message"
                                            class="relative z-10 animate-fade-in w-full p-3 md:p-4">
                                            <textarea v-model="msg.editMessageContent"
                                                :style="{ height: (msg.editMessageHeight || 160) + 'px' }"
                                                class="w-full min-h-[88px] max-h-[70vh] p-3 text-sm text-gray-700 bg-white/50 backdrop-blur-md rounded-xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-primary-400 focus:bg-white transition-all shadow-inner resize-y custom-scrollbar"
                                                placeholder="编辑消息..."></textarea>
                                            <div class="flex justify-end space-x-2 mt-3">
                                                <button @click="cancelEditMessage(index)"
                                                    class="px-4 py-2.5 text-xs font-bold text-gray-500 bg-white/80 hover:bg-white border border-gray-200 rounded-lg shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-gray-200 hit-expand [--hit-out:-4px]">
                                                    取消
                                                </button>
                                                <button @click="saveEditMessage(index)"
                                                    class="px-4 py-2.5 text-xs font-bold text-white bg-primary-500 hover:bg-primary-600 rounded-lg shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-primary-500 hit-expand [--hit-out:-4px]">
                                                    保存
                                                </button>
                                            </div>
                                        </div>
                                        <div v-else-if="msg.isTriggered && !msg.showRaw" @click="msg.showRaw = true"
                                            class="px-4 py-3 flex items-center space-x-2 text-primary-800/80 select-none cursor-pointer hover:bg-primary-50 transition-colors"
                                            :title="msg.content">
                                            <svg class="w-5 h-5 animate-pulse" fill="none" stroke="currentColor"
                                                viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                    d="M13 10V3L4 14h7v7l9-11h-7z"></path>
                                            </svg>
                                            <span class="font-bold text-sm">触发了卡片交互 <span
                                                    class="text-[10px] opacity-60 ml-1"></span></span>
                                        </div>
                                        <div v-else-if="msg.isTriggered && msg.showRaw" @click="msg.showRaw = false"
                                            class="cursor-pointer hover:opacity-80 transition-opacity" title="点击收起">
                                            <div class="markdown-body"
                                                :style="settings.fontSize ? { fontSize: settings.fontSize + 'px' } : {}"
                                                v-html="renderMarkdown(msg.content, msg.role, false, !isMessageThinkingOrRunning(msg))">
                                            </div>
                                        </div>

                                        <div v-else class="message-content-wrapper"
                                            :class="{'w-full': messageUsesWideLayout(msg)}">
                                                                                        <!-- Unified Summary Timeline Part -->
                                            <div v-if="hasThinkingOrTools(msg)" class="native-thinking-wrapper">
                                                <div class="cot-ui native-thinking-card summary-timeline-card"
                                                    :class="{ 'is-live': isMessageThinkingOrRunning(msg), 'is-open': isThinkingSummaryOpen(msg) }">
                                                    <button type="button" class="cot-header native-thinking-header justify-between"
                                                        @click="toggleThinkingSummary(msg)">
                                                        <div class="flex items-center min-w-0">
                                                            <span v-if="isMessageThinkingOrRunning(msg)" class="live-dots thinking-summary-dots mr-2" aria-hidden="true"><i></i><i></i><i></i></span>
                                                            <svg v-else class="w-3.5 h-3.5 mr-2 flex-shrink-0 thinking-summary-bulb" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                                    d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 006 8c0 1.3.5 2.6 1.5 3.5.8.8 1.3 1.5 1.5 2.5M9 18h6M10 22h4">
                                                                </path>
                                                            </svg>
                                                            <span class="text-sm font-bold truncate">Thinking</span>
                                                        </div>
                                                        <svg class="w-3.5 h-3.5 ml-2 opacity-60 chevron" fill="none"
                                                            stroke="currentColor" viewBox="0 0 24 24">
                                                            <path stroke-linecap="round" stroke-linejoin="round"
                                                                stroke-width="2" d="M19 9l-7 7-7-7"></path>
                                                        </svg>
                                                    </button>
                                                    <div class="cot-body native-thinking-body"
                                                        :class="{ 'is-open': isThinkingSummaryOpen(msg) }">
                                                        <div class="cot-inner native-thinking-inner">
                                                            <div class="relative pl-6 border-l border-gray-300/90 space-y-7 py-1 ml-3.5 pt-4 pb-4 pr-4">
                                                                <div v-for="step in getTimelineSteps(msg)" :key="step.id" class="relative group/step">
                                                                    <!-- Marker Node -->
                                                                    <div class="absolute -left-[38px] top-0 flex items-center justify-center w-7 h-5">
                                                                        <div class="w-3 h-3 rounded-full bg-white border-2 border-gray-400/80 shadow-sm transition-all group-hover/step:border-primary-500"
                                                                            :class="{ 'border-red-300': step.status === 'error' && !step.cancelled, 'border-primary-400': step.status === 'running' || step.status === 'receiving' }">
                                                                        </div>
                                                                    </div>

                                                                    <!-- Content Box -->
                                                                    <div class="flex flex-col min-w-0">
                                                                        <div v-if="step.isReason" class="text-sm font-bold text-gray-700 leading-relaxed select-text whitespace-normal break-words">
                                                                            {{ step.title }}
                                                                        </div>
                                                                        <!-- Motion plan P3: was a native <details>; the button + settings-collapse grid folds the step body. -->
                                                                        <div v-else class="group/detail">
                                                                        <button type="button" class="details-trigger list-none outline-none cursor-pointer flex items-center justify-between gap-3 text-gray-500 text-xs leading-relaxed select-none hover:text-gray-900 transition-colors"
                                                                            :aria-expanded="isStepDetailOpen(index, step.id)" @click="toggleStepDetail(msg, index, step.id)">
                                                                                <div class="flex items-center gap-2 min-w-0">
                                                                                    <span class="timeline-step-title-row text-sm font-bold text-gray-700 select-none">
                                                                                        <span class="timeline-step-title-text">{{ step.title }}</span>
                                                                                        <span v-if="step.type === 'thinking'" class="timeline-step-count">{{ step.charCount }} 字</span>
                                                                                        <span v-if="step.isLive || (step.type === 'tool' && step.status !== 'done' && step.status !== 'error')" class="timeline-tool-title-flow" aria-hidden="true">{{ step.type === 'thinking' ? (step.title + ' ' + step.charCount + ' 字') : step.title }}</span>
                                                                                    </span>
                                                                                    <svg v-if="step.status === 'done'" class="w-4 h-4 text-green-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path>
                                                                                    </svg>
                                                                                    <span v-if="step.status === 'error'" class="border rounded px-1.5 py-0.5 text-[9px] font-semibold whitespace-nowrap" :class="step.cancelled ? 'bg-amber-50/70 text-amber-800 border-amber-100' : 'bg-red-50 text-red-700 border-red-100'">{{ step.cancelled ? '已中止' : '失败' }}</span>
                                                                                </div>
                                                                                <span class="text-[10px] text-primary-500 opacity-60 group-hover/detail:opacity-100 flex items-center gap-0.5 font-bold whitespace-nowrap flex-shrink-0 ml-auto">
                                                                                    详情
                                                                                    <svg class="w-2.5 h-2.5 transform transition-transform" :class="{ 'rotate-180': isStepDetailOpen(index, step.id) }" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                                                                                    </svg>
                                                                                </span>
                                                                            </button>
                                                                        <div class="settings-collapse" :class="{ 'is-open': isStepDetailOpen(index, step.id) }">
                                                                        <div class="settings-collapse__inner">
                                                                        <div class="settings-collapse__content">
                                                                            <div class="mt-2 bg-gray-50 border border-gray-100/60 rounded-xl p-3 text-[13px] text-gray-700 overflow-x-auto custom-scrollbar shadow-inner select-text"
                                                                                :class="{ 'timeline-thinking-detail': step.type === 'thinking' }">
                                                                                <div v-if="step.type === 'thinking'" class="markdown-body"
                                                                                    :style="settings.fontSize ? { fontSize: (settings.fontSize - 1.5) + 'px' } : {}"
                                                                                    v-html="renderMarkdown(step.text, 'assistant', true)">
                                                                                </div>
                                                                                <div v-else class="tool-call-detail flex flex-col gap-3 text-[13px]">
                                                                                    <div class="flex justify-between items-center text-[13px] border-b border-gray-200 pb-2">
                                                                                        <span>调用标签: <code class="font-mono bg-white px-1 border rounded text-primary-600">&lt;{{ step.toolCall.callName }}&gt;</code></span>
                                                                                        <span class="text-gray-400 font-semibold">{{ getToolCallModeText(step.toolCall) }}</span>
                                                                                    </div>
                                                                                    <div class="flex flex-col gap-1.5">
                                                                                        <span class="text-xs font-semibold text-gray-500">参数输入:</span>
                                                                                        <pre class="bg-gray-50 p-3 rounded-lg border border-gray-200 font-mono text-[13px] leading-relaxed text-gray-800 whitespace-pre-wrap max-h-40 overflow-y-auto custom-scrollbar break-all selectable-text">{{ step.toolCall.query }}</pre>
                                                                                    </div>
                                                                                    <div v-if="step.toolCall.error" class="border rounded-lg p-3 mt-1 font-mono text-[13px] leading-relaxed" :class="step.cancelled ? 'text-amber-800 bg-amber-50/70 border-amber-100' : 'text-red-600 bg-red-50 border-red-100'">
                                                                                        {{ step.toolCall.error }}
                                                                                    </div>
                                                                                    <div v-else-if="step.toolCall.resultText" class="flex flex-col gap-1.5 mt-1">
                                                                                        <span class="text-xs font-semibold text-gray-500">执行输出:</span>
                                                                                        <pre class="bg-gray-50 p-3 rounded-lg border border-gray-200 font-mono text-[13px] leading-relaxed text-gray-800 whitespace-pre-wrap max-h-56 overflow-y-auto custom-scrollbar break-all selectable-text">{{ step.toolCall.resultText }}</pre>
                                                                                    </div>
                                                                                </div>
                                                                            </div>
                                                                        </div>
                                                                        </div>
                                                                        </div>
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            <!-- Active Tool Calls -->
                                            <div v-if="msg.role === 'assistant' && activeToolContinuationMessageId === msg.id && (isGenerating || isRemoteGenerating) && !activeToolContinuationHasResponse && !isThinking"
                                                class="active-tool-waiting">
                                                <div class="typing-indicator scale-125">
                                                    <span></span><span></span><span></span>
                                                </div>
                                                <generation-timer v-if="isGenerating" :wait-time="currentWaitTime"
                                                    :estimated-time="estimatedGenerationTime"
                                                    :remote-estimated-time="remoteEstimatedTime"
                                                    :remote="isRemoteGenerating"
                                                    :hint="waitHint"></generation-timer>
                                            </div>
                                            <!-- UI-template panels. With the status dock on for this card they
                                                 render in the dock instead (StatusDockSheet.vue); the failure strip
                                                 below stays here because it is small and carries the retry. -->
                                            <div v-if="!statusDockEnabled && msg.role === 'assistant' && msg.uiTemplateBlocks && msg.uiTemplateBlocks.top && msg.uiTemplateBlocks.top.length"
                                                class="ui-template-message-block ui-template-message-block-top">
                                                <div v-for="(html, tIndex) in msg.uiTemplateBlocks.top"
                                                    :key="'msg-ui-top-' + index + '-' + tIndex"
                                                    class="w-full ui-template-render" @click="handleUiTemplateClick">
                                                    <ui-template-frame :html="html"></ui-template-frame>
                                                </div>
                                            </div>
                                            <div v-if="!statusDockEnabled && msg.role === 'assistant' && uiTemplateUpdateStatus.state === 'running' && uiTemplateUpdateStatus.targetMessageId === msg.id && activeUiTemplates.some(t => t.placement === 'top')"
                                                class="ui-template-message-block ui-template-message-block-top">
                                                <ui-template-pending></ui-template-pending>
                                            </div>
                                            <div v-if="msg.role === 'assistant' && uiTemplateUpdateStatus.state === 'error' && uiTemplateUpdateStatus.targetMessageId === msg.id"
                                                class="ui-template-message-block ui-template-message-block-top">
                                                <div
                                                    class="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold shadow-sm border bg-rose-50 border-rose-200 text-rose-700">
                                                    <svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor"
                                                        viewBox="0 0 24 24">
                                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z">
                                                        </path>
                                                    </svg>
                                                    <span class="truncate">变量分析失败：{{ uiTemplateUpdateStatus.message }}</span>
                                                    <button type="button" @click="updateUiTemplatesFromChat({ manual: true, targetMessageId: msg.id })"
                                                        class="ml-auto flex-shrink-0 px-2 py-0.5 rounded-lg bg-rose-100 text-rose-700 hover:bg-rose-200 transition-colors hit-expand [--hit-out:-10px]">
                                                        重试
                                                    </button>
                                                </div>
                                            </div>
                                            <!-- CoT Part -->
                                            <!-- Main Part -->
                                            <template v-if="parseMessageCot(msg).main">
                                                <template
                                                    v-if="index === chatHistory.length - 1 && (isGenerating || isRemoteGenerating)">
                                                    <!-- With the status dock on for this card, the standalone HTML
                                                         documents in the reply go to the dock (renderMarkdownDocked) and the
                                                         "building UI" spinner goes with them: the dock shows its own. -->
                                                    <div v-if="!statusDockEnabled && processMainContent(parseMessageCot(msg).main, true).text"
                                                        class="markdown-body"
                                                        :style="settings.fontSize ? { fontSize: settings.fontSize + 'px' } : {}"
                                                        v-html="renderMarkdown(processMainContent(parseMessageCot(msg).main, true).text, msg.role, false, !isMessageThinkingOrRunning(msg))">
                                                    </div>
                                                    <div v-else-if="statusDockEnabled"
                                                        class="markdown-body"
                                                        :style="settings.fontSize ? { fontSize: settings.fontSize + 'px' } : {}"
                                                        v-html="statusDockMainHtml(msg, true)">
                                                    </div>
                                                    <div v-if="!statusDockEnabled && processMainContent(parseMessageCot(msg).main, true).showSpinner"
                                                        class="flex flex-col items-center justify-center p-8 w-full mt-2 gap-4 opacity-90">
                                                        <div class="ui-build-dots" aria-hidden="true"><i></i><i></i><i></i></div>
                                                        <span
                                                            class="text-[16px] font-bold tracking-wider text-blue-600/80">正在构建
                                                            UI 界面</span>
                                                    </div>
                                                </template>
                                                <template v-else>
                                                    <div v-if="!statusDockEnabled" class="markdown-body"
                                                        :style="settings.fontSize ? { fontSize: settings.fontSize + 'px' } : {}"
                                                        v-html="renderMarkdown(processMainContent(parseMessageCot(msg).main, false).text, msg.role, false, !isMessageThinkingOrRunning(msg))">
                                                    </div>
                                                    <template v-else>
                                                        <div v-if="statusDockMainHasBody(msg)" class="markdown-body"
                                                            :style="settings.fontSize ? { fontSize: settings.fontSize + 'px' } : {}"
                                                            v-html="statusDockMainHtml(msg, false)">
                                                        </div>
                                                        <!-- A reply that was nothing but cards would leave an empty
                                                             bubble — the line stands in for the cards the dock took. A
                                                             reply that merely renders to nothing (no card left for the
                                                             dock) stays what it is, and an error reply always shows
                                                             its text. -->
                                                        <div v-else-if="statusDockFloorHasCards(msg)" class="markdown-body">
                                                            <span class="status-dock-blank-row text-gray-400">仅有状态栏 · 已收进状态栏坞</span>
                                                        </div>
                                                    </template>
                                                </template>
                                            </template>

                                            <!-- Sys Instruction Part -->
                                            <div v-if="parseMessageCot(msg).sys"
                                                class="mt-2 mx-4 mb-3 p-3 bg-gradient-to-r from-gray-50/80 to-gray-100/50 backdrop-blur-sm rounded-xl border border-gray-200/60 shadow-sm flex flex-col gap-1.5 relative overflow-hidden group/sys">
                                                <div class="absolute inset-0 bg-white/40 pointer-events-none"></div>
                                                <div
                                                    class="flex items-center text-gray-500 font-bold text-xs uppercase tracking-wider relative z-10">
                                                    <svg class="w-3.5 h-3.5 mr-1" fill="none" stroke="currentColor"
                                                        viewBox="0 0 24 24">
                                                        <path stroke-linecap="round" stroke-linejoin="round"
                                                            stroke-width="2"
                                                            d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z">
                                                        </path>
                                                    </svg>
                                                    临时指令
                                                </div>
                                                <div class="text-gray-600 leading-relaxed font-medium markdown-body relative z-10"
                                                    :style="settings.fontSize ? { fontSize: (settings.fontSize - 1) + 'px' } : { fontSize: '13px' }"
                                                    v-html="renderMarkdown(parseMessageCot(msg).sys, 'user', true, !isMessageThinkingOrRunning(msg))">
                                                </div>
                                            </div>
                                            <div v-if="!statusDockEnabled && msg.role === 'assistant' && msg.uiTemplateBlocks && msg.uiTemplateBlocks.bottom && msg.uiTemplateBlocks.bottom.length"
                                                class="ui-template-message-block ui-template-message-block-bottom">
                                                <div v-for="(html, tIndex) in msg.uiTemplateBlocks.bottom"
                                                    :key="'msg-ui-bottom-' + index + '-' + tIndex"
                                                    class="w-full ui-template-render" @click="handleUiTemplateClick">
                                                    <ui-template-frame :html="html"></ui-template-frame>
                                                </div>
                                            </div>
                                            <div v-if="!statusDockEnabled && msg.role === 'assistant' && uiTemplateUpdateStatus.state === 'running' && uiTemplateUpdateStatus.targetMessageId === msg.id && activeUiTemplates.some(t => t.placement === 'bottom')"
                                                class="ui-template-message-block ui-template-message-block-bottom">
                                                <ui-template-pending></ui-template-pending>
                                            </div>
                                        </div>
                                    </div>

                                    <!-- Message Actions -->
                                    <div v-if="!msg.isEditing_Message && !isMessageThinkingOrRunning(msg) && !(index === chatHistory.length - 1 && !msg.isSelf && (isGenerating || isRemoteGenerating)) && !(msg.isSelf && isConversationBusy && !chatHistory.slice(index + 1).some(m => m.isSelf))"
                                        :class="['message-action-bar absolute bottom-0 -mb-11 md:-mb-12 flex flex-nowrap items-center opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity duration-200 rph-acrylic-wide', msg.isSelf ? 'right-0' : 'left-0']">
                                        <button v-if="index === chatHistory.length - 1"
                                            @click="regenerateMessage(index)"
                                            class="message-action-button"
                                            title="重新生成（追加候选）">
                                            <svg class="w-3.5 h-3.5 md:w-4 md:h-4" fill="none" stroke="currentColor"
                                                viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                    d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15">
                                                </path>
                                            </svg>
                                        </button>
                                        <button @click="editMessage(index)"
                                            class="message-action-button"
                                            title="编辑">
                                            <svg class="w-3.5 h-3.5 md:w-4 md:h-4" fill="none" stroke="currentColor"
                                                viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                    d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z">
                                                </path>
                                            </svg>
                                        </button>
                                        <button @click="copyMessage(msg.content)"
                                            class="message-action-button"
                                            title="复制">
                                            <svg class="w-3.5 h-3.5 md:w-4 md:h-4" fill="none" stroke="currentColor"
                                                viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                    d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z">
                                                </path>
                                            </svg>
                                        </button>
                                        <button v-if="msg.role === 'assistant' && settings.ttsEnabled && ttsStatus.available && !isMessageThinkingOrRunning(msg) && ttsSpeakTextFor(msg)"
                                            @click="toggleSpeakMessage(index)"
                                            :disabled="ttsPlayingMessageId !== null && ttsPlayingMessageId !== msg.id"
                                            class="message-action-button"
                                            :class="{ 'message-action-button--active': ttsPlayingMessageId === msg.id }"
                                            :title="ttsPlayingMessageId === msg.id ? '停止朗读' : '朗读'">
                                            <svg v-if="ttsPlayingMessageId === msg.id" class="w-3.5 h-3.5 md:w-4 md:h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                <rect x="6" y="6" width="12" height="12" rx="2"></rect>
                                            </svg>
                                            <svg v-else class="w-3.5 h-3.5 md:w-4 md:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5L6 9H2v6h4l5 4V5zM15.54 8.46a5 5 0 010 7.07M19.07 4.93a10 10 0 010 14.14"></path>
                                            </svg>
                                        </button>
                                        <button v-if="msg.role === 'assistant'" @click="createStoryBranch(index)"
                                            :disabled="storyBranchSwitching"
                                            class="message-action-button"
                                            title="从这里分支" aria-label="从这里创建分支">
                                            <svg class="w-3.5 h-3.5 md:w-4 md:h-4" fill="none" stroke="currentColor"
                                                viewBox="0 0 24 24" aria-hidden="true">
                                                <use href="#icon-story-branch"></use>
                                            </svg>
                                        </button>
                                        <button v-if="msg.role === 'assistant' && msg.uiTemplateBlocks && (msg.uiTemplateBlocks.top?.length || msg.uiTemplateBlocks.bottom?.length) && settings.uiTemplateEnabled && uiTemplateUpdateStatus.state !== 'running'"
                                            @click="updateUiTemplatesFromChat({ manual: true, targetMessageId: msg.id })"
                                            class="message-action-button"
                                            title="重试变量分析">
                                            <svg class="w-3.5 h-3.5 md:w-4 md:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/>
                                            </svg>
                                        </button>
                                        <button @click="deleteMessage(index)"
                                            class="message-action-button message-action-button--danger"
                                            title="删除">
                                            <svg class="w-3.5 h-3.5 md:w-4 md:h-4" fill="none" stroke="currentColor"
                                                viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                    d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16">
                                                </path>
                                            </svg>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    </template>
                    <div v-if="chatBottomSpacerHeight > 0" aria-hidden="true" :style="{ height: chatBottomSpacerHeight + 'px' }"></div>
                    </template>

                    <!-- Typing Indicator -->
                    <div v-if="(isGenerating || isRemoteGenerating) && !isReceiving && !isThinking && !hasActiveToolInlineWork"
                        :class="['flex w-full', settings.immersiveMode ? 'immersive-message-row justify-start' : 'justify-start']">
                        <div
                            :class="['flex flex-row', settings.immersiveMode ? 'immersive-message-shell max-w-[99%]' : 'max-w-[99%] md:max-w-[75%] lg:max-w-[70%]']">
                            <div v-show="!settings.immersiveMode" class="flex-shrink-0 animate-message-in"
                                style="animation-delay: 100ms;">
                                <div v-if="!characterAvatarUrl"
                                    class="w-9 h-9 rounded-full mr-1.5 bg-gradient-to-br from-primary-500 to-primary-600 flex items-center justify-center text-xs font-bold text-white shadow-sm">
                                    {{ characterInitial }}
                                </div>
                                <img v-else :src="characterAvatarUrl"
                                    class="w-9 h-9 rounded-full object-cover mr-1.5 border border-gray-200 shadow-sm">
                            </div>
                            <div :class="['flex flex-col min-w-0 items-start', settings.immersiveMode ? 'immersive-message-column' : '']">
                                <div v-show="!settings.immersiveMode"
                                    class="text-[10px] font-bold text-gray-600 mb-1 select-none px-1.5 py-0.5 rounded-md bg-white/50 backdrop-blur-sm border border-white/20 w-fit shadow-sm mr-auto ml-1 truncate max-w-[150px] md:max-w-[250px] msg-name-tag rph-acrylic-wide animate-message-in"
                                    style="animation-delay: 100ms;">
                                    {{ currentCharacter.name }}
                                </div>
                                <div :class="['min-w-[150px] min-h-[4.5rem] px-6 py-4 rounded-2xl bg-white/70 backdrop-blur-md glass-stabilize border border-white/40 shadow-card flex flex-col items-center justify-center gap-2 transition-all duration-500 typing-bubble rph-glass rph-acrylic animate-message-in', settings.immersiveMode ? '' : 'rounded-tl-none']"
                                    style="animation-delay: 100ms;">
                                    <div class="typing-indicator scale-125">
                                        <span></span><span></span><span></span>
                                    </div>
                                    <generation-timer v-if="isGenerating" :wait-time="currentWaitTime"
                                        :estimated-time="estimatedGenerationTime"
                                        :remote-estimated-time="remoteEstimatedTime"
                                        :remote="isRemoteGenerating"
                                        :hint="waitHint"></generation-timer>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
</template>

<script>
import { inject, ref, computed, toValue } from "vue";
import { UiTemplateFrame } from "../../modules/ui-template-frame.mjs";
// Reduced-motion singleton (motion plan P0): the swipe spring-back and the
// candidate fly-in choreography must land instantly when the user opted out.
import { prefersReducedMotion } from "../../modules/motion-preference.mjs";
import { isDefaultAvatar } from "../../modules/utils.mjs";
import GenerationTimer from "../common/GenerationTimer.vue";
import UiTemplatePending from "../common/UiTemplatePending.vue";
// 2026-08-28 Phase 1.6: shared components are declared locally now that the
// app-level global registration workaround has been removed.
export default {
  components: { UiTemplateFrame, GenerationTimer, UiTemplatePending },
  setup() {
    const ctx = inject("appContext");
    // 2026-12-22 (the maintainer's call): the built-in placeholder avatar
    // renders as the name's first letter everywhere, never as the gray
    // image. app.mjs resolves the placeholder to '' in currentCharacterAvatar,
    // so every binding on it falls to a letter fallback; the helpers below do
    // the same for the per-message and legacy user avatars.
    const characterAvatarUrl = computed(() => {
        const raw = toValue(ctx.currentCharacterAvatar);
        return typeof raw === 'string' && raw !== '' ? raw : '';
    });
    const characterInitial = computed(() => (toValue(ctx.currentCharacter)?.name || '?').charAt(0).toUpperCase());
    const messageAvatarUrl = (msg) => {
        const raw = msg?.avatar || (msg?.isSelf ? toValue(ctx.user)?.avatar : null);
        return typeof raw === 'string' && raw !== '' && !isDefaultAvatar(raw) ? raw : '';
    };
    const legacyAvatarUrl = (msg) => {
        const raw = !msg?.avatar && !msg?.isSelf ? toValue(ctx.user)?.avatar : null;
        return typeof raw === 'string' && raw !== '' && !isDefaultAvatar(raw) ? raw : '';
    };
    // Swipe-gesture local state (M3): horizontal drag on the last-floor bubble with
    // ST-style animation. The bubble transform is applied IMPERATIVELY via DOM style
    // (no Vue re-render per move frame — smooth 60fps drag), and cleared with a CSS
    // transition for the spring-back. Guards exclude multi-touch, vertical scrolling,
    // and text-selection / interactive elements inside the bubble.
    let bubbleTouch = null;   // { index, x, y, time, el, decided }
    let dragging = null;      // { index, dx } while the horizontal drag is active
    // Detach handle for the imperative move/end listeners of the active touch
    // (null while no gesture owns them); lets the "vertical wins" decision hand
    // the gesture back to native scrolling immediately.
    let bubbleGestureDetach = null;
    const canSwipeGesture = (msg, index) => {
      if (!msg || msg.role !== 'assistant') return false;
      const hist = ctx.chatHistory && ctx.chatHistory.value ? ctx.chatHistory.value : (Array.isArray(ctx.chatHistory) ? ctx.chatHistory : null);
      if (!hist || index !== hist.length - 1) return false;
      // 2026-09-24 maintainer feedback: left swipe MEANS regenerate, so the
      // gesture engages on any last-floor assistant message — including a
      // single-candidate (1/1) or fresh reply without a swipes array yet.
      // Right swipe simply rubber-bands there (no previous candidate).
      const busy = ctx.isConversationBusy && ctx.isConversationBusy.value;
      if (busy) return false;
      return true;
    };
    // Motion plan P3: the per-step <details> became button[aria-expanded] +
    // the settings-collapse grid. Open state is per rendered step key; opening
    // one keeps the old toggle bookkeeping (hasOpenedSummaryDetail + save).
    const openStepDetailKeys = ref(new Set());
    const stepDetailKey = (msgIndex, stepId) => `${msgIndex}:${stepId}`;
    const isStepDetailOpen = (msgIndex, stepId) => openStepDetailKeys.value.has(stepDetailKey(msgIndex, stepId));
    const toggleStepDetail = (message, msgIndex, stepId) => {
      const key = stepDetailKey(msgIndex, stepId);
      const next = new Set(openStepDetailKeys.value);
      if (next.has(key)) { next.delete(key); }
      else {
        next.add(key);
        // Same bookkeeping the old @toggle handler ran on open.
        if (message && !message.hasOpenedSummaryDetail) {
          message.hasOpenedSummaryDetail = true;
          if (message.isSummaryOpen === undefined && ctx.isMessageThinkingOrRunning
              && ctx.isMessageThinkingOrRunning(message)) message.isSummaryOpen = true;
          if (ctx.saveChatHistoryNow) ctx.saveChatHistoryNow();
        }
      }
      openStepDetailKeys.value = next;
    };

    // Safe edge math for messages whose swipes array may be absent (1/1):
    // a missing array counts as exactly one candidate.
    const swipeCandidateCount = (msg) => Array.isArray(msg.swipes) ? msg.swipes.length : 1;
    const swipeActiveIndex = (msg) => Number.isInteger(msg.activeSwipeIndex) ? msg.activeSwipeIndex : 0;
    const setBubbleTransform = (el, dx, animate) => {
      if (!el) return;
      if (prefersReducedMotion()) {
        // Motion plan P0: land in place immediately — clear the inline styles
        // so the bubble returns to its stylesheet-driven state with no glide.
        el.style.transition = '';
        el.style.transform = dx === 0 ? '' : `translateX(${dx}px)`;
        return;
      }
      el.style.transition = animate ? 'transform 260ms cubic-bezier(0.22, 0.61, 0.36, 1)' : 'none';
      el.style.transform = dx === 0 ? '' : `translateX(${dx}px)`;
      if (dx === 0 && animate) setTimeout(() => { el.style.transition = ''; el.style.transform = ''; }, 300);
    };
    const onBubbleTouchStart = (event, index) => {
      const msg = ctx.chatHistory && ctx.chatHistory.value ? ctx.chatHistory.value[index] : (Array.isArray(ctx.chatHistory) ? ctx.chatHistory[index] : null);
      if (!canSwipeGesture(msg, index)) return;
      if (!event.touches || event.touches.length !== 1) return;
      const t = event.touches[0];
      const target = t.target;
      // text selection / link taps inside the bubble must not trigger swipes
      if (target && target.closest && target.closest('a, button, details, summary, textarea, input, select, [contenteditable]')) return;
      const sel = window.getSelection && window.getSelection();
      if (sel && sel.type === 'Range') return;
      const bubbleEl = event.currentTarget;
      bubbleTouch = { index, x: t.clientX, y: t.clientY, time: Date.now(), el: bubbleEl, decided: false };
      // Attach move/end listeners IMPERATIVELY and NON-PASSIVE: the browser only
      // lets a touch gesture own preventDefault while the first move is still
      // cancelable — template-bound Vue listeners proved too late on device.
      // preventDefault stays OFF until the gesture is decided as a horizontal
      // swipe: an unconditional one here killed native scrolling for every
      // touch that started on the bubble (device regression 2026-09-24).
      const onMove = (ev) => { if (bubbleTouch && bubbleTouch.decided && ev.cancelable) ev.preventDefault(); onBubbleTouchMove(ev, index); };
      const onEnd = (ev) => {
        if (bubbleGestureDetach) bubbleGestureDetach();
        onBubbleTouchEnd(ev, index);
      };
      const onCancel = (ev) => {
        if (bubbleGestureDetach) bubbleGestureDetach();
        onBubbleTouchCancel(ev, index);
      };
      bubbleGestureDetach = () => {
        bubbleEl.removeEventListener('touchmove', onMove);
        bubbleEl.removeEventListener('touchend', onEnd);
        bubbleEl.removeEventListener('touchcancel', onCancel);
        bubbleGestureDetach = null;
      };
      bubbleEl.addEventListener('touchmove', onMove, { passive: false });
      bubbleEl.addEventListener('touchend', onEnd, { passive: false });
      bubbleEl.addEventListener('touchcancel', onCancel, { passive: false });
    };
    const onBubbleTouchMove = (event, index) => {
      if (!bubbleTouch || bubbleTouch.index !== index) return;
      const t = event.touches && event.touches[0];
      if (!t) return;
      const dx = t.clientX - bubbleTouch.x;
      const dy = t.clientY - bubbleTouch.y;
      // decide once per gesture whether this is a horizontal swipe
      if (!bubbleTouch.decided) {
        if (Math.abs(dx) < 12) return; // jitter band
        if (Math.abs(dy) > Math.abs(dx)) {
          // vertical scroll wins: detach our non-passive listeners right away so
          // the browser scrolls natively (no more preventDefault from our side)
          if (bubbleGestureDetach) bubbleGestureDetach();
          bubbleTouch = null;
          return;
        }
        const histArr = ctx.chatHistory.value || ctx.chatHistory; const msg = histArr[index];
        // Both directions are always live: crossing an edge switches mode —
        // left past the last candidate arms "regenerate" (ST behavior),
        // right at the first candidate rubber-bands and does nothing on release.
        const goingNext = dx < 0;
        const atEdge = goingNext ? swipeActiveIndex(msg) >= swipeCandidateCount(msg) - 1 : swipeActiveIndex(msg) <= 0;
        bubbleTouch.decided = true;
        dragging = { index, dx: 0 };
        if (event.cancelable) event.preventDefault();
      }
      if (!dragging || dragging.index !== index) return;
      const histArr = ctx.chatHistory.value || ctx.chatHistory; const msg = histArr[index];
      // Rubber-band beyond the edge candidate (both directions);
      const goingNext = dx < 0;
      const atEdge = goingNext ? swipeActiveIndex(msg) >= swipeCandidateCount(msg) - 1 : swipeActiveIndex(msg) <= 0;
      const effective = atEdge ? dx * 0.25 : dx;
      dragging.dx = effective;
      setBubbleTransform(bubbleTouch.el, effective, false);
    };
    const endGesture = (event, index, cancelled) => {
      const touch = bubbleTouch;
      const drag = dragging;
      bubbleTouch = null;
      dragging = null;
      if (!touch || touch.index !== index) return;
      const el = touch.el;
      const t = event && event.changedTouches && event.changedTouches[0];
      const relDx = t ? t.clientX - touch.x : (drag ? drag.dx : 0);
      const relDy = t ? t.clientY - touch.y : 0;
      const dt = Date.now() - touch.time;
      const histArr = ctx.chatHistory.value || ctx.chatHistory; const msg = histArr[index];
      if (!msg || msg.role !== 'assistant') { setBubbleTransform(el, 0, true); return; }
      // ST-style unified dispatch: one distance test for both slow drags and fast
      // flicks (velocity only extends the effective distance), so the feel is
      // identical regardless of swipe speed.
      const dist = Math.abs(relDx);
      const velocity = dist / Math.max(dt, 1); // px per ms
      const effectiveDist = dist + velocity * 120; // momentum extension
      const passed = !cancelled && effectiveDist > 64 && Math.abs(relDy) < 48;
      const dir = relDx < 0 ? 'next' : 'prev';
      const atEdge = dir === 'next' ? swipeActiveIndex(msg) >= swipeCandidateCount(msg) - 1 : swipeActiveIndex(msg) <= 0;
      if (passed && dir === 'next' && atEdge) {
        // Left swipe past the last candidate = regenerate (append a new candidate)
        setBubbleTransform(el, 0, true);
        ctx.regenerateMessage(index);
        return;
      }
      if (prefersReducedMotion()) {
        // Motion plan P0: skip the out/fly-in choreography — the candidate
        // swap happens in place and the bubble lands instantly.
        setBubbleTransform(el, 0, true);
        if (passed && !atEdge) {
          if (dir === 'next') ctx.swipeNext(index); else ctx.swipePrev(index);
        }
        return;
      }
      if (passed && !atEdge) {
        // animate the old bubble out, swap, then animate back from the opposite side
        const outPx = dir === 'next' ? -160 : 160;
        el.style.transition = 'transform 140ms ease-in, opacity 140ms ease-in';
        el.style.transform = `translateX(${outPx}px)`;
        el.style.opacity = '0.25';
        setTimeout(() => {
          if (dir === 'next') ctx.swipeNext(index); else ctx.swipePrev(index);
          el.style.transition = 'none';
          el.style.transform = `translateX(${dir === 'next' ? 160 : -160}px)`;
          el.style.opacity = '0.25';
          let flyInStarted = false;
          const startFlyIn = () => {
            if (flyInStarted) return;
            flyInStarted = true;
            el.style.transition = 'transform 220ms cubic-bezier(0.22, 0.61, 0.36, 1), opacity 220ms ease-out';
            el.style.transform = '';
            el.style.opacity = '';
            setTimeout(() => { el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''; }, 260);
          };
          requestAnimationFrame(() => requestAnimationFrame(startFlyIn));
          // rAF is paused in a hidden/backgrounded tab, which used to leave the
          // bubble parked at translateX(±160px) with 25% opacity forever. This
          // wall-clock fallback guarantees the fly-in always starts.
          setTimeout(startFlyIn, 200);
        }, 150);
      } else {
        // spring back
        setBubbleTransform(el, 0, true);
      }
    };
    const onBubbleTouchEnd = (event, index) => endGesture(event, index, false);
    const onBubbleTouchCancel = (event, index) => endGesture(event, index, true);
    // Story recap: rolling summaries (short first, long as fallback) provide
    // a plot review at the top of the chat.
    // Collapse/dismiss is session-scoped state, not persisted — the banner
    // shows again by default the next time the chat opens.
    const recapExpanded = ref(false);
    const recapDismissed = ref(false);

    // Status dock: with the dock on for this card, the standalone HTML documents
    // a reply carries leave the text for the dock. renderMarkdownDocked shares
    // its cache key with the inline string, so this is the same parse the dock
    // reads, never a second one.
    // The docked render of a reply's main text: { html, cards, blank }, a plain
    // string on a path that has no docked twin, or null when there is no text.
    const statusDockRender = (msg, streaming) => {
      const text = ctx.processMainContent(ctx.parseMessageCot(msg).main, streaming).text;
      if (!text || !ctx.renderMarkdownDocked) return null;
      return ctx.renderMarkdownDocked(text, msg.role, false, !streaming);
    };
    const statusDockMainHtml = (msg, streaming) => {
      const text = ctx.processMainContent(ctx.parseMessageCot(msg).main, streaming).text;
      if (!text) return '';
      // Only an assistant reply carries cards. The dock never lists anything
      // else, so for any other message the inline render is the only one there
      // is — docked, such a message would leave the log for nowhere.
      if (msg.role !== 'assistant') return ctx.renderMarkdown(text, msg.role, false, !streaming) || '';
      // An error reply is the app's own message, never a card: it renders as it
      // does with the dock off. Docked like any reply it came out as the "card
      // only" line, and the reader saw no error at all (2026-12-15, maintainer's
      // report: a card interaction "got no reply" — the reply was the missing
      // API key error).
      if (msg.isError) return ctx.renderMarkdown(text, msg.role, false, !streaming) || '';
      const result = statusDockRender(msg, streaming);
      // Inline markup handed back by a path with no docked twin: that markup is
      // the body itself, and no card left this floor for the dock.
      if (typeof result === 'string') return result;
      return result && !result.blank ? result.html : '';
    };
    // A body that showed nothing but its cards is rendered as the "card only"
    // line instead of an empty bubble — but only when a card really left this
    // floor for the dock. A reply that merely renders to nothing stays the empty
    // bubble it is with the dock off; the line used to stand in for it too.
    const statusDockFloorHasCards = (msg) => {
      if (!msg || msg.role !== 'assistant' || msg.isError) return false;
      if (ctx.messageHasUiTemplateBlocks && ctx.messageHasUiTemplateBlocks(msg)) return true;
      const result = statusDockRender(msg, false);
      return !!(result && typeof result === 'object' && Array.isArray(result.cards) && result.cards.length);
    };
    const statusDockMainHasBody = (msg) => !!statusDockMainHtml(msg, false);
    const chatRecapText = computed(() => {
      const summaries = ctx?.memorySummaries;
      return String(summaries?.short || summaries?.long || '').trim();
    });
    // isStepDetailOpen / toggleStepDetail MUST be in the return: the timeline
    // template evaluates them for every thinking/tool card, and 52ef776
    // shipped them defined-but-unreturned - the render context resolved them
    // to undefined, so any conversation whose render window holds a
    // thinking/tool message threw "e.isStepDetailOpen is not a function"
    // mid-patch, Vue dropped the whole message-list subtree, and the chat
    // opened as frame-with-blank-messages (2026-12-03 device finding; the
    // desktop repro never saw it because plain-text seeds carry no timeline).
    return { ...(ctx || {}), characterAvatarUrl, characterInitial, messageAvatarUrl, legacyAvatarUrl, canSwipeGesture, onBubbleTouchStart, onBubbleTouchMove, onBubbleTouchEnd, onBubbleTouchCancel, isStepDetailOpen, toggleStepDetail, recapExpanded, recapDismissed, chatRecapText, statusDockMainHtml, statusDockMainHasBody, statusDockFloorHasCards };
  }
};
</script>
