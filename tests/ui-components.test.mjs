// Design-system components (src/components/ui/): mount-level behaviour tests.
// These lock the contract each component exists for — one vocabulary per
// shape — while tests/design-voice-contract.test.mjs keeps the rest of the
// app from hand-rolling the same shapes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mount, loadComponent } from './helpers/sfc-mount.mjs';

const SegmentedControl = loadComponent('src/components/ui/SegmentedControl.vue');
const RphButton = loadComponent('src/components/ui/RphButton.vue');
const ModalShell = loadComponent('src/components/ui/ModalShell.vue');

const PERSON = [{ value: 'second', label: '第二人称' }, { value: 'third', label: '第三人称' }];
const RANGE = [{ value: '7d', label: '近 7 天' }, { value: '30d', label: '近 30 天' }, { value: 'all', label: '全部' }];
const QUARTER = ['a', 'b', 'c', 'd'];

const optionLabels = wrapper => wrapper.findAll('button').map(button => button.text());
// The thumb's position class alone — is-right or is-position-n.
const thumbPosition = wrapper => wrapper.find('.segmented-switch__indicator').classes().filter(name => name.startsWith('is-'));
const activeOptions = wrapper => wrapper.findAll('button').filter(button => button.classes().includes('is-active'));

test('SegmentedControl renders one labelled button per option', () => {
    const wrapper = mount(SegmentedControl, { props: { options: RANGE, modelValue: '7d' } });
    assert.deepEqual(optionLabels(wrapper), ['近 7 天', '近 30 天', '全部']);
    assert.equal(wrapper.attributes('role'), 'group');
    wrapper.unmount();
});

test('SegmentedControl derives the thumb position and count variant from the selection', () => {
    const two = mount(SegmentedControl, { props: { options: PERSON, modelValue: 'second' } });
    assert.deepEqual(thumbPosition(two), [], 'first option: thumb at rest, no offset class');
    assert.ok(!two.classes().some(name => name.startsWith('segmented-switch--')), 'two options need no count variant');
    two.unmount();

    const twoRight = mount(SegmentedControl, { props: { options: PERSON, modelValue: 'third' } });
    assert.deepEqual(thumbPosition(twoRight), ['is-right']);
    twoRight.unmount();

    const three = mount(SegmentedControl, { props: { options: RANGE, modelValue: 'all' } });
    assert.ok(three.classes().includes('segmented-switch--three'));
    assert.deepEqual(thumbPosition(three), ['is-position-3']);
    three.unmount();

    const four = mount(SegmentedControl, { props: { options: QUARTER, modelValue: 'b' } });
    assert.ok(four.classes().includes('segmented-switch--four'));
    assert.deepEqual(thumbPosition(four), ['is-position-2']);
    assert.deepEqual(optionLabels(four), QUARTER, 'a bare string is both value and label');
    four.unmount();
});

test('SegmentedControl marks only the selected option active', () => {
    const wrapper = mount(SegmentedControl, { props: { options: RANGE, modelValue: '30d' } });
    assert.deepEqual(activeOptions(wrapper).map(button => button.text()), ['近 30 天']);
    const pressed = wrapper.findAll('button').map(button => button.attributes('aria-pressed'));
    assert.deepEqual(pressed, ['false', 'true', 'false']);
    wrapper.unmount();
});

test('SegmentedControl emits update:modelValue with the option value', async () => {
    const wrapper = mount(SegmentedControl, { props: { options: PERSON, modelValue: 'second' } });
    await wrapper.findAll('button')[1].trigger('click');
    assert.deepEqual(wrapper.emitted('update:modelValue'), [['third']]);
    wrapper.unmount();
});

test('SegmentedControl accepts boolean values, a size variant and fall-through attributes', () => {
    const wrapper = mount(SegmentedControl, {
        props: { options: [{ value: true, label: '主模型' }, { value: false, label: '副模型' }], modelValue: false, size: 'compact' },
        attrs: { 'aria-label': '分析模型', class: 'w-full' }
    });
    assert.deepEqual(thumbPosition(wrapper), ['is-right']);
    assert.ok(wrapper.classes().includes('segmented-switch--compact'));
    assert.ok(wrapper.classes().includes('w-full'), 'extra classes land on the root');
    assert.equal(wrapper.attributes('aria-label'), '分析模型');
    wrapper.unmount();

    const slim = mount(SegmentedControl, { props: { options: PERSON, modelValue: 'second', size: 'slim' } });
    assert.ok(slim.classes().includes('segmented-switch--slim'));
    slim.unmount();
});

test('SegmentedControl option slot replaces the default label markup', () => {
    const wrapper = mount(SegmentedControl, {
        props: { options: PERSON, modelValue: 'second' },
        slots: {
            option: '<template #option="{ option, active }"><span class="custom">{{ option.label }}{{ active ? "✓" : "" }}</span></template>'
        }
    });
    assert.equal(wrapper.findAll('.custom').length, 2);
    assert.ok(wrapper.findAll('.custom')[0].text().endsWith('✓'), 'the slot receives the active flag');
    assert.ok(!wrapper.findAll('.custom')[1].text().endsWith('✓'));
    wrapper.unmount();
});

// ---------- RphButton: one recipe per action level ----------

const has = (wrapper, token) => wrapper.classes().includes(token);
const outlined = wrapper => wrapper.classes().some(name => /^border(-|$)/.test(name) && !/transparent|^border-0$/.test(name));

