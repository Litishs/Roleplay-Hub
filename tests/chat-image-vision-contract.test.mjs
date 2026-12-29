// Contract tests for the upstream STA1N sync (2026-09-06):
// - vision model (识图模型) selector in ApiConfig + 'visionModel' picker target
// - chat input image attachments: pick → compress → vision recognition →
//   <user_image_context> description injection → bubble thumbnails
// - 生图设置 section keeps its accordion and drops the 生成参数 label
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const [apiConfigHtml, app, messageInput, messageList, sender, settingsState, modelSelection] = await Promise.all([
    readFile(new URL('../src/components/views/ApiConfigPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/chat/MessageInput.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/chat/MessageList.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8'),
    // The model selection glue moved here in arch slimming C6.
    readFile(new URL('../src/composables/useModelSelection.mjs', import.meta.url), 'utf8'),
]);

test('settings state declares the vision model', () => {
    assert.match(settingsState, /visionModel: '',\s*\/\/ 识图模型/,
        "settings.visionModel defaults to '' next to chatProviderId");
});

test('the service bindings card routes the vision model through the pool picker; the accordion is 生图设置', async () => {
    // 2026-12-26: the vision row lives on the provider pane next to the
    // memory row; both open the pool-backed picker with their own target.
    const pane = await readFile(new URL('../src/components/api/ApiProviderPane.vue', import.meta.url), 'utf8');
    assert.match(pane, />识图模型</, 'the 识图模型 label exists');
    assert.match(pane, /@click="pane\.openBinding\('visionModel'\)"/,
        'the 识图模型 row opens the model picker with the visionModel target');
    assert.match(pane, /\{\{ pane\.visionBindingLabel \}\}/, 'the row shows the bound model and provider');
    assert.match(pane, /@click="pane\.openBinding\('memoryClassicModel'\)"/,
        'the memory row binds through the same picker');
    // Accordion style preserved, label renamed
    assert.match(apiConfigHtml, /<span class="flex-none">生图设置<\/span>/, 'the section is renamed 生图设置');
    assert.ok(!apiConfigHtml.includes('生成参数'), 'the old 生成参数 label is gone');
    assert.match(apiConfigHtml, /genSectionOpen \? '1fr' : '0fr'/,
        'the 生图设置 section still collapses via the grid-rows accordion');
});

test('app.mjs vision target records its own provider and never rebinds the chat provider', () => {
    // 2026-12-26: vision binds to a (provider, model) pair; an unknown
    // provider falls back to the legacy "rides the chat provider" binding.
    assert.match(modelSelection, /if \(modelSelectionTarget\.value === 'visionModel'\) \{[\s\S]{0,420}?settings\.visionModel = modelId;\s*settings\.visionModelProvider = isValidChatProviderId\(selectedProviderId\) \? selectedProviderId : '';\s*showModelSelector\.value = false;\s*return;/,
        'selectModel assigns visionModel + its provider and returns before any chatProviderId binding');
});

test('app.mjs owns the chat image attachment pipeline', () => {
    assert.match(app, /const MAX_CHAT_IMAGES = 3;/, 'max 3 images per message (upstream parity)');
    assert.match(app, /const CHAT_IMAGE_MAX_BYTES = 20 \* 1024 \* 1024;/, 'per-image 20 MB cap');
    assert.match(app, /const pendingChatImages = ref\(\[\]\);/);
    assert.match(app, /const isRecognizingImages = computed\(/, 'recognition busy flag is derived');
    // Recognition calls the vision model through the provider it is bound to
    // (2026-12-26 model pool: vision stopped riding the chat provider)
    assert.match(app, /const provider = getVisionProvider\(\);\s*\/\/ Vision bills its bound provider/,
        'recognition resolves the bound vision provider, with the chat provider as fallback');
    assert.match(app, /fetch\(getVisionApiEndpoint\('chat\/completions'\), \{[\s\S]{0,200}?Authorization: `Bearer \$\{provider\.apiKey\}`/,
        'the request goes to the vision provider endpoint with its key');
    assert.match(app, /model: settings\.visionModel,/, 'recognition requests the configured vision model');
    assert.match(app, /type: 'image_url',\s*image_url: \{ url: image\.dataUrl, detail: 'high' \}/,
        'images are sent as high-detail image_url content parts');
    assert.match(app, /'<user_image_context>'/, 'descriptions are wrapped in the user_image_context block');
    assert.match(app, /compressImage\(await readFileAsDataUrl\(file\), 1600, 0\.86\)/,
        'images are compressed before upload (upstream parameters)');
    // Lifecycle (data-safety P0: clearChat runs the drop in its producer-stop
    // step and resetChatRenderWindow later with the memory swap, so the old
    // adjacency no longer holds — the contract is the drop itself)
    assert.match(app, /stopDraftPersistence\(\);\s*clearPendingChatImages\(\)/,
        'clearing the chat also drops pending attachments');
    assert.match(app, /const imageAttachments = pendingChatImages\.value\.map\(\(\{ dataUrl, description \}\) => \(\{ dataUrl, description \}\)\);/,
        'sendMessage snapshots ready attachments into the user message');
    assert.match(app, /if \(isConversationBusy\.value \|\| isRecognizingImages\.value\) return;/,
        'sendMessage refuses to run while recognition is pending');
    assert.match(app, /if \(!content && pendingChatImages\.value\.length === 0\) return;/,
        'sendMessage allows image-only sends');
    // Exposed to the template layer
    assert.match(app, /pendingChatImages, pendingChatImageReadCount, isRecognizingImages, requestChatImageSelection, handleChatImageSelection, removePendingChatImage,/);
});

test('MessageInput.vue hosts the send-image button and pending strip', () => {
    assert.match(messageInput, /@click="requestChatImageSelection\(\$refs\.chatImageInput\)"/,
        'the paperclip button opens the file picker');
    assert.match(messageInput, /ref="chatImageInput" type="file" accept="image\/\*" multiple/,
        'hidden multi-image file input');
    assert.match(messageInput, /:title="`发送图片（\$\{pendingChatImages\.length \+ pendingChatImageReadCount\}\/3）`"/,
        'button title shows the attachment counter');
    assert.match(messageInput, /v-for="image in pendingChatImages"/, 'pending attachments render as a strip');
    assert.match(messageInput, /removePendingChatImage\(image\.id\)/, 'strip items can be removed');
    assert.match(messageInput,
        /:disabled="isRecognizingImages \|\| pendingChatImages\.some\(image => image\.status !== 'ready'\)"/,
        'send is disabled while recognizing or when failed attachments remain');
    // 2026-12-13: the composer is a fixed bottom bar; its column (a plain
    // relative box now, no card padding) is still the strip's anchor.
    assert.match(messageInput, /class="relative w-full max-w-lg pointer-events-auto flex flex-col input-column"/,
        'input column is the absolute anchor for the pending strip');
});

test('MessageList.vue renders user message image thumbnails', () => {
    assert.match(messageList, /v-if="msg\.role === 'user' && Array\.isArray\(msg\.imageAttachments\) && msg\.imageAttachments\.length"/,
        'user bubbles render attached images');
    assert.match(messageList, /:src="image\.dataUrl"/, 'thumbnails use the stored dataUrl');
});

test('useMessageSender injects image descriptions at request-build time', () => {
    // 2026-11-28 (audit #7): the apiMessages mapping lives in the assembly stage
    const assembly = readFileSync(new URL('../src/composables/send-pipeline/message-assembly.mjs', import.meta.url), 'utf8');
    assert.match(sender, /appendMessageImageDescriptions,\n\s*isGenerating,/,
        'the description helper is injected as a dep');
    assert.match(sender, /buildApiMessages\(\{ messages, appendMessageImageDescriptions \}\)/,
        'the sender hands the request-copy build to the assembly stage');
    assert.match(assembly, /content: appendMessageImageDescriptions\(message, message\.content\)/,
        'apiMessages mapping appends the vision descriptions');
    assert.match(sender, /chatHistory,/, 'chatHistory stays available for _sourceIndexes resolution');
});

// --- 生图设置 sync (2026-09-06): 生图版本 selector + simplified 生图比例 ---

test('生图版本 (imageModel) drives the generate URL and the style list', async () => {
    const [specialRules, dataLoader] = await Promise.all([
        readFile(new URL('../src/composables/useSpecialRules.mjs', import.meta.url), 'utf8'),
        readFile(new URL('../src/composables/useDataLoader.mjs', import.meta.url), 'utf8'),
    ]);

    // settings default + API options
    assert.match(settingsState, /imageModel: 'nai-diffusion-4-5-full',/,
        'settings.imageModel defaults to the V4.5 full model');
    assert.match(settingsState, /nai-diffusion-4-5-full', label: 'V4\.5 完整版（-1）'/);
    assert.match(settingsState, /nai-diffusion-5-full', label: 'V5 完整版（-5）'/);
    assert.match(settingsState, /v5UnsupportedImageStyles = new Set\(\['r18', 'lolita25d', 'anime'\]\)/,
        'V5-unsupported styles match the upstream set');

    // the NAI画图正则 replacement URL uses the configured model, not a hardcoded one
    assert.match(specialRules, /&model=' \+ settings\.imageModel \+ '&artist=/,
        'the generate URL model parameter follows settings.imageModel');
    assert.ok(!specialRules.includes('model=nai-diffusion-4-5-full'),
        'the hardcoded V4.5 model id is gone');

    // request-URL rewriting tracks model changes like size changes
    assert.match(app, /newReplacement = newReplacement\.replace\(\/model=\[\^&\]\+\/, 'model=' \+ settings\.imageModel\);/,
        'updateImageGenRegexState rewrites the model parameter');
    assert.match(app, /watch\(\(\) => settings\.imageModel, \(imageModel\) => \{\s*if \(imageModel === 'nai-diffusion-5-full' && v5UnsupportedImageStyles\.has\(settings\.imageStyle\)\) \{\s*settings\.imageStyle = 'vertical';/,
        'switching to V5 resets an unsupported style (upstream parity)');

    // load-time normalization: unknown model → V4.5, legacy 2K/4K sizes → 竖图/横图/方图
    assert.match(dataLoader, /if \(!imageModelOptions\.some\(option => option\.value === settings\.imageModel\)\) \{\s*settings\.imageModel = imageModelOptions\[0\]\.value;/);
    assert.match(dataLoader, /legacySize\.includes\('横'\) \? '横图' : legacySize\.includes\('方'\) \? '方图' : '竖图'/,
        'legacy 2K/4K size values migrate to the plain ratios');
    assert.match(dataLoader, /settings\.imageGenCount = Math\.min\(8, Math\.max\(2,/);
});

test('ApiConfig.vue renders the 生图版本 card above 生图风格', () => {
    const modelCard = apiConfigHtml.indexOf('生图版本');
    const styleCard = apiConfigHtml.indexOf('生图风格');
    assert.ok(modelCard !== -1 && styleCard !== -1, 'both cards exist');
    assert.ok(modelCard < styleCard, '生图版本 sits between 密钥 and 风格 (upstream order)');
    assert.match(apiConfigHtml, /v-model="settings\.imageModel" :options="imageModelOptions"/,
        'the 版本 select binds settings.imageModel');
    assert.match(apiConfigHtml, /v-model="settings\.imageStyle" :options="availableImageStyleOptions"/,
        'the style select consumes the V5-filtered option list');
});
