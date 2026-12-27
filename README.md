# 汀梵茶集茶饮门店数字化管理系统（T.OS）｜本科毕业设计展示仓库

> **澳门城市大学（City University of Macau）本科毕业设计（论文）配套开源展示仓**  
> **论文题目**：基于前后端分离的茶饮门店数字化管理系统的设计与实现——以汀梵茶集为例  
> **英文题目**：*Design and Implementation of a Front-End and Back-End Separated Digital Management System for Tea-Shop Stores: A Case Study of Tévo Lounge*  
> **学生姓名**：梁智生（Zeason）｜**学号**：`D23090125048`｜**专业**：计算机科学｜**指导导师**：李兴风  
> **真实试点场景**：汀梵茶集（广州华穗路门店）

---

## 一、在线交互演示与快速入口

- **毕业设计在线展示主页（GitHub Pages）**：https://blueocean1021.github.io/tevo-tos-fyp/
- **门店经营管理端移动端 PWA 直达**：https://blueocean1021.github.io/tevo-tos-fyp/owner-panel-pwa/01-%E7%BB%8F%E8%90%A5%E6%95%B0%E6%8D%AE-%E6%89%8B%E6%9C%BA.html
- **智能经营分析模块（Veno）工作台界面**：https://blueocean1021.github.io/tevo-tos-fyp/owner-panel-pwa/02-Veno%E5%B7%A5%E4%BD%9C%E5%8F%B0-%E6%89%8B%E6%9C%BA.html
- **月度财务总览与经营利润桥界面**：https://blueocean1021.github.io/tevo-tos-fyp/owner-panel-pwa/01g-%E8%B4%A2%E5%8A%A1%E6%80%BB%E8%A7%88-%E6%89%8B%E6%9C%BA.html

> **预览说明**：移动端经营管理门户采用移动优先轻量 PWA 架构，推荐使用手机访问或在桌面浏览器打开 DevTools 切换 `390×844` 视口。在线演示通过 `owner-panel-pwa/assets/sandbox-demo.js` 拦截 `/owner/v1/*` 接口返回结构完整的脱敏示例数据，不连接生产账本。

---

## 二、研究动机与双层商业价值模型

针对独立精品茶饮门店普遍面临的**“账面营收难转净利、公域流量难转私域复购、静态报表难驱动现场执行且通用大模型直连账表易发算术幻觉”**三类现实瓶颈，T.OS 构建了兼顾单店精细化损益治理与多店低边际成本演进的双层应用架构：

1. **单店损益治理与免抽佣私域复购层**：对外依托微信小程序（同桌共享购物车、外带物理隔离、积分商品券与公域团购自助核销）及持久化 FIFO 串行队列**非侵入桥接既有实体 POS**（零换机、零停业接入），并在 POS 退菜后自动触发微信支付 V3 原路退款、累计差分积分冲回与替代券补发；对内通过三级成本回退经营利润桥、采购 OCR 单价涨幅 `>5%` 超阈值预警、双图卫生初审、300 m 地理围栏三制式算薪及受四层确定性代码护栏约束的智能经营分析模块（Veno），辅助门店将营业流水转化为经核验的真实净利。
2. **纯软件多租户云托管订阅（SaaS）演进层**：采取“纯软件订阅、零流水抽成、零供应链捆绑”模式，借助 19 表 `store_id` 强隔离多租户管理库、配置化单店参数注入、量价分离的按店 AI Token 动态计量与 `AES-256-GCM` 加密自助入驻门户，严格控制单店边际云资源与算力开销，支撑跨店低成本复制。

---

## 三、系统实机运行与门店现场票据实证（脱敏样张）

以下 6 组样张采集自广州华穗路试点门店真实运行环境（涉及顾客隐私号段、外部平台订单号与生产运维域名处均已完成物理遮盖与视口裁切脱敏）：

