// Line-budget guards (audit 2026-11-27 #14): started as the four structural
// hotspots from the audit's growth table; since the 2026-12-19 arch-slimming
// A1 batch (plan §3.1) every src file at 800 lines or more is budgeted, and
// app.mjs is additionally under a down-only ratchet (see the 2026-12-19 entry
// before BUDGETS). The caps equal the measured sizes when this guard landed
// (2026-11-28, post-split):
//   app.mjs 11074 / styles.css 5134 / useMessageSender 877 / WorldInfoPanel 400
// Growth beyond a cap must be a conscious decision: bump the number here AND
// note the reason in the change (the audit's止涨 rule — 新功能优先抽独立模块).
// 2026-11-30: app.mjs 11074 → 11084 (+10) — settings-page auto re-check hook
// in the currentView watcher (silent connection probe + balance refresh).
// 2026-12-01: API 连接与服务 moved to the standalone ApiConfigPage view.
// app.mjs 11084 → 11088 (+4: async component + registration + kebab alias +
// watcher condition). styles.css 5134 → 5532 (+398): the page-level apiw-*
// wizard/status/summary classes; the old in-accordion ApiConfig.vue styles
// were reused, not duplicated. 5532 → 5536 (+4): provider-chips drag-to-scroll
// affordance (mouse panning; the scrollbar stays hidden on the chips row).
// 2026-12-01 (later): dynamic custom providers ("+ 新建" chip) — app.mjs
// 11088 → 11122 (+34: migration, URL-memory helpers, addCustomProvider) and
// styles.css 5536 → 5544 (+8: the dashed add chip). Same day, rename/delete
// for those entries: app.mjs 11122 → 11156 (+34) and styles.css 5544 → 5603
// (+59). Then the flows consolidated into the chip long-press menu (built-ins
// get rename + hide with restore): app.mjs 11156 → 11194 (+38) and
// styles.css 5603 → 5669 (+66: menu popover, backdrop, restore link).
// 2026-12-01 (motion plan P0): styles.css 5669 → 5700 (+31: --motion-spring
// token, the expanded prefers-reduced-motion kill list — Vue transitions,
// spinners, tool-title flow — and the dropdown/reveal convergence comments);
// app.mjs 11194 → 11192 (−2: motion-preference import + Sortable/iframe
// reduced-motion wiring, unused isDynamicCustomProvider removed).
// 2026-12-02 (round 3, push backdrop): app.mjs 11335 → 11340 (+5: originEl
// tracking + page-origin-out swap) and styles.css 5882 → 5898 (+16: the
// origin fade block + reduced-motion entry).
// 2026-12-02 (flash fix): app.mjs 11264 → 11316 (+52: async-chunk arm wait —
// pageEnterFx three-phase reactive binding + capped rAF poll + page-in-done
// swap + 380ms wall clock; second round moved the whole mover lifecycle into
// and styles.css 5856 → 5882 (+26: page-enter-hold + page-in-done blocks).
// 2026-12-02 (later): app.mjs 11260 → 11264 (+4: reactive pageTransitioning
// marker replacing the classList approach — Vue class patching wiped the
// imperative class before the slide could use it).
// 2026-12-02: styles.css 5840 → 5856 (+16: the is-page-transitioning overlay
// block fixing the half-height slide defect; inset:0 became four longhands).
// 2026-12-01 (motion plan P4): styles.css 5822 → 5840 (+18: the stagger
// batch block + its kill-list entry; surfaces are template-side only).
// 2026-12-01 (motion plan P3): styles.css 5795 → 5822 (+27: the collapse
// retune comments, the button.details-trigger reset, cot transitions); the
// four <details> moves are template-neutral (SFC files are not budgeted).
// 2026-12-01 (motion plan P2): app.mjs 11194 → 11260 (+66: the transition
// watcher — direction via pageTransitionFor, pageOriginHold holds, two-frame
// slide classes, wide/generation guards) and styles.css 5740 → 5795 (+48: the
// narrow-screen page-push/page-pop block with its reduced-motion kill).
// 2026-12-01 (motion plan P1): styles.css 5700 → 5740 (+37: the shared
// rph-modal enter/leave block replacing per-modal animate-fade-in, plus its
// reduced-motion kill-list coverage).
// 2026-12-01 (device findings fixes, merged in after the motion stack):
// provider switch resets the stale connection status, the outgoing-key sync
// refuses deleted providers plus the removeProvider sweep, dynamic names
// resolve in getProviderDisplayName; its unused isDynamicCustomProvider
// removal deduped against motion P0's. app.mjs 11340 → 11358 (+18 net);
// styles.css unchanged — the chip menu teleports to body and reuses classes.
// 2026-12-02 (flash fix): app.mjs 11358 → 11365 (+7 — the arm timeout branch
// parks pageEnterFx.phase on done so an abandoned slide can't leave a stuck
// hold or restart the bare panel's mount fadeIn; MemoryPanel/CharacterPanel
// modals moved inside their roots, SFC files are not budgeted).
// 2026-12-02 (about page): app.mjs 11365 → 11367 (+2 — async AboutPanel import
// + kebab alias; the PascalCase registration rides the existing components
// line, SFC/index.html/tab-navigation.mjs are not budgeted). styles.css
// 5898 → 5905 (+7 — the about-page narrow-screen description opt-in, same
// pattern as the hub rows).
// 2026-12-03 (author notice per version): app.mjs 11367 → 11379 (+12 — the
// once-ever boolean marker became a per-version string; close stores the
// version, startup compares it, web keeps a fixed once-ever marker).
// 2026-12-03 (tab micro slide): app.mjs 11379 → 11402 (+23 — the watcher's
// 'none' branch grows the directional fx for tab-root pairs: pure
// tabSlideDirection call, <html> fx class + reflow restart + reap timer) and
// styles.css 5905 → 5945 (+40 — the ≤1023.98px fx rules, the combined
// reduced-motion kill, two keyframes, rationale comment; tab-navigation.mjs
// is not budgeted).
// 2026-12-03 (device findings round 1): styles.css 5945 → 5973 (+28 — the
// P2 transition window gets an opaque page fill on the moving sheets and
// drops glass blur inside the transitioning region: a pop used to blend both
// pages' translucent text and re-blur every frame; char-grid press/release
// promotes the card to its own layer for the gesture window only).
// 2026-12-03 (device findings round 2): app.mjs 11402 → 11438 (+36 — the
// idle warm-up for the 14 async view chunks, so the first entry into a
// detail page no longer lands chunk load + mount + first slide together)
// and styles.css 5973 → 5991 (+18 — detail headers match the home bar's
// h-14 with a breathing gap below, plus the conversation-tap flash
// feedback; ConversationList.vue is not budgeted).
// 2026-12-03 (sheet-first push): app.mjs 11438 → 11413 (−25 — the arm-wait
// loop, the pending gate and the imperative page-in-push wiring are deleted;
// the push now slides an empty opaque pageSheet from the first frame and
// fades the real panel in in place when painted) and styles.css 5991 → 6004
// (+13 — the page-sheet rules, the page-in-reveal fade, the extended
// reduced-motion kill; the dead pending gate and page-in-push rules were
// removed). Later the same day the reveal became paint-gated (phone finding:
// the chat subtree's first paint lags the mount, so a timer-driven lift
// showed blank wallpaper): app.mjs 11413 → 11430 (+17 — the waitPaint
// existence poll + two-frame paint wait + 3s deadline).
// 2026-12-03 (tap-smoothness batch): app.mjs 11430 → 11571 (+141 — the
// early-armed push (beginEarlyPagePush/abortEarlyPagePush + the watcher's
// consume/land-remainder/retract hooks) so the sheet slides at the tap
// instead of after the loads; the entry preview window + idle growth
// (resetChatRenderWindowPreview + growChatRenderWindowToInitial + the
// preview-aware floor in the length watcher); the synchronous memory clear
// at loadCharacterMemories' head for the deferred load; loaded floors
// render at rest (shouldAnimate false)) and styles.css 6004 → 6028 (+24 —
// the page-sheet--retract animation, its keyframes and the reduced-motion
// kill entry; useCardOperations.mjs is not budgeted).
// 2026-12-04 (continuity spec item 1, tab capsule): styles.css 6028 → 6082
// (+54 — the --motion-emphasized token (adjudication: the spec curve gets
// its own token, --motion-standard stays), the selected-capsule block +
// squash keyframes, light/dark capsule colours, and two reduced-motion
// kill-list entries; BottomTabBar.vue is an SFC and not budgeted).
// 2026-12-04 (continuity spec item 3, avatar flight): app.mjs 11571 → 11587
// (+16 — motion-flight import, the drop guard in the watcher, the armed-drop
// in abortEarlyPagePush, the chat-gated playArmedFlight at the paint-gated
// reveal, and cancelActiveFlight in the pop branch) and styles.css 6082 →
// 6098 (+16 — the .rph-flight-flyer layer block; motion-flight.mjs,
// ConversationList.vue and CharacterPanel.vue are new/other files and not
// budgeted).
// 2026-12-04 (continuity spec item 4, ui-select menu): styles.css 6098 →
// 6133 (+35 — the rph-select-menu grow origin pair, the option-in stagger
// keyframes with the 25ms/8-step cap, and its reduced-motion block; the
// template-side changes live in ui-select.mjs which is not budgeted).
// 2026-12-04 (continuity spec item 5, chip menu): styles.css 6133 → 6205
// (+57 — the apiw-chip-menu grow-origin quartet, the enter/leave transitions,
// the item-in stagger keyframes, the backdrop fade pair and its
// reduced-motion block).
// 2026-12-04 (continuity spec item 6, grid FLIP): styles.css 6205 → 6240
// (+35 — the char-grid move/enter/leave transitions and its reduced-motion
// block; CharacterPanel.vue is an SFC and not budgeted).
// 2026-12-04 (continuity spec item 7, filter FLIP): styles.css 6240 → 6276
// (+36 — the conv-filter move/enter/leave transitions and its
// reduced-motion block; ConversationList.vue is an SFC and not budgeted).
// 2026-12-04 (continuity spec item 8, return flight): app.mjs 11587 → 11602
// (+10 — playFlightBetweenElements import, the chat->tab-root pop branch that
// flies the header avatar home by uuid lookup with the redacted-row guard;
// the flight defers one frame (nextTick+rAF) because the watcher runs before
// the landing v-show flushes, plus a navigation-won guard.
// ConversationList.vue is an SFC and not budgeted).
// 2026-12-04 (preset export selection): app.mjs 11602 → 11635 (+33 — the
// preset-export.mjs import block and exportPresetsSelection orchestration
// replacing exportPresetGroups; payload building itself lives in the new
// src/modules/preset-export.mjs, PresetExportModal.vue is an SFC and not
// budgeted).
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..');
const SRC_ROOT = join(REPO_ROOT, 'src');

