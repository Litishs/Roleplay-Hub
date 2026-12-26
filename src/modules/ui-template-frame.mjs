
    'use strict';

    import { EXECUTABLE_FRAME_MIN_REPORT, EXECUTABLE_FRAME_SANDBOX, buildExecutableHtmlDocument } from './utils.mjs';
    import { isHostDarkTheme, subscribeHostTheme } from './host-theme.mjs';

    const realDocument = window.document;

    /* 拆分模板 HTML → { styles, scripts, body }
     *  - 剥离 <!doctype>/<html>/<head>/<body> 外壳（若是完整文档）
     *  - 提取内联 <script>（type 非 module），外部 src 脚本忽略并警告
     *  - 提取内联 <style>；外部 stylesheet link 忽略并警告
     *  - 剩余为 body
     */
    const splitUiTemplateHtml = (html) => {
        let source = String(html || '');

        source = source.replace(/^\s*<!doctype[^>]*>/i, '');
        const htmlWrap = source.match(/<html\b[^>]*>([\s\S]*)<\/html>/i);
        if (htmlWrap) source = htmlWrap[1];
        const headMatch = source.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
        const bodyMatch = source.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
        if (headMatch || bodyMatch) {
            source = (headMatch ? headMatch[1] : '') + (bodyMatch ? bodyMatch[1] : '');
        }

        const scripts = [];
        source = source.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (match, attrs, code) => {
            if (/\btype\s*=\s*["']?module/i.test(attrs)) return '';
            if (/\bsrc\s*=/i.test(attrs)) {
                console.warn('[UI模板] 忽略外部脚本: ' + (attrs.match(/src\s*=\s*["']([^"']+)/i)?.[1] || ''));
                return '';
            }
            scripts.push(code);
            return '';
        });

        const styles = [];
        source = source.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (match, css) => {
            styles.push(css);
            return '';
        });
        source = source.replace(/<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi, (_match) => {
            console.warn('[UI模板] 忽略外部样式表 <link rel="stylesheet">');
            return '';
        });

        return { styles, scripts, body: source.trim() };
    };

    /* 模板 CSS 里针对根元素（html/body）的选择器改写为 .template-root。
     * 仅 shadow DOM（无脚本模板）路径需要：脚本模板整体进沙箱 iframe，
     * 有真实的 html/body 可选。
     */
    const rewriteRootSelectors = (css) => {
        return String(css || '').replace(/(^|[,}\s])(html|body)(?=[\s,{.:[])/g, '$1.template-root');
    };

    /* 2026-11-28（体检 #10）：带脚本的 UI 模板不再在主窗口执行。
     *
     * 旧实现在主窗口用 Function 构造器跑模板脚本（window 代理只拦 parent/top，
     * localStorage / window.Capacitor / fetch 仍可达），第三方模板脚本等于
     * 全权代码。现在带脚本的模板整体渲染进角色卡同款 executable-html 沙箱
     * iframe：
     *   - 同一份 sandbox 字面量（utils.mjs EXECUTABLE_FRAME_SANDBOX，刻意不含
     *     allow-same-origin），脚本天然读不到宿主的存储 / Capacitor 桥；
     *   - 同一个 postMessage 通道（EXECUTABLE_FRAME_CHANNEL）与宿主侧校验
     *     （app.mjs handleExecutableFrameMessage）：高度 / 焦点 / triggerSlash /
     *     data-slash 点击全部走既有 shim，无需模板感知；
     *   - 同一个生命周期池（html-frame-lifecycle 按 .executable-html-frame
     *     类执法活动 iframe ≤ 3 红线），不另起平行通道；
     *   - window.parent.document 在跨源下直接抛 SecurityError（旧 shim 是
     *     返回 null），模板「观察主文档」的旧模式同样被切断且更彻底。
     * fail-closed：主窗口执行路径已整体删除，沙箱渲染失败时模板不执行，
     * 不存在任何主窗口回退。无脚本模板走零执行风险的 shadow DOM 路径。
     */
    /* `dark`：宿主当前是否深色主题。面板文档的 color-scheme 必须与宿主一致，
     * WebView 才让它透明（见 utils.mjs 的 buildExecutableHtmlDocument）。 */
    const buildUiTemplateSandboxIframe = (html, dark = isHostDarkTheme()) => {
        const iframe = realDocument.createElement('iframe');
        // 外壳不用 bg-white（P2 令牌化后走 --bg-surface，深色会变深灰）；
        // 模板面板在 shadow DOM 时代就是透明底、跟随宿主卡片背景，保持透明。
        iframe.className = 'w-full block executable-html-frame';
        iframe.style.backgroundColor = 'transparent';
        iframe.style.border = 'none';
        iframe.style.width = '100%';
        iframe.style.overflow = 'hidden';
        iframe.setAttribute('scrolling', 'no');
        iframe.setAttribute('sandbox', EXECUTABLE_FRAME_SANDBOX);
        // 高度不再由宿主测量（跨源读不到），由卡片 shim 经 postMessage 上报，
        // 宿主 handleExecutableFrameMessage 对所有 executable-html-frame 生效。
        // Mount at the host's empty-report floor rather than the iframe default
        // of 150px: a one-line panel reports ~22px, under that floor, and the
        // host ignores the report on purpose (see EXECUTABLE_FRAME_MIN_REPORT) —
        // measured on the device 2026-12-26, one line of text then sat above
        // ~130px of blank canvas. Reports at or above the floor resize the
        // frame exactly as before.
        iframe.style.height = `${EXECUTABLE_FRAME_MIN_REPORT}px`;
        iframe.srcdoc = buildExecutableHtmlDocument(html, { transparentBaseline: true, dark: dark === true });
        return iframe;
    };

    /* Vue 组件：模板含脚本 → 沙箱 iframe；模板自带 iframe 标记 → 历史直渲路径；
     * 无脚本模板 → Shadow DOM（零脚本执行）。 */
    const UiTemplateFrame = {
        name: 'UiTemplateFrame',
        props: { html: { type: String, default: '' } },
        template: '<div class="ui-template-frame-host" style="width:100%;max-width:100%"></div>',
        mounted() {
            this.renderShadow();
            // A sandboxed panel has to be rebuilt when the host theme flips:
            // its document cannot inherit the new colour scheme.
            this._stopThemeWatch = subscribeHostTheme(() => this.rematchHostTheme());
        },
        updated() {
            // 只在 html 真正变化时重建，避免无关更新导致面板反复重建。
            // 主题切换走 rematchHostTheme，不在这里重复判断。
            if (this._lastRenderedHtml === this.html) return;
            this.renderShadow();
        },
        beforeUnmount() {
            // 沙箱 iframe 与 shadow 内容随元素卸载销毁；iframe 内文档销毁时
            // 模板创建的定时器/观察者一并终结（无主窗口泄漏面）。
            this._shadowRendered = false;
            if (this._stopThemeWatch) {
                this._stopThemeWatch();
                this._stopThemeWatch = null;
            }
        },
        methods: {
            rematchHostTheme() {
                // Only the sandbox path depends on the theme. A shadow-root
                // panel inherits the host colours by itself and keeps whatever
                // the user typed into it.
                if (!this._sandboxRendered || this._lastRenderedDark === isHostDarkTheme()) return;
                this.renderShadow();
            },
            renderShadow() {
                const el = this.$el;
                if (!el) return;
                const html = this.html || '';
                const dark = isHostDarkTheme();
                this._lastRenderedHtml = html;
                this._lastRenderedDark = dark;
                this._sandboxRendered = false;

                let split;
                try {
                    split = splitUiTemplateHtml(html);
                } catch (e) {
                    // fail-closed：解析失败即放弃渲染，不执行任何脚本。
                    console.warn('[UI模板] 模板解析失败', e);
                    return;
                }

                // 两条渲染路径（iframe / shadow）可能随 html 变化互相切换，
                // 两个渲染面都要清空，避免旧内容残留。
                el.textContent = '';
                if (el.shadowRoot) el.shadowRoot.textContent = '';

                if (/<iframe[\s>]/i.test(html)) {
                    el.innerHTML = html;
                    this._shadowRendered = false;
                    return;
                }

                const hasScripts = split.scripts.some(code => String(code || '').trim());
                if (hasScripts) {
                    el.appendChild(buildUiTemplateSandboxIframe(html, dark));
                    this._sandboxRendered = true;
                    this._shadowRendered = false;
                    return;
                }

                let root = el.shadowRoot;
                if (!root) root = el.attachShadow({ mode: 'open' });
                this._shadowRendered = true;
                root.textContent = '';

                const styleEl = realDocument.createElement('style');
                styleEl.textContent = split.styles.map(rewriteRootSelectors).join('\n');
                root.appendChild(styleEl);

                const wrap = realDocument.createElement('div');
                wrap.className = 'template-root';
                try {
                    wrap.innerHTML = split.body;
                } catch (e) {
                    console.warn('[UI模板] 模板 body 注入失败', e);
                }
                root.appendChild(wrap);
            }
        }
    };

    const UiTemplateFrameUtil = {
        splitUiTemplateHtml,
        rewriteRootSelectors,
        buildUiTemplateSandboxIframe,
    };


export { UiTemplateFrame, UiTemplateFrameUtil };