| 微信小程序双语菜单与多主题会员卡面 | 堂食/外带双通道首页与吧台实体热敏票据 |
| :---: | :---: |
| ![图 5-6](./docs/figures/fig5-6.jpg)<br/><sub>图 5-6 中英双语商品目录与多主题会员卡面实机界面</sub> | ![图 5-7](./docs/figures/fig5-7.jpg)<br/><sub>图 5-7 堂食/外带分流首页及吧台实体热敏票据实拍（已脱敏）</sub> |

| 私域积分商城锁定态与微信原路退款回执 | 门店经营管理端日视图与多渠道运营转化看板 |
| :---: | :---: |
| ![图 5-8](./docs/figures/fig5-8.jpg)<br/><sub>图 5-8 积分锁定状态与四字取餐码及微信原路退款回执</sub> | ![图 5-9](./docs/figures/fig5-9.jpg)<br/><sub>图 5-9 每日经营数据总览与“未接入不补零”多渠道运营看板</sub> |

| 多租户门店现场执行面板 | 智能经营分析模块（Veno）协同研判工作台 |
| :---: | :---: |
| ![图 5-10](./docs/figures/fig5-10.jpg)<br/><sub>图 5-10 排班考勤、卫生双图巡检与备料报损单价缺失核验</sub> | ![图 5-11](./docs/figures/fig5-11.jpg)<br/><sub>图 5-11 Veno 五源只读数据取证标签与多会话协同工作台</sub> |

---

## 四、五层前后端分离架构与全栈技术选型

系统为生产环境完整落地的**前后端分离、读写物理隔离、混合微服务**全栈工程：

```mermaid
flowchart TB
    subgraph L5["第五层：C端私域交互与B端经营管理双交互层"]
        direction LR
        C_APP["微信小程序顾客端（15主包页 + 7分包 < 2MB / WXS 视图层GPU动效）"]
        B_OWNER["门店经营管理端（桌面 Vue 3.4 管理台 + 34页原生轻量移动 PWA）"]
        B_OPS["多租户门店现场执行模块（采购价格预警 / 双图卫生 / 300m 围栏算薪）"]
    end

    subgraph L4["第四层：智能经营分析与确定性可信护栏层"]
        direction LR
        VENO["智能经营分析模块 Veno（50 只读数据集 / 33 指标 / 13 按需技能）"]
        GUARD["四层确定性代码护栏（无 eval() 递归算术核验 / 伪造执行拦截）"]
    end

    subgraph L3["第三层：混合微服务与多租户治理网关"]
        direction LR
        FASTAPI["Python FastAPI + SQLAlchemy 2.0（共享车并发锁 / 报价冻结 / 微信支付 V3）"]
        NODEBFF["Node.js ESM 聚合网关（SWR 缓存 / 8并发闸门 / 多租户 RBAC / 算力计量）"]
    end

    subgraph L2["第二层：四库物理与职责解耦数据存储层"]
        direction LR
        MYSQL[("腾讯云广州 MySQL 8.0 交易主库（89表 / 21最小权限账号 / 0.84ms内网延迟）")]
        TENANT[("SQLite WAL 多租户门店库（19表 / store_id 强隔离）")]
        READDB[("SQLite 非侵入经营投影库（6表 / SHA-256 幂等 + 120s 租约锁）")]
        METER[("SQLite WAL AI 算力计量库（usage_events + model_prices 量价分离）")]
    end

    subgraph L1["第一层：非侵入异构集成与门店物理现场"]
        direction LR
        POS["持久化 FIFO 队列 + 独占设备锁 → 既有实体 POS 零换机接入"]
        WX["微信登录与微信支付 V3（RSA 证书验签 + AES-256-GCM 回调 + 原路退款）"]
    end

    C_APP --> FASTAPI --> MYSQL
    B_OWNER --> NODEBFF
    B_OPS --> NODEBFF
    VENO --> GUARD --> NODEBFF
    NODEBFF --> TENANT
    NODEBFF --> READDB
    NODEBFF --> METER
    FASTAPI --> WX
    MYSQL --> POS
```

