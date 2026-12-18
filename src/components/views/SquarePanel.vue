<template>
            <div v-if="currentView === 'square' || pageOriginHold.includes('square')" class="h-full overflow-hidden flex flex-col bg-gray-50 relative">
                <!-- Provenance notice: this app is a fork of STA1N's open-source
                     RP-Hub (CC BY-NC 4.0, attribution kept), and the plaza is
                     the upstream project's community site, inherited with the
                     fork. Cards tagged "RP-Hub 专属" are community authors'
                     RP-Hub-ecosystem releases; this fork inherits the plaza
                     with upstream, but copyright and usage terms stay with
                     each author.
                     Frame it as lineage, not as a denial. Always visible;
                     details expand in place. -->
                <div class="shrink-0 bg-white border-b border-gray-200">
                    <div class="flex items-start gap-2 px-3 py-2">
                        <svg class="w-4 h-4 mt-0.5 shrink-0 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path>
                        </svg>
                        <div class="min-w-0 flex-1">
                            <p class="text-[11px] leading-4 text-gray-600">本应用源于 STA1N 的 RP-Hub，独立演进；万相广场是 RP-Hub 社区的站点，内容由社区作者发布。</p>
                            <button type="button" @click="squareNoticeExpanded = !squareNoticeExpanded"
                                class="mt-0.5 text-[11px] leading-4 font-medium text-primary-600 hover:text-primary-700"
                                :aria-expanded="squareNoticeExpanded" aria-controls="square-notice-details">
                                {{ squareNoticeExpanded ? '收起说明' : '查看完整说明' }}
                            </button>
                            <div v-if="squareNoticeExpanded" id="square-notice-details" class="mt-1.5 space-y-1.5 text-[11px] leading-4 text-gray-500">
                                <p>本应用源于 STA1N 创作并开源的 RP-Hub（STA1N156/RP-Hub），历经多次重构、独立演进；RP-Hub 网页版仍在继续更新，两者同源并行。万相广场是 RP-Hub 社区运营的站点，随上游项目一同接入，以网页形式展示其公开页面。</p>
                                <p>广场里的角色卡、UI 模板等由社区作者自行上传，版权归各自作者所有。标注「RP-Hub 专属」的卡片，是作者面向 RP-Hub 系列应用发布的作品——本应用作为 RP-Hub 衍生版本沿用其社区内容，具体使用请以作者说明为准。</p>
                                <p>广场内容由社区作者发布，本应用不对其合法性、准确性或可用性作担保，请自行甄别。如认为某内容侵犯了你的权益，请联系广场管理方或内容作者处理。</p>
                            </div>
                        </div>
                        <button type="button" @click="openSquareExternally"
                            class="shrink-0 w-10 h-10 inline-flex items-center justify-center rounded-lg bg-white/95 border border-gray-200 text-gray-600 shadow-md active:scale-95 transition-transform hit-expand [--hit-out:-2px]"
                            title="在系统浏览器打开万相广场" aria-label="在系统浏览器打开万相广场">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 3h7v7m0-7L10 14M5 7v12h12v-5"></path>
                            </svg>
                        </button>
                    </div>
                </div>
                <embedded-view-content :src="squareUrl" :loading="isSquareLoading" :remote="true"
                    loading-text="加载万相广场中..." @back="goBack" @load="onSquareLoad">
                </embedded-view-content>
            </div>

            <!-- Settings View -->
</template>

<script>
import { inject, ref } from "vue";
import EmbeddedViewContent from "../common/EmbeddedViewContent.vue";
// 2026-08-28 Phase 1.6: shared components are declared locally now that the
// app-level global registration workaround has been removed.
export default {
  components: { EmbeddedViewContent },
  setup() {
    const ctx = inject("appContext");
    const squareNoticeExpanded = ref(false);
    return { ...(ctx || {}), squareNoticeExpanded };
  }
};
</script>
