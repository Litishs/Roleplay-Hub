// The built-in placeholder avatar never renders as an image: every surface
// shows the name's first letter in the primary-gradient circle instead
// (2026-12-22, the maintainer's call — until the media Content-Type sniff
// landed the placeholder never decoded, so the letter circle is what users
// had been seeing all along). The value lives in utils.mjs (DEFAULT_AVATAR /
// isDefaultAvatar) and currentCharacterAvatar resolves it to '', so the
// avatar bindings fall to their letter fallbacks.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = async (relativePath) => (
    await readFile(new URL('../' + relativePath, import.meta.url), 'utf8')
);

test('the placeholder lives in utils.mjs; app.mjs keeps the context key and filters the computed', async () => {
    const [utils, app] = await Promise.all([
        read('src/modules/utils.mjs'),
        read('src/modules/app.mjs')
    ]);
    assert.match(utils, /export const DEFAULT_AVATAR = 'data:image\/svg\+xml;base64,/, 'the inline SVG data URL');
    assert.match(utils, /export const isDefaultAvatar = \(avatar\) => avatar === DEFAULT_AVATAR;/, 'the pure check');
    assert.ok(!app.includes("const defaultAvatar = 'data:image"), 'app.mjs holds no copy of the value');
    // 2026-12-26: readFileAsDataUrl joined the same utils import.
    assert.match(app, /import \{[^}]*\bDEFAULT_AVATAR\b[^}]*\bisDefaultAvatar\b[^}]*\} from '\.\/utils\.mjs';/, 'app.mjs imports both (merged into the existing utils import)');
    assert.match(app, /defaultAvatar: DEFAULT_AVATAR,/, 'the context key keeps its name for the composables');
    // The shared computed resolves the placeholder (and nothing else) to ''.
    assert.match(
        app,
        /const currentCharacterAvatar = computed\(\(\) => \{ const raw = currentCharacter\.value\?\.avatar; return !raw \|\| isDefaultAvatar\(raw\) \? '' : avatarUrlResolver\.resolve\(raw\); \}\);/,
        'real avatars still go through the resolver'
    );
});

