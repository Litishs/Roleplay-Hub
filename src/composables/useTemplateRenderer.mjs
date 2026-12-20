// useTemplateRenderer — markdown / message-template rendering (Phase 2, roadmap 2.2)
//
// Owns the rendering pipeline previously inlined in app.mjs setup(): the
// render/frame-detection LRU caches, HTML-block detection (htmlBlockStartPattern /
// matchesHtmlBlockStart / contentUsesHtmlFrame), the message layout predicates
// (messageUsesHtmlFrame / messageHasUiTemplateBlocks / messageHasPendingUiTemplate /
// messageUsesWideLayout) and renderMarkdown itself (regex display pass, controlled
// srcdoc frame rebuilding, DOMPurify sanitization, marked parsing).
//
// renderMarkdownDocked is the second entry point over the same pipeline: it
// returns the text with its standalone HTML documents lifted out as card
// sources, for the status dock (modules/status-dock.mjs).
//
// Pattern contract (locked by tests/composables-contract.test.mjs):
// - deps-injecting logic factory: app.mjs passes the collaborators (processRegex,
//   createExecutableHtmlIframe, isMessageThinkingOrRunning, settings, regexScripts,
//   uiTemplateUpdateStatus, activeUiTemplates) and destructures
//   { renderMarkdown, messageUsesWideLayout, clearRenderCaches }.
// - The cache-clearing watcher stays in app.mjs (watchers belong to app.mjs for now)
//   and calls the returned clearRenderCaches().
// - `marked` and `DOMPurify` are module imports (arch slimming D1): index.html
//   no longer loads them as UMD globals.
// - The moved code is byte-identical to the app.mjs original except for the deps
//   destructuring and the extracted clearRenderCaches helper.

import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { RPHRuntimePolicy } from '../modules/runtime-policy.mjs';
import { parseCot } from '../modules/utils.mjs';
import { decorateMemoryCitationsHtml, protectCitations, restoreCitations } from '../modules/memory-citation.mjs';

