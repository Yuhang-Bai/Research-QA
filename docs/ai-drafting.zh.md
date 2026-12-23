# AI 起草数学问题

在 [Research-QA](https://yuhang-bai.github.io/Research-QA/) 新建或编辑问题，选择「AI 起草」。这项功能把你的想法整理成题目，不要求模型解题。建议核对假设、量词、边界和公式。只有点击「填入编辑器」再点「保存」才会改变正式问题库。

## 在本机使用官方 OpenAI API

1. 在 Windows 项目目录双击 `Start-AI.cmd`。也可以在项目目录用 Node.js 22 或 24 执行 `node ai/start.mjs`，无需安装 npm 包。启动器先找 PATH 中的 Node，找不到时尝试使用已安装的 Codex 运行时。
2. 在终端的 `OpenAI API key (hidden, not saved)` 提示后粘贴自己的 OpenAI API 密钥并回车。输入不会回显，也不会写入文件。终端已有 `OPENAI_API_KEY` 环境变量时会直接使用。不要将密钥放在网页、聊天、Gist、仓库、命令行参数或 Pages 环境中。
3. 保持窗口打开。复制 `Connection code` 后的随机连接码。在网页的「配置 OpenAI 连接」中保留默认地址 `http://127.0.0.1:43127`，只填连接码。若浏览器提示本地网络权限，请确认是在自己的 Research-QA 网站上操作。
4. 输入想法，选择题面的语言，点「用 OpenAI 起草」。也可以点「带入当前题面」从正在编辑的正文开始。预览中的「待确认」不会写入正文。可直接编辑源码，或取消「采用新标题」。
5. 使用完毕，在终端按 `Ctrl+C` 关闭服务。每次启动产生新连接码。网页只在当前标签页的内存中保留已连接的凭据，刷新后需要重新填写。

仅在点击起草时才会将输入的想法、所选语言提交给服务。服务另附固定写作指令和输出格式，向 OpenAI 请求标题、题面与待确认问题，不会读取笔记、Gist 凭据或其他问题。请自行决定哪些未发表内容可以发送。使用 `store: false`，这不等于零数据留存，参见 [OpenAI API 数据政策](https://developers.openai.com/api/docs/guides/your-data)。API 按账户实际使用计费。停止等待不保证取消已发生的费用。

默认模型为 `gpt-4.1-mini`。可在启动服务前设置 `OPENAI_MODEL` 为自己有权使用并支持 [Responses API 结构化输出](https://developers.openai.com/api/docs/guides/structured-outputs) 的模型。想法最多 6000 字符。连接失败请检查服务是否启动、浏览器权限与连接码。服务默认只接受来源为 `https://yuhang-bai.github.io` 的浏览器请求，本地开发可将 `APP_ORIGIN` 设置为开发服务器的准确来源（不含路径或结尾斜杠）。

## 可选的跨设备方式

`127.0.0.1` 表示当前设备。手机访问这个地址不能连接电脑上的服务。要跨设备使用，可把仓库中的 `ai/draft.js` 单独部署为个人 Cloudflare Worker，使用现代兼容性日期。无需将整个问题库部署给 Worker。

1. 在 Worker 的 [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) 中设置 `OPENAI_API_KEY` 和 `DRAFT_TOKEN`。后者必须是独立的高强度随机连接码，可用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 在自己的终端生成。不要复用任何账户密码、API 密钥或 Gist Token。
2. 发布后在网页连接设置中先填写自己控制的 `https://…workers.dev` 地址，再填写 `DRAFT_TOKEN`。网页不会把 OpenAI 密钥发送给 Worker。注意，输入的想法和输出会经过该 Worker。
3. 连接码持有者可消耗 API 额度。不要分享连接码。建议给云端接口配置速率限制并监控用量，发现泄露立即更换。无需跨设备时使用本机方式即可。

## 不使用 API

展开「使用网页版手动起草」，点 ChatGPT 或 Gemini 复制写作要求并打开网页。粘贴发送，再将回答粘回题面源码框。若自动复制失败，可从「查看完整写作要求」手动复制。在已有可用本机模型且支持所选语言的浏览器内，还会显示本机模型选项，不会主动下载模型。

起草窗口中的内容仅在这次编辑期间保留，刷新前请先填入编辑器。编辑器原有的本机草稿、保存和同步规则不变。
