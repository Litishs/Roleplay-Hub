<template>
            <div v-if="currentView === 'usage' || pageOriginHold.includes('usage')" class="management-view">
                <settings-page-header title="用量统计" @back="goBack">
                    <template #icon>
                        <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 19V9m5 10V5m5 14v-7m5 7V3M3 21h18"></path>
                        </svg>
                    </template>
                    <button v-if="tokenUsageHistory.length > 0" @click="clearTokenUsageHistory"
                        class="flex-shrink-0 rounded-xl border border-gray-200 bg-white p-2.5 text-red-600 shadow-sm transition-all hover:border-red-100 hover:bg-red-50 active:scale-95"
                        title="清空记录" aria-label="清空 Token 用量记录">
                        <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path>
                        </svg>
                    </button>
                </settings-page-header>

                <!-- Dashboard (2026-12-28): the page reads as a usage dashboard
                     instead of a column of loose numbers — the shared segmented
                     switch now owns the time range (今天 / 7天 / 30天 / 全部),
                     then a four-cell KPI strip, a bar chart of the selected
                     window and a model breakdown, then the request log with its
                     own in/out bars. The request-type switch (全部 / 主对话 /
                     记忆系统 / 变量分析) is hidden for now. All card surfaces
                     share .usage-card so light/dark values come from the
                     surface tokens. -->
                <div class="usage-page">
                    <div class="segmented-switch segmented-switch--compact segmented-switch--four usage-time-switch" role="group" aria-label="时间范围筛选">
                        <div class="segmented-switch__indicator" :class="{
                            'is-position-2': tokenUsageTimeFilter === '7d',
                            'is-position-3': tokenUsageTimeFilter === '30d',
                            'is-position-4': tokenUsageTimeFilter === 'all'
                        }"></div>
                        <button v-for="option in tokenUsageTimeFilterOptions" :key="option.value" type="button"
                            @click="tokenUsageTimeFilter = option.value"
                            class="segmented-switch__option"
                            :class="{ 'is-active': tokenUsageTimeFilter === option.value }">
                            {{ option.label }}
                        </button>
                    </div>

                    <p class="usage-note">统计当前时间筛选范围内的 API 请求（共 {{ filteredTokenUsageHistory.length }} 条）；接口未返回用量的请求按 0 计，缓存读取已包含在输入内。</p>

                    <!-- KPI strip: four cells separated by hairlines, mirroring
                         the dashboard's summary row. -->
                    <section class="usage-card usage-kpi-card" aria-label="用量总览">
                        <div class="usage-kpi-grid">
                            <div class="usage-kpi">
                                <div class="usage-kpi-label-row">
                                    <span class="usage-kpi-label">Token</span>
                                    <button type="button"
                                        @click.stop="settingsHelpTopic = settingsHelpTopic === 'usageTotals' ? '' : 'usageTotals'"
                                        class="settings-help-trigger"
                                        :class="{ 'is-open': settingsHelpTopic === 'usageTotals' }"
                                        :aria-expanded="settingsHelpTopic === 'usageTotals'"
                                        aria-label="查看 Token 总量说明">
                                        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                d="M9.1 9a3 3 0 115.8 1.1c-.6 1.1-1.9 1.3-2.5 2.2-.3.4-.4.8-.4 1.2M12 17h.01"></path>
                                        </svg>
                                    </button>
                                </div>
                                <div class="usage-kpi-value">{{ formatTokenAggregate(usageSummary.totalTokens, usageSummary.requestCount) }}</div>
                                <div class="usage-kpi-sub usage-kpi-sub--wrap">
                                    输入 {{ formatTokenAggregate(usageSummary.inputTokens, tokenUsageStats.inputTokensReports) }}
                                    · 输出 {{ formatTokenAggregate(usageSummary.outputTokens, tokenUsageStats.outputTokensReports) }}
                                </div>
                                <div v-if="settingsHelpTopic === 'usageTotals'" class="settings-help-popover token-usage-help-popover">
                                    <span class="settings-help-popover-content">汇总当前类型和时间筛选范围内，API 实际返回的输入与输出 Token。输入中的缓存读取已经包含在输入总量内；接口未提供时按 0 统计。</span>
                                </div>
                            </div>
                            <div class="usage-kpi">
                                <div class="usage-kpi-label-row">
                                    <span class="usage-kpi-label">请求</span>
                                </div>
                                <div class="usage-kpi-value">{{ usageSummary.requestCount }}</div>
                                <div class="usage-kpi-sub usage-kpi-sub--wrap">
                                    主对话 {{ usageCategoryCounts.chat }} · 记忆 {{ usageCategoryCounts.memory }} · 变量 {{ usageCategoryCounts.variables }}
                                </div>
                            </div>
                            <div class="usage-kpi">
                                <div class="usage-kpi-label-row">
                                    <span class="usage-kpi-label">缓存命中率</span>
                                </div>
                                <div class="usage-kpi-value" :class="{ 'usage-kpi-value--ok': usageSummary.cacheHitPercent !== null }">
                                    {{ usageSummary.cacheHitPercent === null ? '—' : usageSummary.cacheHitPercent + '%' }}
                                </div>
                                <div class="usage-kpi-sub">
                                    {{ usageSummary.cacheHitPercent === null
                                        ? '暂无缓存上报'
                                        : '缓存读取 ' + formatTokenAggregate(usageSummary.cacheReadTokens, usageSummary.cacheReadReports) }}
                                </div>
                            </div>
                            <div class="usage-kpi">
                                <div class="usage-kpi-label-row">
                                    <span class="usage-kpi-label">平均每次</span>
                                </div>
                                <div class="usage-kpi-value">{{ formatTokenAggregate(usageSummary.averageTokens, usageSummary.requestCount) }}</div>
                                <div class="usage-kpi-sub">Token / 请求</div>
                            </div>
                        </div>
                    </section>

                    <!-- Trend chart: stacked input (blue) / output (amber) bars,
                         one stack per time bucket; the metric toggle swaps the
                         bars to request counts. -->
                    <section class="usage-card usage-card--pad" aria-label="用量趋势">
                        <div class="usage-card-head">
                            <div class="usage-card-head-copy">
                                <h3 class="usage-card-title">用量趋势</h3>
                                <p class="usage-card-desc">按时间分桶，输入与输出堆叠显示</p>
                            </div>
                            <div class="segmented-switch segmented-switch--compact segmented-switch--slim usage-chart-metric" role="group" aria-label="图表指标">
                                <div class="segmented-switch__indicator" :class="{ 'is-right': usageChartMetric === 'requests' }"></div>
                                <button type="button" class="segmented-switch__option"
                                    :class="{ 'is-active': usageChartMetric === 'tokens' }"
                                    @click="usageChartMetric = 'tokens'">Token</button>
                                <button type="button" class="segmented-switch__option"
                                    :class="{ 'is-active': usageChartMetric === 'requests' }"
                                    @click="usageChartMetric = 'requests'">请求</button>
                            </div>
                        </div>
                        <div v-if="usageChartBuckets.length > 0 && usageChartScale.max > 0" class="usage-chart">
                            <div class="usage-chart-yaxis" aria-hidden="true">
                                <span>{{ usageChartScale.maxLabel }}</span>
                                <span>{{ usageChartScale.midLabel }}</span>
                                <span>0</span>
                            </div>
                            <div class="usage-chart-plot">
                                <div class="usage-chart-grid" aria-hidden="true">
                                    <i></i><i></i><i></i>
                                </div>
                                <div class="usage-chart-bars" aria-hidden="true">
                                    <div v-for="bucket in usageChartBuckets" :key="bucket.key" class="usage-chart-col">
                                        <div class="usage-chart-bar-stack" :style="{ height: bucket.heightPercent + '%' }" :title="bucket.tooltip">
                                            <template v-if="usageChartMetric === 'tokens'">
                                                <i class="usage-chart-bar usage-chart-bar--output" :style="{ height: bucket.outputSharePercent + '%' }"></i>
                                                <i class="usage-chart-bar usage-chart-bar--input" :style="{ height: bucket.inputSharePercent + '%' }"></i>
                                            </template>
                                            <i v-else class="usage-chart-bar usage-chart-bar--requests"></i>
                                        </div>
                                    </div>
                                </div>
                                <div class="usage-chart-xaxis">
                                    <span v-for="bucket in usageChartBuckets" :key="bucket.key"
                                        :class="{ 'is-hidden': !bucket.showLabel }">{{ bucket.label }}</span>
                                </div>
                            </div>
                        </div>
                        <div v-else class="usage-empty-inline">当前筛选范围内没有可绘制的用量</div>
                        <div class="usage-chart-legend">
                            <template v-if="usageChartMetric === 'tokens'">
                                <span><i class="usage-dot usage-dot--input"></i>输入</span>
                                <span><i class="usage-dot usage-dot--output"></i>输出</span>
                            </template>
                            <span v-else><i class="usage-dot usage-dot--requests"></i>请求次数</span>
                            <span class="usage-chart-legend-total">
                                {{ usageChartMetric === 'requests'
                                    ? `共 ${usageSummary.requestCount} 次`
                                    : `合计 ${formatTokenAggregate(usageSummary.totalTokens, usageSummary.requestCount)}` }}
                            </span>
                        </div>
                    </section>

                    <!-- Model breakdown: one row per model with a share bar. -->
                    <section class="usage-card usage-card--pad" aria-label="模型用量">
                        <div class="usage-card-head">
                            <div class="usage-card-head-copy">
                                <h3 class="usage-card-title">模型用量</h3>
                                <p class="usage-card-desc">按 Token 总量排序</p>
                            </div>
                            <span class="usage-card-head-value">{{ formatTokenAggregate(usageSummary.totalTokens, usageSummary.requestCount) }}</span>
                        </div>
                        <div v-if="usageModelRows.length > 0" class="usage-breakdown">
                            <div v-for="row in usageModelRows" :key="row.model" class="usage-breakdown-row">
                                <div class="usage-breakdown-head">
                                    <span class="usage-breakdown-name">
                                        <i class="usage-dot" :class="row.toneClass"></i>
                                        <span class="usage-breakdown-model" :title="row.model">{{ row.model }}</span>
                                    </span>
                                    <span class="usage-breakdown-value">{{ formatTokenAggregate(row.totalTokens, row.requests) }}</span>
                                </div>
                                <div class="usage-breakdown-track" aria-hidden="true">
                                    <i :class="row.toneClass" :style="{ width: row.barPercent + '%' }"></i>
                                </div>
                                <span class="usage-breakdown-sub">{{ row.detail }}</span>
                            </div>
                        </div>
                        <div v-else class="usage-empty-inline">当前筛选范围内没有模型数据</div>
                    </section>

                    <!-- Request log: compact rows with in/out figures and a
                         proportional bar instead of another column of numbers. -->
                    <section class="usage-section" aria-label="请求日志">
                        <div class="usage-section-head">
                            <h3 class="usage-card-title">请求日志</h3>
                            <span class="usage-section-meta">共 {{ filteredTokenUsageHistory.length }} 条</span>
                        </div>
                        <div v-if="usageLogRows.length > 0" class="usage-card usage-log-card">
                            <article v-for="row in usageLogRows" :key="row.id" class="usage-log-row">
                                <div class="usage-log-top">
                                    <span class="usage-log-type">
                                        <i class="usage-dot" :class="row.categoryToneClass"></i>
                                        {{ row.typeLabel }}
                                    </span>
                                    <span class="usage-log-model" :title="row.model">{{ row.model || '未知模型' }}</span>
                                    <time class="usage-log-time">{{ formatTokenUsageTime(row.timestamp) }}</time>
                                </div>
                                <div v-if="row.detailLine" class="usage-log-sub">{{ row.detailLine }}</div>
                                <div class="usage-log-stats">
                                    <span class="usage-log-stat">
                                        <i class="usage-dot usage-dot--input"></i>输入
                                        <b>{{ formatTokenCount(row.inputTokensValue) }}</b>
                                        <span v-if="row.cacheReadValue > 0" class="usage-log-cache">
                                            <svg class="h-3.5 w-3.5 flex-none" fill="none" stroke="currentColor" aria-hidden="true"><use href="#icon-arrow-down"></use></svg>
                                            {{ formatTokenCount(row.cacheReadValue) }}
                                        </span>
                                    </span>
                                    <span class="usage-log-stat">
                                        <i class="usage-dot usage-dot--output"></i>输出
                                        <b>{{ formatTokenCount(row.outputTokensValue) }}</b>
                                    </span>
                                    <span class="usage-log-stat usage-log-stat--total">
                                        合计 <b>{{ formatTokenCount(row.totalTokensValue) }}</b>
                                    </span>
                                </div>
                                <div v-if="row.totalTokensValue > 0" class="usage-log-track" aria-hidden="true">
                                    <i class="usage-log-track-input" :style="{ width: row.inputSharePercent + '%' }"></i>
                                    <i class="usage-log-track-output" :style="{ width: row.outputSharePercent + '%' }"></i>
                                </div>
                            </article>
                            <nav v-if="tokenUsagePageCount > 1" class="usage-pagination" aria-label="Token 记录分页">
                                <button type="button" @click="tokenUsagePage--" :disabled="tokenUsagePage === 1"
                                    class="pagination-button">
                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"></path>
                                    </svg>
                                    上一页
                                </button>
                                <span class="min-w-[58px] text-center text-xs font-mono text-gray-500">{{ tokenUsagePage }} / {{ tokenUsagePageCount }}</span>
                                <button type="button" @click="tokenUsagePage++" :disabled="tokenUsagePage === tokenUsagePageCount"
                                    class="pagination-button">
                                    下一页
                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                                    </svg>
                                </button>
                            </nav>
                        </div>
                        <div v-else class="usage-card usage-empty">
                            <div class="text-sm font-medium text-gray-500">{{ tokenUsageHistory.length > 0 ? '当前分类还没有记录' : '还没有 Token 用量记录' }}</div>
                            <div class="mt-1 text-xs text-gray-400">{{ tokenUsageHistory.length > 0 ? '可以切换其他分类查看' : '完成一次 API 请求后会显示在这里' }}</div>
                        </div>
                    </section>
                </div>
            </div>

            <!-- Memory View -->
