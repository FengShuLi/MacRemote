# MacRemote

> 用手机跨局域网（4G/5G / 异地 Wi-Fi）直接远程操控你的 Mac 电脑。  
> **原生 macOS `ScreenCaptureKit` 硬件加速录屏 + `CGEvent` 精确鼠键控制 + 轻量自建 VPS 中转 + iOS / Android 手机原生 App**。

---

## 核心特性

- **真正跨局域网**：支持自建公网 VPS WebSocket 中转（也提供 `frp` 备选配置）与局域网直连双通道。
- **超低开销 Mac 受控端**：核心采用纯原生 Swift 编写，基于 `ScreenCaptureKit` + Metal 硬件加速 JPEG 编码；**无手机连接时自动停止录屏，后台几乎 0 CPU 占用**。
- **三种手机操控模式一键切换**：
  1. **直触桌面模式**：点哪点哪，支持双击、长按右键、拖动框选、**双指缩放画面看清小字**、双指滚轮滚动。
  2. **画面 + 触控板光标模式**：看实时桌面同时像笔记本触控板一样相对移动光标，手指不遮挡目标。
  3. **纯大屏触控板模式**：隐藏画面省流量，全屏超大触控板 + 独立左右键与按住拖动键。
- **专为手机优化的键盘与 Mac 快捷键**：
  - 顶部中文/英文直发输入框：调用手机系统输入法（拼音/语音）打完一整句，一键无乱码粘贴到 Mac。
  - 完整 Mac 修饰键锁（`⌘ Cmd` / `⌥ Opt` / `⌃ Ctrl` / `⇧ Shift`）、常用快捷键（`⌘C/V/X/Z/A/S`、`⌘Tab`、`⌘Space`、`⌘W`、`Esc`）及方向键。
- **动态画质与延迟监控**：手机端可实时切换「省流 / 平衡 / 高清」三档画质，实时显示帧率 (FPS) 与网络延迟 (ms)。

---

## 强烈推荐：使用 AI 助手帮你一键安装与部署！

由于远程控制涉及 **VPS 服务端部署**、**macOS 系统权限配置** 以及 **iOS 真机签名打包**，手动敲命令对非开发者有一定门槛。  
**我们强烈建议你直接将本仓库下载到本地，用 AI 编程助手（如 Antigravity、Cursor、Claude Code 等）打开本项目，并把下面这段话直接发给 AI，让它全自动帮你配好：**

> **可直接复制给 AI 的提示词：**
> ```text
> 请阅读这个 MacRemote 项目的 README.md，帮我完成整套远控软件的安装与配置：
> 1. 帮我在我的 Ubuntu/Linux VPS（IP: <填写你的VPS_IP>，或我已经在桌面终端连好了）上部署 relay-server 中转服务，并设置 systemd 开机自启、放行 8787 端口；
> 2. 帮我编译并配置本机 mac-agent（写入我的 VPS 地址和随机安全密码），引导我开启 macOS 的「屏幕录制」和「辅助功能」权限，并测试公网推流连通；
> 3. 帮我把 mobile-app 打包安装到我的手机（iPhone 用 Xcode 修改 Bundle ID 签名安装，或 Android 编译 APK）。
> ```

如果你更喜欢手动部署，也可以直接按照下方的分步说明书操作。

---

## 项目架构与目录结构

```text
手机 App (iOS / Android)  <══ WebSocket (控制指令 / JPEG 画面流) ══>  自建 VPS 中转 (relay-server)
                                                                            ▲
                                                                            │ 主动长连接（无需公网IP）
                                                                            ▼
                                                                  Mac 受控端 (mac-agent)
                                                                  ├─ Node.js 调度与鉴权
                                                                  └─ Swift 原生核心 (ScreenCaptureKit + CGEvent)
```

```text
mac-remote/
├── relay-server/            # 部署在公网 VPS 上的轻量 WebSocket 中转端（含 Dockerfile / systemd / Nginx WSS / frp 模板）
├── mac-agent/               # 运行在被控 Mac 上的受控端（原生 Swift 录屏/鼠键核心 + Node.js 服务）
├── mobile-app/              # 手机原生 App（React + TypeScript + Capacitor，支持 iOS & Android）
├── scripts/                 # 一键打包脚本（生成 macOS .dmg 安装包与 iOS .ipa 安装包）
└── .github/workflows/       # GitHub Actions 自动构建三端安装包工作流
```

---

## 安装包获取与自行打包

你可以直接从本仓库的 **GitHub Releases** 下载预构建好的安装包，也可以在本地运行打包脚本生成：

| 平台 | 安装包文件 | 安装方式 |
| :--- | :--- | :--- |
| **macOS (受控端)** | `MacRemote-macOS-arm64.dmg` | 双击打开 DMG，将 `MacRemote.app` 拖入「应用程序」文件夹，双击运行即可（需本机已安装 Node.js）。 |
| **iOS (控制端)** | `MacRemote-iOS-unsigned.ipa` | 通过 AltStore / SideStore / TrollStore / 爱思助手等工具签名安装，或直接用本机 Xcode 打开 `mobile-app/ios/App/App.xcodeproj` 签名安装到 iPhone。 |
| **Android (控制端)** | `MacRemote-Android.apk` | 直接拷贝到安卓手机点击安装（通过 GitHub Actions 或 Android Studio 构建）。 |

本地生成安装包命令（在 macOS 上运行）：

```bash
# 1. 生成 Mac 端安装包 -> releases/MacRemote-macOS-arm64.dmg
./scripts/package-macos.sh

# 2. 生成 iOS 未签名安装包 -> releases/MacRemote-iOS-unsigned.ipa
./scripts/package-ios.sh
```

---

## 手动分步部署指南

### 第一步：在你的 VPS 上部署中转服务（实现跨局域网连接）