// 历史角色卡用 onclick="triggerSlash('xxx')" 做可交互按钮。sanitizer 收紧 on* 之后这些
// 卡片会失去交互，所以在丢弃处理器之前先把这一种——也仅此一种——形态提取成 data-slash
// （由宿主委托处理，只能触发一条聊天指令）。其余内联代码一律不解释，连属性一起删掉。
//
// 放在模块作用域而不是 useTemplateRenderer 内部，是为了能被单测直接调用：整条
// renderMarkdown 管线依赖 DOMPurify，而 DOMPurify 在 happy-dom 下行为不可靠
// （会留下 <script>、吃掉 <button>），测不出真实结论。这个函数只用标准 DOM API，
// happy-dom 足以覆盖。
const SLASH_CALL_PATTERN = /(?:window\s*\.\s*)?(?:parent\s*\.\s*)?triggerSlash\s*\(\s*(['"])([\s\S]*?)\1\s*\)/;

export const migrateInlineHandlersToDataSlash = (root) => {
    root.querySelectorAll('*').forEach(element => {
        // attributes 是实时集合，先快照属性名再改，避免边遍历边删。
        const handlerNames = Array.from(element.attributes || [])
            .map(attribute => attribute.name)
            .filter(name => /^on[a-z]/i.test(name));
        handlerNames.forEach(name => {
            const code = element.getAttribute(name) || '';
            const match = code.match(SLASH_CALL_PATTERN);
            if (match && !element.hasAttribute('data-slash')) {
                element.setAttribute('data-slash', match[2]);
            }
            element.removeAttribute(name);
        });
    });
};

        // Markdown Rendering

export function useTemplateRenderer(deps) {
    const {
        processRegex,
        createExecutableHtmlIframe,
        isMessageThinkingOrRunning,
        uiTemplateUpdateStatus,
        activeUiTemplates
    } = deps;

        const renderMarkdownCache = new RPHRuntimePolicy.LruCache(
            RPHRuntimePolicy.limits.renderCache
        );
        const cacheRenderedMarkdown = (key, value, cacheable = true) => {
            if (!cacheable) return value;
            renderMarkdownCache.set(key, value);
            return value;
        };
        const htmlFrameDetectionCache = new RPHRuntimePolicy.LruCache(
            RPHRuntimePolicy.limits.renderCache
        );

        const clearRenderCaches = () => {
            renderMarkdownCache.clear();
            htmlFrameDetectionCache.clear();
        };

        const htmlBlockStartPattern = /^\s*<(!doctype|html|head|body|div|span|section|article|aside|header|footer|nav|main|form|fieldset|ul|ol|li|table|style|script|template|button|input|select|textarea|canvas|video|audio|figure|dialog|details|summary|img|svg|p|h[1-6]|hr|blockquote|pre|a)\b/i;
        const matchesHtmlBlockStart = (text) => htmlBlockStartPattern.test(String(text || ''));

        const contentUsesHtmlFrame = (text, role = 'assistant', skipRegex = false, cacheable = true) => {
            if (!text) return false;
            const cacheKey = `${role}_${skipRegex}_${text}`;
            if (cacheable && htmlFrameDetectionCache.has(cacheKey)) return htmlFrameDetectionCache.get(cacheKey);

            let processed = text;
            processed = skipRegex ? processed : processRegex(processed, { isDisplay: true, role: role });
            const trimmed = processed.trim();
            let usesFrame = false;

            const codeFencePattern = /```([^\n`]*)\n?([\s\S]*?)```/g;
            let codeMatch;
            while ((codeMatch = codeFencePattern.exec(trimmed)) !== null) {
                const lang = codeMatch[1] || '';
                const blockContent = codeMatch[2] || '';
                if (/\b(html|xml)\b/i.test(lang) || matchesHtmlBlockStart(blockContent)) {
                    usesFrame = true;
                    break;
                }
            }

            if (!usesFrame && !trimmed.includes('```')) {
                usesFrame = /(<!doctype html>|<html\b[^>]*>)/i.test(trimmed);
            }

            if (cacheable) htmlFrameDetectionCache.set(cacheKey, usesFrame);
            return usesFrame;
        };

        const messageUsesHtmlFrame = (msg) => {
            if (!msg || !msg.content) return false;
            const cacheable = !isMessageThinkingOrRunning(msg);
            if (msg.isTriggered) return msg.showRaw && contentUsesHtmlFrame(msg.content, msg.role, false, cacheable);
            const parsed = parseCot(msg.content, cacheable);
            return contentUsesHtmlFrame(parsed.main || msg.content, msg.role, false, cacheable);
        };

        const messageHasUiTemplateBlocks = (msg) => {
            const blocks = msg?.uiTemplateBlocks;
            if (!blocks) return false;
            return (Array.isArray(blocks.top) && blocks.top.length > 0)
                || (Array.isArray(blocks.bottom) && blocks.bottom.length > 0);
        };

        const messageHasPendingUiTemplate = (msg) => (
            !!msg
            && uiTemplateUpdateStatus.state === 'running'
            && uiTemplateUpdateStatus.targetMessageId === msg.id
            && activeUiTemplates.value.length > 0
        );

        // While the status dock shows a message's cards they are no longer inside
        // the bubble, so they must not widen it. deps.statusDockActive is a
        // getter: the renderer is built before the dock state exists.
        const messageUsesWideLayout = (msg) => {
            if (!msg) return false;
            const cardsDocked = !!(deps.statusDockActive && deps.statusDockActive());
            return !!(
                msg.reasoning
                || parseCot(msg.content || '', !isMessageThinkingOrRunning(msg)).cot
                || (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0)
                || msg.isEditing_Message
                || (!cardsDocked && (
                    messageUsesHtmlFrame(msg)
                    || messageHasUiTemplateBlocks(msg)
                    || messageHasPendingUiTemplate(msg)
                ))
            );
        };

        /* Two entry points over one pipeline (status dock):
         *   renderMarkdown(text, ...)       -> string, cards inline (unchanged).
         *   renderMarkdownDocked(text, ...) -> { html, cards, blank }. The HTML the
         *     model wrote as a standalone document (a whole page, a ```html block,
         *     a page that markdown had escaped) is lifted out of the text and
         *     returned as card sources instead of becoming an iframe in place;
         *     the rest renders exactly like the text around that card did.
         * Both share one cache key per input, so a message read by the log and by
         * the dock is parsed once. An entry is either the inline string or the
         * docked object; a caller needing the other shape re-renders.
         * What stays inline in both modes: HTML the model wrote as part of its
         * prose (raw widgets, <iframe srcdoc> tags) and the scripted blocks the
         * display-regex pass produces. Only unambiguous "this is a document"
         * output is docked. */
        const dockedEmpty = () => ({ html: '', cards: [], blank: false });
        const bodyHasVisibleContent = (body) => {
            if (!body) return false;
            const probe = body.cloneNode(true);
            probe.querySelectorAll('style, script').forEach((node) => node.remove());
            return !!(probe.textContent || '').trim()
                || !!probe.querySelector('img, video, audio, picture, svg, canvas, iframe, hr, table, input, button');
        };

        const renderMarkdownInternal = (text, role, skipRegex, cacheable, sink) => {
            if (!text) return sink ? dockedEmpty() : '';
            const cacheKey = `${role}_${skipRegex}_${text}`;
            if (cacheable && renderMarkdownCache.has(cacheKey)) {
                const cached = renderMarkdownCache.get(cacheKey);
                // One key, two shapes: the inline string and the docked object.
                if (sink ? (cached && typeof cached === 'object') : typeof cached === 'string') return cached;
            }

            let processed = text;
            // [M12] markers are square brackets, which display regexes like to
            // rewrite (state labels etc.). Park them behind private-use
            // placeholders while the regex pass runs, then restore before parse.
            const hasCitationMarkers = role === 'assistant' && processed.includes('[M');
            if (hasCitationMarkers) processed = protectCitations(processed);

            // Apply regex for display (real-time)
            processed = skipRegex ? processed : processRegex(processed, { isDisplay: true, role: role });
            if (hasCitationMarkers) processed = restoreCitations(processed);

            // Chips are built after sanitization: the model's text must not be
            // able to inject markup, and DOMPurify would strip our data attr
            // if we injected buttons before it ran.
            const finalize = (key, html, cacheableFlag) => {
                const decorated = role === 'assistant' ? decorateMemoryCitationsHtml(html) : html;
                return cacheRenderedMarkdown(key, decorated, cacheableFlag);
            };
            // Docked twin of finalize: the text without its cards, plus the cards.
            const finishDocked = (key, html, blank, cacheableFlag) => {
                const decorated = role === 'assistant' ? decorateMemoryCitationsHtml(html) : html;
                return cacheRenderedMarkdown(key, { html: decorated, cards: sink.slice(), blank }, cacheableFlag);
            };
            const createIframe = (rawHtml, options = {}) => createExecutableHtmlIframe(
                rawHtml,
                'border-t border-gray-200 shadow-sm',
                options
            );

            // DOMPurify 配置。这里的产物直接进 v-html，也就是跑在主文档里——不是卡片
            // iframe 里——所以放行任何 on* 内联处理器都等于把模型输出当代码执行，能直接
            // 碰到 RPHStorage、Capacitor 插件桥和 API Key。原先的 FORBID_ATTR 黑名单只挡
            // 了 onmouseover/onload 两个，onerror/onfocus/onanimationstart 等一大票照样通过。
            // 现在改回白名单语义：on* 一个都不加，DOMPurify 默认就会全部丢掉。
            // 'script' 同样移出 ADD_TAGS——v-html 插入的 <script> 虽不会自动执行，但留在
            // 允许列表里没有任何好处。
            // 可交互按钮的能力不丢：改由 data-slash 承载（见 migrateInlineHandlersToDataSlash），
            // 由宿主委托处理，只能触发一条聊天指令，不能执行任意代码。
            const cleanConfig = {
                ADD_TAGS: ['details', 'summary', 'iframe', 'svg', 'path', 'g', 'circle', 'rect', 'defs', 'linearGradient', 'stop', 'style', 'div', 'span', 'button', 'input'],
                ADD_ATTR: ['style', 'open', 'srcdoc', 'sandbox', 'frameborder', 'allow', 'allowfullscreen', 'class', 'id', 'viewBox', 'fill', 'stroke', 'stroke-width', 'd', 'stroke-linecap', 'stroke-linejoin', 'x1', 'y1', 'x2', 'y2', 'offset', 'stop-color', 'stop-opacity', 'width', 'height', 'type', 'value', 'checked', 'data-slash', 'data-memory-refs'],
                FORCE_BODY: true
            };

            const sanitizeWithControlledSrcdocFrames = (rawMarkup) => {
                const parser = new DOMParser();
                const sourceDoc = parser.parseFromString(String(rawMarkup || ''), 'text/html');
                const frameSources = [];

                sourceDoc.querySelectorAll('iframe[srcdoc]').forEach(sourceFrame => {
                    const declaredHeight = Number.parseFloat(sourceFrame.getAttribute('height') || '');
                    const frameIndex = frameSources.push({
                        html: sourceFrame.getAttribute('srcdoc') || '',
                        fixedHeight: Number.isFinite(declaredHeight) ? declaredHeight : null
                    }) - 1;
                    const placeholder = sourceDoc.createElement('div');
                    placeholder.setAttribute('data-rph-srcdoc-frame', String(frameIndex));
                    sourceFrame.replaceWith(placeholder);
                });

                // 必须在 iframe 抽取之后：srcdoc 里的内容归卡片沙箱管，不参与主文档的
                // 内联处理器迁移。
                migrateInlineHandlersToDataSlash(sourceDoc.body);

                const sanitized = DOMPurify.sanitize(sourceDoc.body.innerHTML, {
                    ...cleanConfig,
                    FORBID_TAGS: [...(cleanConfig.FORBID_TAGS || []), 'iframe']
                });
                if (!frameSources.length) return sanitized;

                const sanitizedDoc = parser.parseFromString(sanitized, 'text/html');
                sanitizedDoc.querySelectorAll('[data-rph-srcdoc-frame]').forEach(placeholder => {
                    const frameIndex = Number.parseInt(placeholder.getAttribute('data-rph-srcdoc-frame'), 10);
                    if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= frameSources.length) {
                        placeholder.remove();
                        return;
                    }
                    const frameSource = frameSources[frameIndex];
                    placeholder.replaceWith(createIframe(frameSource.html, {
                        fixedHeight: frameSource.fixedHeight
                    }));
                });
                return sanitizedDoc.body.innerHTML;
            };

            const trimmed = processed.trim();

            // Improved HTML Document Detection
            // Look for standard HTML document markers anywhere in the text, not just at the start
            // This handles cases where there might be some text before the HTML code
            const htmlDocPattern = /(<!doctype html>|<html\b[^>]*>)/i;
            const htmlMatch = trimmed.match(htmlDocPattern);
            const containsHtmlDoc = !!htmlMatch;

            // What may leave the text for the dock is decided on the text as
            // the model wrote it, before the display regexes ran. A regex can
            // write a whole page into the log (a card's opening console, a
            // generated panel): that page is the card author's inline UI and
            // stays in the log, where it renders exactly as it does without
            // the dock. Only a document the model itself put there is lifted
            // (2026-12-16, the maintainer's call — a card whose greeting is a
            // regex-made page had it leave the log for the dock, behind a
            // "card only" line).
            const rawTrimmed = text.trim();
            const modelWroteDoc = !!skipRegex || htmlDocPattern.test(rawTrimmed);
            const modelWroteMarkup = !!skipRegex || rawTrimmed.includes('```') || /<[a-zA-Z!/]/.test(rawTrimmed);

            // If it looks like a full HTML document, extract and render it in an iframe
            // We check !trimmed.includes('```') to avoid rendering code blocks that the user intended to display as code
            if (containsHtmlDoc && !trimmed.includes('```')) {
                const startIndex = htmlMatch.index;

                // Find end index to preserve text AFTER the HTML
                const closeTag = '</html>';
                const closeIndex = trimmed.toLowerCase().lastIndexOf(closeTag);

                let htmlContent, preText, postText;

                if (closeIndex !== -1 && closeIndex > startIndex) {
                    const endIndex = closeIndex + closeTag.length;
                    htmlContent = trimmed.substring(startIndex, endIndex);
                    preText = trimmed.substring(0, startIndex);
                    postText = trimmed.substring(endIndex);
                } else {
                    // Fallback: Take everything from start match to end
                    htmlContent = trimmed.substring(startIndex);
                    preText = trimmed.substring(0, startIndex);
                    postText = '';
                }

                let resultHtml = '';

                // 1. Render Pre-text (Markdown)
                if (preText.trim()) {
                    resultHtml += sanitizeWithControlledSrcdocFrames(marked.parse(preText));
                }

                // 2. Render Iframe (HTML Card). Docked only when the model
                // wrote the document; a regex-made one stays inline.
                if (sink && modelWroteDoc) {
                    sink.push(htmlContent);
                } else {
                const container = document.createElement('div');
                container.className = 'html-card-container';
                // Remove bottom margin to align with bubble bottom
                container.style.margin = '0';
                container.style.paddingBottom = '0';
                // Adjust negative margin to pull it down slightly if needed, or just 0
                container.style.marginBottom = '-1px'; // Slight pull to cover border if any
                container.appendChild(createIframe(htmlContent));
                resultHtml += container.outerHTML;
                }

                // 3. Render Post-text (Markdown)
                if (postText.trim()) {
                    resultHtml += sanitizeWithControlledSrcdocFrames(marked.parse(postText));
                }

                if (sink) return finishDocked(cacheKey, resultHtml, modelWroteDoc && !preText.trim() && !postText.trim(), cacheable);
                return finalize(cacheKey, resultHtml, cacheable);
            }

            const lowerTrimmed = trimmed.toLowerCase();

            // Smart detection: If content starts with block-level HTML and contains no Markdown Code Blocks,
            // assume it is raw HTML and skip marked parsing to prevent breaking layout/styles.
            const startsWithBlockHtml = matchesHtmlBlockStart(trimmed);
            if (startsWithBlockHtml && !trimmed.includes('```')) {
                // Directly sanitize and return, skipping Markdown parsing
                const result = sanitizeWithControlledSrcdocFrames(processed);
                // The docked twin of this path. Inline markup carries no document
                // to lift (a whole page was caught above), so it is the body
                // itself. Returning the inline string to the docked caller too
                // made the log read every such reply as "nothing but a card":
                // with the status dock on, all prose a display regex wraps in
                // block markup vanished from the log (2026-12-15, maintainer's
                // card with 39 display regexes; error replies went the same way).
                if (sink) return finishDocked(cacheKey, result, false, cacheable);
                return finalize(cacheKey, result, cacheable);
            }

            // For mixed content (Text + HTML widgets like HUDs/Status Bars),
            // we strip structural tags to prevent browser parsing issues and allow inline rendering
            if (lowerTrimmed.includes('<html') || lowerTrimmed.includes('<!doctype')) {
                processed = processed.replace(/<!DOCTYPE html>/gi, '')
                    .replace(/<\/?html[^>]*>/gi, '')
                    .replace(/<\/?head[^>]*>/gi, '')
                    .replace(/<\/?body[^>]*>/gi, '');
            }

            let html = sanitizeWithControlledSrcdocFrames(marked.parse(processed));

            // Auto-render HTML code blocks AND escaped HTML texts
            try {
                // Execute Scripts manually because setting innerHTML doesn't run scripts
                const parser = new DOMParser();
                const doc = parser.parseFromString(html, 'text/html');

                // Handle scripts
                const scripts = doc.querySelectorAll('script');
                if (scripts.length > 0) {
                    setTimeout(() => {
                        scripts.forEach(_oldScript => {
                            // Find the script in the actual DOM after render
                            // Note: This is tricky because we're returning HTML string, not mounting DOM yet.
                            // Vue v-html will mount it. But v-html doesn't run scripts.
                            // Strategy: We rely on the fact that inline rendering with <script> is dangerous/complex in Vue.
                            // But since the user wants inline script execution for UI, we might need a workaround.
                            // The createIframe approach already handles scripts because srcdoc runs them.
                            // But for inline content (like the user's div), scripts won't run via v-html.
                            // We will try to convert complex UI blocks containing scripts into IFRAMES automatically.
                        });
                    }, 0);
                }

                let modified = false;

                // 1. Convert code blocks that look like HTML to iframes
                const codeBlocks = doc.querySelectorAll('pre code');
                if (codeBlocks.length > 0) {
                    codeBlocks.forEach(block => {
                        const rawHtml = block.textContent;
                        // Check if it's HTML: has language class OR looks like HTML
                        const isHtmlClass = block.classList.contains('language-html') || block.classList.contains('language-xml');
                        const looksLikeHtml = matchesHtmlBlockStart(rawHtml);

                        if (isHtmlClass || looksLikeHtml) {
                            const preTag = block.parentElement;
                            if (!preTag || !preTag.parentNode) return;
                            // Docked only when the model wrote the block; one a
                            // regex made stays inline, as without the dock.
                            if (sink && modelWroteMarkup) {
                                // Docked: the block leaves the text and becomes a card source.
                                preTag.parentNode.removeChild(preTag);
                                sink.push(rawHtml);
                            } else {
                                preTag.parentNode.replaceChild(createIframe(rawHtml), preTag);
                            }
                            modified = true;
                        }
                    });
                }

                // 2. Recover escaped HTML that was rendered as text (e.g. due to missing newlines in Markdown)
                const paragraphs = doc.querySelectorAll('p');
                if (paragraphs.length > 0) {
                    paragraphs.forEach(p => {
                        const rawHtml = p.textContent || '';
                        if (matchesHtmlBlockStart(rawHtml) && p.parentNode) {
                            if (sink && modelWroteMarkup) {
                                p.parentNode.removeChild(p);
                                sink.push(rawHtml);
                            } else {
                                p.parentNode.replaceChild(createIframe(rawHtml), p);
                            }
                            modified = true;
                        }
                    });
                }

                // 3. Detect inline scripts in divs and wrap them in iframes if they are complex UI components
                // This fixes the issue where scripts inside replaced regex content (inline HTML) don't execute
                const complexDivs = doc.querySelectorAll('div[style*="position"], div[style*="background"], div[class*="panel"]');
                complexDivs.forEach(div => {
                    if (div.querySelector('script')) {
                        // This div contains a script, wrap the whole thing in an iframe to ensure execution
                        const rawHtml = div.outerHTML;
                        const iframe = createIframe(rawHtml);
                        if (div.parentNode) {
                            div.parentNode.replaceChild(iframe, div);
                            modified = true;
                        }
                    }
                });

                if (modified) {
                    const result = doc.body.innerHTML;
                    // Docked: a body that showed nothing but its cards is flagged blank.
                    if (sink) return finishDocked(cacheKey, result, !bodyHasVisibleContent(doc.body), cacheable);
                    return finalize(cacheKey, result, cacheable);
                }
            } catch (e) {
                console.error('Error rendering HTML preview:', e);
            }

            if (sink) return finishDocked(cacheKey, html, false, cacheable);
            return finalize(cacheKey, html, cacheable);
        };

        const renderMarkdown = (text, role = 'assistant', skipRegex = false, cacheable = true) =>
            renderMarkdownInternal(text, role, skipRegex, cacheable, null);

        const renderMarkdownDocked = (text, role = 'assistant', skipRegex = false, cacheable = true) => {
            const cards = [];
            return renderMarkdownInternal(text, role, skipRegex, cacheable, cards);
        };

    return { renderMarkdown, renderMarkdownDocked, messageUsesWideLayout, messageUsesHtmlFrame, messageHasUiTemplateBlocks, clearRenderCaches };
}
