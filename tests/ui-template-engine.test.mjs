import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import engine from '../src/modules/ui-template-engine.mjs';

const {
  renderUiTemplateString,
  setUiTemplateValue,
  parseUiTemplateUpdateJson,
  normalizeUiTemplateUpdateList,
  applyUiTemplateUpdateListToTemplate,
  isAllowedUiTemplateKey,
  normalizeUiTemplate,
  analyzeUiTemplateScriptRisk,
  hasUiTemplateScripts
} = engine;

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('engine loads and exposes RPHUiTemplateEngine', () => {
  assert.equal(typeof engine.renderUiTemplateString, 'function');
  assert.equal(typeof engine.applyUiTemplateUpdateListToTemplate, 'function');
  });

test('renderUiTemplateString: basic replacement and HTML escaping', () => {
  assert.equal(renderUiTemplateString('你好 {{name}}', { name: '世界' }), '你好 世界');
  assert.equal(
    renderUiTemplateString('{{html}}', { html: '<script>alert(1)</script>' }),
    '&lt;script&gt;alert(1)&lt;/script&gt;'
  );
  assert.equal(renderUiTemplateString('{{missing}}', {}), '');
});

test('renderUiTemplateString: #each with else, alias, ../, @index', () => {
  const template = '{{#each items as item}}{{@index}}.{{item.name}}/{{../title}};{{else}}空{{/each}}';
  const result = renderUiTemplateString(template, { title: 'T', items: [{ name: 'a' }, { name: 'b' }] });
  assert.equal(result, '0.a/T;1.b/T;');
  const empty = renderUiTemplateString('{{#each items as item}}{{item}}{{else}}空{{/each}}', { items: [] });
  assert.equal(empty, '空');
});

test('setUiTemplateValue: dot path, bracket path, auto array/object, $root', () => {
  const root = setUiTemplateValue({}, 'equipment.0.name', '短剑');
  assert.deepEqual(root, { equipment: [{ name: '短剑' }] });
  const bracket = setUiTemplateValue({}, '["a b"]["c"]', 1);
  assert.deepEqual(bracket, { 'a b': { c: 1 } });
  assert.deepEqual(setUiTemplateValue({}, '$root', { x: 1 }), { x: 1 });
});

test('parseUiTemplateUpdateJson: pure JSON, fenced, prefix/suffix, invalid throws', () => {
  assert.deepEqual(parseUiTemplateUpdateJson('{"a":1}'), { a: 1 });
  assert.deepEqual(parseUiTemplateUpdateJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseUiTemplateUpdateJson('前言{"a":1}后记'), { a: 1 });
  assert.throws(() => parseUiTemplateUpdateJson('not json at all'));
});

test('normalizeUiTemplateUpdateList: array / {updates} / {variables,reason} / extra fields dropped', () => {
  assert.deepEqual(
    normalizeUiTemplateUpdateList([{ id: 'a', variables: { x: 1 }, reason: 'r' }]),
    [{ id: 'a', variables: { x: 1 }, reason: 'r' }]
  );
  assert.deepEqual(
    normalizeUiTemplateUpdateList({ updates: [{ id: 'a', variables: { x: 1 }, extra: 'drop' }] }),
    [{ id: 'a', variables: { x: 1 }, reason: '' }]
  );
  assert.deepEqual(
    normalizeUiTemplateUpdateList({ id: 'a', variables: { x: 1 }, reason: 'r', junk: 1 }),
    [{ id: 'a', variables: { x: 1 }, reason: 'r' }]
  );
  assert.deepEqual(
    normalizeUiTemplateUpdateList({ variables: { x: 1 }, reason: 'r' }),
    [{ variables: { x: 1 }, reason: 'r' }]
  );
});

test('applyUiTemplateUpdateListToTemplate: dedupe by JSON, changeLog cap 50, unknown key rejected', () => {
  const template = normalizeUiTemplate({
    name: 'T',
    initialVariableState: { hp: 100, bag: [] },
    variableState: { hp: 100, bag: [] }
  });
  const first = applyUiTemplateUpdateListToTemplate(template, [{ variables: { hp: 80 }, reason: '受伤' }], { model: 'm', turn: 1 });
  assert.equal(first.changed, true);
  assert.equal(template.variableState.hp, 80);
  const same = applyUiTemplateUpdateListToTemplate(template, [{ variables: { hp: 80 } }], { model: 'm', turn: 2 });
  assert.equal(same.changed, false);
  assert.equal(template.changeLog.length, 1);

  for (let i = 0; i < 60; i++) {
    applyUiTemplateUpdateListToTemplate(template, [{ variables: { hp: i } }], { model: 'm', turn: i });
  }
  assert.ok(template.changeLog.length <= 50, 'changeLog 上限 50');

  const rejected = applyUiTemplateUpdateListToTemplate(template, [{ variables: { unknownField: 1 } }], { model: 'm', turn: 99 });
  assert.equal(rejected.changed, false);
  assert.deepEqual(rejected.rejectedKeys, ['unknownField']);
  assert.equal('unknownField' in template.variableState, false);
});