#### 方式 A：使用内置 WebSocket 中转服务（推荐）

准备一台带公网 IP 的 Linux VPS（推荐 Ubuntu 22.04 / 24.04），需要 Node.js >= 20：

```bash
# 1. 将 relay-server/ 上传到 VPS 的 /opt/mac-remote-relay
# 2. 登录 VPS 并执行一键 systemd 部署脚本：
sudo bash /opt/mac-remote-relay/deploy-vps.sh
```

或使用 Docker 一键运行：

```bash
cd relay-server
docker build -t mac-remote-relay .
docker run -d --name mac-remote-relay -p 8787:8787 --restart always mac-remote-relay
```

**验证与安全建议**：
- 在云厂商安全组 / VPS 防火墙放行 `8787/tcp` 端口。
- 浏览器访问 `http://<你的VPS_IP>:8787/health`，返回 `{"ok":true,...}` 即部署成功。
- 强烈推荐配合域名与 Nginx（参考 `relay-server/nginx-wss.conf.example`）开启 `wss://` HTTPS 加密传输。
- 如需防止他人使用你的中转节点，可在 `mac-remote-relay.service` 中设置环境变量 `RELAY_SECRET=你的自定义密钥`。

#### 方式 B：使用 frp 穿透（备选）

如果你已有 `frp` 服务，可使用 `relay-server/frp/frps.toml`（放 VPS）和 `relay-server/frp/frpc.toml`（放 Mac），将 Mac 本地 `9787` 端口映射到公网，手机 App 选择「局域网 / frp 直连」即可。

---

### 第二步：在被控 Mac 上安装并启动受控端

> 环境要求：macOS 13+（推荐 Apple Silicon / macOS 14+），已安装 Node.js >= 20 与 Xcode Command Line Tools（如果直接用 `MacRemote.app` 安装包则无需编译）。

1. **安装依赖并编译原生 Swift 核心**：
   ```bash
   cd mac-agent
   npm install
   npm run build:native
   ```
2. **授予 macOS 系统权限（首次必须）**：
   运行下面命令或在 **系统设置 → 隐私与安全性** 中，为你的终端（或 `MacRemote.app` / `mac-agent/bin/mac-remote-helper`）开启：
   - **屏幕录制 (Screen Recording)**：用于捕获实时桌面画面
   - **辅助功能 (Accessibility)**：用于模拟鼠标点击、滚轮和键盘输入
   ```bash
   npm run grant
   ```
3. **配置 VPS 地址并启动**：
   复制配置模板并填入你的 VPS 地址和自定义密码：
   ```bash
   cp config.example.json config.json
   ```
   编辑 `mac-agent/config.json`：
   ```json
   {
     "relayUrl": "ws://你的VPS_IP:8787/ws",
     "relaySecret": "",
     "deviceId": "my-mac",
     "password": "请改成强密码",
     "localPort": 9787,
     "stream": {
       "fps": 15,
       "maxWidth": 1280,
       "quality": 0.55
     }
   }
   ```
   启动受控端：
   ```bash
   npm start
   ```
   看到 `[VPS Relay] ✅ 已上线注册` 及两项权限均为 `✅ 已授权` 即可！

---

### 第三步：安装手机端 App（iPhone / Android）

#### iPhone（通过 Xcode 真机免费安装）

1. 在 Mac 上构建并打开 Xcode 工程：
   ```bash
   cd mobile-app
   npm install
   npm run build
   npx cap sync ios
   npx cap open ios
   ```
2. 在 Xcode 左侧点击蓝色 **`App`** 图标 → 右侧切换 **`Signing & Capabilities`**：
   - **Team**：选择你的个人 Apple ID（免费个人账号即可）。
   - **Bundle Identifier**：将 `com.example.macremote` 修改为你自己的唯一标识（如 `com.yourname.macremote`）。
3. 数据线连接 iPhone，顶部选择你的设备，按 **`Cmd + R`** 编译安装。
4. 首次在手机打开前，前往 iPhone **设置 → 通用 → VPN 与设备管理** 信任开发者证书（iOS 16+ 需同时在 **隐私与安全性** 开启「开发者模式」）。

#### Android（构建 APK）

```bash
cd mobile-app
npm install
npm run build
npx cap sync android
npx cap open android
```
在 Android Studio 中点击 `Build → Build Bundle(s) / APK(s) → Build APK(s)` 即可生成安装包。

---

## 操控手势速查

| 模式 | 手势操作 | 效果 |
| :--- | :--- | :--- |
| **直触桌面** | 单指轻点 / 双击 | 在点击位置左键单击 / 双击 |
| **直触桌面** | 长按 / 双指轻点 | 右键点击 |
| **直触桌面** | 双指捏合 | 放大/缩小画面（放大后单指可平移画面，精准点击小按钮） |
| **直触桌面** | 双指上下/左右滑动 | Mac 滚轮平滑滚动 |
| **画面+光标 / 纯触控板** | 单指滑动 | 相对移动 Mac 光标（不遮挡目标） |
| **画面+光标 / 纯触控板** | 单指轻点 / 双指轻点 | 左键单击 / 右键单击 |
| **任意模式** | 点击「拖动」开关 | 开启后单指滑动即按住左键拖拽窗口或框选文本 |
| **键盘面板** | 顶部文本输入框 | 用手机输入法打中文/英文，一键无乱码发送到 Mac |

---

## 安全提醒

- `mac-agent/config.json` 包含你的访问密码与中转地址，已在 `.gitignore` 中默认忽略，请勿将其提交到公开仓库。
- 生产环境建议为 VPS 配置域名 + HTTPS/WSS 证书，并开启 `RELAY_SECRET` 防止未授权节点接入。

## License

[MIT](./LICENSE)
