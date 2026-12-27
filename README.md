# 探真 · 模型指纹检测

免费公益的模型指纹检测站：中转站说卖的是某个模型，到底是不是？让模型随机报一串数，用数字分布指纹与参考库比对，给出概率排名。

在线体验：https://dubias.go.altare.global/

## 为什么做这个

中转站以次充好很常见：标着旗舰模型，实际路由到便宜小模型。靠感觉很难分辨，探真用统计方法给出可量化的参考：每个模型报随机数时都有自己的分布偏好，3 条样本即可比对出最像的模型与置信度。

## 功能

- **三种检测方式**：服务器转发、浏览器直连、手动模式（完全不填 Key）
- **实时获取模型列表**：从中转站实时拉取，不预设、不替用户预选
- **模拟客户端**：Codex Desktop / CLI、Claude Code Desktop / CLI、OpenCode、OpenCode Harness、Cursor
- **样本诊断**：每条样本的有效数字、总耗时、首字时间、token 吞吐量
- **分词器探测**：额外探测分词器特征作为参考，不改变排名
- **图片模式**：把挑战渲染成图片发送
- **相符判断**：选择模型与检测结果不符时红色感叹号提醒，相符时彩带庆祝
- **分享图**：一键生成带置信度、选择/实际模型的结果图
- **保存接口与检测历史**：只存浏览器本地，不上传服务器
- **机器人验证**：Cloudflare Turnstile，验证一次 10 分钟内免重复弹窗
- **高级设置**：流式输出、并行请求、宽松模式、失败自动重试等

## 隐私与安全

- API Key 只转发不保存、不记录；浏览器直连时 Key 只从浏览器发往中转站
- 保存的 API 接口、检测历史只存在用户自己的浏览器
- 服务器转发只允许公网 https 地址，防 SSRF；请求体有大小上限
- 帮助改善统计为可选匿名贡献：只记录模型名与检测结果，不含 Key 和地址

## 说明

- 基于开源项目 [Ikaleio/dubias](https://github.com/Ikaleio/dubias) 的指纹检测核心，WebUI 为重新编写（黑底细雾、毛玻璃、像素字体、一页不滚动）。
- 结果为概率排名，置信度是参考库内的闭集相对概率，不构成模型身份证明。建议多测几轮看结果是否一致。

## 自行部署

需要 [Bun](https://bun.sh)，并将上游 dubias 的 `shared/` 与 `data/` 放在本仓库同级目录：

```bash
bun install
PORT=26561 bun run server.ts
```

可选环境变量：`HOST`、`DUBIAS_DATA_DIR`。机器人验证需在服务器放置 Turnstile Secret 文件（见 server.ts），不放置则自动关闭验证。

## 许可证

MIT。指纹检测核心与参考数据来自 Ikaleio/dubias，遵循其许可证。

---

## 上游项目 Dubias 说明（引自 Ikaleio/dubias）

> 以下内容引自上游项目 [Ikaleio/dubias](https://github.com/Ikaleio/dubias) 的 README，探真的检测核心来自该项目。

**用几百个整数，给 API 背后的语言模型做指纹鉴定。**

API 服务商可能宣传一个模型，实际把请求路由到另一个。Dubias 让模型列出约 300 个 1 到 355 的整数，随便想到什么写什么。即使被要求随机选择，每个模型也会偏爱某些数字、区间和尾数。Dubias 把这种模式与参考库中的指纹比对，给出最接近的排名。

- **Web、CLI 与 SDK** — 把回答粘贴到 [Web 检测器](https://lm.ikale.io)，或让它直接查询 API。`fpd` CLI 支持实时进度、多轮检测和 JSON 输出。SDK 可用 TypeScript、Rust、Go、Python 以与 CLI 相同的评分方法对回答评分或查询 API。
- **API 支持** — 支持 OpenAI Responses、Chat Completions 与 Anthropic Messages，默认 SSE 流式。
- **参考库** — 可在网站浏览和导出 GPT、Claude、Gemini、Grok、Qwen、DeepSeek 等模型家族的样本。
- **可选分词器探测** — 在 Web API 设置开启「分词器探测」或 CLI 传 `--tokenizer`。Dubias 发送约 12 个额外短请求，用 `usage` 中的 token 数检查分词器是否与所称模型一致。探测默认关闭；排名与置信度与探测无关，不等待它即可显示。许多模型共享同一分词器。
- **Web 连接** — 公开 API 请求默认经站点代理；自动模式先直连，CORS 拦截时回退代理；也可选择直连或自部署 Cloudflare Worker。
- **参考数据** — `fpd sample` 收集回答，`fpd enroll` 加入库，`fpd retrain` 离线重训检测器。收集历史包含失败与被取代的尝试。

> **重要：Dubias 只对参考库中的模型排名。** 如果实际模型不在库中，另一个模型仍可能排第一。分数和置信度都不能证明是哪个模型回答的。用相同设置多测几轮，并结合其他证据判断。使用前请读[免责声明](https://lm.ikale.io/docs/en/disclaimer)。

### 快速开始（上游）

网站：打开 [lm.ikale.io](https://lm.ikale.io) 选择手动或 API 模式。每条回答至少 80 个有效整数且达到要求数量的 55%（如要求 300 个至少 165 个）。1–2 条有效回答可看排名，置信度需要 3 条。API 模式开启分词器探测时单独显示其结果。

命令行：

```sh
# Node.js 22+
npx lmfpd@latest -b https://api.example.com/v1 -k sk-xxx -m gpt-6-astra
# Bun 1.5.0+
bunx --bun lmfpd@latest -b https://api.example.com/v1 -k sk-xxx -m gpt-6-astra
# 本地 Codex CLI，无需 API Key
npx lmfpd@latest --codex-cli -m gpt-6.2-sol -e low
```

SDK：

```sh
npm install lmfpd-sdk    # TypeScript
cargo add lmfpd          # Rust
go get github.com/Ikaleio/dubias/sdk/go@latest  # Go 1.23+
pip install lmfpd        # Python 3.10+
```

文档：[完整文档](https://lm.ikale.io/docs/en) — 网站、命令行、SDK、原理、部署、参考、开发。

致谢：感谢 [xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace) 的算法思路与部分原始数据。
