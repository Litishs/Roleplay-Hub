
    'use strict';

    const MAX_ACTIVE_FRAMES = window.RPHRuntimePolicy?.limits?.activeIframes || 3;
    const sources = new WeakMap();
    const visible = new WeakMap();
    // Frames that came on screen while every slot was held by a frame on
    // screen. They stay loaded like any frame that has not been activated and
    // take the first slot a frame leaving the viewport gives up.
    const waiting = new Set();
    const activeFrames = new Set();
    let observer = null;
    let mutationObserver = null;

    // The status dock's own cards: frames the reader keeps on purpose, taken
    // out of view whenever the sheet is folded and back on every raise — an
    // HTML card the dock builds itself (status-dock-frame), or a template
    // panel mounted inside the sheet. In the pool they were suspended on each
    // fold (the document swapped for an empty one) and reloaded on each raise
    // — a blank card for the length of the reload, and for good in a host that
    // is not producing frames. The dock drops each frame with its card, so
    // they are never parked here.
    const isKeptFrame = frame => frame.classList.contains('status-dock-frame') || !!frame.closest('.status-dock');

    const hasFreeSlot = () => activeFrames.size < MAX_ACTIVE_FRAMES;

    const suspend = (frame, promote = true) => {
        if (!frame || !activeFrames.has(frame)) return;
        // A frame that moved into the dock is let go, not blanked.
        if (isKeptFrame(frame)) { activeFrames.delete(frame); if (promote) promoteWaiting(); return; }
        const height = Math.max(80, Math.round(frame.getBoundingClientRect().height || 0));
        frame.style.height = `${height}px`;
        frame.classList.add('html-frame-suspended');
        frame.srcdoc = '<!doctype html><html><body></body></html>';
        activeFrames.delete(frame);
        if (promote) promoteWaiting();
    };

    // Only a frame that has left the viewport gives up its slot. A frame on
    // screen is never emptied to make room: to the reader that is a card gone
    // blank, not a saving (2026-12-15, device finding — with four cards in
    // view the pool blanked the visible ones, and nothing brought them back
    // because their intersection never changed).
    const freeSlot = preferredFrame => {
        if (hasFreeSlot()) return;
        const inactive = [...activeFrames].find(frame => frame !== preferredFrame && !visible.get(frame));
        if (inactive) suspend(inactive, false);
    };

    const promoteWaiting = () => {
        for (const frame of [...waiting]) {
            waiting.delete(frame);
            if (!frame.isConnected || !visible.get(frame)) continue;
            activate(frame);
            if (!hasFreeSlot()) return;
        }
    };

    const activate = frame => {
        if (!frame || activeFrames.has(frame) || isKeptFrame(frame)) return;
        freeSlot(frame);
        // A frame that still shows its card can wait for a slot and the reader
        // sees nothing. A suspended one is blank, and on screen it has to come
        // back now — over the cap if that is what it takes (2026-12-15, device
        // finding: scrolling back up a screen of six cards left three of them
        // blank, waiting behind three that were already showing).
        const source = sources.get(frame);
        const blank = frame.getAttribute('srcdoc') !== source;
        if (!hasFreeSlot() && !blank) {
            waiting.add(frame);
            return;
        }
        waiting.delete(frame);
        if (!source) return;
        frame.classList.remove('html-frame-suspended');
        // Only a suspended frame needs its document back. Assigning srcdoc
        // re-navigates the frame even when the value has not changed, so the
        // old unconditional assignment blanked every card for a reload the
        // moment it first came on screen (2026-12-15, device finding).
        if (blank) frame.srcdoc = source;
        activeFrames.add(frame);
    };

    const observeFrame = frame => {
        if (!(frame instanceof HTMLIFrameElement) || sources.has(frame) || isKeptFrame(frame)) return;
        const source = frame.srcdoc || frame.getAttribute('srcdoc') || '';
        if (!source) return;
        sources.set(frame, source);
        frame.setAttribute('loading', 'lazy');
        observer.observe(frame);
    };

    const scan = root => {
        if (root instanceof HTMLIFrameElement && root.classList.contains('executable-html-frame')) observeFrame(root);
        root?.querySelectorAll?.('iframe.executable-html-frame').forEach(observeFrame);
        [...activeFrames].forEach(frame => {
            if (!frame.isConnected || isKeptFrame(frame)) activeFrames.delete(frame);
        });
        [...waiting].forEach(frame => {
            if (!frame.isConnected || isKeptFrame(frame)) waiting.delete(frame);
        });
    };

    const init = () => {
        if (observer || !window.IntersectionObserver) return;
        observer = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                visible.set(entry.target, entry.isIntersecting);
                if (entry.isIntersecting) activate(entry.target);
                else {
                    waiting.delete(entry.target);
                    suspend(entry.target);
                }
            });
        }, { rootMargin: '160px 0px', threshold: 0 });

        mutationObserver = new MutationObserver(records => {
            records.forEach(record => record.addedNodes.forEach(node => {
                if (node instanceof HTMLElement) scan(node);
            }));
        });
        mutationObserver.observe(document.body, { childList: true, subtree: true });
        scan(document.body);
    };

    const RPHFrameLifecycle = { init, scan: () => scan(document.body), getActiveCount: () => activeFrames.size, maxActiveFrames: MAX_ACTIVE_FRAMES };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();


export { RPHFrameLifecycle };
globalThis.RPHFrameLifecycle = RPHFrameLifecycle;
if (typeof window !== "undefined") window.RPHFrameLifecycle = RPHFrameLifecycle;