### 全栈技术栈对照

| 层级 | 核心技术选型 | 本项目工程落地要点 |
| :--- | :--- | :--- |
| **C 端前端** | 微信小程序原生 + WXS + 多分包 | 15 主包页 + 7 分包严控 `< 2 MB`（主包 `1.70 MB`）；`product-sheet.wxs` 视图层纯 GPU 1:1 吸顶收缩；订单页 `setData` 由 420 行压至 40 行 |
| **B 端双形态前端** | 桌面端 Vue 3.4 + TS + Element Plus + ECharts 6；移动端原生 HTML5 + ESM + Service Worker PWA | 桌面端承载复杂表单与多维图表配置；本仓公开的 `owner-panel-pwa/` 移动端 34 页采用零框架原生轻量 PWA，配合 SWR 缓存与“未读不补零”数据诚实契约实现毫秒级首屏 |
| **交易与履约后端** | Python 3.13 + FastAPI 0.143 + SQLAlchemy 2.0 | 固定加锁序防死锁 + 乐观版本号共享车；持久化 FIFO 队列非侵入桥接既有 POS；POS 退菜自动原路退款与累计差分冲分 |
| **经营与多租户服务** | Node.js（v22/v24 原生 `node:sqlite`） | 三级成本回退经营利润桥；19 表多租户强隔离与 `token_version` 秒级吊销；按店动态版本 AI Token 计量；无 `eval()` 算术护栏 |
| **分层数据存储** | 腾讯云广州 MySQL 8.0 + 3×SQLite WAL + COS | 交易主库 89 表（同城迁库延迟 `38.67 ms → 0.84 ms` 提速约 46 倍）；6 表 SHA-256 投影库；19 表门店库；2 表计量库 |

---

## 五、三步上手操作与演示指南

### 方式 1：浏览器直接体验门店经营管理端移动端 PWA（无需安装环境）

