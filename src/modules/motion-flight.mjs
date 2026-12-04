// Shared-element flight (continuity spec 2026-12-03, patterns a/b).
//
// One image — today the character avatar — is captured at the tap that starts
// a navigation, then flown from its source rect to the destination element's
// live-measured rect once that element has painted (the sheet-first push
// reveals the panel only after its first frame, so the landing rect is only
// knowable then). Everything rides a single transform (translate + scale
// about the center, never left/top/width), the flyer lands pixel-exact on
// the real element and the two swap in the same frame, so the first and last
// frames coincide with the resting states. Reduced-motion users never arm a
// flight (the sheet push itself already degrades in CSS).

import { prefersReducedMotion } from './motion-preference.mjs';

const FLIGHT_MS = 300;
const ARM_TTL_MS = 3000;

let armed = null; // capture awaiting its landing element
let armTimer = 0;
let active = null; // in-flight record { flyer, targetEl }

const readImageSource = (el) => {
    if (!el || prefersReducedMotion()) return null;
    const img = el.tagName === 'IMG' ? el : el.querySelector('img');
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
        rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
        src: img.getAttribute('src') || '',
        radius: getComputedStyle(img).borderRadius
    };
};

// Forget an armed capture (navigation diverted, failed, or superseded).
export const dropArmedFlight = () => {
    clearTimeout(armTimer);
    armed = null;
};

// Arm a flight from the tapped element's image. Called synchronously in the
// click handler, before the origin page starts fading out.
export const armFlightFromElement = (el) => {
    dropArmedFlight();
    armed = readImageSource(el);
    if (armed) armTimer = setTimeout(dropArmedFlight, ARM_TTL_MS);
};

// Tear down a running flight (navigation interrupted mid-air): restore the
// real element, drop the flyer. No-op when nothing is flying.
export const cancelActiveFlight = () => {
    if (!active) return;
    active.targetEl.style.opacity = '';
    active.flyer.remove();
    active = null;
};

// Fly the armed capture to `targetEl` (live-measured). Refuses when the
// destination shows a different image (a later tap won the race) so the
// handoff can never swap mismatched pixels. Returns true when a flight ran.
export const playArmedFlight = (targetEl, durationMs = FLIGHT_MS) => {
    // Clear only the expiry timer first - reading `armed` must happen before
    // anything nulls it (dropArmedFlight would erase the capture).
    clearTimeout(armTimer);
    const source = armed;
    armed = null;
    return flyImage(source, targetEl, durationMs);
};

// Fly an image from one live element to another (continuity spec pattern a,
// "返回时原路退回"): the pop tears the header down while the landing row is
// already painted, so both endpoints are measurable in the same frame.
export const playFlightBetweenElements = (sourceEl, targetEl, durationMs = FLIGHT_MS) => {
    const source = readImageSource(sourceEl);
    return flyImage(source, targetEl, durationMs);
};

const flyImage = (source, targetEl, durationMs) => {
    if (!source || !targetEl || prefersReducedMotion()) return false;
    if (targetEl.getAttribute('src') !== source.src) return false;
    const rect = targetEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    // A landing outside the viewport (scrolled-away row) would fly the
    // avatar somewhere the user cannot see - skip instead.
    if (rect.bottom < 0 || rect.top > (window.innerHeight || document.documentElement.clientHeight)) return false;
    cancelActiveFlight();

    const flyer = document.createElement('img');
    flyer.src = source.src;
    flyer.className = 'rph-flight-flyer';
    flyer.alt = '';
    flyer.style.left = `${source.rect.x}px`;
    flyer.style.top = `${source.rect.y}px`;
    flyer.style.width = `${source.rect.w}px`;
    flyer.style.height = `${source.rect.h}px`;
    flyer.style.borderRadius = source.radius;
    document.body.appendChild(flyer);

    // Hide the real element while the flyer travels, so the destination shows
    // exactly one avatar until the same-frame handoff.
    targetEl.style.opacity = '0';
    active = { flyer, targetEl };

    const dx = (rect.x + rect.width / 2) - (source.rect.x + source.rect.w / 2);
    const dy = (rect.y + rect.height / 2) - (source.rect.y + source.rect.h / 2);
    const sx = rect.width / source.rect.w;
    const sy = rect.height / source.rect.h;
    const animation = flyer.animate([
        { transform: 'translate(0px, 0px) scale(1, 1)' },
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }
    ], {
        duration: Math.max(1, durationMs),
        easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
        fill: 'forwards'
    });
    animation.onfinish = () => {
        targetEl.style.opacity = '';
        flyer.remove();
        if (active?.flyer === flyer) active = null;
    };
    return true;
};

const RPHMotionFlight = { armFlightFromElement, dropArmedFlight, playArmedFlight, cancelActiveFlight };
export default RPHMotionFlight;

globalThis.RPHMotionFlight = RPHMotionFlight;
if (typeof window !== 'undefined') window.RPHMotionFlight = RPHMotionFlight;
