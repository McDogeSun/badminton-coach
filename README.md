# 挥拍教练

*Real-time badminton overhead-swing coach that runs entirely in the browser: webcam in, one spoken correction per swing out. No cloud, no dependencies. UI and docs are in Chinese.*

摄像头看羽毛球正手头顶击球（高远球、杀球），每拍结束后立刻语音加文字指出最该改的一点。全部在本机浏览器里算，不联网、不上传画面。

> 早期版本：识别和规则用合成动作和少量公开比赛录像测过，还没有用真人练习数据标定，建议仅供参考。

## 启动
支持 Windows、macOS 和 Linux，需要新版 **Chrome、Edge** 或 **Safari 17 以上**。

### Windows（最简单，下载即用）
1. 下载项目到本地（`git clone` 或点击 GitHub 的 `Code → Download ZIP` 并**完整解压**）
2. **本机直接使用**：直接双击 **`打开挥拍教练.bat`**（**不需要安装 Node.js**，会自动启动本机服务并用 Chrome / Edge 打开，关闭黑色窗口即可停止）
3. **局域网给手机用**：双击 **`打开挥拍教练-局域网.bat`**，用同一 Wi-Fi 下的手机浏览器打开窗口里打印的 `https://...` 地址（需要 Node.js 18+，若未安装窗口会引导一键安装；首次遇到安全提示选「高级 → 继续访问」；如弹出 Windows 防火墙提示，允许专用网络访问即可）

### macOS
- 安装 Node.js 18 以上后，直接双击 **`打开挥拍教练.command`** 即可在本机 Chrome 打开。

### 命令行（全平台通用，需要 Node.js 18+）

```bash
git clone https://github.com/McDogeSun/badminton-coach.git
cd badminton-coach
node serve.mjs
```

- 在有摄像头的电脑上：`node serve.mjs`，打开 http://localhost:8765
- 给手机或另一台电脑用：`node serve.mjs --lan`，按终端打印的 https 地址打开。证书会自动在本地生成（无需安装 `openssl`），第一次要在浏览器警告里选「继续访问」。

没有依赖，不用 `npm install`。整个文件夹约 20 MB，可以直接拷走。

## 摆放
摄像头离人 3.5–4.5 米（EMEET PIXY 最广 73 度，没有 0.5 倍；程序会用 1080P 60 帧，固定在最广视角），关掉它的自动追踪。高 1.2–1.5 米，举起手时手不能出画面。画面里只留练习的人。选对持拍手和机位，机位决定启用哪些规则。

## 能判什么
| 规则 | 机位 |
|---|---|
| 击球高度、架拍抬肘、另一只手、随挥急停 | 全部 |
| 击球偏后、前后站位 | 持拍侧面 |
| 侧身转肩 | 正前方、正后方 |
| 随挥没过身体中线 | 正前方 |

阈值都在 `web/engine.js` 顶部的 `CFG`，是经验值，没有用标注数据标定过。

轨迹是**手腕**的，不是拍头的。握拍、前臂内旋、压腕、拍面角度判断不了，程序不会评价。

## 估算球速
球速 = 手腕峰值速度 × 6.3，只在持拍侧面机位显示，要填身高。比值取自 King 等 2020（Applied Sciences 10:1248）18 名男选手跳杀的平均值，没有追踪球，空挥也会出数。适合自己跟自己比，不等于测速枪读数。有测速数据后改 `CFG.ballRatio`。

## 结构
- `web/engine.js` 挥拍识别和规则；`web/worker.js` 姿态识别线程；`web/app.js` 取帧、画面、声音
- `serve.mjs` 跨平台无依赖静态与 HTTPS 服务器；`打开挥拍教练.bat` / `win/launch.ps1` Windows 一键启动器（含无 Node.js 内置本机服务）；`打开挥拍教练.command` macOS 一键启动器
- `npm test` 运行测试，其中两组是真实录像的骨架数据
- `docs/` AGY 的规则建议、Codex 的方案和代码审查

## 许可
- 本项目代码：MIT，见 `LICENSE`。
- `web/vendor/`（MediaPipe Tasks Vision 1.5.0）和 `web/models/`（Pose Landmarker Lite）：Google，Apache-2.0，见 `web/vendor/LICENSE` 和 `web/vendor/NOTICE`。
- `test/match.json.gz`：骨架坐标，提取自 Wikimedia Commons 视频 [Zmagovalna točka Kaje Stanković za tretji naslov slovenske prvakinje](https://commons.wikimedia.org/wiki/File:Zmagovalna_točka_Kaje_Stanković_za_tretji_naslov_slovenske_prvakinje.webm)，CC BY 3.0，作者见该页面。
- `test/crowd.json.gz`：骨架坐标，提取自 [Badmington Competition EuroGames 2 2023 in Wankdork, Bern](https://commons.wikimedia.org/wiki/File:Badmington_Competition_EuroGames_2_2023_in_Wankdork,_Bern.webm)，作者见该页面；此文件按 CC BY-SA 4.0 发布。
