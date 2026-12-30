<div align="center">

# <img src="assets/img/app-icon.png" width="36" align="absmiddle" alt="" /> Roleplay Hub

[![Release](https://img.shields.io/github/v/release/Litishs/Roleplay-Hub?color=blue&logo=github)](https://github.com/Litishs/Roleplay-Hub/releases/latest)
[![License: CC BY-NC 4.0](https://img.shields.io/badge/License-CC%20BY--NC%204.0-lightgrey.svg)](https://creativecommons.org/licenses/by-nc/4.0/)
[![Platform](https://img.shields.io/badge/Platform-Android-3DDC84?logo=android&logoColor=white)](https://github.com/Litishs/Roleplay-Hub/releases/latest)

**本地优先的 Android AI 角色扮演应用**：接入自己的 API，在手机上和角色对话、养成长期记忆。<br>
对话、角色卡与设置全部留在设备本地，只有调用模型时才联网。

[⬇️ 下载最新版 APK](https://github.com/Litishs/Roleplay-Hub/releases/latest)

<img src="docs/screenshots/鲸鱼娘.jpg" alt="Roleplay Hub：会话列表、对话、世界书、预设、角色卡管理、用量统计、API 服务与扩展" />

</div>

## 功能

**对话**
- 流式输出，思考过程可折叠
- 同一楼层可生成多个候选，左右滑动切换
- 任意楼层可开分支，剧情可分叉
- UI 模板：角色卡可定义状态面板，变量随对话由模型自动更新
- 上下文预算按模型容量自动调度，优先保留近期剧情

**记忆**
- 滚动总结：旧剧情先压缩成梗概，原文按需取回
- 记忆账本带目录，模型可按需查阅
- 角色、关系、伏笔信息卡，过期自动标注
- 详细程度三档可调

**角色卡**
- 兼容 SillyTavern 角色卡，PNG / JSON / JSONL 导入导出，外部字段不丢失
- 世界书（关键词触发的设定条目），支持常驻、递归、标题触发
- 预设分组管理提示词
- 正则脚本，收发文本的查找替换
- 角色卡生成器：从一句话设定生成完整角色卡

**模型与用量**
- 多供应商：DeepSeek / OpenRouter / SiliconFlow / 百炼 / 智谱 / 自定义端点等
- 模型池：常用模型集中管理，输入框一键切换；识图模型可单独绑定供应商
- 用量统计：Token、缓存命中率、按模型分账、请求日志
- 回收站：删除的角色卡与配置 30 天内可恢复

**其他**
- 聊天识图、AI 生图（NAI Diffusion 4.5）
- TTS：系统引擎与云端引擎（OpenAI 兼容接口）
- 小说生成器：按章节生成，TXT 导入导出
- 深色模式、隐私模式、应用内更新

## 快速开始

1. 从 [Releases](https://github.com/Litishs/Roleplay-Hub/releases/latest) 下载 APK 安装
2. 进入「API 连接与服务」，添加供应商、填入 API Key、把模型加入模型池
3. 导入角色卡，或用生成器创建一个
4. 开始对话

## 关于

本应用基于 STA1N 的开源项目 [STA1N156/RP-Hub](https://github.com/STA1N156/RP-Hub)，保留其页面设计与核心玩法，在此基础上重做了原生存储、记忆系统与移动端交互，独立演进为 Android 应用。RP-Hub 网页版仍由 STA1N 独立维护，两者同源并行。由衷感谢 STA1N 的无私开源。

<details>
<summary><b>开发者构建</b></summary>
<br>

Node.js 18+；Android 构建建议使用仓库内 `.toolchains` 提供的 JDK 21 与 SDK。

```bash
npm install
npm test                    # 契约测试
npm run build:web           # 构建 Web 资源到 dist/
npm run android:sync        # 构建并同步到 Android 工程
npm run android:debug       # debug 包 -> debug_apk/
npm run android:release     # 正式包 -> 仓库根目录
```

正式包签名需自行生成 `android/keystore/roleplay-hub-release.keystore` 并配置 `android/keystore.properties`（两者均不入库，请自行备份）。

</details>

## 许可

[CC BY-NC 4.0](./LICENSE)：可自由共享与演绎，须保留 STA1N 与本应用的署名并标明已修改，**不得用于任何商业目的**。商业授权请联系 STA1N。