- **在线方式**：直接访问 [GitHub Pages 在线演示](https://blueocean1021.github.io/tevo-tos-fyp/)，点击进入每日经营数据看板、月度财务利润桥、店铺现场执行与 Veno 智能分析工作台。
- **本地运行**：
  ```bash
  git clone https://github.com/blueocean1021/tevo-tos-fyp.git
  cd tevo-tos-fyp
  npm run preview   # 等价于 python3 -m http.server 8080
  ```
  浏览器打开 `http://127.0.0.1:8080/`（推荐切换 Chrome DevTools `390×844` 移动视口）。

### 方式 2：微信开发者工具运行微信小程序前端（游客模式开箱即用）

1. 下载并安装官方 [微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)。
2. 选择 **导入项目**，项目目录选择本仓库下的 `miniprogram-client/`。
3. **免权限直开**：`miniprogram-client/project.config.json` 已预置 `"appid": "touristappid"`（游客模式），且 `config.js` 已切换为全离线沙箱演示模式（`USE_MOCK: true`, `MOCK_PAYMENT: true`, `BASE_URL: ""`），**不会请求线上接口、不会触发真实微信支付**。
4. 导入后可直接交互体验：
   - 品牌酒红（`#600000`）与奶油米白（`#F6F1E9`）视觉体系及中英双语实时切换；
   - 左侧分类菜单浏览、点击多规格饮品体验 `utils/product-sheet.wxs` 视图层纯 GPU 滚动收缩吸顶与弹性过渡；
   - 加购、规格选择、模拟结算下单、订单状态与多主题会员卡面展示。

### 方式 3：本地一键验证后端核心算法与数据库模块（Node.js ≥ 22）

本仓库在 `backend-core/` 中开放了 3 个零外部依赖的核心后端核算与护栏模块（对应论文第 4–6 章核心设计），以及完整四库 DDL：

```bash
node --version   # 需 Node.js v22+（内置 node:sqlite 与 node:test）
npm test
```

测试将实跑验证以下 3 项核心后端与数据库能力：
1. **三级确定性成本回退经营利润桥**（`backend-core/finance-model.mjs`）：整数分校验 `stock` → `sales_sop` → `revenue_rate` 优先级切换与经营利润核算；
2. **多租户 SaaS 按店动态版本 AI Token 计量**（`backend-core/metering-store.mjs`）：基于 SQLite WAL 验证 `request_id` 幂等去重、价格版本时间窗自动闭合与按 `store_id` 精确成本聚合；
3. **Veno 无 `eval()` 递归下降确定性算术护栏**（`backend-core/veno-arithmetic-guard.mjs`）：验证脚本注入免疫、行内错账等式拦截与 Markdown 成本明细表合计偏差拦截（`MODEL_ARITHMETIC_MISMATCH`）。

---

## 六、仓库目录结构与配套工程文档

```text
tevo-tos-fyp/
├── index.html                           # GitHub Pages 毕业设计展示引导页
├── owner-panel-pwa/                     # 门店经营管理端移动端轻量静态 PWA（34 个业务穿透页）
│   ├── 01-经营数据-手机.html              # 每日/月度多维经营分析看板
│   ├── 01g-财务总览-手机.html             # 月度经营利润桥与成本拆解
│   ├── 02-店铺管理-手机.html              # 门店现场执行与风险核验
│   ├── 02-Veno工作台-手机.html            # 智能经营分析模块（Veno）工作台 UI
│   ├── API-数据协议.md                    # 经营管理端前后端 RESTful 数据契约
│   └── assets/sandbox-demo.js           # 静态托管沙箱数据拦截适配器
├── miniprogram-client/                  # 微信小程序顾客端前端源码（15 主包页 + 7 独立分包）
│   ├── app.json / config.js             # 分包治理配置与离线演示开关
│   ├── utils/product-sheet.wxs          # 视图层纯 GPU 60/120 Hz 商品详情交互脚本
│   ├── pages/ & features/ & components/ # 扫码、菜单、共享车、结算、订单与会员组件
│   ├── packages/                        # 7 个 <2MB 独立功能与资源分包
│   └── mock/                            # 离线沙箱菜单与订单数据
├── backend-core/                        # 后端与数据库核心深度展示模块（可运行单测）
│   ├── schema/core-schema-ddl.sql       # MySQL 8.0 + 三套 SQLite WAL 核心表结构 DDL
│   ├── finance-model.mjs                # 三级成本回退经营利润桥核算模块
│   ├── metering-store.mjs               # SaaS 按店动态版本 AI 算力计量模块
│   ├── veno-arithmetic-guard.mjs        # 无 eval() 递归下降算术核验护栏
│   └── test/backend-core.test.mjs       # 自动化回归测试套件（npm test）
└── docs/                                # 同步维护的四份软件工程标准文档、演进日志与实机样张
    ├── figures/                         # 第 5 章 6 幅已脱敏实机运行与门店票据样张（fig5-6..11）
    ├── 01-需求规格说明书.md
    ├── 02-系统设计说明书.md
    ├── 03-系统测试报告.md
    ├── 04-用户操作手册.md
    └── 05-开发演进日志.md
```

---

## 七、开源安全与脱敏声明

为严格保障试点实体门店的资金与商业隐私安全，本公开展示仓执行了全量自动化安全审计：
- **不包含**任何生产服务器公网/内网 IP、数据库凭据、微信支付 V3 商户证书私钥、公有云对象存储密钥、生产 AppID/AppSecret、实体 POS 会话桥接凭证及真实顾客手机号或未脱敏订单号；
- 涉及微信收单验签、实体 POS 串行连接器与生产监控运维的闭源服务模块保留于门店私有生产仓库运行，本仓库通过完整 DDL、API 协议、核心算法模块、双端前端源码、脱敏实机样张与四份工程文档完整呈现系统的全栈工程实现。