test('RphButton maps each action level to its recipe and never outlines', () => {
    const expectations = {
        primary: ['bg-primary-600', 'text-white'],
        secondary: ['bg-gray-100', 'text-gray-700'],
        ghost: ['text-gray-600'],
        danger: ['bg-red-600', 'text-white'],
        'danger-ghost': ['text-red-600']
    };
    for (const [variant, tokens] of Object.entries(expectations)) {
        const wrapper = mount(RphButton, { props: { variant }, slots: { default: '操作' } });
        for (const token of tokens) assert.ok(has(wrapper, token), `${variant} carries ${token}`);
        assert.ok(has(wrapper, 'font-bold'), `${variant} is bold`);
        assert.equal(outlined(wrapper), false, `${variant} is filled or ghost, never outlined`);
        assert.equal(wrapper.text(), '操作');
        wrapper.unmount();
    }
    const fallback = mount(RphButton, { slots: { default: '取消' } });
    assert.ok(has(fallback, 'bg-gray-100'), 'secondary is the default level');
    fallback.unmount();
});

test('RphButton sizes: 40/32px labelled, fixed square when icon-only, with a hit area', () => {
    const md = mount(RphButton);
    assert.ok(has(md, 'min-h-[40px]') && has(md, 'text-sm') && has(md, 'rounded-xl'));
    md.unmount();
    const sm = mount(RphButton, { props: { size: 'sm' } });
    assert.ok(has(sm, 'min-h-[32px]') && has(sm, 'text-xs') && has(sm, 'rounded-lg'));
    sm.unmount();
    const icon = mount(RphButton, { props: { iconOnly: true }, attrs: { 'aria-label': '关闭' } });
    assert.ok(has(icon, 'w-10') && has(icon, 'h-10') && has(icon, 'hit-expand'), 'icon-only is a 40px square with hit expansion');
    assert.equal(icon.attributes('aria-label'), '关闭', 'the accessible name falls through');
    icon.unmount();
});

test('RphButton passes type and disabled through and emits click with the event', async () => {
    const wrapper = mount(RphButton, { props: { type: 'submit', disabled: true }, slots: { default: '保存' } });
    assert.equal(wrapper.attributes('type'), 'submit');
    assert.ok(wrapper.attributes('disabled') !== undefined, 'disabled renders the native attribute');
    await wrapper.trigger('click');
    // test-utils does not dispatch to a disabled element, matching a browser;
    // nothing reaches the listener until the button is enabled again.
    assert.equal(wrapper.emitted('click'), undefined, 'no click while disabled');
    await wrapper.setProps({ disabled: false });
    await wrapper.trigger('click');
    assert.equal(wrapper.emitted('click').length, 1);
    wrapper.unmount();
});

test('RphButton renders its icon slot ahead of the label', () => {
    const wrapper = mount(RphButton, { slots: { icon: '<svg data-icon></svg>', default: '保存' } });
    assert.equal(wrapper.element.firstElementChild.hasAttribute('data-icon'), true);
    wrapper.unmount();
});

// ---------- ModalShell: the shared editor-modal chrome ----------

test('ModalShell renders the titled dialog and a named close button', async () => {
    const wrapper = mount(ModalShell, { props: { title: '编辑预设', subtitle: '注入内容' }, slots: { default: '<p class="body">表单</p>' } });
    const dialog = wrapper.find('[role="dialog"]');
    assert.equal(dialog.attributes('aria-modal'), 'true');
    assert.equal(dialog.attributes('aria-label'), '编辑预设');
    assert.ok(wrapper.text().includes('编辑预设') && wrapper.text().includes('注入内容'));
    assert.ok(wrapper.find('.body').exists(), 'default slot is the body');
    const close = wrapper.find('button.modal-close-button');
    assert.equal(close.attributes('aria-label'), '关闭', 'the icon-only close button is named');
    await close.trigger('click');
    assert.deepEqual(wrapper.emitted('close'), [[]]);
    wrapper.unmount();
});

test('ModalShell draws a footer only when the footer slot is given', () => {
    const bare = mount(ModalShell, { props: { title: '告知' }, slots: { default: '内容' } });
    assert.equal(bare.find('.justify-end').exists(), false, 'no footer without a footer slot');
    bare.unmount();
    const withFooter = mount(ModalShell, { props: { title: '告知' }, slots: { default: '内容', footer: '<button>知道了</button>' } });
    assert.ok(withFooter.find('.justify-end').text().includes('知道了'));
    withFooter.unmount();
});

test('ModalShell maps size and body classes and draws the icon tile on demand', () => {
    const plain = mount(ModalShell, { props: { title: 'T', bodyClass: 'space-y-6' }, slots: { default: 'x' } });
    assert.ok(plain.find('[role="dialog"]').classes().includes('max-w-lg'), 'md is the default width');
    assert.ok(plain.find('.custom-scrollbar').classes().includes('space-y-6'), 'bodyClass lands on the scrolling body');
    assert.equal(plain.find('.bg-primary-50').exists(), false, 'no icon tile without an icon slot');
    plain.unmount();
    const wide = mount(ModalShell, { props: { title: 'T', size: 'wide' }, slots: { default: 'x', icon: '<svg data-icon></svg>' } });
    assert.ok(wide.find('[role="dialog"]').classes().includes('max-w-4xl'));
    assert.ok(wide.find('.bg-primary-50 [data-icon]').exists(), 'the icon slot sits inside the standard tile');
    wide.unmount();
});
