// Design-system components (src/components/ui/): mount-level behaviour tests.
// These lock the contract each component exists for — one vocabulary per
// shape — while tests/design-voice-contract.test.mjs keeps the rest of the
// app from hand-rolling the same shapes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mount, loadComponent } from './helpers/sfc-mount.mjs';

const SegmentedControl = loadComponent('src/components/ui/SegmentedControl.vue');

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
