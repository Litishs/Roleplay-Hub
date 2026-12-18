<div align="center">

# <img src="assets/img/app-icon.png" width="36" align="absmiddle" alt="" /> Roleplay Hub

[![Release](https://img.shields.io/github/v/release/Litishs/Roleplay-Hub?color=blue&logo=github)](https://github.com/Litishs/Roleplay-Hub/releases/latest)
[![License: CC BY-NC 4.0](https://img.shields.io/badge/License-CC%20BY--NC%204.0-lightgrey.svg)](https://creativecommons.org/licenses/by-nc/4.0/)
[![Platform](https://img.shields.io/badge/Platform-Android-3DDC84?logo=android&logoColor=white)](https://github.com/Litishs/Roleplay-Hub/releases/latest)
[![Vue](https://img.shields.io/badge/Vue-3-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Capacitor](https://img.shields.io/badge/Capacitor-7-119EFF?logo=capacitor&logoColor=white)](https://capacitorjs.com/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)

**本地优先的 AI 角色扮演 App** —— 为手机而生：与角色对话、共写剧情、把记忆慢慢养成。<br>
对话、角色卡与所有设置只留在你的设备上，调用大模型 API 时才需要联网。

[⬇️ 下载最新版 APK](https://github.com/Litishs/Roleplay-Hub/releases/latest)

<img src="docs/screenshots/chat-light.jpg" width="300" alt="Roleplay Hub 对话界面（浅色主题，演示角色卡）" />

*对话演出 · 斜体动作 / 台词 / 引用块全渲染（界面基于演示角色卡「苏晚晴」）*

</div>

## <img src="docs/icons/mobile.svg" width="24" align="absmiddle" alt="" /> 为手机而生

从底部标签栏到输入法适配，整套交互都围绕单手握持打磨：

- **底部标签栏** —— 会话 / 扩展 / 工坊 / 设置四区直达，滑动指示条跟随切换；
- **首屏即会话列表** —— QQ 式对话流，点开即聊；平板、横屏等宽屏自动切换双栏；
- **隐私模式** —— 一键模糊整列会话，长按即可临时揭开，松手自动恢复；
- **中文输入友好** —— 原生输入框 + IME 安全事件，中文候选与组词不丢字；
- **返回随手可及** —— 可拖动返回球 + 返回键分层退出，深度页面不迷路；
- **炭灰深色** —— 中性炭灰配色护眼舒适，原生状态栏同步变色；
- **亚克力材质与连续动效** —— 转场、展开、按压反馈全套动效，流畅不拖沓；
- **应用内更新** —— 原生下载 APK + 安装进度条，版本升级一条龙完成。

| 首屏会话列表 | 炭灰深色 · 气泡材质 | 扩展中枢 · 实时状态 |
| --- | --- | --- |
| <img src="docs/screenshots/home-light.jpg" width="235" alt="" /> | <img src="docs/screenshots/chat-dark.jpg" width="235" alt="" /> | <img src="docs/screenshots/extensions-dark.jpg" width="235" alt="" /> |

## <img src="docs/icons/sparkles.svg" width="24" align="absmiddle" alt="" /> 功能一览

| 能力 | 说明 |
| --- | --- |
| <img src="docs/icons/chat.svg" width="18" align="absmiddle" alt="" /> **对话与演出** | 流式输出、CoT 折叠、楼层候选左右滑、剧情分支树、沙箱交互卡片、UI 模板换装 |
| <img src="docs/icons/lightbulb.svg" width="18" align="absmiddle" alt="" /> **记忆系统** | 滚动总结 + 记忆账本（目录 + 按需取回全文 + 词法自动召回）+ 角色 / 关系 / 伏笔信息卡 |
| <img src="docs/icons/users.svg" width="18" align="absmiddle" alt="" /> **角色与世界观** | PNG / JSON / JSONL 角色卡保真往返、角色卡工坊、世界书、正则脚本引擎 |
| <img src="docs/icons/book-open.svg" width="18" align="absmiddle" alt="" /> **墨韵·造梦** | AI 小说工坊：定好世界观与角色逐章生成，TXT 随进随出，稿件存本地 |
| <img src="docs/icons/photo.svg" width="18" align="absmiddle" alt="" /> **多模态** | 聊天发图识图（≤3 张）、AI 生图（NAI Diffusion 4.5） |
| <img src="docs/icons/speaker-wave.svg" width="18" align="absmiddle" alt="" /> **双 TTS** | 系统引擎随时开口，云端引擎（OpenAI 兼容 /audio/speech）音色讲究 |
| <img src="docs/icons/globe.svg" width="18" align="absmiddle" alt="" /> **多服务商** | STA1N / DeepSeek / OpenRouter / SiliconFlow / 百炼 / 智谱 / 自定义端点，Key 分供应商加密存储 |
| <img src="docs/icons/shield-check.svg" width="18" align="absmiddle" alt="" /> **数据与运维** | SQLite 全本地 + 增量持久化、备份恢复完整性校验、应用内更新、万相广场 |

> 请求超时、生图参数等均可在设置中滑动调节，支持一键恢复默认。

## <img src="docs/icons/story-branch.svg" width="24" align="absmiddle" alt="" /> 关于本应用

本应用源于 STA1N 的开源项目 [STA1N156/RP-Hub](https://github.com/STA1N156/RP-Hub)：保留上游的页面设计与核心玩法，在其基础上历经多次重构，独立演进为面向 Android 的完整应用。RP-Hub 网页版仍由 STA1N 独立更新，两者同源并行。

**Capacitor 原生壳 · SQLite 本地库 · AndroidKeyStore 加密 · 备份恢复 · 应用内更新 · CI 自动签名发布 · 记忆账本检索 · 双 TTS · UI 模板 · 楼层候选滑动**

识图 / 生图 / 墨韵·造梦等能力与上游同源，一并致谢。

<details>
<summary><img src="docs/icons/cube.svg" width="20" align="absmiddle" alt="" /> <b>架构概览</b></summary>
<br>

```mermaid
flowchart TB
    N["Android 原生壳 — Capacitor 7<br>NativeStorage / ThemeBridge / TTSSpeech / BuildInfo"]
    W["Web 应用 — Vue 3 + Vite<br>编排入口 · composables ×20 · 业务模块 ×27 · 组件 ×30"]
    P["独立页面 — 角色卡工坊 · 墨韵·造梦"]
    D[("SQLite（WAL）+ 媒体文件<br>密钥经 AndroidKeyStore 加密")]
    N --> W
    W --> P
    W --> D
```

</details>

<details>
<summary><img src="docs/icons/wrench.svg" width="20" align="absmiddle" alt="" /> <b>快速开始</b></summary>
<br>

**普通用户**：直接[下载最新 Release APK](https://github.com/Litishs/Roleplay-Hub/releases/latest)，进入「设置」选 API 提供商、填入 Key、选模型即可开聊。

**开发者构建**：Node.js 18+，Android 构建建议使用仓库内 `.toolchains` 提供的 JDK 21 与 SDK。

```bash
npm install                 # 安装依赖
npm test                    # 契约测试
npm run build:web           # 构建 Web 资源到 dist/
npm run android:sync        # 构建并同步到 Android 工程
npm run android:debug       # debug 包 -> debug_apk/
npm run android:release     # 正式包 -> 仓库根目录
```

正式包签名需自行生成 `android/keystore/roleplay-hub-release.keystore` 并配置 `android/keystore.properties`（两者均不入库，请自行备份）。

</details>

## <img src="docs/icons/book.svg" width="24" align="absmiddle" alt="" /> 渊源与许可

本应用源于 **STA1N** 创作并开源的 RP-Hub（[STA1N156/RP-Hub](https://github.com/STA1N156/RP-Hub)），在其基础上历经多次重构，已独立演进为面向 Android 的完整应用：保留上游的页面设计与核心玩法，重做了原生存储、记忆系统、双 TTS 与移动端交互。RP-Hub 网页版仍由 STA1N 独立更新，两者同源并行。由衷感谢 STA1N 的无私开源。

依据 **[CC BY-NC 4.0](./LICENSE)** 协议：可自由共享与演绎，须保留 STA1N 与本应用的署名并标明已修改，**不得用于任何商业目的**；如需商业授权，请联系 STA1N。