</template>

<script>
import { computed, inject, ref, toValue } from "vue";
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
import { formatTokenAggregate, formatTokenCount, getTokenUsageCategory } from "../../modules/utils.mjs";
import {
    buildTokenUsageBuckets,
    buildTokenUsageModelBreakdown,
    formatTokenAxisCount,
    getTokenUsageTypeLabel,
    niceTokenAxisMax,
    summarizeTokenUsage
} from "../../modules/token-usage-format.mjs";

// The model breakdown shows four models before collapsing the tail into 其他.
const MODEL_LIMIT = 4;
const CATEGORY_TONES = { chat: 0, memory: 3, variables: 1 };

export default {
  components: { SettingsPageHeader },
  setup() {
    const ctx = inject("appContext");
    const usageChartMetric = ref("tokens");

    // The provided appContext carries raw refs (templates unwrap, script code
    // does not), so every derived read goes through toValue first.
    const filteredRecords = computed(() => {
      const value = toValue(ctx?.filteredTokenUsageHistory);
      return Array.isArray(value) ? value : [];
    });
    const usageTotals = computed(() => {
      const value = toValue(ctx?.tokenUsageStats);
      return value && typeof value === "object" ? value : {};
    });
    const activeTimeFilter = computed(() => toValue(ctx?.tokenUsageTimeFilter) || "all");

    const usageSummary = computed(() => summarizeTokenUsage(usageTotals.value, filteredRecords.value.length));

    const usageCategoryCounts = computed(() => {
      const counts = { chat: 0, memory: 0, variables: 0 };
      for (const record of filteredRecords.value) {
        const category = getTokenUsageCategory(record?.type);
        counts[category] = (counts[category] || 0) + 1;
      }
      return counts;
    });

    const usageChartBuckets = computed(() => {
      const metric = usageChartMetric.value;
      const buckets = buildTokenUsageBuckets(filteredRecords.value, activeTimeFilter.value);
      const valueOf = (bucket) => (metric === "requests" ? bucket.requests : bucket.totalTokens);
      const axisMax = niceTokenAxisMax(buckets.reduce((max, bucket) => Math.max(max, valueOf(bucket)), 0));
      const showEveryLabel = buckets.length <= 8;
      const lastIndex = buckets.length - 1;
      return buckets.map((bucket, index) => {
        const value = valueOf(bucket);
        const inputShare = bucket.totalTokens > 0 ? bucket.inputTokens / bucket.totalTokens * 100 : 0;
        return {
          ...bucket,
          value,
          heightPercent: axisMax > 0 && value > 0 ? Math.max(2, value / axisMax * 100) : 0,
          inputSharePercent: inputShare,
          outputSharePercent: 100 - inputShare,
          showLabel: showEveryLabel || index % 2 === 0 || index === lastIndex,
          tooltip: metric === "requests"
            ? `${bucket.label} · ${bucket.requests} 次请求`
            : `${bucket.label} · 输入 ${formatTokenCount(bucket.inputTokens)} · 输出 ${formatTokenCount(bucket.outputTokens)}`
        };
      });
    });

    const usageChartScale = computed(() => {
      const max = niceTokenAxisMax(usageChartBuckets.value.reduce((top, bucket) => Math.max(top, bucket.value), 0));
      return {
        max,
        maxLabel: formatTokenAxisCount(max),
        midLabel: formatTokenAxisCount(max / 2)
      };
    });

    const usageModelRows = computed(() => buildTokenUsageModelBreakdown(filteredRecords.value, MODEL_LIMIT).map((row, index) => {
      const percent = row.percent > 0 ? row.percent : row.requestPercent;
      return {
        ...row,
        toneClass: row.model === "其他" ? "usage-tone-4" : `usage-tone-${index % 4}`,
        barPercent: row.totalTokens > 0 || row.requests > 0 ? Math.max(2, percent) : 0,
        detail: `${row.requests} 次请求 · 输入 ${formatTokenCount(row.inputTokens)} · 输出 ${formatTokenCount(row.outputTokens)}`
      };
    }));

    const usageLogRows = computed(() => {
      const value = toValue(ctx?.displayedTokenUsageHistory);
      const list = Array.isArray(value) ? value : [];
      return list.map((record) => {
        const input = Number.isFinite(record?.inputTokens) ? record.inputTokens : 0;
        const output = Number.isFinite(record?.outputTokens) ? record.outputTokens : 0;
        const cache = Number.isFinite(record?.cacheReadTokens) ? record.cacheReadTokens : 0;
        const total = input + output;
        const share = total > 0 ? input / total * 100 : 0;
        return {
          ...record,
          typeLabel: getTokenUsageTypeLabel(record?.type),
          categoryToneClass: `usage-tone-${CATEGORY_TONES[getTokenUsageCategory(record?.type)] ?? 0}`,
          detailLine: [record?.characterName, record?.detail].filter(Boolean).join(" · "),
          inputTokensValue: input,
          outputTokensValue: output,
          cacheReadValue: cache,
          totalTokensValue: total,
          inputSharePercent: share,
          outputSharePercent: 100 - share
        };
      });
    });

    return {
      ...(ctx || {}),
      formatTokenAggregate,
      formatTokenCount,
      usageChartMetric,
      usageSummary,
      usageCategoryCounts,
      usageChartBuckets,
      usageChartScale,
      usageModelRows,
      usageLogRows
    };
  }
};
</script>