const countLinesIn = async (path) => {
    const source = await readFile(path, 'utf8');
    // Same convention as `wc -l`: count newline-terminated lines (a trailing
    // newline does not start a new line).
    const withoutTrailingNewline = source.replace(/\r?\n$/, '');
    return withoutTrailingNewline === '' ? 0 : withoutTrailingNewline.split(/\r?\n/).length;
};

const countLines = async (path) => countLinesIn(new URL(`../${path}`, import.meta.url));

// Every .mjs/.js/.vue file under src/; relative paths are repo-rooted with
// forward slashes so they compare equal to the BUDGETS keys on any platform.
const collectSrcFiles = async () => {
    const files = [];
    const walk = async (dir) => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            const child = join(dir, entry.name);
            if (entry.isDirectory()) await walk(child);
            else if (/\.(mjs|js|vue)$/.test(entry.name)) files.push(child);
        }
    };
    await walk(SRC_ROOT);
    return files.sort();
};

const srcRelative = (file) => relative(REPO_ROOT, file).split('\\').join('/');

// 2026-12-06 (dark entry splash): styles.css 6282 → 6325 (+43) — data-theme
// dark overrides for the entry-transition boot animation (10 elements).
// 2026-12-05 (batch D): app.mjs 11635 → 11684 (+49) — the native in-app
// update chain orchestration (downloadAndInstallUpdate + next-startup cache
// cleanup) replaces the retired browser-handoff-only path.
// 2026-12-05 (mobile cleanup batches A3/B3): useMessageSender 877 → 878
// (+1: requestDiagnostic dep passed to buildWorldInfoScan for the journal
// downgrade) and styles.css 6276 → 6282 (+6: .cot-body opacity joins the
// collapse transition, mirroring .settings-collapse).
// 2026-12-07 (data-safety P0): app.mjs 11684 → 11764 (+80) — clearChat became
// an authoritative storage operation (11-step sequence: producer stop, queue
// drain, replaceChat, read-back verify, baseline re-anchor, awaited memory-key
// deletes, memory swap last, conditional toasts) and persistSingleDraft rides
// the shared save queue; the growth is the price of deletion being verifiable.
// The same day, the saveData split into three independent failure segments
// added +21 more: 11764 → 11785 (each segment journals its own failures);
// the notifyChatSaveFailure journal + D6 fallback instrumentation completed
// the storage-observability wiring at 11785 → 11795. The P1 baseline fixes
// (branch-switch loader reuse + adoption predicate) added the final +12:
// 11795 → 11807. The native audit wiring (chatIntegrity section builder +
// chat-integrity import) closed the P1 batch at 11807 → 11835; the
// acceptance-found empty-scope baseline fix (greeting row never persisted)
// added the final +5: 11835 → 11840; the legacy-scope root-fix (migration-
// on-read replacing the dead fallback gate + fire-and-forget copy) added
// +6: 11840 → 11846.
// 2026-12-08 (data-safety P2-A): app.mjs 11846 → 11859 (+13) — the scoped-keys
// registry adapter (deleteFragments null-db tolerance comment included) and
// the clearChat registry wiring; the four deletion sites collapsed into
// registry helper calls, which alone nets roughly −9 here (the list literals
// outweighed the helper calls) and −40+ across the composables.
// 2026-12-08 (data-safety P2-B): app.mjs 11859 → 11897 (+38) — the character
// store factory wiring + getStoredMany wrapper + segment-A persist call +
// in-situ comments. The plan's "net negative" expectation inverted: the
// five write sites were each one line, while the store wiring, wrapper and
// rationale comments are structural. The moved-out logic lives in
// character-store.mjs (unbudgeted new module); the per-site collapse will
// not repay the wiring, so the cap rises with the rationale on record.
// 2026-12-09 (data-safety P2-C): app.mjs 11897 → 11891 (−6) — the
// scopedKeysStorage adapter sheds its retired fragments member.
// 2026-12-09 (data-safety P2-D): app.mjs 11891 → 11966 (+75) — the media-sweep
// entry points (runMediaSweep + settings confirm flow + clearChat step 12 +
// one dep line): the orphan decision itself lives native-side, so the JS
// addition is wiring, zero-plaintext journaling and user-facing copy; the
// pure helpers live in media-sweep.mjs (unbudgeted new module).
// 2026-12-09 (data-safety P2-E): app.mjs 11966 → 12014 (+48) — the
// runLegacyBatchAdoption binding (storage closures + zero-plaintext streak
// read/write) + one dep line; the pass rules live in
// legacy-batch-adoption.mjs (unbudgeted new module).
// 2026-12-09 (flat-list sorting alignment): app.mjs 12014 → 12036 (+22) — the
// desktop-only matchMedia guard + re-bind guard in initializeSortableList and
// the moveFlatListItem/moveRegexScript/moveWorldInfoEntry helpers (same
// 2026-12-06 presets decision: mobile sorts via ▲▼ buttons, not drag).
// 2026-12-09 (flat-list sorting alignment): WorldInfoPanel.vue 400 → 416
// (+16) — the in-card ▲▼ mobile sorting buttons (mirroring RegexPanel, which
// is unbudgeted) and the alignment comments.
// 2026-12-10 (card copy + row swipe): app.mjs 12036 → 12037 (+1) — the
// duplicateCharacter destructure/return wiring; the logic itself lives in
// useCardOperations.mjs (unbudgeted). styles.css 6325 → 6381 (+56) — the
// QQ-style row swipe action styles (.row-action trio, snap transition and
// reduced-motion guard) on the conversation list. Then 6381 → 6392 (+10) —
// the under-buttons visibility guard: hidden until the row is revealed so
// translucent active/hover tints cannot bleed painted buttons through a
// row that never moved (user-reported screenshot). Then 6392 → 6405 (+13) —
// touch-hover latch fix: row hover wrapped in (hover: hover) so phone taps
// stop latching a stuck gray patch, and hover/active/flash tints moved to
// overlay layers (background-image gradient / inset box-shadow) that no
// longer replace the row's opaque base (photo bleed-through on
// custom-page-background setups, user-reported).
// 2026-12-11 (touch-surface batch 1): styles.css 6325 → 6352 (+27) — the
// audit A1/A2/A3/A5 hover rules plus the six dark companions of the Tailwind
// hover utilities each wrapped in @media (hover: hover) and (pointer: fine)
// so a touch tap cannot stick a hover state on (desktop unchanged by
// construction). Two comma-groups (message-action --active, dark gradient
// stops) split base/hover instead of gating the base half.
// 2026-12-11 (touch-surface batch 1, same day): styles.css 6352 → 6373 (+21)
// — the global selection lock (body user-select / -webkit-user-select /
// -webkit-touch-callout: none) plus the whitelist restore block (textarea,
// input, [contenteditable], .markdown-body, .selectable-text); copyable
// content opts back in via the .selectable-text marker in SFC templates
// (unbudgeted).
// 2026-12-12 (touch-surface batch 2): styles.css 6373 → 6451 (+78) — the
// audit B1-B4 face plus the markdown-body link errata and secret-input
// button (39 rule blocks) each wrapped in @media (hover: hover) and
// (pointer: fine); novel/index.html's .hover-card rule is gated in place
// (HTML files are not budgeted). Pure re-indent + wrap, desktop unchanged
// by construction; the T1 transitional B-face whitelist is gone for good.
// 2026-12-12 (merge of feat/card-copy-row-actions): the card-copy trail
// above and the touch-surface trails grew in parallel from the 6325 base
// (card-copy +80, batches +126). Merged actuals: app.mjs 12036 → 12037
// (card-copy's +1 wiring) and styles.css 6451 → 6531 (+80, the row-action
// trio landing on top of the gated hover base; card-copy's own
// conversation-row gating replaces the transitional T1 whitelist entry,
// stripped in the follow-up commit).
// 2026-12-12 (card-copy merge closeout): styles.css 6531 → 6532 (+1) — the
// conversation-row hover block aligned to the repo-wide compound query
// (one comment line in styles.css) and the T1 transitional whitelist
// emptied for good (the is-active mirror moved to the permanent list).
// 2026-12-13 (status dock): app.mjs 12037 → 12085 (+48) — wiring only: the
// composable call and its context spread, the back-button stack entry, the
// renderer's new members, the panel names written next to uiTemplateBlocks,
// the two card-operations deps and the log's two render-window loaders. The
// rules and the orchestration live in
// modules/status-dock.mjs and composables/useStatusDock.mjs (unbudgeted) and
// the markup in components/chat/StatusDockSheet.vue (unbudgeted).
// styles.css 6532 → 6941 (+409) — the status dock sheet (surface, handle,
// title row, tabs, card area, skeleton, pointer strip), the in-flow spacer that
// pushes the log, the name-row toggle and its states, the composer's unread
// dot and the row flash.
// 2026-12-13 (status dock, review on a real send): styles.css 6941 → 6963
// (+22) — the title row from three tabs on: the floor chip reduced to its
// number, the row's and the tabs' tighter padding.
// 2026-12-16 (status dock polish): styles.css 6963 → 6974 (+11) — the chevron's
// disabled look on a floor without a card, room for a long tab name beside a
// short one (and the floor chip giving up its words for it), and the "no card
// here" line in the card area is gone (such a floor is the bar alone).
// 2026-12-15 (status dock review): styles.css 6941 → 6963 (+22) — the floor
// number under each message's avatar, plus its immersive-mode placement on
// the bubble's top edge (the maintainer's call; the count agrees with the
// dock's floor chip).
// 2026-12-14 (status dock review): styles.css 6989 → 6941 (-48) — the name-row
// dock toggle is gone (the composer's tool-strip entry is the one control now),
// and the bar's bottom padding grows to 0.875rem: 6px read as the safe area
// gone on a 3-button-nav phone (device finding), the island had left ~18px.
// 2026-12-13 (status dock review): styles.css 6963 → 6989 (+26) — the composer
// as a fixed bottom bar instead of a floating island: the bar's padding and top
// hairline, the keyboard lift split off the solid-tier fill, the island's card
// chrome (border, radius, shadow, ring) removed from the compensation rules.
// 2026-12-15 (status dock off path): app.mjs 12085 → 12086 (+1 — showToast joins
// toasts in the context return, so the composer's components can raise toasts;
// the entry's long-press off path confirms with one).
// 2026-12-15 (undock card heights): app.mjs 12086 → 12093 (+7 — the frame height
// report gains a floor: the empty parse report (4px) is refused, so a re-created
// frame can never be pinned to 4px and throttled out of rendering; see
// rich-text-iframe-contract for the shim half of the fix).
// 2026-12-15 (blank cards): app.mjs 12093 → 12108 (+15 — the host asks every
// card frame for a fresh height when the page is shown again: a hidden page
// produces no frames, so a card mounted or restored meanwhile may never have
// reported one).
// 2026-12-11 (context audit P0): app.mjs 12036 → 12054 (+18) — the
// callMemoryModel chat-model fallback, the useRollingSummary
// reportReconcileResult wiring, the nested world-info key flatten and one
// import; the failure-report logic lives in memory-failure-report.mjs
// (unbudgeted new module).
// 2026-12-11 (context audit P0): useMessageSender.mjs 878 → 880 (+2) — the
// droppedEntries destructure + one snapshot-stage param so budget-cut world
// info entries reach the context viewer.
// 2026-12-14 (P0 replayed onto main for the context steward branch): the
// card-copy / touch-surface trail above and the P0 trail grew in parallel
// from the 12036 base. Merged actuals: app.mjs 12037 → 12055 (P0's +18
// landing on top) and useMessageSender.mjs 878 → 879.
// 2026-12-14 (context steward M1): app.mjs 12055 → 12084 (+29) — the live
// snapshot now reports floorCount/windowTurns for the digest scheduler (A1),
// getCoveredTurnRanges wiring for covered-first eviction (A2) and usage
// recording on callMemoryModel with a meta param plus the two call sites
// (A3); the selector logic itself lives in context-window.mjs (unbudgeted).
// useMessageSender.mjs 879 → 882 (+3) — the getCoveredTurnRanges destructure
// and its pass-through into buildBaseMessages.
// 2026-12-14 (context steward M3, sticky retention): app.mjs 12084 → 12086
// (+2) — normalizeWorldInfoEntry gains the stickyTurns whitelist line (scan
// logic lives in world-info-sticky.mjs / world-info-scan.mjs, both
// unbudgeted). useMessageSender.mjs 882 → 883 (+1) — stickyHistory passed to
// the scan stage.
// 2026-12-14 (context steward M3, sticky + recursion settings UI):
// WorldInfoPanel.vue 416 → 445 (+29) — the settings grid gains the sticky
// retention slider and the recursion-depth slider, and the entry editor
// gains the per-entry sticky override input.
// 2026-12-16 (merge context branches): the status-dock trail above and the
// steward trail grew in parallel again. Merged actuals: app.mjs 12108 → 12157
// (steward's net +49 on top), useMessageSender.mjs 878 → 883 (steward's net
// +5), WorldInfoPanel.vue 416 → 445 (+29); styles.css unchanged at 6974 —
// the steward never touched it.
// 2026-12-17 (M5-C1 detail tiers): app.mjs 12157 → 12148 (−9) — the tier
// wiring (import, applyMemoryDetailTier, tier options, loader migration hook)
// landed while the two raw slider computeds (keepFloors / summaryBatchSize)
// left; the panel's detail-tier selector writes through via the module.
// 2026-12-17 (M5-D1 window inference): app.mjs 12148 → 12163 (+15) — the
// fetch-site window sweep, the settingsState destructure addition and the
// three budget-row computeds are wiring only; the logic lives in
// model-context-window.mjs (unbudgeted).
// 2026-12-17 (M5-D2 cache adaptive): app.mjs 12163 → 12209 (+46) — the
// recordApiUsage hook (streak fold + downgrade + restore toast), the module
// import block and the panel's streak computed are wiring; the logic lives
// in cache-adaptive-tier.mjs (unbudgeted).
// 2026-12-17 (M5-D2 provider meta): useMessageSender.mjs 883 → 886 (+3) — the
// chat usage record gains the serving provider id (the streak's key); one
// comment line plus one field line plus wrap.
// 2026-12-17 (M5-C2 WI budget auto): app.mjs 12209 → 12216 (+7) — the WI
// budget-row computeds + destructure are wiring (derivation lives in
// model-context-window.mjs); WorldInfoPanel.vue 445 → 466 (+21) — the budget
// row gains the effective-value display, the auto badge and the slider
// computed. The task book §8 explicitly authorizes this bump (ruling 5:
// budget automation lands here; scan-depth sliders stay untouched).
// 2026-12-17 (device-pass slider fix): WorldInfoPanel.vue 466 → 469 (+3) — the
// slider computed unwraps injected computed refs via toValue; the comment
// documents why (appContext injects raw refs the script side must unwrap).
// 2026-12-18 (About page dividers): styles.css 6974 → 6983 (+9) — adds the
// .settings-link-row + .settings-accordion adjacency rule and its dark-theme
// border colour, so an accordion row following a link row gets the same
// hairline as link-to-link rows (About 更新日志 / 开源许可声明).
// 2026-12-19 (arch slimming A1, plan §3.1): the guard widens from the four
// audited hotspots to every src file at 800 lines or more — seven more files
// pinned at their measured sizes (useStatusDock 1194, request-diagnostics
// 1174, ApiConfigPage 1132, MemoryPanel 975, card-utils 874, MessageList 858,
// useDataIO 839) — and a scanner test keeps future hotspots from escaping the
// table. The other caps may be raised with a dated note above, as before.
// app.mjs alone is under a down-only ratchet: its cap is bounded by the low
// water mark plus the ledger. Extraction lowers the mark to the new measured
// size; raising the cap needs a maintainer-approved ledger entry (date, lines,
// reason). Agents never add ledger entries.
// 2026-12-19 (arch slimming B1a, step 1): app.mjs 12215 → 12078 (−137) —
// 39 active-tool definition constants and normalizers moved verbatim to
// src/modules/active-tools-definitions.mjs; the low water mark follows.
// 2026-12-19 (arch slimming B1a, step 2): app.mjs 12078 → 11786 (−292) —
// 18 result-formatting and tool-call metadata helpers (formatActiveToolResultContext
// is the largest) moved verbatim to src/modules/active-tools-format.mjs.
// 2026-12-19 (arch slimming B1a, step 3): app.mjs 11786 → 11707 (−79) — the
// four UI-model helpers moved verbatim to src/modules/active-tools-ui.mjs. The
// pure layer of the active-tool family is now out: 12215 → 11707 (−508).
// 2026-12-19 (stagger fallback): ApiConfigPage 1132 → 1133 (+1) —
// endStaggerOnStart is returned from setup. It had been defined but never
// returned since c5cd359, so the template handler was unbound (a Vue warning
// per render) and the 700 ms fallback that closes the stagger window never ran.
// 2026-12-19 (arch slimming B1b, step 1): app.mjs 11707 → 11670 (−37) — the
// definition-side state of the active-tool family (activeTools,
// showActiveToolSettings, editingActiveTool) plus normalizeActiveTools and
// getEnabledActiveTools moved into the self-held composable
// src/composables/useActiveTools.mjs; the low water mark follows.
// 2026-12-19 (arch slimming B1b, step 2): app.mjs 11670 → 11517 (−153) — the
// five tool-call scanners and the result payload builder moved to
// src/modules/active-tools-scan.mjs as functions parameterized on the tools
// list; useActiveTools binds the scanners onto the stored list.
// 2026-12-19 (arch slimming B1b, step 3): app.mjs 11517 → 11514 (−3) — the
// active-tool domain is assembled as one object (activeToolsDomain) and handed
// to useMessageSender and useActiveToolPipeline instead of 38 loose keys;
// useMessageSender.mjs 886 → 898 (+12) — the composable takes that one key
// and destructures the ten family names from it locally (the growth is the
// local destructure replacing nine flat deps keys).
// 2026-12-19 (B1b review, maintainer's ruling delegated): app.mjs 11514 →
// 11511 (−3) — three keys app.mjs handed useMessageSender that the composable
// never destructured are gone.
// 2026-12-19 (device smoke ②, stop during a tool continuation):
// useMessageSender.mjs 898 → 901 (+3) — the continuation cleanup also clears a
// state the user's stop already emptied (a flush in the same finally could
// re-raise the has-response flag over it); three comment lines.
// 2026-12-19 (stopped tool call reads "已中止", maintainer's ruling): app.mjs
// 11511 → 11510 (−1) — the three lines that filed a stopped call as an error
// became one call into active-tools-ui.mjs; the timeline step gained a
// `cancelled` flag.
// 2026-12-19 (dark Thinking panel): styles.css 6983 → 7027 (+44) — the panel's
// light surfaces (white body, blue-50 open header) get their dark counterparts;
// its tokenized step titles were 1.26:1 on the white card in dark mode.
// 2026-12-20 (arch slimming B2, step 1): app.mjs 11510 → 11421 (−89) — normalizeApiUsage moved to utils.mjs; normalizeMemoryFactPayload and parseMemoryToolTurnRange moved to memory-utils.mjs; the imports they left behind (FACT_KIND_CHARACTER, readUsageNumber) are gone.
// 2026-12-20 (arch slimming B2, step 2): app.mjs 11421 → 11246 (−175) — normalizeWorldInfoEntry and parseWorldInfoKeysText moved to world-info-normalize.mjs; the entry normalizer stays in app.mjs as a one-line wrapper bound to the system entry list.
// 2026-12-20 (arch slimming B2, step 3): app.mjs 11246 → 11220 (−26) — normalizeRegexScript and the systemRegexNames constant moved to regex-normalize.mjs.
// 2026-12-20 (arch slimming B2, step 4): app.mjs 11220 → 11207 (−13) — CHAT_RUNTIME_ONLY_FIELDS and serializeChatMessage moved to chat-serialize.mjs; the serializer stays in app.mjs as a one-line wrapper that supplies the Vue-aware unwrap.
// 2026-12-20 (arch slimming B2, noImplicitAny): two modules cross 800 lines
// from JSDoc alone — memory-ledger.mjs 789 → 1133, utils.mjs 707 → 976. Every
// added line is a comment (the syntax trees are identical to before, compared
// with espree), so both are pinned at their measured size rather than split.
// 2026-12-20 (arch slimming B2, dead-code ruling): utils.mjs 976 → 965 — bytesToBase64
// and the isDatabaseClosingError stub, neither of which had a caller, are removed.
// 2026-12-20 (arch slimming B2, dead-code ruling): app.mjs 11207 → 11206 (−1) — the isDatabaseClosingError stub always returned false, so its line in isRetryableChatStorageError was dead; the stub is gone from utils.mjs too.
// 2026-12-20 (arch slimming D1): app.mjs 11206 → 11202 (−4) — marked, DOMPurify and Sortable are module imports now, so the guards for a missing global and the unsanitized fallback in renderReleaseNotesHtml are gone.
// 2026-12-20 (regex first-visit drag fix): app.mjs 11202 → 11174 (−28) — the flat-list drag wiring (initializeSortableList) moved to flat-list-sortable.mjs, where it waits for the list instead of trying once on the next tick; app.mjs keeps the one-line call.
// 2026-12-20 (arch slimming C1, step 1): app.mjs 11174 → 11065 (−109) — the seven API error and timeout helpers moved to api-error.mjs (type island); the sender and the tool pipeline import them instead of taking them as deps keys.
// 2026-12-20 (arch slimming C1, step 2): app.mjs 11065 → 11033 (−32) — the six diagnostics display helpers (severity ranks, dot classes, result labels, relative timestamps) moved to diagnostics-format.mjs (type island); the three label helpers reach __ctx straight from the module import.
// 2026-12-20 (arch slimming C1, step 3): app.mjs 11033 → 10820 (−213) — the diagnostics journal bridge, counters, failure list and the export/copy/clear orchestration moved to useDiagnosticsExport.mjs; maybeShowLastCrashNotice stays in app.mjs and calls the composable's exportRequestDiagnostics.
// 2026-12-20 (arch slimming C1, step 4): app.mjs 10820 → 10690 (−130) — the update check/install glue (renderReleaseNotesHtml, checkForUpdates, dismiss marker, download/cleanup chain, release page) moved to useAppUpdate.mjs; app.mjs keeps the uiState destructure, the RPHUpdateChecker object for the shell guard and the 5-second setTimeout shell (the wiring sits right after showToast because the composable receives it directly).
// 2026-12-20 (arch slimming C2): app.mjs 10690 → 10441 (−249) — the TTS glue (status/voice state, service switch, per-message speak entry points, cloud-config sync and the four cloud-field watchers) moved to useTts.mjs; app.mjs keeps a 9-line useTts wiring plus the settingsSectionsOpen line.
// 2026-12-21 (arch slimming C3, step 1): app.mjs 10441 → 10405 (−36) — the five pure token usage helpers (the two payload extractors, the record type label, the time range table and the time filter options) moved to token-usage-format.mjs (type island); the sender and the UI template pipeline import getApiUsagePayload instead of taking it as a deps key.
// 2026-12-21 (arch slimming C3, step 2): app.mjs 10405 → 10303 (−102) — the usage history state, the serialized save queue, recordApiUsage with its cache-outcome downgrade hook and the filtered / paged computeds moved to useTokenUsage.mjs; app.mjs keeps an 8-line wiring after confirmAction and reads the save queue through getTokenUsageSaveQueue().
// 2026-12-22 (usage category fix): utils.mjs 965 → 970 (+5) — getTokenUsageCategory learned the memory / fact / ui_template_batch record types and documents which types fall in which usage filter (five comment lines, no new code).
// 2026-12-22 (default-avatar letter circles): app.mjs 10303 → 10300 (−3) — the placeholder value moved to utils.mjs (DEFAULT_AVATAR + isDefaultAvatar, so app.mjs lost its const and gained one import) and currentCharacterAvatar resolves the placeholder to '' in the same single line.
// 2026-12-22 (default-avatar letter circles): utils.mjs 970 → 985 (+15) — DEFAULT_AVATAR and isDefaultAvatar moved here from app.mjs.
// 2026-12-22 (default-avatar letter circles): MessageList.vue 858 → 889 (+31) — the per-message/legacy avatar helpers plus letter-circle fallbacks on the floor avatar, the empty-chat state and the typing bubble (the placeholder renders as the initial everywhere).
// 2026-12-22 (arch slimming C4): app.mjs 10300 → 10093 (−207) — the provider balance glue (the storage key, the serialized save queue, single-flight fetch, connection resolution, the refresh sweep, the cached guard verdict and the send-time confirm) moved to useProviderBalance.mjs (9 deps); the only body change is if (!db) → if (!getDb()) on the save path.
// 2026-12-22 (arch slimming C5, step 1): app.mjs 10093 → 9801 (−292) — the provider selection and key glue (the three key-input helpers, 20 selection/catalogue declarations, the startup normalizeApiProviderSettings() call and the two key watchers) moved to useProviderConfig.mjs (5 deps: showToast wrapped, memorySettings via memorySystemState).
// 2026-12-22 (arch slimming C5, step 2): app.mjs 9801 → 9779 (−22) — the three stray helpers (isValidChatProviderId, getApiEndpoint, checkApiStatus) joined useProviderConfig.mjs, which now imports checkConnectionStatus from utils.mjs.
// 2026-12-22 (arch slimming C6, steps 1-2): app.mjs 9779 → 9505 (−274) — the model fetch glue (the per-provider and editing-provider fetch, the keyed sweep, the private list id) moved to useModelSelection.mjs (7 deps, providerConfig domain object from C5).
// 2026-12-26 (arch slimming C8): app.mjs 9350 → 9168 (−182) — the per-turn runtime ledger (attach, state-at-turn, log rebuild, turn prune, clear-chat reset, the branch-scoped runtime store, the swipe turn-segment pair and the branch copy) moved to useUiTemplateRuntime.mjs (9 deps; the C7 products ride a library domain object and the pipeline wiring a pipeline domain object).
// 2026-12-26 (arch slimming C7): app.mjs 9504 → 9350 (−154) — the UI template library (the global list ref, the editing dialog state, the settings flag, the ensure/normalize helpers, the merged read models, the editor CRUD and the render/click helpers) moved to useUiTemplateState.mjs (5 deps; saveData/showToast/confirmAction late-bound).
// 2026-12-26 (arch slimming C9): app.mjs 9168 → 9051 (−117) — the main-model update chain (the <ui_template_updates> tag constants, the block stripper, the update instruction builder, the sub-model context-injection system prompt and the inline applier) moved to useUiTemplateMainModelUpdates.mjs (8 deps; the C7 products ride a library key, the C8 runtime products a runtime domain object, and the pipeline mark/fail late-bound wrappers).
// 2026-12-26 (default avatar vs the media store): app.mjs 9051 → 9049 (−2) — the avatar media writer moved into avatar-media.mjs (the placeholder is never written, stored copies go back to the constant at load); the creation call and the load-time restore replace the five-line inline writer.
// 2026-12-26 (UI template panels on the host theme): app.mjs 9049 → 9045 (−4) — EXECUTABLE_FRAME_MIN_REPORT moved to utils.mjs so a panel's mount height can share the host's empty-report floor; app.mjs keeps the comment that points at it.
// 2026-12-26 (UI template panels on the host theme): utils.mjs 985 → 1002 (+17) — the shared EXECUTABLE_FRAME_MIN_REPORT constant (moved from app.mjs with its rationale) and the dark colour-scheme baseline of buildExecutableHtmlDocument, with the WebView measurement that calls for it.
// 2026-12-26 (provider pane / model pool, commit 3): the three-step wizard
// CSS left styles.css (−409: steps, connector, chips, the add chip, the
// inline rename editor, hide/restore, model rows, the accent fill variables
// and their dark overrides) and the provider pane took its place (+840: the
// two-column frame, provider and binding rows, the drill-in title bar,
// status / key / model cards, the four bottom sheets, checkbox rows,
// skeleton rows with their reduced-motion kill, the menu consequence note).
// styles.css 7027 → 7461 (+434). The same commit moved readFileAsDataUrl from
// app.mjs into utils.mjs (typed island module): utils.mjs 1002 → 1015 (+13,
// JSDoc included); app.mjs measures 9041 against the 9045 cap, which stays
// at the water mark because the composer's picker wiring lands next.
// 2026-12-28 (flat usage page): utils.mjs 1015 → 1029 (+14) — formatTokenAggregate
// keeps grouped digits below one million (it printed "0M" for 376) and
// formatTokenUsageTime drops to month-day hour-minute within the current year.
// ApiConfigPage.vue 1133 → 685 (−448): the wizard template and its chip /
// rename / stagger script moved into components/api/ApiProviderPane.vue (408),
// ApiProviderDetail.vue (172) and composables/useProviderPane.mjs (351); the
// cap follows the measured size.
// 2026-12-26 (composer 「选择模型」 + top-bar 「对话设置」, commit 4): the
// quick-settings card left styles.css (−18) and the three-tier popover took
// its place (+213: the popover frame and its stacking level, provider rows,
// the model list, the search row, the footer with 管理模型 and the 思考强度
// slider). styles.css 7461 → 7656 (+195). The 对话设置 panel reuses the
// composer's Tailwind classes and adds no CSS. app.mjs 9041 → 9044 (+3: the
// ChatParamsButton import, its kebab alias and the narrowed "chatParams"
// provide) — still under the water mark, so the cap and the ratchet stay
// where they are.
// 2026-12-27 (maintainer feedback on the merged pool): the 思考强度 slider
// got its dedicated thick-pill look (.mp-effort-range, ~36 lines incl. the
// dark override) and the tier-2 chevron rule renamed mp-chev--down →
// mp-chev--right. styles.css 7656 → 7696 (+40).
// 2026-12-27 second pass (panel look + toolbar swap): the pill slider became
// the shared .range-pill (accent-fill var + dark popover accent, +4) and
// .mp-pop-body appeared for the tier crossfade (+9). styles.css 7696 → 7709
// (+13).
// 2026-12-28 storage-recycle: the three content-delete bodies (deletePreset /
// deleteRegex / deleteWorldInfo) moved verbatim into src/modules/content-deletes.mjs
// (snapshot-before-delete wiring), so the measured line count dropped
// 9045 → 9019 and the cap + low water mark ratchet down with it.
// 2026-12-28 settings data tidy: .settings-accordion-value--wide lets the
// 存储管理 row's value past the phone value caps (+8). styles.css 7709 → 7717.
// 2026-12-28 usage dashboard: the flat usage page became a dashboard (time
// pills, KPI strip, trend chart, model breakdown, log bars) and the dark
// segmented-switch rules lost their .settings-accordion scope so standalone
// switches follow dark mode (+610: .usage-* block, the global switch rules,
// minus the old flat-page spacing). styles.css 7717 → 8327.
// 2026-12-28 用量信息 bar: speed / tokens + cache pill / context ring styles
// for the refreshed composer bar (+31). styles.css 8327 → 8358.
// 2026-12-28 capacity era (plan v2): the sender gained the governor gate
// (assemble closure + WI yield + pressure-compaction wait + hard-boundary
// refusal + provider window-error guidance + idle prediction hook). The
// cap follows the measured size; app.mjs stayed at its low water mark.
// 2026-12-28 用量信息 floats above the input island: absolute positioning
// (bottom: 100%, centered, transparent) so toggling it never changes the
// composer height (+11). styles.css 8358 → 8369.
const APP_MJS_LOW_WATER_MARK = 9019;
const APPROVED_APP_MJS_BUMPS = [];