test('isAllowedUiTemplateKey: state/schema keys and subpaths allowed, unknown rejected, empty known allow', () => {
  const template = normalizeUiTemplate({
    name: 'T',
    initialVariableState: { hp: 100, bag: [{ name: 'x' }] },
    variableSchema: { location: 'string' }
  });
  assert.equal(isAllowedUiTemplateKey(template, 'hp'), true);
  assert.equal(isAllowedUiTemplateKey(template, 'bag.0.name'), true);
  assert.equal(isAllowedUiTemplateKey(template, 'location'), true);
  assert.equal(isAllowedUiTemplateKey(template, 'notDeclared'), false);
  assert.equal(isAllowedUiTemplateKey(normalizeUiTemplate({ name: 'empty' }), 'anything'), true);
});

test('normalizeUiTemplate: defaults and updateMode dead field removed', () => {
  const template = normalizeUiTemplate({ name: 'X', htmlTemplate: '```html\n<section>{{a}}</section>\n```' });
  assert.equal(template.name, 'X');
  assert.equal(template.htmlTemplate, '<section>{{a}}</section>');
  assert.equal(template.placement, 'bottom');
  assert.equal(template.enabled, true);
  assert.equal('updateMode' in template, false, 'updateMode 死字段已清理');
});

test('analyzeUiTemplateScriptRisk / hasUiTemplateScripts', () => {
  assert.equal(hasUiTemplateScripts('<section>普通</section>'), false);
  assert.equal(hasUiTemplateScripts('<script>alert(1)</script>'), true);
  assert.equal(hasUiTemplateScripts('<button onclick="x()">点</button>'), true);
  assert.equal(hasUiTemplateScripts('<iframe src="https://x"></iframe>'), true);
  assert.equal(hasUiTemplateScripts('<a href="javascript:void(0)">x</a>'), true);
  const risk = analyzeUiTemplateScriptRisk('<script>1</script><button onclick="x()">b</button>');
  assert.deepEqual(
    { hasScript: risk.hasScript, inlineHandlers: risk.inlineHandlers, risky: risk.risky },
    { hasScript: true, inlineHandlers: true, risky: true }
  );
  assert.equal(hasUiTemplateScripts('<button data-only="1">x</button>'), false, '非事件属性不误报');
});

test('index.html uses Vite module entry point', async () => {
  const html = await read('index.html');
  assert.ok(html.includes('<script type="module" src="/src/main.js">'), 'Vite module entry should be present');
});

