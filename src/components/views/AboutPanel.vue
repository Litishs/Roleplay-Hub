<template>
    <div v-if="currentView === 'about' || pageOriginHold.includes('about')" class="management-view about-page">
        <settings-page-header title="关于" @back="goBack">
            <template #icon>
                <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path>
                </svg>
            </template>
        </settings-page-header>

        <div class="settings-stack">

        <!-- App identity: the real launcher icon straight on the page
             background — the maintainer dropped the enclosing card and the
             placeholder glyph tile (2026-12-02). The icon is a runtime
             relative path on purpose: build-web packs assets/img wholesale,
             and a template asset URL would resolve against the SFC dir. -->
        <section class="flex flex-col items-center py-6 select-none" aria-label="应用信息">
            <img :src="APP_ICON_SRC" alt="Roleplay Hub 应用图标" class="w-20 h-20">
            <h3 class="mt-3 text-lg font-bold text-gray-800">Roleplay Hub</h3>
            <p class="mt-1 text-xs text-gray-400 font-mono">
                <template v-if="appVersionName">v{{ appVersionName }}</template>
                <template v-if="appBuildType"> · {{ appBuildType }}</template>
            </p>
        </section>

            <!-- 更新 -->
            <section class="settings-group" aria-labelledby="about-group-update">
                <h3 id="about-group-update" class="settings-group-caption">更新</h3>
                <div class="settings-group-card">
                    <!-- Announcement card folded into the row (2026-12-02): the
                         expand shows the sanitized release notes + browser
                         handoff when an update exists; the section auto-expands
                         once the shared startup check finds one (unless the
                         user dismissed it for today). -->
                    <button type="button" @click="toggleUpdateSection"
                        class="settings-accordion-trigger" :aria-expanded="updateExpanded" aria-controls="about-update-panel">
                        <span class="settings-accordion-icon">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
                            </svg>
                        </span>
                        <span class="settings-accordion-copy">
                            <span class="settings-accordion-title">检查更新</span>
                            <span class="settings-accordion-description">新版本在浏览器中下载安装</span>
                        </span>
                        <span class="settings-accordion-badge" :class="updateBadge.className" :title="updateBadge.title">{{ updateBadge.text }}</span>
                        <svg :class="{'rotate-180': updateExpanded}"
                            class="settings-collapse-chevron settings-accordion-chevron" fill="none"
                            stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                        </svg>
                    </button>
                    <div id="about-update-panel" class="settings-collapse" :class="{'is-open': updateExpanded}"
                        :aria-hidden="!updateExpanded" :inert="!updateExpanded">
                        <div class="settings-collapse__inner">
                            <div class="settings-collapse__content settings-panel-body">
                                <div v-if="checkingUpdate" class="py-2 text-center text-xs text-gray-400">
                                    正在检查更新…
                                </div>
                                <template v-else-if="updateAvailable && updateInfo">
                                    <div class="text-[13px] text-gray-600 leading-relaxed release-notes-body max-h-48 overflow-y-auto selectable-text"
                                        v-html="renderReleaseNotesHtml(updateInfo.body)"></div>
                                    <!-- Batch D (2026-12-05): the native download+install
                                         chain is back as the primary action; the browser
                                         handoff stays as the secondary exit (and is what a
                                         non-native environment gets from the primary button
                                         too, via downloadAndInstallUpdate's fallback). -->
                                    <button type="button" @click="downloadAndInstallUpdate()" :disabled="downloadingUpdate"
                                        class="mt-2 w-full py-2.5 bg-primary-600 hover:bg-primary-700 text-white text-sm font-bold rounded-xl shadow-md transition-all disabled:opacity-60">
                                        {{ downloadingUpdate ? `下载中 ${downloadProgress}%` : '下载并安装' }}
                                    </button>
                                    <div v-if="downloadingUpdate"
                                        class="mt-1.5 h-1.5 w-full bg-gray-200 rounded-full overflow-hidden" role="progressbar"
                                        :aria-valuenow="downloadProgress" aria-valuemin="0" aria-valuemax="100">
                                        <div class="h-full bg-primary-600 transition-all"
                                            :style="{ width: downloadProgress + '%' }"></div>
                                    </div>
                                    <div class="mt-1.5 flex items-center justify-between gap-2">
                                        <button type="button" @click="openReleasePage()" :disabled="checkingUpdate"
                                            class="text-[11px] text-gray-500 hover:text-gray-700 transition-colors">前往发布页更新</button>
                                        <button type="button" @click="dismissUpdateCard"
                                            class="text-[11px] text-gray-400 hover:text-gray-600 transition-colors shrink-0">今日不再提示</button>
                                    </div>
                                </template>
                                <div v-else class="py-2 text-center">
                                    <!-- Batch C2 (2026-12-05): a failed check used
                                         to read as "already latest" (and even fired a
                                         success toast). Surface it inline; this
                                         existing button doubles as the retry. -->
                                    <p v-if="updateCheckError" class="text-xs text-red-500 mb-1.5">检查失败，请检查网络后重试</p>
                                    <button type="button" @click="checkForUpdates(true)"
                                        class="text-xs text-primary-600 hover:text-primary-700 font-medium">未发现新版本 · 重新检查</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            <!-- 项目 -->
            <section class="settings-group" aria-labelledby="about-group-project">
                <h3 id="about-group-project" class="settings-group-caption">项目</h3>
                <div class="settings-group-card">
                    <button type="button" @click="openExternal(REPO_URL)"
                        class="settings-accordion-trigger settings-link-row">
                        <span class="settings-accordion-icon">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M13.828 10.172a4 4 0 010 5.656l-3 3a4 4 0 01-5.656-5.656l1.5-1.5m6.364-6.364l-1.5 1.5a4 4 0 015.656 5.656"></path>
                            </svg>
                        </span>
                        <span class="settings-accordion-copy">
                            <span class="settings-accordion-title">项目地址</span>
                            <span class="settings-accordion-description font-mono">{{ REPO_URL }}</span>
                        </span>
                        <span class="settings-link-tail"></span>
                        <svg class="settings-collapse-chevron settings-accordion-chevron" fill="none"
                            stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                        </svg>
                    </button>
                    <button type="button" @click="openExternal(UPSTREAM_REPO_URL)"
                        class="settings-accordion-trigger settings-link-row">
                        <span class="settings-accordion-icon">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <use href="#icon-story-branch"></use>
                            </svg>
                        </span>
                        <span class="settings-accordion-copy">
                            <span class="settings-accordion-title">上游仓库 · STA1N 的 RP-Hub</span>
                            <span class="settings-accordion-description font-mono">{{ UPSTREAM_REPO_URL }}</span>
                        </span>
                        <span class="settings-link-tail"></span>
                        <svg class="settings-collapse-chevron settings-accordion-chevron" fill="none"
                            stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                        </svg>
                    </button>
                    <button type="button" @click="openExternal(REPO_URL)"
                        class="settings-accordion-trigger settings-link-row">
                        <span class="settings-accordion-icon">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.196-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"></path>
                            </svg>
                        </span>
                        <span class="settings-accordion-copy">
                            <span class="settings-accordion-title">在 GitHub 点个 Star</span>
                            <span class="settings-accordion-description">支持项目持续开发</span>
                        </span>
                        <span class="settings-link-tail"></span>
                        <svg class="settings-collapse-chevron settings-accordion-chevron" fill="none"
                            stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                        </svg>
                    </button>
                    <!-- 更新日志 renders in-app (2026-12-02): the expand fetches
                         the recent releases via the shared checker module and
                         reuses the sanitized notes renderer from the update
                         card — no jump unless the user asks for the full list. -->
                    <div class="settings-accordion">
                    <button type="button" @click="toggleChangelog"
                        class="settings-accordion-trigger" :aria-expanded="changelogOpen" aria-controls="about-changelog-panel">
                        <span class="settings-accordion-icon">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path>
                            </svg>
                        </span>
                        <span class="settings-accordion-copy">
                            <span class="settings-accordion-title">更新日志</span>
                            <span class="settings-accordion-description">应用内查看最近版本</span>
                        </span>
                        <span class="settings-link-tail"></span>
                        <svg :class="{'rotate-180': changelogOpen}"
                            class="settings-collapse-chevron settings-accordion-chevron" fill="none"
                            stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                        </svg>
                    </button>
                    <div id="about-changelog-panel" class="settings-collapse" :class="{'is-open': changelogOpen}"
                        :aria-hidden="!changelogOpen" :inert="!changelogOpen">
                        <div class="settings-collapse__inner">
                            <div class="settings-collapse__content settings-panel-body">
                                <div v-if="releasesState === 'loading'" class="py-3 text-center text-xs text-gray-400">
                                    正在获取更新日志…
                                </div>
                                <div v-else-if="releasesState === 'failed'" class="py-3 text-center">
                                    <p class="text-xs text-gray-400">获取失败，请检查网络</p>
                                    <button type="button" @click="ensureReleases"
                                        class="mt-1.5 text-xs text-primary-600 hover:text-primary-700 font-medium">重试</button>
                                </div>
                                <div v-else-if="releases && releases.length" class="space-y-2">
                                    <!-- Per-release collapse (2026-12-03): the
                                         full notes of five releases at once
                                         made the section absurdly tall — the
                                         list stays a compact header list and
                                         notes open one release at a time. -->
                                    <div v-for="release in releases" :key="release.tag_name"
                                        class="rounded-xl border border-gray-200 bg-white overflow-hidden">
                                        <button type="button" @click="toggleRelease(release.tag_name)"
                                            class="w-full flex items-center gap-2 px-3 py-2.5 text-left select-none"
                                            :aria-expanded="expandedRelease === release.tag_name">
                                            <span class="text-sm font-bold text-gray-700 font-mono">{{ release.tag_name }}</span>
                                            <span class="ml-auto text-[11px] text-gray-400 flex-shrink-0">{{ releaseDate(release.published_at) }}</span>
                                            <svg :class="{'rotate-180': expandedRelease === release.tag_name}"
                                                class="w-4 h-4 text-gray-400 flex-shrink-0 transition-transform" fill="none"
                                                stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                                            </svg>
                                        </button>
                                        <div class="settings-collapse" :class="{'is-open': expandedRelease === release.tag_name}"
                                            :aria-hidden="expandedRelease !== release.tag_name" :inert="expandedRelease !== release.tag_name">
                                            <div class="settings-collapse__inner">
                                                <div class="settings-collapse__content">
                                                    <div class="px-3 pb-3 text-[12px] text-gray-500 leading-relaxed release-notes-body selectable-text"
                                                        v-html="renderReleaseNotesHtml(release.body)"></div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    <button type="button" @click="openExternal(RELEASES_LIST_URL)"
                                        class="text-xs text-primary-600 hover:text-primary-700 font-medium">
                                        在 GitHub 查看全部 →
                                    </button>
                                </div>
                                <div v-else-if="releases" class="py-3 text-center text-xs text-gray-400">
                                    暂无发布记录
                                </div>
                            </div>
                        </div>
                    </div>
                    </div>
                    <div class="settings-accordion">
                    <button type="button" @click="licenseOpen = !licenseOpen"
                        class="settings-accordion-trigger" :aria-expanded="licenseOpen" aria-controls="about-license-panel">
                        <span class="settings-accordion-icon">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"></path>
                            </svg>
                        </span>
                        <span class="settings-accordion-copy">
                            <span class="settings-accordion-title">开源许可声明</span>
                            <span class="settings-accordion-description">署名 · 非商业性使用</span>
                        </span>
                        <span class="settings-link-tail"></span>
                        <svg :class="{'rotate-180': licenseOpen}"
                            class="settings-collapse-chevron settings-accordion-chevron" fill="none"
                            stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                        </svg>
                    </button>
                    <div id="about-license-panel" class="settings-collapse" :class="{'is-open': licenseOpen}"
                        :aria-hidden="!licenseOpen" :inert="!licenseOpen">
                        <div class="settings-collapse__inner">
                            <div class="settings-collapse__content settings-panel-body">
                                <div class="rounded-xl border border-gray-200 bg-white p-3 text-[12px] leading-5 text-gray-500 selectable-text">
                                    <p>本应用源于
                                        <span class="font-bold text-gray-700">STA1N</span>
                                        创作并开源的 RP-Hub，在其基础上历经多次重构，已独立演进为面向 Android 的完整应用：保留上游的页面设计与核心玩法，重做了原生存储、记忆系统、双 TTS 与移动端交互。RP-Hub 网页版仍由 STA1N 独立更新，两者同源并行。</p>
                                    <p class="mt-1.5">依据
                                        <span class="font-bold text-gray-700">CC BY-NC 4.0</span>
                                        （Creative Commons 署名—非商业性使用 4.0 国际许可协议）授权：</p>
                                    <ul class="mt-1.5 list-disc pl-4 space-y-0.5">
                                        <li>分发或修改须保留 STA1N 与本应用的署名，并注明已修改；</li>
                                        <li>仅限非商业目的使用；</li>
                                        <li>本应用不含任何形式的商用内容。</li>
                                    </ul>
                                    <button type="button" @click="openExternal(LICENSE_URL)"
                                        class="mt-2 text-primary-600 hover:text-primary-700 font-medium">
                                        查看许可全文 →
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                    </div>
                </div>
            </section>

            <!-- 联系: displayed in-app like the reference — the email row shows
                 the address inline and copies it on tap (no mailto jump); the
                 developer row shows the name inline, tap opens the profile. -->
            <section class="settings-group" aria-labelledby="about-group-contact">
                <h3 id="about-group-contact" class="settings-group-caption">联系</h3>
                <div class="settings-group-card">
                    <button type="button" @click="copyContact" title="点按复制邮箱"
                        class="settings-accordion-trigger settings-link-row">
                        <span class="settings-accordion-icon">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M3 8l9 6 9-6M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"></path>
                            </svg>
                        </span>
                        <span class="settings-accordion-copy">
                            <span class="settings-accordion-title">联系方式</span>
                            <span class="settings-accordion-description">联系我们 · <span class="font-mono">{{ CONTACT_EMAIL }}</span></span>
                        </span>
                        <svg class="w-4 h-4 text-gray-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m0 0l3-3m-3 3h3M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2v-1"></path>
                        </svg>
                    </button>
                    <button type="button" @click="openExternal(DEVELOPER_URL)"
                        class="settings-accordion-trigger settings-link-row">
                        <span class="settings-accordion-icon">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"></path>
                            </svg>
                        </span>
                        <span class="settings-accordion-copy">
                            <span class="settings-accordion-title">开发者</span>
                            <span class="settings-accordion-description">独立演进与维护</span>
                        </span>
                        <span class="settings-accordion-value text-primary-600 font-medium">Litishs</span>
                        <svg class="settings-collapse-chevron settings-accordion-chevron" fill="none"
                            stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                        </svg>
                    </button>
                </div>
            </section>

            <p class="text-center text-[11px] text-gray-400 select-none pb-2">
                © 2025 - 2026 Litishs · 源于 STA1N 的 RP-Hub
            </p>
        </div>
    </div>
</template>

<script>
import { computed, inject, ref, watch } from "vue";
// Local registration: the app-level global components do not resolve inside
// async view chunks (same as ApiConfigPage).
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
// Single source of truth for the repo coordinates + the releases list fetch
// (same module as the update check).
import { GITHUB_REPO, fetchReleases } from "../../modules/update-checker.mjs";

// appContext carries a mix of refs and plain values depending on the module
// that created them; read either shape without assuming one (same helper as
// SettingsPanel).
const readCtx = (value) => (value && typeof value === 'object' && 'value' in value ? value.value : value);

export default {
    components: { SettingsPageHeader },
    setup() {
        const ctx = inject("appContext");
        const REPO_URL = "https://github.com/" + GITHUB_REPO;
        // Upstream author's repository (the original RP-Hub web project).
        const UPSTREAM_REPO_URL = "https://github.com/STA1N156/RP-Hub";
        const RELEASES_LIST_URL = REPO_URL + "/releases";
        const LICENSE_URL = REPO_URL + "/blob/main/LICENSE";
        const DEVELOPER_URL = "https://github.com/" + GITHUB_REPO.split("/")[0];
        const CONTACT_EMAIL = "c18207139661@outlook.com";
        // Runtime relative path (not a template asset URL): build-web packs
        // assets/img wholesale and base is relative for the file:// WebView.
        const APP_ICON_SRC = "assets/img/app-icon.png";
        const licenseOpen = ref(false);
        const CHANGELOG_LIMIT = 5;

        // In-app changelog: lazy load on first expand, one fetch per mount at
        // most; 'failed' offers a retry instead of leaving the page.
        const changelogOpen = ref(false);
        const releases = ref(null);
        const releasesState = ref('idle'); // idle | loading | done | failed
        const ensureReleases = async () => {
            if (releasesState.value === 'loading' || releasesState.value === 'done') return;
            releasesState.value = 'loading';
            try {
                const list = await fetchReleases(CHANGELOG_LIMIT);
                if (!list) throw new Error('release list unavailable');
                releases.value = list;
                releasesState.value = 'done';
            } catch (error) {
                releasesState.value = 'failed';
            }
        };
        const toggleChangelog = () => {
            changelogOpen.value = !changelogOpen.value;
            if (changelogOpen.value) ensureReleases();
        };
        const releaseDate = (iso) => String(iso || '').slice(0, 10);

        // One release expanded at a time; headers stay collapsed by default
        // so the closed section is just a compact list of versions.
        const expandedRelease = ref(null);
        const toggleRelease = (tag) => {
            expandedRelease.value = expandedRelease.value === tag ? null : tag;
        };

        // 检查更新 section: expands into the announcement (release notes +
        // browser handoff) when the shared state holds an update. The startup
        // check runs app-wide, so auto-expand the moment it lands — unless
        // the user dismissed it for today; opening the row by hand always
        // shows what is known.
        const updateExpanded = ref(false);
        const toggleUpdateSection = () => {
            updateExpanded.value = !updateExpanded.value;
        };
        watch(() => readCtx(ctx?.updateAvailable), (available) => {
            if (available && !readCtx(ctx?.updateNoticeDismissedToday)) updateExpanded.value = true;
        }, { immediate: true });
        const dismissUpdateCard = () => {
            // ctx helpers are not in this closure's scope — resolve them off
            // the injected context (same readCtx pattern as updateBadge).
            const dismiss = readCtx(ctx?.dismissUpdateNoticeToday);
            if (typeof dismiss === 'function') dismiss();
            updateExpanded.value = false;
        };

        // Email stays on the page (displayed inline); tapping copies it via
        // the shared native-first clipboard helper.
        const copyContact = async () => {
            const write = readCtx(ctx?.writeClipboardText);
            const toast = readCtx(ctx?.showToast);
            const written = typeof write === 'function' ? await write(CONTACT_EMAIL) : false;
            if (typeof toast === 'function') toast(written ? '已复制联系邮箱' : '复制失败', written ? 'success' : 'error');
        };

        // Badge mirrors the shared update state (checking / update available),
        // so the About row and the settings footer never disagree.
        const updateBadge = computed(() => {
            if (readCtx(ctx?.checkingUpdate)) {
                return { text: '检测中', className: '', title: '正在检查更新' };
            }
            if (readCtx(ctx?.updateAvailable) && readCtx(ctx?.latestVersionName)) {
                return { text: '新版本 v' + readCtx(ctx?.latestVersionName), className: 'settings-accordion-badge--ok', title: '发现新版本' };
            }
            return { text: '点击检查', className: '', title: '手动检查更新' };
        });

        // Same browser handoff as openReleasePage in app.mjs: the WebView
        // cannot navigate to external hosts inline, Capacitor Browser keeps
        // one code path on Android, desktop falls back to a plain new tab.
        const openExternal = async (url) => {
            try {
                const browser = window.Capacitor?.Plugins?.Browser;
                if (browser) {
                    await browser.open({ url: url });
                    return;
                }
            } catch (error) {
                console.error('External link open failed:', error);
            }
            window.open(url, '_blank', 'noopener,noreferrer');
        };

        return { ...(ctx || {}), REPO_URL, UPSTREAM_REPO_URL, RELEASES_LIST_URL, LICENSE_URL, DEVELOPER_URL, CONTACT_EMAIL, APP_ICON_SRC, licenseOpen, updateBadge, openExternal, changelogOpen, releases, releasesState, ensureReleases, toggleChangelog, releaseDate, copyContact, updateExpanded, toggleUpdateSection, dismissUpdateCard, expandedRelease, toggleRelease };
    }
};
</script>