const BUDGETS = [
    ['src/modules/app.mjs', 9019],
    // Storage sub-view drill transitions + wrapper grid (2026-12-29).
    ['assets/css/styles.css', 8520],
    ['src/composables/useMessageSender.mjs', 1042],
    // 2027-01-01: sort-mode back rules (useEntryListSort wiring + header back).
    ['src/components/views/WorldInfoPanel.vue', 493],
    ['src/composables/useStatusDock.mjs', 1194],
    ['src/modules/request-diagnostics.mjs', 1174],
    ['src/modules/memory-ledger.mjs', 1133],
    // Storage sub-view header/scroll wiring + segmented balance switch
    // (2026-12-29). 685 -> 730.
    ['src/components/views/ApiConfigPage.vue', 730],
    ['src/modules/utils.mjs', 1029],
    ['src/components/views/MemoryPanel.vue', 975],
    ['src/modules/card-utils.mjs', 874],
    ['src/components/chat/MessageList.vue', 889],
    ['src/composables/useDataIO.mjs', 839],
];

test('structural hotspots stay within their line budgets', async () => {
    for (const [file, cap] of BUDGETS) {
        const lines = await countLines(file);
        assert.ok(
            lines <= cap,
            `${file} is ${lines} lines, over its budget of ${cap}. ` +
            (file === 'src/modules/app.mjs'
                ? 'app.mjs is under the down-only ratchet: put the new wiring into a thin composable ' +
                  'or module, or ask the maintainer for an APPROVED_APP_MJS_BUMPS entry — agents do ' +
                  'not raise this cap themselves.'
                : 'If the growth is deliberate, raise the cap in tests/line-budget-contract.test.mjs ' +
                  'and note why in the change — do not shrink files to pass this test.')
        );
    }
});