test('app.js reuses engine functions instead of redefining them', async () => {
  const source = await read('src/modules/app.mjs');
  assert.match(source, /import engine from/);
  assert.doesNotMatch(source, /const renderUiTemplateString = \(templateText/);
  assert.doesNotMatch(source, /const normalizeUiTemplateUpdateList = \(parsed\) =>/);
  assert.doesNotMatch(source, /const applyUiTemplateUpdateListToTemplate = \(template, updates/);
  assert.doesNotMatch(source, /const isAllowedUiTemplateKey = \(template, key\) =>/);
});

test('app.js: applyMainModelUiTemplateUpdates renders panel before early returns and marks needsFallback', async () => {
  // C9 (arch slimming) moved the applier to useUiTemplateMainModelUpdates;
  // the pin follows the code.
  const source = await read('src/composables/useUiTemplateMainModelUpdates.mjs');
  const block = source.match(/const applyMainModelUiTemplateUpdates = \(targetMessage, model = settings\.model\) => \{[\s\S]*?attachUiTemplateBlocksToLastAssistant\(\{ targetMessageId: targetMessage\.id \}\);\s*\n\s*const match = String\(targetMessage\.content[\s\S]*?needsFallback: true/);
  assert.ok(block, '主模型路径先渲染面板，未返回块时返回 needsFallback');
});

test('app.js: D1 batch mode / C1 json mode / D2 model required markers', async () => {
  // 2026-08-29 (Phase 3.0): the analysis pipeline moved from app.mjs to
  // src/composables/useUiTemplatePipeline.mjs; pipeline-internal markers read
  // from the pipeline source.
  const source = await read('src/composables/useUiTemplatePipeline.mjs');
  const settingsState = await read('src/composables/useSettingsState.mjs');
  assert.match(settingsState, /uiTemplateBatchMode: true/);
  assert.match(settingsState, /uiTemplateJsonMode: true/);
  assert.match(source, /UI_TEMPLATE_BATCH_MAX_TEMPLATES = 5/);
  assert.match(source, /UI_TEMPLATE_BATCH_MAX_PAYLOAD_BYTES = 200 \* 1024/);
  assert.match(source, /response_format: \{ type: 'json_object' \}/);
  assert.match(source, /const analysisModel = \(settings\.uiTemplateModel \|\| ''\)\.trim\(\);[\s\S]*?未配置分析模型/);
  assert.doesNotMatch(source, /const fallbackModel = \(settings\.uiTemplateModel \|\| ''\)\.trim\(\) \|\| \(settings\.model \|\| ''\)\.trim\(\);/);
});

test('app.js: B1 appends UI template instruction at end of messages', async () => {
  // B1 lives in the generation pipeline, which moved to useMessageSender
  // (Phase 2.2) and then into the send-pipeline assembly stage (audit #7)
  const source = await read('src/composables/send-pipeline/message-assembly.mjs');
  const sender = await read('src/composables/useMessageSender.mjs');
  assert.match(sender, /applyMessageInjections\(\{/, 'the sender delegates injections to the assembly stage');
  assert.match(source, /mainModelUiTemplatePrompt[\s\S]*?finalMessages\.push\(\{[\s\S]*?Instructions for next message[\s\S]*?mainModelUiTemplatePrompt/);
  assert.doesNotMatch(source, /insertUserMessageAtDepth\(mainModelUiTemplatePrompt, 1\)/);
  // the CoT exclusion wording lives in buildUiTemplateContextSystemPrompt,
  // which moved to useUiTemplateMainModelUpdates in C9
  const ctxPromptSource = await read('src/composables/useUiTemplateMainModelUpdates.mjs');
  assert.match(ctxPromptSource, /不要写进思考过程（reasoning\/CoT）里/);
});

test('card-utils.js and app.js no longer persist updateMode', async () => {
  const cardUtils = await read('src/modules/card-utils.mjs');
  const source = await read('src/modules/app.mjs');
  assert.doesNotMatch(cardUtils, /updateMode/);
  assert.doesNotMatch(source, /updateMode: template\.updateMode/);
});

test('app.js: UI模板变量分析请求不使用未声明的裸 apiKey', async () => {
  // 2026-08-29 (Phase 3.0): analysis requests moved to useUiTemplatePipeline.mjs
  const pipeline = await read('src/composables/useUiTemplatePipeline.mjs');
  const start = pipeline.indexOf('const chatProviderForAnalysis = getChatProvider();');
  assert.ok(start > 0, '应能找到 UI 模板分析函数边界');
  const section = pipeline.slice(start);
  assert.ok(
    !section.includes('Bearer ${apiKey}'),
    '单模板分析请求引用了未声明的 apiKey，会抛 ReferenceError: apiKey is not defined'
  );
  assert.ok(
    section.includes('Bearer ${chatProviderForAnalysis.apiKey}'),
    '批量与单模板分析请求都应使用 chatProviderForAnalysis.apiKey'
  );
});

test('sub-model analysis uses its own output budget decoupled from chat', async () => {
  // 2026-09-12: analysis requests no longer reuse the chat maxOutputTokens;
  // they read settings.uiTemplateMaxOutputTokens (default 4096, clamped
  // 1024..16384) so a thinking-heavy chat model cannot starve the JSON.
  const settingsState = await read('src/composables/useSettingsState.mjs');
  const pipeline = await read('src/composables/useUiTemplatePipeline.mjs');
  assert.match(settingsState, /uiTemplateMaxOutputTokens: 4096/,
    'the analysis budget defaults to 4096, independent of chat maxOutputTokens');
  assert.match(pipeline, /const getUiTemplateAnalysisMaxTokens = \(\) => \{/,
    'pipeline defines a dedicated analysis budget helper');
  assert.doesNotMatch(pipeline, /max_tokens: getMaxOutputTokens\(\)/,
    'no analysis request reuses the chat output budget');
  assert.match(pipeline, /max_tokens: getUiTemplateAnalysisMaxTokens\(\)/,
    'analysis requests use the dedicated budget');
});

test('failed analysis shows an inline error with a manual retry in the message list', async () => {
  // Failures are surfaced next to the last assistant message with a retry
  // button instead of auto-retrying or silently dropping.
  const messageList = await read('src/components/chat/MessageList.vue');
  assert.match(messageList, /uiTemplateUpdateStatus\.state === 'error' && uiTemplateUpdateStatus\.targetMessageId === msg\.id/,
    'MessageList renders an inline error block for the target message');
  assert.match(messageList, /updateUiTemplatesFromChat\(\{ manual: true, targetMessageId: msg\.id \}\)/,
    'the error block offers a manual retry');
});
