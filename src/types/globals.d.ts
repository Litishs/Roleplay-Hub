// Ambient declarations for the page globals the app reads without importing
// them. Scope of the type island (2026-12-20, see jsconfig.json).
//
//   - RPH* namespace objects that modules attach to globalThis / window;
//   - marked / DOMPurify / Sortable, still loaded as UMD `defer` globals by
//     index.html until the ESM migration (plan item D1) removes the tags.
//
// A module with ESM exports is mapped with `typeof import(...)`, so the
// declaration follows the real module. Globals assembled at runtime inside
// modules outside the island are typed by hand and stay loose until their
// module joins the island.

type RPHRuntimePolicyModule = typeof import('../modules/runtime-policy.mjs').RPHRuntimePolicy;
// The three below are subsets a module picks from its own exports before it
// attaches them, so they are `Pick` of the module rather than the whole thing.
type RPHMemoryDetailLevelsModule = Pick<typeof import('../modules/memory-detail-levels.mjs'),
    'DETAIL_TIERS' | 'DETAIL_TIER_IDS' | 'snapDetailLevel' | 'applyDetailTier' | 'migrateDetailLevel'>;
type RPHModelContextWindowModule = Pick<typeof import('../modules/model-context-window.mjs'),
    'inferContextWindow' | 'inferMaxOutputTokens' | 'deriveContextBudget' | 'resolveAutoContextBudget'>;
type RPHCacheAdaptiveTierModule = Pick<typeof import('../modules/cache-adaptive-tier.mjs'),
    'CACHE_DOWNGRADE_STREAK' | 'recordCacheOutcome' | 'streakFor' | 'shouldDowngrade' | 'ensureCacheAdaptiveState'>;

declare global {
    interface Window {
        RPHRuntimePolicy: RPHRuntimePolicyModule;
        RPHMemoryDetailLevels: RPHMemoryDetailLevelsModule;
        RPHModelContextWindow: RPHModelContextWindowModule;
        RPHCacheAdaptiveTier: RPHCacheAdaptiveTierModule;
        RPHRequestDiagnostics: RPHRequestDiagnosticsGlobal | undefined;
        RPHStorage: RPHStorageGlobal | undefined;
        generateUUID: typeof import('../modules/utils.mjs').generateUUID;
        parseCot: typeof import('../modules/utils.mjs').parseCot;
    }

    // ---- Globals assembled at runtime outside the island ------------------------
    // Typed by hand; they narrow automatically once their module joins.

    /** request-diagnostics.mjs — the journal every subsystem writes to. */
    interface RPHRequestDiagnosticsGlobal {
        start(options: any): any;
        begin(options: any): any;
        behavior(options: any): any;
        logStorageEvent(event: any): void;
        setRecordMeta(meta: any): void;
        breadcrumb(entry: any): void;
        getLatest(): any;
        getAll(): any[];
        clear(): void;
        getRevision(): number;
        onChange(listener: () => void): void | (() => void);
        readonly maxRecords: number;
        readonly storageKey: string;
        readonly schemaVersion: number;
        buildExportPayload(...args: any[]): any;
        buildShortSummary(...args: any[]): any;
    }

    /** storage-repository.mjs — the key/value store (native plugin or localStorage). */
    interface RPHStorageGlobal {
        readonly isNative: boolean;
        init(): Promise<void>;
        get(key: string): Promise<any>;
        getMany(keys: string[]): Promise<any[]>;
        set(key: string, value: any): Promise<void>;
        setMany(entries: Array<{ key: string; value: any }>): Promise<void>;
        remove(key: string): Promise<void>;
        setSecret(key: string, value: string): Promise<void>;
        getSecret(key: string): Promise<string | undefined>;
        removeSecret(key: string): Promise<void>;
        exportBackup(...args: any[]): Promise<any>;
        restoreBackup(...args: any[]): Promise<any>;
        writeMediaDataUrl(...args: any[]): Promise<any>;
        mediaSweep(...args: any[]): Promise<any>;
    }

    // Bare-name reads (`RPHRuntimePolicy?.limits`) resolve through these.
    var RPHRuntimePolicy: RPHRuntimePolicyModule;
    var RPHMemoryDetailLevels: RPHMemoryDetailLevelsModule;
    var RPHModelContextWindow: RPHModelContextWindowModule;
    var RPHCacheAdaptiveTier: RPHCacheAdaptiveTierModule;
    var RPHRequestDiagnostics: RPHRequestDiagnosticsGlobal | undefined;
    var RPHStorage: RPHStorageGlobal | undefined;

    // ---- Standalone functions a module attaches for console and card use -------
    // utils.mjs publishes two of its exports as bare globals.

    var generateUUID: typeof import('../modules/utils.mjs').generateUUID;
    var parseCot: typeof import('../modules/utils.mjs').parseCot;

    // ---- UMD libraries loaded by index.html <script defer> ----------------------
    // Removed together with the three script tags when D1 turns them into ESM
    // imports. marked and DOMPurify ship their own types, so the globals reuse
    // them instead of a hand-written shape (marked.parse is overloaded and may
    // return a Promise — a guess here would invent type errors later).

    /** marked — app.mjs and useTemplateRenderer.mjs call parse/use. */
    const marked: typeof import('marked');
    /** DOMPurify — the default export is the sanitizer instance. */
    const DOMPurify: typeof import('dompurify')['default'];
    /** SortableJS ships no types and has no @types package; only what the source calls. */
    const Sortable: new (element: HTMLElement, options?: any) => { destroy(): void };
}

// A declaration file is only a module when it has an import or an export, and
// `declare global` only augments the real globals from inside a module.
export {};