test('line budgets stay pinned to the audited sizes (caps are not drifting)', () => {
    // Pin the caps themselves so a "bump the cap" commit is at least a visible
    // edit to this list. Update these if the caps above legitimately change.
    assert.deepEqual(BUDGETS.map(([file, cap]) => [file, cap]), [
        ['src/modules/app.mjs', 9019],
        // Storage sub-view drill transitions + wrapper grid (2026-12-29).
    ['assets/css/styles.css', 8520],
        ['src/composables/useMessageSender.mjs', 1042],
        // 2027-01-01: sort-mode back rules (useEntryListSort wiring + header back).
    ['src/components/views/WorldInfoPanel.vue', 493],
        ['src/composables/useStatusDock.mjs', 1194],
        ['src/modules/request-diagnostics.mjs', 1174],
        ['src/modules/memory-ledger.mjs', 1133],
        ['src/components/views/ApiConfigPage.vue', 730],
        ['src/modules/utils.mjs', 1029],
        ['src/components/views/MemoryPanel.vue', 975],
        ['src/modules/card-utils.mjs', 874],
        ['src/components/chat/MessageList.vue', 889],
        ['src/composables/useDataIO.mjs', 839],
    ]);
});

test('the app.mjs cap never exceeds the low water mark plus approved bumps', () => {
    const approvedLines = APPROVED_APP_MJS_BUMPS.reduce((sum, entry) => sum + entry.lines, 0);
    const cap = BUDGETS.find(([file]) => file === 'src/modules/app.mjs')[1];
    assert.ok(
        cap <= APP_MJS_LOW_WATER_MARK + approvedLines,
        `app.mjs cap ${cap} exceeds the low water mark ${APP_MJS_LOW_WATER_MARK} + ` +
        `${approvedLines} approved lines. Extraction work lowers the water mark instead; ` +
        `raising the cap requires a maintainer-approved APPROVED_APP_MJS_BUMPS entry ` +
        `(date, lines, reason) — agents must not add ledger entries.`
    );
});

test('every src file at 800 lines or more is budgeted', async () => {
    const untracked = [];
    for (const file of await collectSrcFiles()) {
        const lines = await countLinesIn(file);
        if (lines < 800) continue;
        const rel = srcRelative(file);
        if (!BUDGETS.some(([budgeted]) => budgeted === rel)) untracked.push(`${rel} (${lines} lines)`);
    }
    assert.deepEqual(
        untracked,
        [],
        `src files at 800+ lines missing from BUDGETS — pin them at their measured size ` +
        `or split them: ${untracked.join(', ')}`
    );
});
