# 探真 · 模型指纹检测

免费公益的模型指纹检测 WebUI：让模型随机报数，用分布指纹比对参考模型，给出概率排名。

在线体验：https://dubias.go.altare.global/

## 功能

- 填自己的 API 检测（服务器转发 / 浏览器直连 / 手动模式）
- 实时获取模型列表，模拟热门客户端
- 样本诊断：有效数字、总耗时、首字时间、token 吞吐量
- 分词器探测、图片模式
- 结果分享图、检测历史、保存 API 接口（仅浏览器本地）
- Cloudflare Turnstile 机器人验证

## 说明

- 基于开源项目 [Ikaleio/dubias](https://github.com/Ikaleio/dubias) 的指纹检测核心，WebUI 为重新编写。
- 结果为概率排名，不构成模型身份证明。
- API Key 只转发不保存；保存的接口与历史只存在用户浏览器。

## 运行

需要 Bun，并将上游 dubias 的 `shared/` 与 `data/` 放在同级目录：

```bash
bun install
PORT=26561 bun run server.ts
```