test('the home list and the chat header fall back to the letter circle', async () => {
    const [list, html] = await Promise.all([
        read('src/components/chat/ConversationList.vue'),
        read('index.html')
    ]);
    assert.match(
        list,
        /v-if="item\.char\.avatar && !avatarFailed\(item\) && !isDefaultAvatar\(item\.char\.avatar\)"/,
        'home rows gate the placeholder out of the img'
    );
    assert.match(list, /import \{ isDefaultAvatar \} from "\.\.\/\.\.\/modules\/utils\.mjs";/, 'ConversationList imports the check');
    // The header binds the resolved avatar (never the raw value) and the
    // letter circle keeps the flight-animation class on the img branch.
    assert.match(html, /<img v-if="currentCharacterAvatar" :src="currentCharacterAvatar"\s+class="chat-header-avatar/, 'header binds the resolved avatar');
    assert.match(html, /<div v-else\s+class="w-9 h-9 rounded-full flex-shrink-0 bg-gradient-to-br from-primary-500[\s\S]{0,160}\{\{ \(currentCharacter\.name \|\| '\?'\)\.charAt\(0\)\.toUpperCase\(\) \}\}/, 'header letter fallback');
});

test('every chat surface binds the resolved avatar with a letter fallback', async () => {
    const list = await read('src/components/chat/MessageList.vue');
    assert.match(list, /import \{ isDefaultAvatar \} from "\.\.\/\.\.\/modules\/utils\.mjs";/, 'the helpers import the check');
    assert.match(list, /const characterAvatarUrl = computed\(\(\) => \{\s+const raw = toValue\(ctx\.currentCharacterAvatar\);/, 'the character avatar helper');
    assert.match(list, /const characterInitial = computed\(\(\) => \(toValue\(ctx\.currentCharacter\)\?\.name \|\| '\?'\)\.charAt\(0\)\.toUpperCase\(\)\);/, 'the initial helper');
    assert.match(list, /const messageAvatarUrl = \(msg\) => \{\s+const raw = msg\?\.avatar \|\| \(msg\?\.isSelf \? toValue\(ctx\.user\)\?\.avatar : null\);[\s\S]*?isDefaultAvatar\(raw\)/, 'per-message avatars gate the placeholder');
    assert.match(list, /const legacyAvatarUrl = \(msg\) => \{\s+const raw = !msg\?\.avatar && !msg\?\.isSelf \? toValue\(ctx\.user\)\?\.avatar : null;[\s\S]*?isDefaultAvatar\(raw\)/, 'the legacy user-avatar fallback gates it too');
    assert.match(list, /<img v-if="characterAvatarUrl" :src="characterAvatarUrl" class="w-24 h-24/, 'empty-chat state');
    assert.match(list, /<div v-else\s+class="w-24 h-24 rounded-full mb-4[\s\S]*?\{\{ characterInitial \}\}/, 'empty-chat letter circle');
    assert.match(list, /<div v-if="!characterAvatarUrl"\s+class="w-9 h-9 rounded-full bg-gradient-to-br[\s\S]*?\{\{ characterInitial \}\}\s+<\/div>\s+<img v-else :src="characterAvatarUrl"/, 'floor avatar letter fallback');
    assert.match(list, /<div v-if="!characterAvatarUrl"\s+class="w-9 h-9 rounded-full mr-1\.5 bg-gradient-to-br[\s\S]*?\{\{ characterInitial \}\}/, 'typing-indicator letter fallback');
    // The chat background treats the placeholder as "no avatar".
    assert.match(list, /!currentCharacter\?\.avatar \|\| !currentCharacterAvatar \? 'bg-gray-50'/, 'background gate');
    // All exposed names reach the template.
    assert.match(list, /return \{ \.\.\.\(ctx \|\| \{\}\), characterAvatarUrl, characterInitial, messageAvatarUrl, legacyAvatarUrl,/, 'setup return');
});

test('the management surfaces show the letter instead of the placeholder', async () => {
    const [panel, info, editor] = await Promise.all([
        read('src/components/views/CharacterPanel.vue'),
        read('src/components/chat/CharacterInfo.vue'),
        read('src/components/worldinfo/CharacterEditorModal.vue')
    ]);
    assert.equal((panel.match(/isDefaultAvatar\(char\?\.avatar\)/g) || []).length, 2, 'both card layouts gate the placeholder');
    assert.equal((panel.match(/charAt\(0\)\.toUpperCase\(\)/g) || []).length, 2, 'both letter circles');
    assert.match(panel, /return \{ \.\.\.\(ctx \|\| \{\}\), isDefaultAvatar, openCharacterCard/, 'exposed to the template');
    // The background layer needs a real avatar (the resolved value is '' for
    // the placeholder), and the description panel falls back to the letter.
    assert.match(info, /currentCharacter\?\.avatar && currentCharacterAvatar"/, 'background layer gate');
    assert.match(info, /<div v-if="!currentCharacterAvatar"[\s\S]*?charAt\(0\)\.toUpperCase\(\)/, 'description panel letter fallback');
    assert.match(editor, /isDefaultAvatar\(editingCharacter\?\.data\?\.avatar\)/, 'editor preview gates the placeholder');
    assert.match(editor, /return \{ \.\.\.\(ctx \|\| \{\}\), isDefaultAvatar,/, 'exposed to the template');
});

// 2026-12-26: on native builds the placeholder itself was persisted as a
// media file, so a saved card held a file URL instead of the constant and
// the gray circle came back. The rules live in avatar-media.mjs (behavior
// tests in tests/avatar-media.test.mjs); this pins the wiring.
test('the placeholder never reaches the media store, and a stored copy goes back to the constant', async () => {
    const [app, persister] = await Promise.all([
        read('src/modules/app.mjs'),
        read('src/modules/avatar-media.mjs')
    ]);
    assert.match(app, /import \{ createAvatarMediaPersister \} from '\.\/avatar-media\.mjs';/, 'app.mjs imports the persister');
    assert.match(
        app,
        /const \{ persistAvatarMedia, restorePersistedDefaultAvatars \} = createAvatarMediaPersister\(\{ storage: RPHStorage \}\);/,
        'the creation call hands over the storage repository'
    );
    assert.ok(!app.includes('target[field] = await RPHStorage.writeMediaDataUrl(value, preferredName);'), 'the inline writer moved into the module');
    const startHook = app.indexOf('if (await restorePersistedDefaultAvatars(');
    assert.ok(app.indexOf('await loadData();') > 0 && app.indexOf('await loadData();') < startHook, 'the restore runs after the startup data load');
    assert.match(
        app.slice(startHook, startHook + 130),
        /^if \(await restorePersistedDefaultAvatars\(\[characters\.value, user, userProfiles\.value\]\)\) saveData\(\);/,
        'over characters, the user and the profiles, then a save'
    );
    assert.match(persister, /if \(isDefaultAvatar\(value\)\) return;/, 'rule 1: the placeholder is never written');
    assert.match(
        persister,
        /if \(isLocalMediaAvatarUrl\(value\) && await isPersistedDefaultAvatar\(value\)\) target\[field\] = DEFAULT_AVATAR;/,
        'rule 2: a stored placeholder copy goes back to the constant'
    );
    assert.match(persister, /import \{ DEFAULT_AVATAR, isDefaultAvatar \} from '\.\/utils\.mjs';/, 'one definition of the placeholder');
});
