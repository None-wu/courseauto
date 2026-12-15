// ==UserScript==
// @name         刷课助手(学习通/智慧树/雨课堂)
// @namespace    cx-auto-study
// @version      1.7.0
// @description  多平台刷课助手:学习通/智慧树(知到)/雨课堂。视频静音连播、自动切任务点、弹题与章节测验自动答题(字体加密解密 + AI)、文档/图片任务、拟人化防检测
// @author       courseauto contributors
// @license      Personal Use Only (No Commercial Use) — see LICENSE
// @homepageURL  https://github.com/None-wu/courseauto
// @supportURL   https://github.com/None-wu/courseauto/issues
// @updateURL    https://cdn.jsdelivr.net/gh/None-wu/courseauto@main/userscripts/courseauto.user.js
// @downloadURL  https://cdn.jsdelivr.net/gh/None-wu/courseauto@main/userscripts/courseauto.user.js
// @match        *://*.chaoxing.com/*
// @match        *://*.zhihuishu.com/*
// @match        *://*.yuketang.cn/*
// @run-at       document-end
// @grant        GM_getValue
// @grant        GM_info
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @connect      api.tikuhai.com
// @connect      cx.icodef.com
// @connect      tk.enncy.cn
// @connect      api.muketool.com
// @connect      cdn.jsdelivr.net
// 题目图片散落在各站资源域(p.ananas.chaoxing.com / 智树图床 / 雨课堂 CDN 等),
// 域名多且会变,图片题要"看图作答"就必须能用油猴跨域把图抓成 dataURL。
// 图片题干里的图片会随题一起发给 AI(看图作答),此链路始终开启。
// @connect      *
// @noframes
// ==/UserScript==
//
// ⚠️ 免责声明
// 本脚本仅供个人学习辅助与技术研究使用。使用本脚本可能违反学习通(超星)平台服务条款,
// 平台已声明使用人工智能等技术监控"刷课"行为并可能通报所在高校。请自行评估风险,
// 合理设置(原速、每日上限、拟人化),使用产生的一切后果由使用者自行承担。

(function () {
  'use strict';
// ⚙️ 本文件由 tools/build.mjs 从 src/ 自动生成,请勿直接编辑;改源码后执行 npm run build
  /* ==================== 平台注册表 ====================
     每个平台适配器在文件末尾调用 registerAdapter({...}) 注册自己。
     适配器接口(最小集):
       id / name            标识与展示名
       match()              boolean,当前 URL 是否属于本平台
       pageKind()           'chapter' | 'quiz' | 'homework' | 'other'
       selfCheck()          {ok, detail},选择器自检,失配时提示"疑似改版"而不是静默无反应
       start()              启动本平台的主循环(内部调用内核的 log/getAnswers/initPanel 等)
       snapshotHints        可选,上报/诊断用的选择器提示
  ==================== */
  const ADAPTERS = [];
  let ACTIVE_ADAPTER = null;

  function registerAdapter(a) {
    ADAPTERS.push(a);
  }

  function activePlatformName() {
    return ACTIVE_ADAPTER ? ACTIVE_ADAPTER.name : '未知';
  }
  /* ==================== 配置 ==================== */
  const DEFAULT_CONFIG = {
    speed: 2,              // 视频倍速(默认 2x 最快;1 = 原速最安全,2x 检测风险最高,自行权衡)
    autoVideo: true,       // 自动处理视频任务
    autoAudio: true,       // 自动处理音频任务
    autoWork: true,        // 自动做章节测验
    quizSaveOnly: false,   // 章节测验作答完成后:仅保存(只点「暂存」不提交)/自动提交(默认)。作业模块固定仅保存,不受此项影响
    autoJump: true,        // 本章完成后自动切下一章
    answerIntervalMin: 0,  // 每题最小间隔(秒,0=最快)
    answerIntervalMax: 0,  // 每题最大间隔(秒,0=最快)
    submitDelayMin: 0,     // 提交前最小延迟(秒,0=最快)
    submitDelayMax: 0,     // 提交前最大延迟(秒,0=最快)
    stopAtTime: '',        // 定时关闭(HH:MM),到点自动停止挂机;留空 = 不关闭
    autoStart: true,       // 进入页面立即开始答题刷课;关掉 = 进页面先停在暂停态,手动点 ▶ 才开始
    minAccuracy: 1,        // 提交后要求的准确率(默认 100%),低于则重问错题
    accRedoMax: 2,          // 同一节点最多自动重做几次(防死循环)
    useTiku: false,         // 免费题库站(已停止免费,默认关闭,纯 AI 答题)
    webAiEnabled: false,    // 网页 AI 答题(免 Key,需配合「网页AI桥」脚本)
    webAiBatch: true,       // 整卷模式:整页题目一次性发给网页 AI,批量解析后逐题填写(更快、不易限流;缺漏的题自动回退逐题询问)
    webAiBatchRetry: true,  // 整卷缺题时再整批补问一次(关掉则直接逐题回退)
    webAiUrl: 'https://chat.deepseek.com/',  // 网页 AI 地址
    webAiRelay: 'http://127.0.0.1:8790',     // 本地中转服务(桥脚本经此收题,AI 页手动打开即可)
    webAiTimeout: 60,       // 等网页 AI 回复的超时(秒)
    // 页面结构采集器(诊断用):默认关闭,GitHub 开源版不会采集/上报任何页面数据。
    // 本地开发要采集时二选一:①把这里改成 true 重新 build;②不改代码,在油猴管理器的
    // 本脚本「脚本数据/存储」里新增键 cxProbeDebug = true,刷新页面即生效(优先级更高)。
    probeEnabled: false,
  };

  // 采集器是否启用:独立 GM 调试键优先(方便不改代码开启),其次配置项,默认 false。
  function probeOn() {
    try {
      const dbg = (typeof GM_getValue !== 'undefined') ? GM_getValue('cxProbeDebug', null) : null;
      if (dbg !== null) return !!dbg;
    } catch (e) { /* ignore */ }
    return !!CONFIG.probeEnabled;
  }

  let HAD_SAVED_CONFIG = false;   // 首次安装 = false:老版本迁移只对老存档生效,不覆盖新装默认值
  function loadConfig() {
    try {
      const saved = (typeof GM_getValue !== 'undefined')
        ? GM_getValue('cxConfig', null)
        : JSON.parse(localStorage.getItem('cxConfig') || 'null');
      if (saved && typeof saved === 'object') { HAD_SAVED_CONFIG = true; return Object.assign({}, DEFAULT_CONFIG, saved); }
    } catch (e) { /* ignore */ }
    return Object.assign({}, DEFAULT_CONFIG);
  }
  function saveConfig(cfg) {
    try {
      if (typeof GM_setValue !== 'undefined') GM_setValue('cxConfig', cfg);
      else localStorage.setItem('cxConfig', JSON.stringify(cfg));
    } catch (e) { /* ignore */ }
  }
  let CONFIG = loadConfig();
  // 一次性迁移(v1.0.6):旧存储的 1x 倍速 强制升级为新默认 2x
  try {
    const MIG = 'cxMigV105';
    const done = (typeof GM_getValue !== 'undefined') ? GM_getValue(MIG, false) : localStorage.getItem(MIG);
    if (!done) {
      if (HAD_SAVED_CONFIG) CONFIG.speed = 2;   // 全新安装本就是默认 2x,不属于需要升级的老存档
      saveConfig(CONFIG);
      if (typeof GM_setValue !== 'undefined') GM_setValue(MIG, true);
      else localStorage.setItem(MIG, '1');
    }
  } catch (e) { /* ignore */ }
  // 一次性迁移(v1.5.0):清掉已废弃的配置键(每日时长上限/弹题延迟),
  // 并把 minAccuracy 从"提交前正确率门槛"重置为"提交后准确率阈值"
  try {
    const MIG = 'cxMigV150';
    const done = (typeof GM_getValue !== 'undefined') ? GM_getValue(MIG, false) : localStorage.getItem(MIG);
    if (!done) {
      delete CONFIG.dailyLimitMinutes;
      delete CONFIG.quizDelayMin;
      delete CONFIG.quizDelayMax;
      // 老存档里的 minAccuracy 是「提交前正确率门槛」,语义已变才重置为 90%;
      // 全新安装没有这个历史包袱,保持默认 100%
      if (HAD_SAVED_CONFIG) CONFIG.minAccuracy = 0.9;
      saveConfig(CONFIG);
      if (typeof GM_setValue !== 'undefined') GM_setValue(MIG, true);
      else localStorage.setItem(MIG, '1');
    }
  } catch (e) { /* ignore */ }
  if (CONFIG.speed > 2) { CONFIG.speed = 2; }  // 倍速上限 2x

  /* 一次性迁移(v1.6.1):v1.6.0 面板精简掉的控件,其配置键现在也一并从代码里移除。
     行为已固定:看原图、卡住跳章、填充率 100% 才提交、有错题就修、不故意答错、不上报状态。
     这里清掉老版本存档里的残留键,免得旧值继续被存盘 */
  try {
    const MIG = 'cxMigV161';
    const done = (typeof GM_getValue !== 'undefined') ? GM_getValue(MIG, false) : localStorage.getItem(MIG);
    if (!done) {
      ['aiVision', 'skipStuckChapter', 'autoSubmit', 'accCheckEnabled', 'accFixAllWrong',
       'deliberateErrorRate', 'reportUrl'].forEach((k) => { delete CONFIG[k]; });
      // 注意:准确率阈值是面板保留的可调项,迁移不能覆盖用户设定,只清残留键
      saveConfig(CONFIG);
      if (typeof GM_setValue !== 'undefined') GM_setValue(MIG, true);
      else localStorage.setItem(MIG, '1');
    }
  } catch (e) { /* ignore */ }

  function showExportBox(data) {
    const ta = document.createElement('textarea');
    ta.value = data;
    ta.style.cssText = 'position:fixed;left:16px;bottom:16px;width:460px;height:220px;z-index:2147483647;background:rgba(255,255,255,0.95);color:#3b3b43;border:1px solid rgba(255,255,255,0.6);border-radius:8px;padding:8px;font:12px monospace;box-shadow:0 8px 32px rgba(160,60,120,0.22)';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    ta.addEventListener('blur', () => { try { ta.remove(); } catch (e) {} });
    log('📋 数据已生成在左下角文本框,全选(Ctrl+A)复制即可', 'ok');
  }

  /* ==================== 错题本 ==================== */
  // 提交后准确率不达标时,把判错的题单独重问 AI,结果按题干存本地;
  // 下次重做同一任务点优先命中,避免同一道题再做错一次。
  let FIX_BANK = [];
  try {
    const raw = (typeof GM_getValue !== 'undefined') ? GM_getValue('cxFixBank', []) : JSON.parse(localStorage.getItem('cxFixBank') || '[]');
    if (Array.isArray(raw)) FIX_BANK = raw;
  } catch (e) { FIX_BANK = []; }
  function fixKey(s) {
    return String(s || '').replace(/[\s\u3000]/g, '').replace(/[，。、；：？！,.;:?!"'“”‘’（）()《》<>【】\[\]]/g, '').slice(0, 80);
  }
  function recordFix(q, answer) {
    try {
      const key = fixKey(q.question);
      if (!key || !answer || !answer.length) return;
      const idx = FIX_BANK.findIndex((it) => it.k === key);
      const entry = { k: key, q: String(q.question).slice(0, 200), t: String(q.type), a: answer.join('|'), n: Date.now() };
      if (idx >= 0) FIX_BANK[idx] = entry; else FIX_BANK.push(entry);
      if (FIX_BANK.length > 2000) FIX_BANK = FIX_BANK.slice(-2000);
      if (typeof GM_setValue !== 'undefined') GM_setValue('cxFixBank', FIX_BANK);
      else localStorage.setItem('cxFixBank', JSON.stringify(FIX_BANK));
    } catch (e) { /* ignore */ }
  }
  function lookupFix(question) {
    try {
      const key = fixKey(question);
      if (!key) return null;
      const hit = FIX_BANK.find((it) => it.k === key);
      return hit ? String(hit.a || '').split('|').filter(Boolean) : null;
    } catch (e) { return null; }
  }

  /* 未成功提交的任务点记录:已随 v1.6.1 面板精简移除,老存档里的数据也一并清掉 */
  try {
    if (typeof GM_deleteValue === 'function') GM_deleteValue('cxSubmitFails');
    else if (typeof GM_setValue === 'function') GM_setValue('cxSubmitFails', []);
    else localStorage.removeItem('cxSubmitFails');
  } catch (e) { /* ignore */ }
  /* ==================== 定时关闭 ==================== */
  // 替代原来的「每日学习时长上限」:不统计时长,只按用户设定的时刻到点停止挂机。
  // 用轮询而不是一次性 setTimeout —— 标签页在后台会被浏览器节流,长定时器醒来可能晚很久;
  // 轮询时按"上次检查到本次检查之间是否跨过了今天的该时刻"判定,即使被节流也能在下次醒来时补触发。
  let stopClockTick = null;
  let stopClockLastTick = Date.now();
  let stopClockFiredDate = '';

  function parseHHMM(s) {
    const m = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(String(s || '').trim());
    if (!m) return null;
    const h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
    if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59)) return null;
    return { h: h, mi: mi };
  }

  function stopClockText() {
    const hm = parseHHMM(CONFIG.stopAtTime);
    if (!hm) return '未启用';
    return `${String(hm.h).padStart(2, '0')}:${String(hm.mi).padStart(2, '0')}`;
  }

  function doScheduledStop() {
    const now = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    log(`⏰ 已到定时关闭时间(${stopClockText()},${now}),自动停止挂机`, 'warn');
    try { PAUSED = true; } catch (e) { /* ignore */ }
    try { if (typeof setStatus === 'function') setStatus('已暂停'); } catch (e) { /* ignore */ }
    try { if (typeof pausePageMedia === 'function') pausePageMedia(); } catch (e) { /* ignore */ }
    try { if (typeof stopWatching === 'function') stopWatching(); } catch (e) { /* ignore */ }
  }

  function applyStopClock() {
    if (stopClockTick) { clearInterval(stopClockTick); stopClockTick = null; }
    stopClockLastTick = Date.now();
    const hm = parseHHMM(CONFIG.stopAtTime);
    if (!hm) return;
    log(`⏰ 已启用定时关闭:每天 ${stopClockText()} 自动停止挂机(要改时间请点 ⚙)`, 'ok');
    stopClockTick = setInterval(() => {
      const cur = parseHHMM(CONFIG.stopAtTime);
      if (!cur) return;
      const now = Date.now();
      const from = stopClockLastTick;
      stopClockLastTick = now;
      // 检查 [上次检查, 本次检查] 区间内是否跨过了今天(或昨天,跨夜补判)的该时刻
      const hit = (function () {
        const d = new Date();
        const tToday = new Date(d.getFullYear(), d.getMonth(), d.getDate(), cur.h, cur.mi, 0, 0).getTime();
        const tYest = tToday - 86400000;
        if (from < tToday && tToday <= now) return tToday;
        if (from < tYest && tYest <= now) return tYest;
        return 0;
      })();
      if (!hit) return;
      const key = new Date(hit).toDateString();
      if (stopClockFiredDate === key) return;   // 同一天只停一次
      stopClockFiredDate = key;
      doScheduledStop();
    }, 20000);
  }
  /* ==================== 工具函数 ==================== */
  const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
  const randomSleep = (min, max) => sleep(Math.floor(Math.random() * (max - min + 1)) + min);

  // isAborted:可选回调。返回真表示本轮已被取消(用户点暂停 / 页面被切走),
  // 立刻 reject 而不是死等到超时 —— 否则暂停后仍要等几十秒才生效
  function waitElementLoaded(win, selector, timeoutMs = 60000, isAborted) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const timer = setInterval(() => {
        try {
          if (win.document.querySelector(selector)) { clearInterval(timer); resolve(); return; }
        } catch (e) { /* iframe 未就绪 */ }
        if (isAborted && isAborted()) { clearInterval(timer); reject(new Error('已取消(暂停或页面已切换)')); return; }
        if (Date.now() - start > timeoutMs) { clearInterval(timer); reject(new Error('等待元素超时: ' + selector)); }
      }, 200);
    });
  }

  function waitIframeLoaded(iframe, timeoutMs = 60000, isAborted) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const timer = setInterval(() => {
        try {
          if (iframe.contentDocument && iframe.contentDocument.readyState === 'complete') { clearInterval(timer); resolve(); return; }
        } catch (e) { /* ignore */ }
        if (isAborted && isAborted()) { clearInterval(timer); reject(new Error('已取消(暂停或页面已切换)')); return; }
        if (Date.now() - start > timeoutMs) { clearInterval(timer); reject(new Error('iframe 加载超时')); }
      }, 200);
    });
  }

  // HTML 转纯文本(保留 img/sub/sup/br)
  function clean(html) {
    if (html == null) return '';
    return String(html)
      .replace(/<((?!img|sub|sup|br)[^>]+)>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .trim();
  }
  // 去题型前缀【单选题】和分值后缀(2.0分)
  const cl = (str) => String(str).replace(/^【.*?】\s*/, '').replace(/\s*（\d+(\.\d+)?分）$/, '');

  // 跨域请求:油猴环境用 GM_xmlhttpRequest,普通环境降级 fetch
  function cxFetch(url, { method = 'GET', data = null, headers = {}, timeout = 10000 } = {}) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'undefined') {
        GM_xmlhttpRequest({
          method, url, data, headers, timeout,
          onload: (res) => resolve(res.responseText),
          onerror: (err) => reject(err),
          ontimeout: () => reject(new Error('timeout'))
        });
      } else {
        fetch(url, { method, headers, body: data }).then((r) => r.text()).then(resolve).catch(reject);
      }
    });
  }
  /* ==================== 题目图片(视觉题) ==================== */
  // 学习通/智慧树里不少题的题干、选项本身就是图片(公式、电路图、代码截图),
  // 页面里只有一个 <img src>。老逻辑只把题干当文字取,图片标签要么被 clean 掉、
  // 要么原样丢给 AI —— AI 看到的是一串地址,自然答不出。这里做三件事:
  //   ① 把 <img> 抽出来,用 [图片N] 占位留在题干里(文字链路不丢信息)
  //   ② 把图片本体转成 dataURL(带缓存、限张数、限体积)
  //   ③ 两条送图通道:API 通道走 OpenAI 兼容的 image_url 多模态;
  //      网页 AI 通道把图片当附件粘贴/上传到输入框(由「网页AI桥」执行)

  const IMG_MAX_COUNT = 3;              // 单题最多送几张(再多容易超时/AI 看花眼)
  const IMG_MAX_SIDE = 1400;            // 长边超过这个就先缩(视觉模型内部也会缩,提前缩省带宽)
  const IMG_MAX_CHARS = 700 * 1024;     // 单张 dataURL 字符上限(约 512KB 二进制)
  const IMG_HARD_CHARS = 1100 * 1024;   // 缩过还是超大就放弃,不让整个请求卡住
  const IMG_CACHE = new Map();          // src -> dataURL('' 表示抓取失败,不再重复试)
  let imgWarned = false;

  // 从一段 HTML 里抽图片地址(含懒加载 data-src / 背景图写法)
  function imgSrcsOfHtml(html) {
    const out = [];
    const s = String(html || '');
    if (!s) return out;
    let m;
    const re = /<img[^>]+(?:src|data-src|data-original)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
    while ((m = re.exec(s)) !== null) {
      const url = String(m[1] || m[2] || m[3] || '').trim();
      if (url && !/^about:blank$/i.test(url) && !/^data:image\/gif/i.test(url)) out.push(url);
    }
    const bg = /background(?:-image)?\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/gi;
    while ((m = bg.exec(s)) !== null) {
      const url = String(m[1] || '').trim();
      if (url && !/^about:blank$/i.test(url)) out.push(url);
    }
    return out;
  }

  // 容器内所有题面图片(题干区+选项区)。滤掉 1x1 跟踪图与小图标(勾/叉/播放键这类)
  function pickImagesIn(el) {
    const out = [];
    if (!el || !el.querySelectorAll) return out;
    try {
      el.querySelectorAll('img').forEach((im) => {
        const src = String(im.getAttribute('src') || im.getAttribute('data-src') ||
          im.getAttribute('data-original') || '').trim();
        if (!src || /^about:blank$/i.test(src) || /^data:image\/gif/i.test(src)) return;
        const w = im.naturalWidth || im.width || 0;
        const h = im.naturalHeight || im.height || 0;
        if (w && h && w <= 24 && h <= 24) return;
        if (!out.includes(src)) out.push(src);
      });
    } catch (e) { /* ignore */ }
    return out;
  }

  // 一行 HTML 里的 <img> 换成 [图片N],sink 按出现顺序收集 src(占位号 = sink 下标 + 1)
  function replaceImgTags(html, sink) {
    return String(html || '').replace(/<img\b[^>]*>/gi, (tag) => {
      const src = imgSrcsOfHtml(tag)[0] || '';
      if (!src) return '';
      if (!sink.includes(src)) sink.push(src);
      return `[图片${sink.indexOf(src) + 1}]`;
    });
  }

  // 题干/选项:抽图片 + 留占位。返回去重后的图片地址列表(q.imgSrc)
  function markQuestionImages(q) {
    if (!q) return 0;
    if (q.__imgMarked) return (q.imgSrc || []).length;
    const sink = [];
    q.question = clean(replaceImgTags(q.question, sink));
    if (Array.isArray(q.options)) q.options = q.options.map((o) => clean(replaceImgTags(o, sink)));
    // 适配器已经把容器内图片地址一并带过来(titleImg),合并去重后统一按顺序编号
    (q.titleImg || []).forEach((s) => { if (s && !sink.includes(s)) sink.push(s); });
    q.imgSrc = sink;
    q.__imgMarked = true;
    return sink.length;
  }

  // 题干是否含图片(整卷模式要把这些题剔出来单独带图问)
  function questionHasImage(q) {
    if (!q) return false;
    if (q.images && q.images.length) return true;
    if (q.imgSrc && q.imgSrc.length) return true;
    if (/<img\b/i.test(String(q.question || ''))) return true;
    if (Array.isArray(q.options) && q.options.some((o) => /<img\b/i.test(String(o || '')))) return true;
    if (q.titleImg && q.titleImg.length) return true;
    return false;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve) => {
      try {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = () => resolve('');
        fr.readAsDataURL(blob);
      } catch (e) { resolve(''); }
    });
  }

  // 油猴跨域取二进制:GM_xmlhttpRequest 不受同源限制(@connect 需放行图片域名)
  function gmLoadBlob(url) {
    if (typeof GM_xmlhttpRequest === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      let settled = false;
      const fin = (v) => { if (!settled) { settled = true; resolve(v); } };
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          responseType: 'blob',
          timeout: 15000,
          onload: (r) => fin(r && r.response instanceof Blob ? r.response : null),
          onerror: () => fin(null),
          ontimeout: () => fin(null)
        });
      } catch (e) { fin(null); }
    });
  }

  // 缩小重编码:长边超过 maxSide 才处理;透明 PNG 转 JPEG 前先铺白底(否则透明区变黑)
  function shrinkDataUrl(dataUrl, maxSide) {
    return new Promise((resolve) => {
      try {
        const img = new Image();
        img.onload = () => {
          try {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            if (!w || !h) { resolve(dataUrl); return; }
            const scale = Math.min(1, maxSide / Math.max(w, h));
            if (scale >= 1 && dataUrl.length <= IMG_MAX_CHARS) { resolve(dataUrl); return; }
            const cv = document.createElement('canvas');
            cv.width = Math.max(1, Math.round(w * scale));
            cv.height = Math.max(1, Math.round(h * scale));
            const ctx = cv.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, cv.width, cv.height);
            ctx.drawImage(img, 0, 0, cv.width, cv.height);
            resolve(cv.toDataURL('image/jpeg', 0.85));
          } catch (e) { resolve(dataUrl); }
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      } catch (e) { resolve(dataUrl); }
    });
  }

  async function imgToDataUrl(src) {
    const s = String(src || '');
    if (!s) return '';
    if (IMG_CACHE.has(s)) return IMG_CACHE.get(s);
    let dataUrl = /^data:image\//i.test(s) ? s : '';
    if (!dataUrl) {
      const blob = await gmLoadBlob(s);
      if (blob) dataUrl = await blobToDataUrl(blob);
    }
    if (!dataUrl) {
      // 没有 GM 权限或 GM 被挡(普通 fetch + 同源 cookie)
      try {
        const r = await fetch(s, { credentials: 'include' });
        if (r && r.ok) dataUrl = await blobToDataUrl(await r.blob());
      } catch (e) { /* 跨域/防盗链,继续 canvas 兜底 */ }
    }
    if (!dataUrl) {
      // 页面里已经画出来的图:用 canvas 取像素(需要图片本身允许跨域,否则 taint 失败)
      dataUrl = await new Promise((resolve) => {
        try {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            try {
              const cv = document.createElement('canvas');
              cv.width = img.naturalWidth || img.width;
              cv.height = img.naturalHeight || img.height;
              cv.getContext('2d').drawImage(img, 0, 0);
              resolve(cv.toDataURL('image/png'));
            } catch (e) { resolve(''); }
          };
          img.onerror = () => resolve('');
          img.src = s;
        } catch (e) { resolve(''); }
      });
    }
    if (dataUrl && dataUrl.length > IMG_MAX_CHARS) dataUrl = await shrinkDataUrl(dataUrl, IMG_MAX_SIDE);
    if (dataUrl && dataUrl.length > IMG_HARD_CHARS) dataUrl = '';   // 太大宁可只发文字
    IMG_CACHE.set(s, dataUrl);
    return dataUrl;
  }

  // 收集题目图片并转 dataURL。结果写进 q.images(已处理过就直接返回,不重复下载)
  async function ensureQuestionImages(q) {
    if (!q) return [];
    if (Array.isArray(q.images)) return q.images;
    q.images = [];
    const total = markQuestionImages(q);
    if (!total) return q.images;
    const list = (q.imgSrc || []).slice(0, IMG_MAX_COUNT);
    for (const src of list) {
      const d = await imgToDataUrl(src);
      if (d) q.images.push(d);
    }
    if (q.images.length) {
      log(`🖼 这道题含 ${total} 张图片,已随题发送给 AI(${q.images.length} 张)`, 'ok');
    } else if (!imgWarned) {
      imgWarned = true;
      log('🖼 题目图片抓取失败(需要登录态/防盗链/跨域):题干里保留 [图片N] 占位,AI 只能凭文字作答', 'warn');
    }
    return q.images;
  }
  /* ==================== 日志面板 ==================== */
  let logPanel = null;
  let logLines = [];
  // 统计只保留任务点进度与已答题数(运行时长统计已移除)
  const STATS = { answered: 0, jobsDone: 0, jobsTotal: 0 };

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function setStatus(text) {
    const el = document.getElementById('cxStatus');
    if (el) {
      el.innerHTML = '<i></i>' + escHtml(text);
      el.className = 'cx-pill ' + (text === '工作中' ? 'run' : text === '已暂停' ? 'pause' : text === '出错' ? 'err' : 'idle');
    }
    // 状态文字右侧按钮:工作中(未暂停)→ 停止;待机/已暂停 → 开始
    const btn = document.getElementById('cxRunBtn');
    if (btn) btn.textContent = (text === '工作中' && !PAUSED) ? '⏸' : '▶';
  }

  function renderLogs() {
    const logsEl = document.getElementById('cxLogs');
    if (!logsEl) return;
    logsEl.innerHTML = logLines.map((l) => {
      const t = l.t ? `<span class="t">${l.t}</span>` : '';
      return `<div class="${l.level}">${t}<span class="m">${escHtml(l.msg || l.line)}</span></div>`;
    }).join('');
    logsEl.scrollTop = logsEl.scrollHeight;
  }

  function log(msg, level = 'info') {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const line = `[${time}] ${msg}`;
    const color = level === 'ok' ? '#7ee787' : level === 'warn' ? '#f0b72f' : level === 'err' ? '#f85149' : '#58a6ff';
    console.log(`%c[刷课助手] ${line}`, `color:${color}`);
    if (logPanel) {
      logLines.push({ t: time, msg: String(msg), line, level });
      if (logLines.length > 60) logLines.shift();
      renderLogs();
    }
  }

  function scriptVersion() {
    try { if (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) return GM_info.script.version; } catch (e) { /* ignore */ }
    return 'unknown';
  }

  function initPanel() {
    if (logPanel) return;
    const _ver = scriptVersion();
    logPanel = document.createElement('div');
    logPanel.id = 'cx-panel';
    logPanel.innerHTML =
      '<div id="cxTitle" title="按住此处可拖动面板">' +
        '<span class="cx-brand">📚</span>' +
        '<span class="cx-name">刷课助手</span>' +
        '<span class="cx-ver" title="脚本版本(与油猴管理面板一致)">' + (_ver && _ver !== 'unknown' ? 'v' + escHtml(_ver) : 'v?') + '</span>' +
        '<span class="cx-plat">' + activePlatformName() + '</span>' +
        '<span id="cxStatus" class="cx-pill idle"><i></i>待机</span>' +
        '<span class="cx-spacer"></span>' +
        '<span id="cxRunBtn" class="cx-ic" title="开始/停止挂机">▶</span>' +
        '<span id="cxToggleBtn" class="cx-ic" title="展开/收起日志">▼</span>' +
        '<span id="cxCfgBtn" class="cx-ic" title="配置">⚙</span>' +
      '</div>' +
      '<div id="cxLogs"></div>';
    const style = document.createElement('style');
    style.textContent =
      // ===== 墨白主题(Black & White · 单色玻璃)=====
      '#cx-panel{position:fixed;right:16px;bottom:16px;width:384px;background:linear-gradient(168deg,rgba(24,24,26,0.97),rgba(10,10,12,0.97));color:#e8e8ea;border:1px solid rgba(255,255,255,0.14);border-radius:12px;font:12px/1.6 "Microsoft YaHei",sans-serif;z-index:2147483647;box-shadow:inset 0 1px 0 rgba(255,255,255,0.08),0 16px 44px rgba(0,0,0,0.55);backdrop-filter:blur(16px);filter:grayscale(1);overflow:hidden}' +
      '#cxTitle{padding:9px 8px 9px 12px;font-weight:600;cursor:move;display:flex;gap:6px;align-items:center;color:#fafafa;background:linear-gradient(rgba(42,42,46,0.96),rgba(26,26,30,0.96));border-bottom:1px solid rgba(255,255,255,0.1);box-shadow:inset 0 1px 0 rgba(255,255,255,0.07);user-select:none}' +
      '#cxTitle .cx-brand{font-size:14px;filter:grayscale(1) brightness(1.6)}' +
      '#cxTitle .cx-name{font-size:13px;letter-spacing:0.6px;color:#fafafa;white-space:nowrap}' +
      '#cxTitle .cx-ver{font-size:10px;color:#8a8a93;letter-spacing:0.2px;font-variant-numeric:tabular-nums;border:1px solid rgba(255,255,255,0.12);border-radius:5px;padding:1px 5px;background:rgba(255,255,255,0.05);flex:none}' +
      '#cxTitle .cx-plat{font-size:10.5px;line-height:1;padding:3px 7px;border-radius:999px;color:#d4d4d8;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.06);white-space:nowrap;flex:none}' +
      '#cxTitle .cx-spacer{flex:1}' +
      '.cx-pill{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:400;padding:1px 9px 1px 7px;border-radius:999px;background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.16);color:#a1a1aa;transition:all .25s;white-space:nowrap;flex:none}' +
      '.cx-pill i{width:6px;height:6px;border-radius:50%;background:#6b6b73;flex:none}' +
      '.cx-pill.run i{background:#fff;box-shadow:0 0 0 0 rgba(255,255,255,0.55);animation:cxAura 1.7s infinite}' +
      '.cx-pill.run{color:#fff;border-color:rgba(255,255,255,0.4)}' +
      '.cx-pill.pause i{background:transparent;border:1.5px solid #a1a1aa;box-sizing:border-box}.cx-pill.pause{color:#d4d4d8}' +
      '.cx-pill.err i{background:#fff;border-radius:1px;transform:rotate(45deg)}.cx-pill.err{color:#fff;border-color:rgba(255,255,255,0.55)}' +
      '@keyframes cxAura{0%{box-shadow:0 0 0 0 rgba(255,255,255,0.5)}70%{box-shadow:0 0 0 5px rgba(255,255,255,0)}100%{box-shadow:0 0 0 0 rgba(255,255,255,0)}}' +
      '.cx-ic{cursor:pointer;font-size:12px;color:#d4d4d8;min-width:23px;height:22px;display:inline-flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.16);border-radius:6px;padding:0 5px;line-height:1.4;transition:all .15s;user-select:none;flex:none}' +
      '.cx-ic:hover{background:#fafafa;color:#0a0a0a;border-color:#fafafa}' +
      '.cx-ic:active{transform:scale(0.96)}' +
      '#cxLogs{padding:2px 12px 10px;overflow-y:auto;max-height:236px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,0.25) transparent}' +
      '#cxLogs::-webkit-scrollbar{width:5px}' +
      '#cxLogs::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.22);border-radius:3px}' +
      '#cxLogs div{display:flex;gap:6px;align-items:baseline;color:#b4b4bb;margin:3px 0;padding:2px 7px 2px 6px;background:rgba(255,255,255,0.03);border-radius:4px;border-left:2px solid rgba(255,255,255,0.18);word-break:break-all;line-height:1.55}' +
      '#cxLogs div .t{flex:none;color:#5f5f66;font-size:10.5px;font-variant-numeric:tabular-nums}' +
      '#cxLogs div.ok{border-left-color:#fafafa;background:rgba(255,255,255,0.06)}#cxLogs div.ok .m{color:#f4f4f5}' +
      '#cxLogs div.warn{border-left-color:rgba(255,255,255,0.45);border-left-style:dashed}#cxLogs div.warn .m{color:#d4d4d8}' +
      '#cxLogs div.err{border-left-color:#fff;background:rgba(255,255,255,0.1)}#cxLogs div.err .m{color:#fff;font-weight:700}' +
      '#cxCfgPanel{position:fixed;right:16px;bottom:8px;width:420px;max-height:84vh;overflow-y:auto;background:linear-gradient(170deg,rgba(22,22,25,0.98),rgba(10,10,12,0.98));color:#e4e4e7;border:1px solid rgba(255,255,255,0.14);border-radius:12px;z-index:2147483647;font:13px/1.5 "Microsoft YaHei";box-shadow:inset 0 1px 0 rgba(255,255,255,0.08),0 16px 44px rgba(0,0,0,0.6);backdrop-filter:blur(16px);filter:grayscale(1);scrollbar-width:thin;scrollbar-color:rgba(255,255,255,0.25) transparent}' +
      '#cxCfgPanel .cfgHead{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;padding:11px 14px;font-size:14px;font-weight:700;color:#fafafa;background:linear-gradient(rgb(40,40,44),rgb(27,27,31));border-bottom:1px solid rgba(255,255,255,0.12);z-index:1}' +
      '#cxCfgPanel .cfgHead small{font-weight:400;font-size:11px;color:#8b8b93;margin-left:8px}' +
      '#cxCfgPanel .cfgBody{padding:2px 14px 12px}' +
      '#cxCfgPanel .sec{margin:14px 0 2px;font-size:12px;font-weight:700;color:#fafafa;letter-spacing:1px;display:flex;align-items:center;gap:6px}' +
      '#cxCfgPanel .sec::after{content:"";flex:1;border-bottom:1px dashed rgba(255,255,255,0.2)}' +
      '#cxCfgPanel .field{margin:9px 0;padding-bottom:9px;border-bottom:1px solid rgba(255,255,255,0.07)}' +
      '#cxCfgPanel .field:last-of-type{border-bottom:none}' +
      '#cxCfgPanel .label{font-weight:600;margin-bottom:4px;color:#e4e4e7}' +
      '#cxCfgPanel .row{display:flex;align-items:center;justify-content:space-between;gap:10px}' +
      '#cxCfgPanel .row .label{margin:0}' +
      '#cxCfgPanel .hint{font-size:11px;color:#86868f;margin-top:4px;line-height:1.55}' +
      '#cxCfgPanel input[type=text],#cxCfgPanel input[type=password],#cxCfgPanel input[type=number],#cxCfgPanel select{width:100%;box-sizing:border-box;background:rgba(255,255,255,0.05);color:#f4f4f5;border:1px solid rgba(255,255,255,0.14);border-radius:6px;padding:6px 9px;transition:border-color .15s,box-shadow .15s}' +
      '#cxCfgPanel input[type=text]:focus,#cxCfgPanel input[type=password]:focus,#cxCfgPanel input[type=number]:focus,#cxCfgPanel select:focus{outline:none;border-color:#fafafa;box-shadow:0 0 0 3px rgba(255,255,255,0.1)}' +
      '#cxCfgPanel input::placeholder{color:#5f5f66}' +
      '#cxCfgPanel input[type=checkbox]{appearance:none;-webkit-appearance:none;width:40px;height:21px;flex:none;border-radius:999px;background:rgba(255,255,255,0.16);position:relative;cursor:pointer;transition:background .2s;margin:0}' +
      '#cxCfgPanel input[type=checkbox]::after{content:"";position:absolute;left:2px;top:2px;width:17px;height:17px;border-radius:50%;background:#dadade;transition:left .2s,background .2s}' +
      '#cxCfgPanel input[type=checkbox]:checked{background:#fafafa}' +
      '#cxCfgPanel input[type=checkbox]:checked::after{left:21px;background:#0a0a0a}' +
      '#cxCfgPanel .btns{display:flex;justify-content:flex-end;gap:8px;margin-top:10px}' +
      '#cxCfgPanel button{background:#fafafa;border:1px solid #fafafa;color:#0a0a0a;border-radius:6px;padding:6px 14px;cursor:pointer;font-size:13px;font-weight:600;transition:all .15s}' +
      '#cxCfgPanel button:hover{background:#fff;box-shadow:0 0 0 3px rgba(255,255,255,0.12)}' +
      '#cxCfgPanel button:active{transform:scale(0.98)}' +
      '#cxCfgPanel button.ghost{background:transparent;color:#e4e4e7;border:1px solid rgba(255,255,255,0.22);font-weight:400}' +
      '#cxCfgPanel button.ghost:hover{background:rgba(255,255,255,0.09);box-shadow:none}' +
      '#cxCfgPanel button#cfgClose{background:transparent;color:#d4d4d8;border:none;box-shadow:none;font-size:20px;font-weight:400;line-height:1;padding:2px 6px;border-radius:6px}' +
      '#cxCfgPanel button#cfgClose:hover{background:rgba(255,255,255,0.14);transform:none}';
    document.head.appendChild(style);
    document.body.appendChild(logPanel);
    log('刷课助手 v' + scriptVersion() + ' 已加载(看这一行确认版本)');
    applyStopClock();   // 启用「定时关闭」(未设置则什么都不做)
    document.getElementById('cxCfgBtn').addEventListener('click', showConfigUI);
    document.getElementById('cxRunBtn').addEventListener('click', togglePause);
    // 展开/收起日志(小按钮,表头其余区域留给拖拽)
    document.getElementById('cxToggleBtn').addEventListener('click', () => {
      const logsEl = document.getElementById('cxLogs');
      const hidden = logsEl.style.display === 'none';
      logsEl.style.display = hidden ? '' : 'none';
      document.getElementById('cxToggleBtn').textContent = hidden ? '▼' : '▲';
    });
    // 表头拖拽移动面板(按住表头空白处拖动;按钮区域不触发拖拽)
    const titleEl = document.getElementById('cxTitle');
    titleEl.addEventListener('mousedown', (e) => {
      if (e.target.closest('#cxRunBtn, #cxToggleBtn, #cxCfgBtn')) return;
      e.preventDefault();
      const rect = logPanel.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      logPanel.style.left = rect.left + 'px';
      logPanel.style.top = rect.top + 'px';
      logPanel.style.right = 'auto';
      logPanel.style.bottom = 'auto';
      const onMove = (ev) => {
        logPanel.style.left = (rect.left + ev.clientX - startX) + 'px';
        logPanel.style.top = (rect.top + ev.clientY - startY) + 'px';
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
    // 首次启动引导(显示在日志区顶部,滚动可见)
    if (logLines.length === 0) {
      logLines.push({ line: '💡 打开课程章节页即自动开始挂机(无需任何操作)', level: 'info' });
      logLines.push({ line: '⚙ 设置(每项都有说明) | 「开始/停止」控制挂机 | ▼ 展开收起日志', level: 'info' });
      logLines.push({ line: '🤖 自动做题:请点 ⚙ → 勾选「网页 AI 答题」并保持 AI 网页已登录', level: 'warn' });
    }
    renderLogs();
  }

  // 立即暂停:把当前页面(含同源 iframe)里正在播的视频/音频真正停住。
  // 只置 PAUSED 标志不够 —— 挂机循环要等下一轮才看到,视频会继续播、进度继续走、
  // 平台照记时长,手感上就是"点了暂停没反应"
  function pausePageMedia(win, depth) {
    win = win || window;
    depth = depth || 0;
    let n = 0;
    try {
      Array.from(win.document.querySelectorAll('video, audio')).forEach((m) => {
        try { if (!m.paused) { m.pause(); n++; } } catch (e) { /* ignore */ }
      });
      if (depth < 3) {
        Array.from(win.document.querySelectorAll('iframe')).forEach((f) => {
          try { if (f.contentDocument) n += pausePageMedia(f.contentWindow, depth + 1); } catch (e) { /* 跨域跳过 */ }
        });
      }
    } catch (e) { /* ignore */ }
    return n;
  }

  let PAUSED = false;

  // 「进入页面自动开始」开关:默认开启;关掉时进页面只挂面板,不跑业务循环
  // 例外:用户在暂停态点 ▶ 且触发了整页跳转(如旧版章节页切 mooc2),跳转后要放行一次,
  // 否则重载后又被自动停在暂停,表现成"点了开始还是不动"
  const FORCE_RUN_KEY = 'cxForceRunOnce';
  function setForceRunOnce() {
    try {
      if (typeof GM_setValue !== 'undefined') GM_setValue(FORCE_RUN_KEY, true);
      else sessionStorage.setItem(FORCE_RUN_KEY, '1');
    } catch (e) { /* ignore */ }
  }
  function consumeForceRunOnce() {
    try {
      if (typeof GM_getValue !== 'undefined') {
        if (!GM_getValue(FORCE_RUN_KEY, false)) return false;
        GM_setValue(FORCE_RUN_KEY, false);
        return true;
      }
      if (sessionStorage.getItem(FORCE_RUN_KEY) !== '1') return false;
      sessionStorage.removeItem(FORCE_RUN_KEY);
      return true;
    } catch (e) { return false; }
  }

  function autoStartEnabled() {
    if (CONFIG.autoStart !== false) { consumeForceRunOnce(); return true; }
    return consumeForceRunOnce();
  }

  // 关掉自动开始时的启动态:停在暂停、状态显示「已暂停」,等用户点 ▶
  function holdAtPausedStart() {
    PAUSED = true;
    setStatus('已暂停');
    log('⏸ 已按设置停在暂停状态(设置里「进入页面自动开始」为关闭),点 ▶ 开始刷课', 'warn');
  }

  function togglePause() {
    PAUSED = !PAUSED;
    if (PAUSED) {
      setStatus('已暂停');
      const n = pausePageMedia();
      log('⏸ 已暂停挂机' + (n ? `,已暂停 ${n} 个播放器` : '') + '(点 ▶ 恢复)', 'warn');
    } else {
      setStatus('工作中');
      log('▶ 已恢复挂机', 'ok');
      // 暂停会把挂机循环打断退出,而当前节/章的 iframe URL 没变,不会被当成"新页面"重扫;
      // 这里主动让适配器重跑一轮(从当前进度继续,不重头来)
      try { if (typeof resumeWatching === 'function') resumeWatching(); } catch (e) { /* ignore */ }
    }
    // 恢复挂机且启用网页 AI 时:先用桥状态判断 AI 页是否还在,在就绝不再开新窗口
    if (!PAUSED && CONFIG.webAiEnabled && typeof openWebAI === 'function') {
      setTimeout(async () => {
        try {
          const site = new URL(CONFIG.webAiUrl).host;
          const raw = await cxFetch((CONFIG.webAiRelay || 'http://127.0.0.1:8790').replace(/\/$/, '') + '/api/webai/status', { timeout: 5000 });
          const o = JSON.parse(raw);
          const st = Array.isArray(o.sites) ? o.sites.find((s) => s.host === site) : null;
          const up = !!(o.ok && st);
          if (!up) {
            // 桥不在线才补开一个(带上开窗去重,短时间内不会反复弹窗)
            try { openWebAI(); } catch (e) { /* 弹窗被拦也不影响挂机 */ }
          }
          log(up
            ? `🔗 网页 AI 桥在线(${site}${st.ver && st.ver !== '?' ? ' v' + st.ver : ''}),可以自动答题`
            : `⚠ ${site} 的网页 AI 桥不在线:请切到网页 AI 标签页确认已打开且登录、桥脚本为最新版(别关标签页,可以最小化)`, up ? 'ok' : 'warn');
        } catch (e) { /* 中转服务不在线时静默 */ }
      }, 2000);
    }
  }

  function showConfigUI() {
    const existing = document.getElementById('cxCfgPanel');
    if (existing) { existing.remove(); return; }
    const panel = document.createElement('div');
    panel.id = 'cxCfgPanel';
    panel.innerHTML =
      '<div class="cfgHead">⚙ 设置<small>改完记得点右下「保存」</small><button id="cfgClose" type="button" title="关闭">×</button></div>' +
      '<div class="cfgBody">' +
      '<div class="sec">🎬 播放与节奏</div>' +
      '<div class="field"><div class="row"><div class="label">🚀 进入页面自动开始</div>' +
        '<input id="cfgAutoStart" type="checkbox" ' + (CONFIG.autoStart !== false ? 'checked' : '') + '></div>' +
        '<div class="hint">开(默认):一进课程/作业页就自动答题刷课。关:进页面先停在「已暂停」,看完页面确认是这一节再点 ▶ 开始;保存后下次进入页面生效</div></div>' +
      '<div class="field"><div class="row"><div class="label">🎬 视频倍速</div></div>' +
        '<input id="cfgSpeed" type="number" step="0.25" min="1" max="2" value="' + CONFIG.speed + '">' +
        '<div class="hint">默认 2x(最快);1 = 原速最安全。平台播放器自带倍速菜单会抢占,本脚本每 2 秒校正一次、被改回也会立即纠正,1x 一定按 1x 播</div></div>' +
      '<div class="field"><div class="row"><div class="label">⏰ 定时关闭</div></div>' +
        '<input id="cfgStopAt" type="text" placeholder="23:30" value="' + escHtml(CONFIG.stopAtTime || '') + '">' +
        '<div class="hint">填 HH:MM(如 23:30)= 每天到点自动停止挂机;留空 = 不关闭。比"每天刷够多少分钟"更可控:不影响白天效率,也不怕半夜跑飞</div></div>' +
      '<div class="sec">🤖 AI 答题 · 网页版(免 Key,优先)</div>' +
      '<div class="field"><div class="row"><div class="label">🌐 网页 AI 答题</div>' +
        '<input id="cfgWebAI" type="checkbox" ' + (CONFIG.webAiEnabled ? 'checked' : '') + '></div>' +
        '<div class="hint">勾选后由脚本打开 AI 网页、把题目发过去、自动填入并发送、再把回答抓回来。需要同时安装「网页AI桥」脚本(仓库同名文件),并已在该网站登录</div></div>' +
      '<div class="field"><div class="row"><div class="label">🔗 网页 AI 地址</div></div>' +
        '<input id="cfgWebAiUrl" type="text" value="' + CONFIG.webAiUrl + '">' +
        '<button id="cfgOpenWebAI" type="button" class="ghost" style="margin-top:6px">🔗 打开并连接网页 AI</button>' +
        '<div class="hint">支持 DeepSeek / 腾讯元宝 / Kimi / 豆包 / ChatGPT / 通义(qwen) / 智谱清言(chatglm) 的网页版。换站点改这里的地址即可(桥脚本 @match 已全部覆盖,无需重装桥);必须先在该网站登录,标签页保持打开</div></div>' +
      '<div class="field"><div class="row"><div class="label">📦 整卷模式(推荐)</div>' +
        '<input id="cfgWebAiBatch" type="checkbox" ' + (CONFIG.webAiBatch ? 'checked' : '') + '></div>' +
        '<div class="hint">开启后把整页题目一次性发给网页 AI、按题号批量回答再自动填写(1 次对话答完所有题,更快、不易触发限流);关闭则逐题询问。缺漏的题会自动回退逐题询问。含图片的题会单独带图逐题问(整批发文字时 AI 看不到图)</div></div>' +
      '<div class="sec">🎯 提交后准确率检测</div>' +
      '<div class="field"><div class="row"><div class="label">🎯 准确率阈值(%)</div></div>' +
        '<input id="cfgMinAcc" type="number" step="5" min="0" max="100" style="width:120px" value="' + Math.round((CONFIG.minAccuracy || 0) * 100) + '">' +
        '<div class="hint">当前 ' + Math.round((CONFIG.minAccuracy || 0) * 100) + '%:提交后准确率低于该值,就把判错的题单独再问一遍 AI 并点「重做」。仅对可重复提交的节点生效。默认 100</div></div>' +
      '<div class="field"><div class="row"><div class="label">🔁 最多自动重做(次)</div></div>' +
        '<input id="cfgAccRedoMax" type="number" step="1" min="1" max="5" style="width:120px" value="' + (CONFIG.accRedoMax || 2) + '">' +
        '<div class="hint">同一节点最多自动重做几次(默认 2)。到上限就不再重做,日志会提示需人工处理,避免"重做→又没过→再重做"死循环</div></div>' +
      '<div class="sec">📝 章节测验提交方式</div>' +
      '<div class="field"><div class="row"><div class="label">作答完成后的动作</div></div>' +
        '<div style="display:flex;gap:8px;margin-top:6px">' +
        '<button id="cfgQuizSubmit" type="button"' + (!CONFIG.quizSaveOnly ? '' : ' class="ghost"') + '>🚀 自动提交</button>' +
        '<button id="cfgQuizSave" type="button"' + (CONFIG.quizSaveOnly ? '' : ' class="ghost"') + '>💾 仅保存</button></div>' +
        '<div class="hint">自动提交(默认):章节测验填完后自动点「提交」并做准确率检测。仅保存:填完后只点「暂存」,不提交,由你自己核对后手动交(没填满也会暂存已填部分)。作业模块固定「仅保存」,不受此项影响</div></div>' +
      '<div class="sec">🔧 其他</div>' +
      '<div class="field"><div class="row"><div class="label">📖 自动切章</div>' +
        '<input id="cfgJump" type="checkbox" ' + (CONFIG.autoJump ? 'checked' : '') + '></div>' +
        '<div class="hint">本章任务点全部完成后,自动进入下一章继续刷。切换时会确认页面真的换了章节(章节名或卡片地址变化),没换就重试最多 3 次;3 次都失败说明按钮无效或已是最后一章,会停下来而不是在原地反复扫描</div></div>' +
      '<div class="btns"><button id="cfgSave" type="button">💾 保存</button></div>' +
      '</div>';
    document.body.appendChild(panel);
    document.getElementById('cfgSave').addEventListener('click', () => {
      CONFIG.speed = parseFloat(document.getElementById('cfgSpeed').value) || 1;
      if (CONFIG.speed < 1) CONFIG.speed = 1;
      if (CONFIG.speed > 2) CONFIG.speed = 2;
      CONFIG.webAiEnabled = document.getElementById('cfgWebAI').checked;
      CONFIG.webAiBatch = document.getElementById('cfgWebAiBatch').checked;
      CONFIG.webAiUrl = document.getElementById('cfgWebAiUrl').value.trim() || 'https://chat.deepseek.com/';
      // 进入页面是否自动开始(下次进入页面生效,不打断当前这一轮)
      {
        const asEl = document.getElementById('cfgAutoStart');
        const prevAuto = CONFIG.autoStart !== false;
        CONFIG.autoStart = asEl ? asEl.checked : true;
        if (prevAuto !== CONFIG.autoStart) {
          log(CONFIG.autoStart
            ? '🚀 已开启「进入页面自动开始」:下次进页面直接开始刷课'
            : '🚀 已关闭「进入页面自动开始」:下次进页面会停在暂停状态,点 ▶ 才开始', 'ok');
        }
      }
      // 定时关闭:HH:MM,填空 = 不关闭;格式非法则回滚到旧值并提示
      {
        const stopEl = document.getElementById('cfgStopAt');
        const raw = stopEl ? stopEl.value.trim() : '';
        if (!raw) {
          CONFIG.stopAtTime = '';
        } else if (parseHHMM(raw)) {
          const hm = parseHHMM(raw);
          CONFIG.stopAtTime = String(hm.h).padStart(2, '0') + ':' + String(hm.mi).padStart(2, '0');
          if (stopEl) stopEl.value = CONFIG.stopAtTime;
        } else {
          log('⏰ 定时关闭时间格式不对(要 HH:MM,如 23:30),本次未修改该设置', 'warn');
          if (stopEl) stopEl.value = CONFIG.stopAtTime || '';
        }
      }
      // 填充率固定 100%(面板输入框只读),这里不需要读取
      // 提交后准确率检测
      {
        const redoEl = document.getElementById('cfgAccRedoMax');
        let rd = parseInt(redoEl && redoEl.value, 10);
        if (!isFinite(rd)) rd = 2;
        rd = Math.max(1, Math.min(5, rd));
        CONFIG.accRedoMax = rd;
        if (redoEl) redoEl.value = rd;
        const minEl = document.getElementById('cfgMinAcc');
        let pct = parseFloat(minEl && minEl.value);
        if (!isFinite(pct)) pct = 90;
        pct = Math.max(0, Math.min(100, pct));
        CONFIG.minAccuracy = pct / 100;
        if (minEl) minEl.value = pct;
      }
      CONFIG.autoJump = document.getElementById('cfgJump').checked;
      saveConfig(CONFIG);
      applyStopClock();   // 定时关闭改动立即生效(不用刷新页面)
      log('配置已保存(倍速 ' + CONFIG.speed + 'x, 网页AI ' + (CONFIG.webAiEnabled ? '开' : '关') +
        ', 章节测验 ' + (CONFIG.quizSaveOnly ? '仅保存' : '自动提交') +
        ', 准确率 ≥ ' + Math.round(CONFIG.minAccuracy * 100) + '%' +
        ', 定时关闭 ' + stopClockText() + ')', 'ok');
      panel.remove();
    });
    document.getElementById('cfgClose').addEventListener('click', () => panel.remove());
    // 章节测验提交方式:两个互斥按键,选中态高亮、未选中态 ghost;点「保存」才落盘
    {
      const btnSub = document.getElementById('cfgQuizSubmit');
      const btnSave = document.getElementById('cfgQuizSave');
      let quizSaveSel = CONFIG.quizSaveOnly === true;
      const setMode = (save) => {
        quizSaveSel = save;
        btnSub.className = save ? 'ghost' : '';
        btnSave.className = save ? '' : 'ghost';
      };
      btnSub.addEventListener('click', () => setMode(false));
      btnSave.addEventListener('click', () => setMode(true));
      document.getElementById('cfgSave').addEventListener('click', () => { CONFIG.quizSaveOnly = quizSaveSel; });
    }
    // 打开网页 AI:必须由用户点击触发,否则浏览器会当作弹窗拦截
    document.getElementById('cfgOpenWebAI').addEventListener('click', () => {
      // 用户显式要求开窗,force 绕过「刚开过就别再开」的去重
      const w = openWebAI(true);
      if (w) log('🔗 已打开网页 AI,请确认已登录;连接成功会显示「网页 AI 已连接」', 'ok');
      else log('弹窗被浏览器拦截,请在地址栏右侧允许本站弹窗后重试', 'warn');
    });
  }
  /* ==================== 答案通道 ==================== */
  // 免费题库站(协议参考社区成熟脚本,无 token 时部分接口仍返回免费额度答案)
  async function channelTikuHai(q) {
    try {
      const res = JSON.parse(await cxFetch('http://api.tikuhai.com/search', {
        method: 'POST',
        data: JSON.stringify({ question: q.question, type: q.type }),
        headers: { 'Content-Type': 'application/json' }
      }));
      if (res.code === -1) return { form: '题库海', answer: String(res.msg || '').split('#') };
      const a = (res.data && res.data.answer) || res.msg || '';
      return { form: '题库海', answer: String(a).split('#') };
    } catch (e) { return { form: '题库海', answer: [] }; }
  }
  async function channelYizhi(q) {
    try {
      const ip = Array.from({ length: 4 }, () => Math.floor(255 * Math.random())).join('.');
      const res = JSON.parse(await cxFetch('http://cx.icodef.com/wyn-nb?v=4', {
        method: 'POST',
        data: JSON.stringify({ question: q.question }),
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, 'X-Real-IP': ip }
      }));
      if (res.code !== 1) return { form: '一之题库', answer: [] };
      let data = String(res.data || '').replace(/javascript:void\(0\);/g, '').replace(/\n/g, '').trim();
      if (/(叛逆|公众号|李恒雅|一之)/.test(data)) return { form: '一之题库', answer: [] };
      return { form: '一之题库', answer: data.split('#') };
    } catch (e) { return { form: '一之题库', answer: [] }; }
  }
  async function channelYanxi(q) {
    try {
      const res = JSON.parse(await cxFetch('https://tk.enncy.cn/query', {
        method: 'POST',
        data: JSON.stringify({ title: q.question }),
        headers: { 'Content-Type': 'application/json' }
      }));
      if (res.code !== 1) return { form: '言溪题库', answer: [] };
      return { form: '言溪题库', answer: String(res.data.answer || '').split('#') };
    } catch (e) { return { form: '言溪题库', answer: [] }; }
  }
  async function channelMuketool(q) {
    try {
      const res = JSON.parse(await cxFetch('https://api.muketool.com/cx/v2/query', {
        method: 'POST',
        data: JSON.stringify({ question: q.question, type: parseInt(q.type, 10) || 0 }),
        headers: { 'Content-Type': 'application/json' }
      }));
      if (res.code !== 1) return { form: '木课工具', answer: [] };
      return { form: '木课工具', answer: String(res.data || '').split('#') };
    } catch (e) { return { form: '木课工具', answer: [] }; }
  }

  // 图片题追加说明:①占位与附件一一对应 ②题干/选项本身全是图时明确要求"读图当题面"
  function imgTailOf(q) {
    const n = (q.images && q.images.length) || 0;
    if (!n) return '';
    const strip = (s) => String(s || '').replace(/\[图片\d+\]/g, '').replace(/[\s:：,，。.、;；()（）]/g, '');
    // 去掉 [图片N] 后没有实质文字 = 这块内容本身就是图,AI 必须自己看图
    const qBare = strip(q.question);
    const oBare = (q.options || []).map(strip).join('');
    const extra = [];
    if (!qBare) extra.push('题干内容全部在图里,图片就是题面本身,请直接从图中读取题目后再作答');
    if ((q.options || []).length && !oBare) extra.push('选项内容也都在图里,请先从图中读出各选项文字,再回答对应的选项字母');
    // 图文混排(文字 + 图都有):文字常常只是题面的一部分,表格/公式/图形细节只在图里。
    // 不点明这点时,AI 容易只按残缺文字硬答。
    if (qBare && qBare.length >= 2) {
      extra.push('本题既有文字也有图:文字与图片合起来才是完整题面,文字里缺的表格/公式/图形细节请以图片为准,不要只看文字作答');
      if (n > 1) extra.push(`共 ${n} 张图请按顺序逐张看完(可能是同一题的几个部分)`);
    }
    extra.push(`占位 [图片1]~[图片${n}] 与附件顺序一一对应`);
    return `\n(本题共 ${n} 张配图,已作为附件随本条消息发送,请先看图再作答;${extra.join(';')})`;
  }

  function buildAIPrompt(q) {
    const opts = (q.options || []).map((o, i) => `${String.fromCharCode(65 + i)}.${o}`).join(' ');
    const base = '你是一位专业的学习辅导老师,知识面广。规则:你的回复必须以最终答案开头(第一个字符就是答案),只输出答案本身,不要任何解释、思考或多余文字。';
    const tail = imgTailOf(q);
    switch (String(q.type)) {
      case '3': return `${base}\n判断题。题目:${q.question}\n只输出"正确"或"错误"。${tail}`;
      case '1': return `${base}\n多选题。题目:${q.question}\n选项:${opts}\n只输出所有正确选项的字母组合(如 ABD)。${tail}`;
      case '2': return `${base}\n填空题。题目:${q.question}\n直接输出答案,多个空用 | 分隔。${tail}`;
      case '0': return `${base}\n单选题。题目:${q.question}\n选项:${opts}\n只输出正确选项的字母(如 C)。${tail}`;
      default: return `${base}\n简答题。题目:${q.question}\n输出完整答案:若题目要求字数(例如"不少于800字""800字以上"),必须写够该字数;直接给正文,不要"以下是""简答如下"之类的开场白,也不要写提纲。${tail}`;
    }
  }

  function parseAIAnswer(type, content) {
    // 去 markdown 标记,全角字母转半角;先剥掉思考模型的标准 <think> 思考块
    let text = String(content || '').replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '\n').trim()
      .replace(/[*_`#>]/g, '')
      .replace(/[Ａ-Ｈａ-ｈ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    const firstLine = lines[0] || text;
    switch (String(type)) {
      case '3': {
        // 语义归一:正确/错误、对/错、√/×、T/F、true/false 都认(带句号、带解释也认)。
        // 注意不能"默认正确":AI 只回选项字母时,交给作答环节按选项映射,否则会 50% 蒙错。
        // 深度思考模型会把"已思考…可能正确…"的过程文本放在前面,最终答案在末尾:
        // 从最后一个非空行往前找,第一个能确定语义的行才是答案(思考行不再污染判断)
        const ls = text.split('\n').map((s) => s.trim()).filter(Boolean);
        const sense = (s) => {
          const t = s.replace(/\s+/g, '');
          const isFalse = /错误|不对|不正确|×|✗|false|^否|^不是|^错/i.test(t);
          const isTrue = /正确|√|✓|true|^对|^是/i.test(t) && !/不(正确|对|是)|^不是/.test(t);
          if (isFalse && !isTrue) return '错误';
          if (isTrue && !isFalse) return '正确';
          return '';
        };
        for (let i = ls.length - 1; i >= 0; i--) {
          const v = sense(ls[i]);
          if (v) return [v];
        }
        return [sense(text) || ls[0] || text];
      }
      case '1': {
        // 先认"整行只有字母与分隔符"的形式:ABD / A、B、D / A,B,D / A B D / (ABD) / ABD。
        // 不先处理这种写法的话,"A、B、D" 会被下面的"取最后一个字母"逻辑拆成只剩 D(多选只选一个的元凶)
        const only = firstLine.replace(/^答案\s*[:：]?/, '').trim();
        if (/^[（(]?\s*(?:[A-Ha-h]\s*[、,，;；/和]?\s*)+[)）]?\s*[。.]?$/.test(only)) {
          const uniq = [];
          for (const ch of only.toUpperCase().replace(/[^A-H]/g, '')) if (!uniq.includes(ch)) uniq.push(ch);
          if (uniq.length) return uniq;
        }
        // 独立字母组合(前后不紧挨其他英文字母,防止匹配到 AI/App 之类单词)。
        // AI 带思考过程时答案在末尾("...所以选 A"),取最后一个匹配而不是第一个。
        const all = String(firstLine + '\n' + text).match(/(?:^|[^A-Za-z])([A-Ha-h]{1,8})(?![A-Za-z])/g) || [];
        if (all.length) {
          const last = all[all.length - 1].replace(/[^A-Ha-h]/g, '');
          const uniq = [];
          for (const ch of last.toUpperCase()) if (!uniq.includes(ch)) uniq.push(ch);
          return uniq;
        }
        return [firstLine];
      }
      case '0': {
        const all = String(firstLine + '\n' + text).match(/(?:^|[^A-Za-z])([A-Ha-h])(?![A-Za-z])/g) || [];
        // 取最后一个独立字母(思考过程开头提到的选项不算,结论在末尾)
        return all.length ? [all[all.length - 1].replace(/[^A-Ha-h]/g, '').toUpperCase()] : [firstLine];
      }
      case '2': {
        // 深度思考模型的思考过程会整段混进回复(里面 "1.82×10^9" 这类数字按分隔符
        // 硬拆会被当成空内容填进答题框 → 乱填思考文本)。处理:
        // ① 认「最终/答案是」这类收尾标记,取最后一个标记之后的内容当答案区;
        // ② 剩余多行时取最后一个非空行(答案在末尾);③ 再按 | ; 分隔符拆空
        let body = text;
        let lastMark = null;
        const markRe = /(?:最终|最终答案|所以答案是?|因此答案是?|答案[是为]?)[:：.。]?\s*/g;
        let mm;
        while ((mm = markRe.exec(body)) !== null) lastMark = mm;
        if (lastMark) {
          const after = body.slice(lastMark.index + lastMark[0].length).trim();
          if (after) body = after;
        }
        // 纯口头收尾词不算答案("最终。""好。"这类)
        const TAIL_JUNK = /^(最终|好了?|好的?|嗯+|OK|done)[。.、!！]?\s*$/i;
        const ls = body.split('\n').map((s) => s.trim()).filter((s) => s && !TAIL_JUNK.test(s));
        const src = ls.length ? ls[ls.length - 1] : body;
        return src.split(/[|｜;；]/).map((s) => s.trim()).filter(Boolean);
      }
      default: return [text];
    }
  }
  /* ==================== 网页 AI 通道(免 API Key) ==================== */
  // 同源策略挡住了跨域 DOM,所以不能"打开网页直接 querySelector 抓答案"。
  // 做法:window.open 打开 AI 网站 → postMessage 把题目发过去 → AI 侧的「网页AI桥」
  // 脚本负责填入输入框、点发送、等回答稳定,再把文本 postMessage 回来。
  let webAiWin = null;
  let webAiReady = false;
  let webAiSeq = 0;
  let webAiWaiters = [];

  // 开窗去重:页面刷新 / 切章节 / 暂停后又点开始,webAiWin 引用都会丢(跨域 COOP 也会切断引用),
  // 但 AI 页其实还好好开着。所以额外记一个「上次开窗时间」,短时间内不再弹新窗。
  const WEBAI_OPEN_KEY = 'cxWebAiOpenAt';
  const WEBAI_OPEN_TTL = 30 * 60 * 1000;

  function webAiOrigin() {
    try { return new URL(CONFIG.webAiUrl).origin; } catch (e) { return '*'; }
  }

  function webAiHost() {
    try { return new URL(CONFIG.webAiUrl).host; } catch (e) { return ''; }
  }

  function readWebAiOpenMark() {
    try {
      const raw = (typeof GM_getValue !== 'undefined')
        ? GM_getValue(WEBAI_OPEN_KEY, null)
        : localStorage.getItem(WEBAI_OPEN_KEY);
      if (!raw) return null;
      return (typeof raw === 'object') ? raw : JSON.parse(String(raw));
    } catch (e) { return null; }
  }

  function markWebAiOpen() {
    const v = JSON.stringify({ site: webAiHost(), at: Date.now() });
    try {
      if (typeof GM_setValue !== 'undefined') GM_setValue(WEBAI_OPEN_KEY, v);
      else localStorage.setItem(WEBAI_OPEN_KEY, v);
    } catch (e) { /* ignore */ }
  }

  // 最近是否开过一次(换了 AI 站点则不算,该开还得开)
  function webAiOpenRecently() {
    const m = readWebAiOpenMark();
    if (!m || !m.at) return false;
    const site = webAiHost();
    if (site && m.site && m.site !== site) return false;
    return (Date.now() - Number(m.at)) < WEBAI_OPEN_TTL;
  }

  // force=true:调用方已确认 AI 页确实没开(桥不在线),必须真开一个
  function openWebAI(force) {
    try {
      if (webAiWin && !webAiWin.closed) {
        try { webAiWin.focus(); } catch (e) { /* 跨域/最小化时 focus 可能失败,不算错误 */ }
        return webAiWin;
      }
      webAiWin = null;
      if (!force && webAiOpenRecently()) {
        // 引用丢了但刚开过:再弹一个新窗只会让用户看到一堆重复的 AI 标签页
        log('🔗 网页 AI 页已打开过,不再重复开新窗口(确实关掉了就点 ⚙ →「打开并连接网页 AI」)', 'info');
        return null;
      }
      webAiReady = false;
      webAiWin = window.open(CONFIG.webAiUrl, 'cx-web-ai', 'popup=yes,width=560,height=820');
      if (webAiWin) markWebAiOpen();
      return webAiWin;
    } catch (e) { return null; }
  }

  // AI 页面加载完成后会主动发 CX_HELLO,这里据此判定"通道就绪"(也用于页面刷新后重新挂接)
  function onWebAiMessage(e) {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.cxType === 'CX_HELLO') {
      webAiWin = e.source || webAiWin;
      if (!webAiReady) {
        webAiReady = true;
        log('🔗 网页 AI 已连接(可开始答题)', 'ok');
      }
      webAiWaiters.splice(0).forEach((fn) => fn());
    }
  }
  window.addEventListener('message', onWebAiMessage);

  function waitWebAiReady(timeoutMs = 15000) {
    if (webAiReady) return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), timeoutMs);
      webAiWaiters.push(() => { clearTimeout(t); resolve(true); });
    });
  }

  // hint:错题重问时追加的"上次这么答被判错了"提示,帮 AI 换思路而不是重复同一个错答案
  function buildAskText(q, hint) {
    const typeName = ({ '0': '单选题', '1': '多选题', '2': '填空题', '3': '判断题' })[String(q.type)] || '简答题';
    const opts = (q.options || []).map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n');
    return [
      `请回答下面这道${typeName}。要求:第一行只写答案,不要解释、不要复述题目。`,
      '',
      `题目:${q.question}`,
      opts ? `选项:\n${opts}` : '',
      '',
      '答案格式:单选题写字母(如 C);多选题写字母组合(如 ABD);判断题写「正确」或「错误」;填空题多个空用 | 分隔。',
      imgTailOf(q),
      hint ? `\n注意:${hint}` : ''
    ].filter(Boolean).join('\n');
  }

  // images:题目图片(dataURL 数组),由桥脚本负责把它们当附件塞进 AI 输入框
  // maxImages:本次最多送几张 —— 单题用默认 IMG_MAX_COUNT,多道图题合并提问时由调用方放宽
  async function askWebAI(text, timeoutMs, expect, images, maxImages) {
    const cap = Math.max(1, Number(maxImages) || IMG_MAX_COUNT);
    const imgs = Array.isArray(images) ? images.filter(Boolean).slice(0, cap) : [];
    // 先验桥:目标 AI 站的桥不在线时跳过 postMessage 直连(握手状态可能是旧窗口残留,会白等 60s),
    // 直接走中转通道的快速失败 + 指引
    let site = '';
    try { site = new URL(CONFIG.webAiUrl).host; } catch (e) { /* ignore */ }
    const bridgeUp = site ? await bridgeOnlineFor(site) : true;
    // 通道一:postMessage 直连(窗口引用在手且桥已握手)—— 延迟最低
    if (bridgeUp) {
      // 桥在线说明 AI 页开着,但页面刷新/切章节后本脚本拿不到窗口引用了;
      // 这种时候绝对不能再开新窗(否则每暂停一次就多一个 AI 标签页),直接走下面的中转
      const win = (webAiWin && !webAiWin.closed) ? webAiWin : null;
      if (win) {
        await waitWebAiReady(8000);
        if (webAiReady) return postMessageAsk(win, text, timeoutMs, expect, imgs);
      }
    }
    // 通道二:经本地服务中转 —— 不依赖弹窗,用户手动打开的 AI 页也能接题(内含不在线快速失败)
    const relay = await relayAsk(text, timeoutMs, expect, imgs);
    if (relay.ok) return relay.result;
    return { text: '', error: '连不上网页 AI:请点 ⚙ →「打开并连接网页 AI」,或手动打开网页 AI 地址并保持页面开着' };
  }

  // postMessage 直连实现(原 askWebAI 主体)
  function postMessageAsk(win, text, timeoutMs, expect, imgs) {
    const cxId = 'cx' + Date.now().toString(36) + (++webAiSeq);
    const images = Array.isArray(imgs) ? imgs : [];
    const base = (CONFIG.webAiRelay || 'http://127.0.0.1:8790').replace(/\/$/, '');
    return new Promise((resolve) => {
      let done = false;
      const finish = (r) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(relayTimer);
        window.removeEventListener('message', onMsg);
        resolve(r);
      };
      const onMsg = (e) => {
        const d = e.data;
        if (!d || d.cxType !== 'CX_ANSWER' || d.cxId !== cxId) return;
        finish({ text: String(d.text || ''), error: d.error || '' });
      };
      // 回程双保险:postMessage 等待期间同时轮询本地中转(桥会把答案双写进中转),
      // postMessage 回程丢了也能兜回
      let relayBusy = false;
      const relayTimer = setInterval(() => {
        if (relayBusy) return;
        relayBusy = true;
        cxFetch(base + '/api/webai/answer/' + cxId, { timeout: 5000 })
          .then((raw) => {
            const o = JSON.parse(raw);
            if (o && o.done) finish({ text: String(o.text || ''), error: o.error || '' });
          })
          .catch(() => { /* 中转不在线,继续等 */ })
          .finally(() => { relayBusy = false; });
      }, 2500);
      const timer = setTimeout(() => finish({ text: '', error: `等待网页 AI 回复超时(${Math.round(timeoutMs / 1000)}s)` }), timeoutMs);
      window.addEventListener('message', onMsg);
      try { win.postMessage({ cxType: 'CX_ASK', cxId, text, expect: expect || 0, timeout: timeoutMs, images }, webAiOrigin()); }
      catch (e) { finish({ text: '', error: '消息发送失败: ' + (e.message || e) }); }
    });
  }

  // 本地中转实现:POST 放题 → 轮询取答案;中转服务不在线或桥脚本不在线都明确报错
  // 查询中转服务:目标 AI 站的桥是否在线(在线才有可能答題)
  const RELAY_DOWN_HINT = '本地中转服务没在运行:请双击「刷课助手」exe 启动(黑色窗口),答题期间保持它开着';

  async function bridgeOnlineFor(site) {
    const base = (CONFIG.webAiRelay || 'http://127.0.0.1:8790').replace(/\/$/, '');
    try {
      const raw = await cxFetch(base + '/api/webai/status', { timeout: 5000 });
      const o = JSON.parse(raw);
      return !!(o.ok && Array.isArray(o.sites) && o.sites.some((s) => s.host === site));
    } catch (e) { return false; }
  }

  // 中转服务本身是否可达(区分「服务没开」和「桥不在线」,指引完全不同)
  async function relayServerUp() {
    const base = (CONFIG.webAiRelay || 'http://127.0.0.1:8790').replace(/\/$/, '');
    try { await cxFetch(base + '/api/webai/status', { timeout: 5000 }); return true; }
    catch (e) { return false; }
  }

  async function relayAsk(text, timeoutMs, expect, imgs) {
    const base = (CONFIG.webAiRelay || 'http://127.0.0.1:8790').replace(/\/$/, '');
    const images = Array.isArray(imgs) ? imgs : [];
    let site = '';
    try { site = new URL(CONFIG.webAiUrl).host; } catch (e) { /* ignore */ }
    // 先验桥:AI 页的桥不在线就别把题扔进队列干等 60s,快速失败并给可执行指引
    if (site && !(await bridgeOnlineFor(site))) {
      // 服务都没开就不用等:开多少个 AI 页也没用
      if (!(await relayServerUp())) {
        log(`⚠ ${RELAY_DOWN_HINT}`, 'err');
        return { ok: true, result: { text: '', error: RELAY_DOWN_HINT } };
      }
      log(`⚠ ${site} 的网页 AI 桥不在线:请打开「网页 AI 地址」页面(保持登录、别关标签页)并确认装了最新版「网页AI桥」`, 'warn');
      openWebAI();   // 点开始/答题通常紧跟用户操作,顺手尝试弹窗
      // 弹窗被拦/窗口最小化时页面刚被节流,心跳要几秒才能恢复:轮询最多 15s 再放弃
      const deadline = Date.now() + 15000;
      let up = false;
      while (Date.now() < deadline) {
        await sleep(2);
        if (!(await relayServerUp())) break;   // 等待期间服务被关,直接停
        if (await bridgeOnlineFor(site)) { up = true; break; }
      }
      if (!up) {
        if (!(await relayServerUp())) {
          log(`⚠ ${RELAY_DOWN_HINT}`, 'err');
          return { ok: true, result: { text: '', error: RELAY_DOWN_HINT } };
        }
        return { ok: true, result: { text: '', error: `${site} 的网页 AI 桥不在线(元宝页没开或没装/没刷新桥脚本)` } };
      }
      log('🔗 网页 AI 桥已上线,继续答题', 'ok');
    }
    const cxId = 'cx' + Date.now().toString(36) + (++webAiSeq);
    try {
      await cxFetch(base + '/api/webai/ask', {
        method: 'POST',
        data: JSON.stringify({ cxId, text, href: location.href, site, expect: expect || 0, timeout: timeoutMs, images }),
        headers: { 'Content-Type': 'application/json' },
        timeout: 8000
      });
    } catch (e) {
      return { ok: false, result: null };   // 本地服务不在线 → 走下一通道
    }
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      await sleep(1);   // 每秒轮询一次答案(sleep 单位是秒)
      try {
        const raw = await cxFetch(base + '/api/webai/answer/' + cxId, { timeout: 6000 });
        const o = JSON.parse(raw);
        if (o.done) return { ok: true, result: { text: String(o.text || ''), error: String(o.error || '') } };
      } catch (e) { /* 网络抖动,继续轮询 */ }
    }
    // 超时:查一次状态,把"谁没干活"说清楚
    // 注意 sites 是 [{host,ver,tick}] 对象数组,不能用 indexOf(字符串) 判在线(恒 -1,分支永远进不去)
    let hint = `请打开 ${site || '网页 AI 地址'} 并保持标签页开着`;
    try {
      const st = JSON.parse(await cxFetch(base + '/api/webai/status', { timeout: 6000 }));
      const sites = Array.isArray(st.sites) ? st.sites : [];
      const mine = sites.find((s) => s && s.host === site);
      if (mine) {
        hint = `网页 AI 页已连上(${site})但没回复 —— 到 AI 页看看是不是回答卡住/还在生成`;
      } else if (sites.length) {
        hint = `中转里在线的是 ${sites.map((s) => s.host).join(' / ')},不是当前配置的 ${site}` +
          ' —— 把面板里的「网页 AI 地址」改成在线的那个站点,或打开当前站点并登录';
      } else if (st.bridgeOnline) {
        hint = '检测到旧版桥在轮询 —— 请重装「网页 AI 桥」(v1.0.6+)并刷新 AI 页面';
      } else {
        hint = `没有任何在线桥 —— 请打开 ${site} 页面并登录,确认装了「网页 AI 桥」且标签页没关`;
      }
    } catch (e) { /* ignore */ }
    return { ok: true, result: { text: '', error: `等待网页 AI 回复超时(${Math.round(timeoutMs / 1000)}s):` + hint } };
  }

  async function channelWebAI(q, hint) {
    const timeout = (CONFIG.webAiTimeout || 60) * 1000;
    // 第 4 参把题目配图(dataURL)一起带过去:桥会把它当附件传进 AI 输入框
    const r = await askWebAI(buildAskText(q, hint), timeout, 0, q.images);
    if (r.error) { log('网页 AI: ' + r.error, 'warn'); return { form: '网页AI', answer: [] }; }
    const raw = String(r.text || '').trim();
    if (!raw) { log('网页 AI 返回内容为空', 'warn'); return { form: '网页AI', answer: [] }; }
    log('网页 AI 原始回复: ' + raw.replace(/\s+/g, ' ').slice(0, 80), 'info');
    return { form: '网页AI', answer: parseAIAnswer(q.type, raw) };
  }

  // 答案通道:AI 优先(准确率最高),免费题库并行兜底
  function filterAnswers(arr) {
    return (arr || []).map(String).map(clean)
      .filter((a) => a && a !== '暂无答案' && a !== '略' && !/(付费|购买|卡密|升级|公众号|扫码|微信)/.test(a));
  }
  /* ==================== 整卷模式(批量问答) ==================== */
  // 整页题目打包成一道大题发给网页 AI,按题号批量解析;缺漏的题由调用方回退逐题询问。
  function buildBatchPrompt(tasks) {
    const typeName = { '0': '单选题', '1': '多选题', '2': '填空题', '3': '判断题' };
    let out = `下面是 ${tasks.length} 道题。请按题号逐行给出答案,每行格式严格为「题号.答案」(如 1.A、2.正确、3.填空内容),不要解释、不要复述题目。单选题写一个字母;多选题写字母组合(如 ABD);判断题写「正确」或「错误」;填空题写答案,多个空用|分隔。\n\n`;
    tasks.forEach(({ q }, i) => {
      out += `${i + 1}. (${typeName[String(q.type)] || '题目'}) ${q.question}\n`;
      if (q.options && q.options.length) {
        // 选项带字母:AI 才知道 A/B 对应哪个选项(判断题也能回"B.错误"或字母)
        out += q.options.map((o, oi) => `${String.fromCharCode(65 + oi)}. ${o}`).join('\n') + '\n';
      }
      out += '\n';
    });
    return out;
  }

  // 从整卷回复里剥掉思考过程,只留答案区:
  // 按"连续的「题号.」行"分块(<think> 块先删掉),取最后一个以题号 1 开头的块;
  // 找不到这种块时退而取最后一个 ≥2 行的块;回复被压成一行(无行结构)时原样返回,
  // 交给 parseBatchAnswers 的「题号.」正则兜底
  function extractAnswerBlock(raw) {
    let t = String(raw || '').replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '\n').trim();
    if (!t) return '';
    t = t.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));   // 全角数字转半角
    const groups = [];
    let cur = null;
    t.split('\n').map((s) => s.trim()).forEach((line) => {
      if (/^\d{1,3}\s*[\.、:：)\]]\s*\S/.test(line)) {
        if (!cur) { cur = []; groups.push(cur); }
        cur.push(line);
      } else if (line) {
        cur = null;   // 非编号的非空行打断连续块(空行不断开)
      }
    });
    if (!groups.length) return t;
    for (let i = groups.length - 1; i >= 0; i--) {
      if (/^1\s*[\.、]/.test(groups[i][0])) return groups[i].join('\n');
    }
    const multi = groups.filter((g) => g.length >= 2);
    return multi.length ? multi[multi.length - 1].join('\n') : t;
  }

  // 把 AI 的整卷回复按「题号.答案」拆成与 tasks 等长的答案数组(没解析到的位置为 null)
  // 兼容两种形态:
  // ① 多行:1.A\n2.C\n...(正常);② 压平一行:1.A 2.C 3.B...(回复被压平或 AI 单行输出)。
  // 每个答案取到"下一个题号标记或结尾"为止,而不是行尾 —— 一行多题也能全部拆出
  function parseBatchAnswers(raw, tasks) {
    // 深度思考模型(元宝/DeepSeek R1 等)会把思考过程一起回传:思考里出现 "1.82×10^9"
    // 这类数字会被「题号.答案」正则当成第 1 题的答案,思考文本就被填进了答题框。
    // 整卷回复有固定行结构:答案区是"连续的「题号.」行"(思考里的编号行通常是孤行),
    // 所以先取「最后一个以题号 1 开头的连续编号行块」当答案区,再交给正则逐题拆
    raw = extractAnswerBlock(raw);
    const rawMap = new Array(tasks.length).fill(null);
    const re = /(\d{1,3})\s*[\.、:：)\]]\s*([\s\S]*?)(?=(?:^|\s)\d{1,3}\s*[\.、:：)\]]|$)/g;
    // 元宝等站会把「展开/复制/收起」等 UI 按钮文字混进回复,逐行剥掉再入库
    const JUNK_LINE = /^(展开|收起|复制|重新生成|重新回答|停止|继续|点赞|点踩|分享|朗读|编辑|删除|已处理|已停止生成|思考中|正在思考|生成中|点击全选以下消息)$/;
    let m;
    while ((m = re.exec(raw)) !== null) {
      const idx = parseInt(m[1], 10) - 1;
      const ansText = String(m[2] || '').split('\n')
        .map((s) => s.trim()).filter((s) => s && !JUNK_LINE.test(s)).join('\n').trim();
      if (idx >= 0 && idx < tasks.length && ansText && !rawMap[idx]) rawMap[idx] = ansText;
    }
    return tasks.map(({ q }, i) => {
      if (!rawMap[i]) return null;
      const ans = filterAnswers(parseAIAnswer(String(q.type), rawMap[i]));
      return ans.length ? ans : null;
    });
  }

  // 把一批题打包问一次 AI,返回与 tasks 等长的答案数组(没解析到的位置为 null)
  async function askBatchOnce(tasks, tag) {
    const text = buildBatchPrompt(tasks);
    // 等待上限:每题 25s、最少 5 分钟、最多 15 分钟。整卷 AI 要连续输出几十行,
    // 之前按 15s/题(30 题=7.5 分钟)且桥内部只等 90s,所以经常"没答完就收货"
    const timeoutMs = Math.min(900, Math.max(300, tasks.length * 25)) * 1000;
    log(`📦 整卷模式${tag}:把 ${tasks.length} 道题一次性发给网页 AI(最长等 ${Math.round(timeoutMs / 1000)}s,期间别关 AI 页面)...`, 'info');
    const r = await askWebAI(text, timeoutMs, tasks.length);
    if (r.error) { log('网页 AI: ' + r.error, 'warn'); return null; }
    const raw = String(r.text || '').trim();
    if (!raw) { log('网页 AI 整卷回复为空', 'warn'); return null; }
    log('网页 AI 整卷原始回复: ' + raw.replace(/\s+/g, ' ').slice(0, 100), 'info');
    return parseBatchAnswers(raw, tasks);
  }

  /* ==================== 图文混排题合并提问 ==================== */
  // 背景:图片题原先在整卷模式里被逐题剔出去单独问,每题都要「上传图 → 等上传确认 → 发送 → 等回答」,
  // 一页十几道图题时往返次数太多,慢到课程超时。
  // 做法:把连续的几道图片题合成一次提问,配图按题序连续编号(第1题的图是[图片1]..),
  // 让 AI 一次读完全部图、按题号一次答完;只有合批没解析到的题才回退到单题通道。
  const IMG_BATCH_QUESTIONS = 3;   // 一次合批最多几道图片题
  const IMG_BATCH_IMAGES = 6;      // 一次合批最多几张图(再多 AI 容易看漏)

  function splitImageBatches(tasks) {
    const groups = [];
    let cur = [];
    let imgs = 0;
    tasks.forEach((t) => {
      const n = Math.max(1, ((t.q && t.q.images) || []).length);
      if (cur.length && (cur.length >= IMG_BATCH_QUESTIONS || imgs + n > IMG_BATCH_IMAGES)) {
        groups.push(cur); cur = []; imgs = 0;
      }
      cur.push(t); imgs += n;
    });
    if (cur.length) groups.push(cur);
    return groups;
  }

  function buildImageBatchPrompt(tasks) {
    const typeName = { '0': '单选题', '1': '多选题', '2': '填空题', '3': '判断题' };
    let total = 0;
    const plan = [];
    tasks.forEach((t, i) => {
      const n = ((t.q && t.q.images) || []).length;
      if (!n) return;
      const from = total + 1;
      total += n;
      const span = n === 1 ? `[图片${from}]` : `[图片${from}]~[图片${total}]`;
      plan.push(`第${i + 1}题的图=${span}`);
    });
    let out = `下面有 ${tasks.length} 道题,配图已作为附件按顺序发送,共 ${total} 张:${plan.join(';')}。\n`;
    out += '要求:先按编号顺序把每张图都看完(图里可能是表格、公式、代码或图形),再把「题目文字 + 图」合起来理解;\n';
    out += '题干里的 [图片N] 只是占位符,不是题目内容。\n';
    out += `然后按题号逐行给出答案,每行格式严格为「题号.答案」(如 1.A、2.正确、3.填空内容),不要解释、不要复述题目。单选题写一个字母;多选题写字母组合(如 ABD);判断题写「正确」或「错误」;填空题写答案,多个空用|分隔。\n\n`;
    tasks.forEach(({ q }, i) => {
      out += `${i + 1}. (${typeName[String(q.type)] || '题目'}) ${q.question}\n`;
      if (q.options && q.options.length) {
        out += q.options.map((o, oi) => `${String.fromCharCode(65 + oi)}. ${o}`).join('\n') + '\n';
      }
      out += '\n';
    });
    return out;
  }

  async function askImageBatchOnce(tasks, tag) {
    const imgs = [];
    tasks.forEach((t) => {
      (((t.q && t.q.images) || []).slice(0, IMG_MAX_COUNT)).forEach((u) => { if (u) imgs.push(u); });
    });
    if (!imgs.length) return null;
    const text = buildImageBatchPrompt(tasks);
    // 带图比纯文字慢得多:每题 90s、最少 4 分钟、最多 15 分钟
    const timeoutMs = Math.min(900, Math.max(240, tasks.length * 90)) * 1000;
    log(`🖼 图片题合并${tag}:${tasks.length} 道题 + ${imgs.length} 张图一次问(最长等 ${Math.round(timeoutMs / 1000)}s,AI 要先逐图看)...`, 'info');
    // 第 5 参放宽单次送图上限,否则会被 IMG_MAX_COUNT 砍到 3 张,后面的题就没图了
    const r = await askWebAI(text, timeoutMs, tasks.length, imgs, IMG_BATCH_IMAGES);
    if (r.error) { log('网页 AI(图题合并): ' + r.error, 'warn'); return null; }
    const raw = String(r.text || '').trim();
    if (!raw) { log('网页 AI 图题合并回复为空', 'warn'); return null; }
    log('网页 AI 图题合并原始回复: ' + raw.replace(/\s+/g, ' ').slice(0, 100), 'info');
    return parseBatchAnswers(raw, tasks);
  }

  // 返回与 tasks(图片题子集)等长的答案数组
  async function askImageBatches(tasks) {
    const out = new Array(tasks.length).fill(null);
    const groups = splitImageBatches(tasks);
    let base = 0;
    let seq = 0;
    for (const g of groups) {
      seq += 1;
      const res = await askImageBatchOnce(g, groups.length > 1 ? `(${seq}/${groups.length})` : '');
      if (res) res.forEach((v, k) => { if (v) out[base + k] = v; });
      base += g.length;
    }
    return out;
  }

  async function askBatchWebAI(tasks) {
    if (!tasks.length) return null;
    const out = new Array(tasks.length).fill(null);
    // 图片题不能混进纯文字整批:整批只是一段文字,AI 收到的题干里只有 [图片N] 占位。
    // 但也不必逐题问 —— 先把图片题几道一组合并提问(一次带多张图),只有合批漏掉的才逐题带图回退。
    const imgIdx = [];
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (!t || !t.q || !questionHasImage(t.q)) continue;
      // 合批时不经过 getAnswers,所以这里要自己把配图抓成 dataURL(有缓存,重复调用不重复下载);
      // 抓图失败(权限/跨域)的题退回去走纯文字整批,不占着图题名额空等
      try { await ensureQuestionImages(t.q); } catch (e) { /* ignore */ }
      if ((t.q.images || []).length) imgIdx.push(i);
    }
    if (imgIdx.length) {
      log(`🖼 整卷里有 ${imgIdx.length} 道图片题,先合并提问;其余 ${tasks.length - imgIdx.length} 道仍走整批`, 'info');
      const imgTasks = imgIdx.map((i) => tasks[i]);
      const gotImg = await askImageBatches(imgTasks);
      gotImg.forEach((v, k) => { if (v) out[imgIdx[k]] = v; });
      const missImg = imgIdx.filter((i) => !out[i]);
      if (missImg.length) {
        log(`🖼 合批没拿到答案的 ${missImg.length} 道图题,改为单题带图重问`, 'warn');
        for (const i of missImg) {
          const a = await getAnswers(tasks[i].q);
          if (a && a.length) out[i] = a;
        }
      }
    }
    const restIdx = tasks.map((t, i) => (imgIdx.indexOf(i) >= 0 ? -1 : i)).filter((i) => i >= 0);
    if (restIdx.length) {
      const first = await askBatchOnce(restIdx.map((i) => tasks[i]), '');
      if (first) first.forEach((v, k) => { if (v) out[restIdx[k]] = v; });
      let got = out.filter(Boolean).length;
      log(`📦 整卷回复解析: ${got}/${tasks.length} 题拿到答案`, got === tasks.length ? 'ok' : 'warn');
      if (got < tasks.length) {
        // 补问只补"文字题里还缺的":图片题已经在上面单独问过,再混进整批也看不到图
        const missIdx = out.map((v, i) => (v || imgIdx.indexOf(i) >= 0 ? -1 : i)).filter((i) => i >= 0);
        if (missIdx.length && missIdx.length < restIdx.length && CONFIG.webAiBatchRetry !== false) {
          log(`📦 补问:${missIdx.length} 道题没解析到,再整批问一次(不逐题)...`, 'warn');
          const sub = await askBatchOnce(missIdx.map((i) => tasks[i]), '(补问)');
          if (sub) sub.forEach((v, k) => { if (v && !out[missIdx[k]]) out[missIdx[k]] = v; });
          got = out.filter(Boolean).length;
          log(`📦 补问后: ${got}/${tasks.length} 题拿到答案`, got === tasks.length ? 'ok' : 'warn');
        }
        if (got < tasks.length) log(`⚠ 仍有 ${tasks.length - got} 道题没答案,只有这几道会逐题回退询问`, 'warn');
      }
    }
    return out.some(Boolean) ? out : null;
  }

  let webAiWarned = false;
  // hint:可选,错题重问时把"上次判错的答案"带进去让 AI 换思路
  async function getAnswers(q, hint) {
    // 图片题先把配图抓成 dataURL(带缓存):网页 AI 附件要用它
    if (q) await ensureQuestionImages(q);
    // 错题本优先:之前被判错、随后重问 AI 或从结果页取到正确答案的题,重做时直接用修正答案
    if (!hint) {
      const fixed = lookupFix(q.question);
      if (fixed && fixed.length) {
        STATS.answered++;
        log(`[错题本] 命中修正答案: ${fixed.join(' / ')}`, 'ok');
        return fixed;
      }
    }
    // 只有网页 AI 一条答题通道:拿到答案即返回,拿不到再查题库
    if (CONFIG.webAiEnabled) {
      const r = await channelWebAI(q, hint);
      const ans = filterAnswers(r.answer);
      if (ans.length) {
        STATS.answered++;
        log(`[${r.form}] 查到答案: ${ans.join(' / ')}`, 'ok');
        return ans;
      }
    } else if (!webAiWarned) {
      webAiWarned = true;
      log('⚠ 未启用 AI 答题:点面板 ⚙ → 勾选「网页 AI 答题」并保持 AI 网页已登录,否则无法自动做题', 'warn');
    }
    const results = CONFIG.useTiku
      ? await Promise.all([channelTikuHai(q), channelYizhi(q), channelYanxi(q), channelMuketool(q)])
      : [];
    for (const r of results) {
      const ans = filterAnswers(r.answer);
      if (ans.length) {
        STATS.answered++;
        log(`[${r.form}] 查到答案: ${ans.join(' / ')}`, 'ok');
        return ans;
      }
    }
    const reason = CONFIG.webAiEnabled
      ? '(原因:网页 AI 没返回答案 —— 检查 AI 页面是否打开、是否已登录、是否装了「网页AI桥」)'
      : '(原因:网页 AI 答题未启用,请点 ⚙ 勾选「网页 AI 答题」)';
    log('未查到答案' + reason, 'warn');
    return [];
  }
  /* ==================== 自动作答 ==================== */
  function matchAnswer(answerArr, options) {
    const idx = [];
    const opts = (options || []).map((o) => cl(clean(String(o))));
    for (const raw of answerArr) {
      const a = cl(clean(String(raw)));
      if (!a) continue;
      // 字母答案:纯组合(ABD)或带分隔符(A、B、D / A,B,D / A和B)都拆成单字母,否则多选会被拆错
      const onlyLetters = /^[（(]?\s*(?:[A-Ha-h]\s*[、,，;；/和]?\s*)+[)）]?\s*[。.]?$/;
      const letters = /^[A-Ha-h]+$/.test(a)
        ? a.toUpperCase().split('')
        : (onlyLetters.test(a) ? a.toUpperCase().replace(/[^A-H]/g, '').split('') : []);
      for (let i = 0; i < opts.length; i++) {
        if (idx.includes(i)) continue;
        const letter = String.fromCharCode(65 + i);
        const opt = opts[i];
        if (!opt) continue;
        if (letters.includes(letter)) { idx.push(i); continue; }
        if (a.startsWith(letter + '.') || a.startsWith(letter + '、') || a.startsWith(letter + ':') || a.startsWith(letter + ')')) { idx.push(i); continue; }
        if (a.length >= 2 && (opt.includes(a) || a.includes(opt))) { idx.push(i); continue; }
        if (opt === a) idx.push(i);
      }
    }
    return idx;
  }

  // 清空当前已勾选的选项(重做时避免旧答案残留叠加)
  // 必须连「答案隐藏域 + check_answer 选中标记」一起清:
  // 只清真控件时,重做场景里残留的 answer<qid>/check_answer 会让 choicePicked 误判
  // 「这题已经选好了」而跳过点击,旧式 checkbox 页面就一直是空勾状态。
  function clearCurrent(el) {
    // 真控件直接改 checked,不要 click:老式页面的 click 处理器是 toggle 语义
    // (inp.checked = !inp.checked),点一下会被它自己翻回去,清不干净。
    el.querySelectorAll('input[type=radio], input[type=checkbox]').forEach((inp) => {
      try { if (inp.checked) inp.checked = false; } catch (e) { /* ignore */ }
    });
    try {
      const doc = el.ownerDocument || document;
      const qids = new Set();
      el.querySelectorAll('li[qid]').forEach((n) => qids.add(n.getAttribute('qid')));
      qids.forEach((qid) => {
        if (!qid) return;
        const hid = doc.getElementById('answer' + qid);
        if (hid) hid.value = '';
      });
    } catch (e) { /* ignore */ }
    try {
      el.querySelectorAll('.check_answer').forEach((n) => { n.classList.remove('check_answer'); });
    } catch (e) { /* ignore */ }
  }

  /* ==================== 网页 AI 启动关卡 ==================== */
  // 启用网页 AI 时,答题任务开始前先把 AI 页拉起来、等桥在线,再放行答题。
  // 返回 true=可以答题;false=未就绪(调用方应跳过本轮答题,不要空跑超时)。
  async function webAiStartupGate() {
    if (!CONFIG.webAiEnabled) return true;
    const base = (CONFIG.webAiRelay || 'http://127.0.0.1:8790').replace(/\/$/, '');
    let site = '';
    try { site = new URL(CONFIG.webAiUrl).host; } catch (e) { return true; }
    // 一次探测同时区分「中转服务没开」和「桥不在线」—— 两者的解决动作完全不同
    const probe = async () => {
      try {
        const o = JSON.parse(await cxFetch(base + '/api/webai/status', { timeout: 5000 }));
        return { serverUp: true, bridgeUp: !!(o.ok && Array.isArray(o.sites) && o.sites.some((s) => s.host === site)) };
      } catch (e) { return { serverUp: false, bridgeUp: false }; }
    };
    let st = await probe();
    if (st.bridgeUp) { log(`🔗 网页 AI 桥已在线(${site}),直接开始答题`, 'ok'); return true; }
    if (!st.serverUp) {
      log(`⚠ ${RELAY_DOWN_HINT}`, 'err');
      return false;   // 服务没开,开 AI 页也没用,不空等 90s
    }
    log(`🚀 先打开网页 AI 页面(${site}),等它就绪后开始答题...`, 'info');
    // 走到这里说明桥确实不在线(页面没开或没装桥),这一窗必须真开,不能被去重挡掉
    try { openWebAI(true); } catch (e) { /* 非手势弹窗可能被拦,用户手动打开也一样 */ }
    const deadline = Date.now() + 90000;
    let lastLog = 0;
    while (Date.now() < deadline) {
      await sleep(3);   // sleep 单位是秒
      if (PAUSED) return false;   // 等待期间用户点了暂停,放弃本轮
      st = await probe();
      if (st.bridgeUp) { log(`🔗 网页 AI 桥已就绪(${site}),开始答题`, 'ok'); return true; }
      if (!st.serverUp) {
        log(`⚠ 中转服务被关掉了(黑窗口没了)。${RELAY_DOWN_HINT},再点「开始」重试`, 'err');
        return false;
      }
      if (Date.now() - lastLog > 15000) {
        lastLog = Date.now();
        log(`⏳ 仍在等网页 AI 页面就绪(需已打开且登录、标签页保持开着,自动开窗被拦时请手动打开)...`, 'warn');
      }
    }
    log('⚠ 等了 90s 网页 AI 桥仍未上线,本轮不开始答题(确认页面已打开且登录后,点「开始」重试)', 'warn');
    return false;
  }
  /* ==================== 字体加密解密(Canvas 字形比对 v2) ====================
   * v1.7.0 重写:拿到用户真实加密字体(cxsecret-font.ttf)后离线验证确认——
   *   1) 加密字体基于【黑体】,早期改成 serif(宋体)是错的,实测 simhei 误差约为 simsun 的一半;
   *   2) 36px 位图比对几乎全错(17/39),96px + 一级字库(3755字) + 黑体可达 36/39(92%);
   *   3) 老候选字表(499字)缺"援/犯/臭/氢/氧/硫/察"等安全化学字,是长期解不出的主因。
   * 策略:两阶段比对——32px 粗筛 Top60 + 96px 黑体精排,候选字库渲染一次全局共享。
   * 形近字(铁/跌、氧/氨)无法百分百区分,标记低置信度,让 AI 靠上下文纠正。
   */
  const FONT_NAME = 'cxfontdec';

  // GB2312 一级字库(3755 个最常用汉字)+ 原专业字表。离线实测覆盖这套题全部正确字。
    const GB2312_L1 =
    '啊阿埃挨哎唉哀皑癌蔼矮艾碍爱隘鞍氨安俺按暗岸胺案肮昂盎凹敖熬翱袄傲奥懊澳芭捌扒叭吧笆八疤巴拔跋靶把耙坝霸罢爸白柏百摆佰败拜稗斑班搬扳般颁板版扮拌伴瓣半办绊邦帮梆' +
    '榜膀绑棒磅蚌镑傍谤苞胞包褒剥薄雹保堡饱宝抱报暴豹鲍爆杯碑悲卑北辈背贝钡倍狈备惫焙被奔苯本笨崩绷甭泵蹦迸逼鼻比鄙笔彼碧蓖蔽毕毙毖币庇痹闭敝弊必辟壁臂避陛鞭边编贬扁' +
    '便变卞辨辩辫遍标彪膘表鳖憋别瘪彬斌濒滨宾摈兵冰柄丙秉饼炳病并玻菠播拨钵波博勃搏铂箔伯帛舶脖膊渤泊驳捕卜哺补埠不布步簿部怖擦猜裁材才财睬踩采彩菜蔡餐参蚕残惭惨灿苍' +
    '舱仓沧藏操糙槽曹草厕策侧册测层蹭插叉茬茶查碴搽察岔差诧拆柴豺搀掺蝉馋谗缠铲产阐颤昌猖场尝常长偿肠厂敞畅唱倡超抄钞朝嘲潮巢吵炒车扯撤掣彻澈郴臣辰尘晨忱沉陈趁衬撑称' +
    '城橙成呈乘程惩澄诚承逞骋秤吃痴持匙池迟弛驰耻齿侈尺赤翅斥炽充冲虫崇宠抽酬畴踌稠愁筹仇绸瞅丑臭初出橱厨躇锄雏滁除楚础储矗搐触处揣川穿椽传船喘串疮窗幢床闯创吹炊捶锤' +
    '垂春椿醇唇淳纯蠢戳绰疵茨磁雌辞慈瓷词此刺赐次聪葱囱匆从丛凑粗醋簇促蹿篡窜摧崔催脆瘁粹淬翠村存寸磋撮搓措挫错搭达答瘩打大呆歹傣戴带殆代贷袋待逮怠耽担丹单郸掸胆旦氮' +
    '但惮淡诞弹蛋当挡党荡档刀捣蹈倒岛祷导到稻悼道盗德得的蹬灯登等瞪凳邓堤低滴迪敌笛狄涤翟嫡抵底地蒂第帝弟递缔颠掂滇碘点典靛垫电佃甸店惦奠淀殿碉叼雕凋刁掉吊钓调跌爹碟' +
    '蝶迭谍叠丁盯叮钉顶鼎锭定订丢东冬董懂动栋侗恫冻洞兜抖斗陡豆逗痘都督毒犊独读堵睹赌杜镀肚度渡妒端短锻段断缎堆兑队对墩吨蹲敦顿囤钝盾遁掇哆多夺垛躲朵跺舵剁惰堕蛾峨鹅' +
    '俄额讹娥恶厄扼遏鄂饿恩而儿耳尔饵洱二贰发罚筏伐乏阀法珐藩帆番翻樊矾钒繁凡烦反返范贩犯饭泛坊芳方肪房防妨仿访纺放菲非啡飞肥匪诽吠肺废沸费芬酚吩氛分纷坟焚汾粉奋份忿' +
    '愤粪丰封枫蜂峰锋风疯烽逢冯缝讽奉凤佛否夫敷肤孵扶拂辐幅氟符伏俘服浮涪福袱弗甫抚辅俯釜斧脯腑府腐赴副覆赋复傅付阜父腹负富讣附妇缚咐噶嘎该改概钙盖溉干甘杆柑竿肝赶感' +
    '秆敢赣冈刚钢缸肛纲岗港杠篙皋高膏羔糕搞镐稿告哥歌搁戈鸽胳疙割革葛格蛤阁隔铬个各给根跟耕更庚羹埂耿梗工攻功恭龚供躬公宫弓巩汞拱贡共钩勾沟苟狗垢构购够辜菇咕箍估沽孤' +
    '姑鼓古蛊骨谷股故顾固雇刮瓜剐寡挂褂乖拐怪棺关官冠观管馆罐惯灌贯光广逛瑰规圭硅归龟闺轨鬼诡癸桂柜跪贵刽辊滚棍锅郭国果裹过哈骸孩海氦亥害骇酣憨邯韩含涵寒函喊罕翰撼捍' +
    '旱憾悍焊汗汉夯杭航壕嚎豪毫郝好耗号浩呵喝荷菏核禾和何合盒貉阂河涸赫褐鹤贺嘿黑痕很狠恨哼亨横衡恒轰哄烘虹鸿洪宏弘红喉侯猴吼厚候后呼乎忽瑚壶葫胡蝴狐糊湖弧虎唬护互沪' +
    '户花哗华猾滑画划化话槐徊怀淮坏欢环桓还缓换患唤痪豢焕涣宦幻荒慌黄磺蝗簧皇凰惶煌晃幌恍谎灰挥辉徽恢蛔回毁悔慧卉惠晦贿秽会烩汇讳诲绘荤昏婚魂浑混豁活伙火获或惑霍货祸' +
    '击圾基机畸稽积箕肌饥迹激讥鸡姬绩缉吉极棘辑籍集及急疾汲即嫉级挤几脊己蓟技冀季伎祭剂悸济寄寂计记既忌际妓继纪嘉枷夹佳家加荚颊贾甲钾假稼价架驾嫁歼监坚尖笺间煎兼肩艰' +
    '奸缄茧检柬碱硷拣捡简俭剪减荐槛鉴践贱见键箭件健舰剑饯渐溅涧建僵姜将浆江疆蒋桨奖讲匠酱降蕉椒礁焦胶交郊浇骄娇嚼搅铰矫侥脚狡角饺缴绞剿教酵轿较叫窖揭接皆秸街阶截劫节' +
    '桔杰捷睫竭洁结解姐戒藉芥界借介疥诫届巾筋斤金今津襟紧锦仅谨进靳晋禁近烬浸尽劲荆兢茎睛晶鲸京惊精粳经井警景颈静境敬镜径痉靖竟竞净炯窘揪究纠玖韭久灸九酒厩救旧臼舅咎' +
    '就疚鞠拘狙疽居驹菊局咀矩举沮聚拒据巨具距踞锯俱句惧炬剧捐鹃娟倦眷卷绢撅攫抉掘倔爵觉决诀绝均菌钧军君峻俊竣浚郡骏喀咖卡咯开揩楷凯慨刊堪勘坎砍看康慷糠扛抗亢炕考拷烤' +
    '靠坷苛柯棵磕颗科壳咳可渴克刻客课肯啃垦恳坑吭空恐孔控抠口扣寇枯哭窟苦酷库裤夸垮挎跨胯块筷侩快宽款匡筐狂框矿眶旷况亏盔岿窥葵奎魁傀馈愧溃坤昆捆困括扩廓阔垃拉喇蜡腊' +
    '辣啦莱来赖蓝婪栏拦篮阑兰澜谰揽览懒缆烂滥琅榔狼廊郎朗浪捞劳牢老佬姥酪烙涝勒乐雷镭蕾磊累儡垒擂肋类泪棱楞冷厘梨犁黎篱狸离漓理李里鲤礼莉荔吏栗丽厉励砾历利傈例俐痢立' +
    '粒沥隶力璃哩俩联莲连镰廉怜涟帘敛脸链恋炼练粮凉梁粱良两辆量晾亮谅撩聊僚疗燎寥辽潦了撂镣廖料列裂烈劣猎琳林磷霖临邻鳞淋凛赁吝拎玲菱零龄铃伶羚凌灵陵岭领另令溜琉榴硫' +
    '馏留刘瘤流柳六龙聋咙笼窿隆垄拢陇楼娄搂篓漏陋芦卢颅庐炉掳卤虏鲁麓碌露路赂鹿潞禄录陆戮驴吕铝侣旅履屡缕虑氯律率滤绿峦挛孪滦卵乱掠略抡轮伦仑沦纶论萝螺罗逻锣箩骡裸落' +
    '洛骆络妈麻玛码蚂马骂嘛吗埋买麦卖迈脉瞒馒蛮满蔓曼慢漫谩芒茫盲氓忙莽猫茅锚毛矛铆卯茂冒帽貌贸么玫枚梅酶霉煤没眉媒镁每美昧寐妹媚门闷们萌蒙檬盟锰猛梦孟眯醚靡糜迷谜弥' +
    '米秘觅泌蜜密幂棉眠绵冕免勉娩缅面苗描瞄藐秒渺庙妙蔑灭民抿皿敏悯闽明螟鸣铭名命谬摸摹蘑模膜磨摩魔抹末莫墨默沫漠寞陌谋牟某拇牡亩姆母墓暮幕募慕木目睦牧穆拿哪呐钠那娜' +
    '纳氖乃奶耐奈南男难囊挠脑恼闹淖呢馁内嫩能妮霓倪泥尼拟你匿腻逆溺蔫拈年碾撵捻念娘酿鸟尿捏聂孽啮镊镍涅您柠狞凝宁拧泞牛扭钮纽脓浓农弄奴努怒女暖虐疟挪懦糯诺哦欧鸥殴藕' +
    '呕偶沤啪趴爬帕怕琶拍排牌徘湃派攀潘盘磐盼畔判叛乓庞旁耪胖抛咆刨炮袍跑泡呸胚培裴赔陪配佩沛喷盆砰抨烹澎彭蓬棚硼篷膨朋鹏捧碰坯砒霹批披劈琵毗啤脾疲皮匹痞僻屁譬篇偏片' +
    '骗飘漂瓢票撇瞥拼频贫品聘乒坪苹萍平凭瓶评屏坡泼颇婆破魄迫粕剖扑铺仆莆葡菩蒲埔朴圃普浦谱曝瀑期欺栖戚妻七凄漆柒沏其棋奇歧畦崎脐齐旗祈祁骑起岂乞企启契砌器气迄弃汽泣' +
    '讫掐恰洽牵扦钎铅千迁签仟谦乾黔钱钳前潜遣浅谴堑嵌欠歉枪呛腔羌墙蔷强抢橇锹敲悄桥瞧乔侨巧鞘撬翘峭俏窍切茄且怯窃钦侵亲秦琴勤芹擒禽寝沁青轻氢倾卿清擎晴氰情顷请庆琼穷' +
    '秋丘邱球求囚酋泅趋区蛆曲躯屈驱渠取娶龋趣去圈颧权醛泉全痊拳犬券劝缺炔瘸却鹊榷确雀裙群然燃冉染瓤壤攘嚷让饶扰绕惹热壬仁人忍韧任认刃妊纫扔仍日戎茸蓉荣融熔溶容绒冗揉' +
    '柔肉茹蠕儒孺如辱乳汝入褥软阮蕊瑞锐闰润若弱撒洒萨腮鳃塞赛三叁伞散桑嗓丧搔骚扫嫂瑟色涩森僧莎砂杀刹沙纱傻啥煞筛晒珊苫杉山删煽衫闪陕擅赡膳善汕扇缮墒伤商赏晌上尚裳梢' +
    '捎稍烧芍勺韶少哨邵绍奢赊蛇舌舍赦摄射慑涉社设砷申呻伸身深娠绅神沈审婶甚肾慎渗声生甥牲升绳省盛剩胜圣师失狮施湿诗尸虱十石拾时什食蚀实识史矢使屎驶始式示士世柿事拭誓' +
    '逝势是嗜噬适仕侍释饰氏市恃室视试收手首守寿授售受瘦兽蔬枢梳殊抒输叔舒淑疏书赎孰熟薯暑曙署蜀黍鼠属术述树束戍竖墅庶数漱恕刷耍摔衰甩帅栓拴霜双爽谁水睡税吮瞬顺舜说硕' +
    '朔烁斯撕嘶思私司丝死肆寺嗣四伺似饲巳松耸怂颂送宋讼诵搜艘擞嗽苏酥俗素速粟僳塑溯宿诉肃酸蒜算虽隋随绥髓碎岁穗遂隧祟孙损笋蓑梭唆缩琐索锁所塌他它她塔獭挞蹋踏胎苔抬台' +
    '泰酞太态汰坍摊贪瘫滩坛檀痰潭谭谈坦毯袒碳探叹炭汤塘搪堂棠膛唐糖倘躺淌趟烫掏涛滔绦萄桃逃淘陶讨套特藤腾疼誊梯剔踢锑提题蹄啼体替嚏惕涕剃屉天添填田甜恬舔腆挑条迢眺跳' +
    '贴铁帖厅听烃汀廷停亭庭挺艇通桐酮瞳同铜彤童桶捅筒统痛偷投头透凸秃突图徒途涂屠土吐兔湍团推颓腿蜕褪退吞屯臀拖托脱鸵陀驮驼椭妥拓唾挖哇蛙洼娃瓦袜歪外豌弯湾玩顽丸烷完' +
    '碗挽晚皖惋宛婉万腕汪王亡枉网往旺望忘妄威巍微危韦违桅围唯惟为潍维苇萎委伟伪尾纬未蔚味畏胃喂魏位渭谓尉慰卫瘟温蚊文闻纹吻稳紊问嗡翁瓮挝蜗涡窝我斡卧握沃巫呜钨乌污诬' +
    '屋无芜梧吾吴毋武五捂午舞伍侮坞戊雾晤物勿务悟误昔熙析西硒矽晰嘻吸锡牺稀息希悉膝夕惜熄烯溪汐犀檄袭席习媳喜铣洗系隙戏细瞎虾匣霞辖暇峡侠狭下厦夏吓掀锨先仙鲜纤咸贤衔' +
    '舷闲涎弦嫌显险现献县腺馅羡宪陷限线相厢镶香箱襄湘乡翔祥详想响享项巷橡像向象萧硝霄削哮嚣销消宵淆晓小孝校肖啸笑效楔些歇蝎鞋协挟携邪斜胁谐写械卸蟹懈泄泻谢屑薪芯锌欣' +
    '辛新忻心信衅星腥猩惺兴刑型形邢行醒幸杏性姓兄凶胸匈汹雄熊休修羞朽嗅锈秀袖绣墟戌需虚嘘须徐许蓄酗叙旭序畜恤絮婿绪续轩喧宣悬旋玄选癣眩绚靴薛学穴雪血勋熏循旬询寻驯巡' +
    '殉汛训讯逊迅压押鸦鸭呀丫芽牙蚜崖衙涯雅哑亚讶焉咽阉烟淹盐严研蜒岩延言颜阎炎沿奄掩眼衍演艳堰燕厌砚雁唁彦焰宴谚验殃央鸯秧杨扬佯疡羊洋阳氧仰痒养样漾邀腰妖瑶摇尧遥窑' +
    '谣姚咬舀药要耀椰噎耶爷野冶也页掖业叶曳腋夜液一壹医揖铱依伊衣颐夷遗移仪胰疑沂宜姨彝椅蚁倚已乙矣以艺抑易邑屹亿役臆逸肄疫亦裔意毅忆义益溢诣议谊译异翼翌绎茵荫因殷音' +
    '阴姻吟银淫寅饮尹引隐印英樱婴鹰应缨莹萤营荧蝇迎赢盈影颖硬映哟拥佣臃痈庸雍踊蛹咏泳涌永恿勇用幽优悠忧尤由邮铀犹油游酉有友右佑釉诱又幼迂淤于盂榆虞愚舆余俞逾鱼愉渝渔' +
    '隅予娱雨与屿禹宇语羽玉域芋郁吁遇喻峪御愈欲狱育誉浴寓裕预豫驭鸳渊冤元垣袁原援辕园员圆猿源缘远苑愿怨院曰约越跃钥岳粤月悦阅耘云郧匀陨允运蕴酝晕韵孕匝砸杂栽哉灾宰载' +
    '再在咱攒暂赞赃脏葬遭糟凿藻枣早澡蚤躁噪造皂灶燥责择则泽贼怎增憎曾赠扎喳渣札轧铡闸眨栅榨咋乍炸诈摘斋宅窄债寨瞻毡詹粘沾盏斩辗崭展蘸栈占战站湛绽樟章彰漳张掌涨杖丈帐' +
    '账仗胀瘴障招昭找沼赵照罩兆肇召遮折哲蛰辙者锗蔗这浙珍斟真甄砧臻贞针侦枕疹诊震振镇阵蒸挣睁征狰争怔整拯正政帧症郑证芝枝支吱蜘知肢脂汁之织职直植殖执值侄址指止趾只旨' +
    '纸志挚掷至致置帜峙制智秩稚质炙痔滞治窒中盅忠钟衷终种肿重仲众舟周州洲诌粥轴肘帚咒皱宙昼骤珠株蛛朱猪诸诛逐竹烛煮拄瞩嘱主著柱助蛀贮铸筑住注祝驻抓爪拽专砖转撰赚篆桩' +
    '庄装妆撞壮状椎锥追赘坠缀谆准捉拙卓桌琢茁酌啄着灼浊兹咨资姿滋淄孜紫仔籽滓子自渍字鬃棕踪宗综总纵邹走奏揍租足卒族祖诅阻组钻纂嘴醉最罪尊遵昨左佐柞做作坐座';

  const COMMON_CHARS =
    '熵焓玻兹曼卡诺循环绝热力温压容热传导辐射温度熵增原理定律过程状态系统孤立自发可逆不可逆微观宏观统计概率' +
    '分予原离电子质子中子原子核素同位元素化合解液浓度摩尔阿伏伽德罗常数焦耳焦耳热功内能做功转化守恒能量' +
    '真空介质容感阻电压流频率周期波振相位谐阻尼折射反射干涉衍射偏振散射光速电磁场磁感应' +
    '惯性参照系时空坐标伽利略洛伦兹闵可夫斯基质能相对论效应尺缩钟慢' +
    '微积分导微积分极限收敛发散级数矩阵向量张量方程函数变量参数系数幂指数对数三角' +
    '概率方差期望分布正态泊松二项均匀离散连续随机事件样本估计' +
    '氧氢氮碳硫磷氯钠钾钙镁铝铁铜锌银金硅硼氟溴碘氦氖氩氪' +
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' +
    'αβγδεζηθικλμνξοπρστυφχψωΓΔΘΛΞΠΣΦΨΩ' +
    '，。、；：？！“”‘’（）《》〈〉【】[]{}·—…%＋－×÷＝√∝≈≠≤≥∞∑∫∂∇°±';

  // 最终候选集:去重保序。GB2312 字库已覆盖绝大多数,专业字/符号作补充。
  const CANDIDATES = (function () {
    const seen = new Set();
    const out = [];
    for (const ch of (GB2312_L1 + COMMON_CHARS)) {
      if (seen.has(ch)) continue;
      seen.add(ch);
      out.push(ch);
    }
    return out;
  })();

  let _fontCanvas = null;
  let _fontCtx = null;
  function getFontCtx(size) {
    if (!_fontCanvas) {
      _fontCanvas = document.createElement('canvas');
      _fontCtx = _fontCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (_fontCanvas.width !== size) { _fontCanvas.width = size; _fontCanvas.height = size; }
    return _fontCtx;
  }

  // 用指定字体渲染一个字符,返回二值化字形指纹
  function glyphBits(ch, fontName, size) {
    const S = size || 120;
    const ctx = getFontCtx(S);
    ctx.clearRect(0, 0, S, S);
    ctx.font = Math.round(S * 0.8) + 'px ' + (fontName || FONT_NAME);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, S / 2, S / 2 + 2);
    const d = ctx.getImageData(0, 0, S, S).data;
    let s = '';
    for (let i = 3; i < d.length; i += 4) s += d[i] > 110 ? '1' : '0';
    return s;
  }

  function hamming(a, b) {
    let n = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
    return n;
  }

  // 扫描所有 <style> 和 styleSheets 里的 @font-face base64
  function collectFontBase64(win) {
    const out = [];
    const fromText = (t) => {
      if (!t || (t.indexOf('@font-face') < 0 && t.indexOf('base64,') < 0)) return;
      const re = /base64\s*,\s*([A-Za-z0-9+/=]{200,})/g;
      let m;
      while ((m = re.exec(t))) out.push(m[1]);
    };
    try {
      const styles = win.document.querySelectorAll('style');
      for (const st of styles) fromText(st.textContent || '');
    } catch (e) { /* ignore */ }
    try {
      const sheets = win.document.styleSheets || [];
      for (let i = 0; i < sheets.length; i++) {
        let rules;
        try { rules = sheets[i].cssRules; } catch (e) { continue; }
        if (!rules) continue;
        for (let j = 0; j < rules.length; j++) if (rules[j].cssText) fromText(rules[j].cssText);
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  function extractFontBase64(win) {
    const list = collectFontBase64(win);
    if (!list.length) return null;
    let best = list[0];
    for (const b of list) if (b.length > best.length) best = b;
    return best;
  }

  const _fontMap = new Map();   // 加密码点 -> 真实字符
  const _fontDiag = {
    base64Found: false, base64Len: 0, fontLoaded: false, targetCount: 0,
    resolvedCount: 0, samples: [], error: ''
  };

  function applyDecryptText(text) {
    let t = String(text || '');
    if (!_fontMap.size || !t) return t;
    let out = '';
    let changed = false;
    for (const ch of t) {
      const r = _fontMap.get(ch);
      if (r !== undefined && r !== ch) { out += r; changed = true; }
      else out += ch;
    }
    return changed ? out : t;
  }

  // 递归收集所有 iframe 里含加密字体的 window(题目可能在任意深度的 iframe)
  function findFontWindows(rootWin, depth, seen, out) {
    if (!rootWin || depth > 6) return out;
    try { if (seen.has(rootWin)) return out; seen.add(rootWin); } catch (e) { return out; }
    try {
      if (rootWin.document.querySelector('.font-cxsecret') || collectFontBase64(rootWin).length) {
        out.push(rootWin);
      }
    } catch (e) { /* ignore */ }
    try {
      const frames = Array.from(rootWin.document.querySelectorAll('iframe'));
      for (const f of frames) {
        let w = null;
        try { w = f.contentWindow; } catch (e) { continue; }
        findFontWindows(w, depth + 1, seen, out);
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  async function decodeFont(win, rootEl) {
    _fontDiag.error = '';
    // 先在传入 win 找;找不到则递归所有 iframe(字体可能在更深的 doHomeWorkNew 层)
    let fontWin = null;
    let b64 = extractFontBase64(win);
    if (b64) fontWin = win;
    if (!b64) {
      const wins = findFontWindows(win || window, 0, new Set(), []);
      for (const w of wins) {
        const b = extractFontBase64(w);
        if (b) { b64 = b; fontWin = w; break; }
      }
    }
    _fontDiag.base64Found = !!b64;
    _fontDiag.base64Len = b64 ? b64.length : 0;
    if (!b64) {
      _fontDiag.error = '未找到字体base64(内联或所有iframe都没有)';
      log('🔍 字体诊断:未找到内联base64字体(可能外链或其他加密方式)', 'warn');
      try { if (typeof probeOn === 'function' && probeOn() && typeof sendProbe === 'function') setTimeout(() => { try { sendProbe('font-no-base64'); } catch (e) {} }, 300); } catch (e) {}
      return false;
    }
    log(`🔍 字体诊断:已提取字体base64(${b64.length}字符),正在加载...`, 'info');
    try {
      const ff = new FontFace(FONT_NAME, 'url(data:font/ttf;base64,' + b64 + ')');
      document.fonts.add(ff);
      await ff.load();
      _fontDiag.fontLoaded = true;
    } catch (e) { _fontDiag.error = '字体加载失败: ' + (e.message || e); log('🔍 字体诊断:字体加载失败: ' + (e.message || e), 'warn'); return false; }

    // 收集乱码目标:优先字体所在文档的 .font-cxsecret 元素,再从题目容器正文收 CJK
    const scanDoc = fontWin && fontWin.document ? fontWin : win;
    const els = Array.from(scanDoc.document.querySelectorAll('.font-cxsecret'));
    const targets = new Set();
    els.forEach((el) => { for (const ch of String(el.textContent || '')) targets.add(ch); });
    if (!targets.size) {
      const scope = (fontWin && fontWin.document && fontWin.document.body) || rootEl || win.document.body;
      const txt = String(scope && (scope.innerText || scope.textContent) || '');
      for (const ch of txt) {
        const c = ch.codePointAt(0);
        if (c >= 0x3400 && c <= 0x9FFF) targets.add(ch);
        if (targets.size >= 1000) break;
      }
      if (targets.size) log(`🔍 字体诊断:从正文收集到 ${targets.size} 个 CJK 候选`, 'info');
    }
    if (!targets.size) { log('🔍 字体诊断:没有目标字符,跳过', 'warn'); return false; }

    // ===== 两阶段字形比对 =====
    // 阶段1:32px 粗筛。候选字库指纹渲染一次,全局共享。
    const S1 = 40, S2 = 120, KEEP = 60;
    log(`🔓 字体解密:预处理 ${CANDIDATES.length} 个候选字(黑体粗筛)...`, 'info');
    const coarseBits = [];
    const t0 = Date.now();
    for (const ch of CANDIDATES) {
      try { coarseBits.push([ch, glyphBits(ch, 'sans-serif', S1)]); } catch (e) { /* ignore */ }
      if (Date.now() - t0 > 20000) { log('字体解密:候选渲染超时,用已渲染部分继续', 'warn'); break; }
    }

    const resolved = new Map();   // target -> { ch, conf, dist }
    for (const target of targets) {
      try {
        const t1 = glyphBits(target, FONT_NAME, S1);
        // 粗筛取最近的 KEEP 个
        const scored = [];
        for (const [ch, bits] of coarseBits) scored.push([hamming(t1, bits), ch]);
        scored.sort((a, b) => a[0] - b[0]);
        const shortlist = scored.slice(0, KEEP);
        // 精排:96px 黑体(实测黑体最接近加密字体)
        const t2 = glyphBits(target, FONT_NAME, S2);
        let best = null, bestD = Infinity, secondD = Infinity;
        for (const [, ch] of shortlist) {
          const d = hamming(t2, glyphBits(ch, 'sans-serif', S2));
          if (d < bestD) { secondD = bestD; bestD = d; best = ch; }
          else if (d < secondD) secondD = d;
        }
        if (!best) continue;
        const total = t2.length || 1;
        // 置信度:距离越小越高;与次近拉开差距越高。形近字(铁/跌)差距小→低置信,留给 AI 纠正。
        const conf = Math.max(0, 1 - bestD / total) * (secondD > bestD ? Math.min(1, (secondD - bestD) / (total * 0.02)) : 0.6);
        // 只采纳足够接近的(96px+黑体 下正确字 dist 通常 < 总位数的 20%)
        if (bestD <= total * 0.22) resolved.set(target, { ch: best, conf, dist: bestD });
      } catch (e) { /* ignore */ }
    }

    // 剔除"没被加密的正常字":加密字体下字形与自身黑体/宋体渲染一致 → 正常字,不映射
    let removed = 0;
    for (const [ch] of Array.from(resolved)) {
      try {
        const t2 = glyphBits(ch, FONT_NAME, 60);
        const selfDist = Math.min(hamming(t2, glyphBits(ch, 'sans-serif', 60)), hamming(t2, glyphBits(ch, 'serif', 60)));
        if (selfDist <= Math.floor(t2.length * 0.05)) { resolved.delete(ch); removed++; }
      } catch (e) { /* ignore */ }
    }
    if (removed) log(`🔍 字体诊断:剔除 ${removed} 个未加密正常字`, 'info');
    _fontDiag.targetCount = targets.size;
    _fontDiag.resolvedCount = resolved.size;

    if (!resolved.size) {
      log('🔍 字体诊断:0 个字符匹配成功,跳过自动作答', 'warn');
      _fontDiag.error = '0 个字符匹配成功';
      try { if (typeof probeOn === 'function' && probeOn() && typeof sendProbe === 'function') setTimeout(() => { try { sendProbe('font-no-match'); } catch (e) {} }, 300); } catch (e) {}
      return false;
    }

    _fontDiag.samples = [];
    let lowConf = 0, changed = 0, sample = '';
    for (const [t, r] of resolved) {
      _fontMap.set(t, r.ch);
      if (r.conf < 0.6) lowConf++;
      if (t !== r.ch) { changed++; if (sample.length < 160) sample += t + '→' + r.ch + ' '; }
      if (_fontDiag.samples.length < 24) {
        _fontDiag.samples.push({
          cp: 'U+' + String(t).codePointAt(0).toString(16).toUpperCase().padStart(4, '0'),
          to: r.ch, dist: r.dist, conf: Math.round((r.conf || 0) * 100) / 100,
          bits: glyphBits(t, FONT_NAME, S2)
        });
      }
    }
    log(`🔓 字体解密完成,还原 ${resolved.size}/${targets.size} 个字符(黑体比对;仅用于发题,页面显示不受影响)` +
      (lowConf ? `,其中 ${lowConf} 个为低置信(形近字,AI 会按上下文纠正)` : ''), 'ok');
    log(`🔍 字体诊断:实际改动 ${changed} 个字符` + (sample ? ',前几个: ' + sample.trim() : ' (0 表示全是正常字)'), 'info');
    if (changed === 0) {
      try { if (typeof probeOn === 'function' && probeOn() && typeof sendProbe === 'function') setTimeout(() => { try { sendProbe('font-changed-zero'); } catch (e) {} }, 300); } catch (e) {}
    }
    return true;
  }
  /* ==================== 自动更新检测(仅在远端版本更高时刷新) ==================== */
  function verParts(v) {
    return String(v || '0').split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  }
  function verGreater(a, b) {
    const x = verParts(a), y = verParts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const p = x[i] || 0, q = y[i] || 0;
      if (p > q) return true;
      if (p < q) return false;
    }
    return false;
  }
  function updateGuard() {
    try { return Number(GM_getValue('cxUpdateTryAt', 0)) || 0; } catch (e) { return 0; }
  }
  function markUpdateTry(t) {
    try { GM_setValue('cxUpdateTryAt', t); } catch (e) { /* ignore */ }
  }
  function startAutoUpdater() {
    setInterval(async () => {
      try {
        if (PAUSED || running) return; // 有任务进行中不打断
        const myV = (typeof GM_info !== 'undefined' && GM_info.script) ? GM_info.script.version : '0';
        const text = await cxFetch('https://cdn.jsdelivr.net/gh/None-wu/courseauto@main/version.json', { timeout: 10000 });
        // 有些编辑器会在 UTF-8 文件头写 BOM,JSON.parse 会直接抛错 → 先剥掉再解析
        const obj = JSON.parse(String(text || '').replace(/^\uFEFF/, '').trim());
        const remoteV = String(obj.v || '');
        if (!remoteV || !verGreater(remoteV, myV)) return;   // 同版本或更低:不动
        // 冷却 6 小时:上次刷新后仍是旧版本,说明更新没装成功,不再反复刷新
        if (Date.now() - updateGuard() < 6 * 3600 * 1000) return;
        log(`🔄 检测到新版本 v${remoteV}(当前 v${myV}),页面即将自动刷新以加载新版...`, 'warn');
        markUpdateTry(Date.now());
        await sleep(3);
        location.reload();
      } catch (e) { /* 服务器不在线则忽略 */ }
    }, 5 * 60 * 1000);
  }
  /* ==================== 题目提取 ==================== */
  // 章节测验(.TiMu 容器)
  // 题干兜底链(不同版本/不同题型 DOM 不一样)
  function pickTitleHtml(el) {
    const sels = ['.mark_name', '.Zy_TItle .clearfix', '.Zy_TItle', '.clearfix .fontLabel', '.fontLabel',
      '.question-title', '.q-title', '.timu', 'h3', 'h2'];
    for (const s of sels) {
      const n = el.querySelector(s);
      if (n && clean(n.innerHTML)) return n.innerHTML;
    }
    // 最后兜底:去掉选项区后的整块文本
    const clone = el.cloneNode(true);
    clone.querySelectorAll('ul, ol, .answer_p, .answerBg, textarea, input, .btn, button').forEach((n) => n.remove());
    return clone.innerHTML;
  }

  // 选项兜底链(li 类容器要去掉序号前缀和隐藏 input,否则会把"A、"混进选项文本)
  function optText(node) {
    const c = node.cloneNode(true);
    c.querySelectorAll('input, textarea, .num_option, .check_answer, i').forEach((n) => n.remove());
    return clean(c.innerHTML);
  }
  function pickOptions(el) {
    const plain = ['ul li .after', '.answer_p .after', '.option-text', '.after'];
    for (const s of plain) {
      const arr = Array.from(el.querySelectorAll(s)).map((o) => clean(o.innerHTML)).filter(Boolean);
      if (arr.length >= 2) return arr;
    }
    const boxes = ['.answer_p', 'ul li', 'ol li', 'label.option', '.option-item', 'dd'];
    for (const s of boxes) {
      const arr = Array.from(el.querySelectorAll(s)).map(optText).filter(Boolean);
      if (arr.length >= 2) return arr;
    }
    return [];
  }

  // 学习通每题都会渲染题型标记([判断题]/【单选题】…),这是最可靠的题型来源:
  // 选项文字被字体加密时(拿不到"正确/错误"字样)只有它能判出题型
  function typeFromTag(el) {
    let t = '';
    try { t = String(el.textContent || '').slice(0, 90); } catch (e) { return null; }
    const m = t.match(/[\[【(（]\s*(判断题|单选题|多选题|填空题|简答题|论述题|名词解释|计算题)\s*[\]】)）]/);
    if (!m) return null;
    if (m[1] === '判断题') return '3';
    if (m[1] === '单选题') return '0';
    if (m[1] === '多选题') return '1';
    return '2';
  }
  // 题型推断:题型标记 → 选项语义(判断题)→ answertype 隐藏域 → 控件类型
  function inferType(el, options) {
    const tagged = typeFromTag(el);
    if (tagged) return tagged;
    const o = options || [];
    // 选项就是"正确/错误"(或双 radio 的 value 为 true/false、对/错)→ 判断题。
    // 置于隐藏域之前:不同版本 answertype 取值不一(有的判断题给 0/1),按选项语义判最稳。
    const s0 = o.length === 2 ? judgeSideOfText(o[0]) : null;
    const s1 = o.length === 2 ? judgeSideOfText(o[1]) : null;
    if (s0 !== null && s1 !== null && s0 !== s1) return '3';
    let radios = [];
    try { radios = Array.from(el.querySelectorAll('input[type=radio]')); } catch (e) { /* ignore */ }
    if (radios.length === 2) {
      const v0 = judgeSideOfValue(radios[0].value);
      const v1 = judgeSideOfValue(radios[1].value);
      if (v0 !== null && v1 !== null && v0 !== v1) return '3';
    }
    const t = el.querySelector('input[name^=answertype], input[name^=type]');
    if (t && String(t.value) !== '') return String(t.value);
    if (el.querySelector('textarea, .edui-editor, [contenteditable=true]')) return '2';
    if (el.querySelector('input[type=checkbox]')) return '1';
    return '0';
  }

  // 题干/选项里的图片地址单独带一份:题干一旦被 clean 成文本,懒加载图或
  // 不在题干容器里的配图就找不回来了(图片题全靠它送图给 AI)
  function withImgs(el, q) {
    if (!q) return q;
    try {
      const imgs = pickImagesIn(el);
      if (imgs.length) q.titleImg = imgs;
    } catch (e) { /* ignore */ }
    return q;
  }

  function extractQuizQuestion(el) {
    try {
      const text = applyDecryptText(cl(clean(pickTitleHtml(el))));
      if (!text) return null;
      const options = pickOptions(el).map(applyDecryptText);
      return withImgs(el, { question: text, options, type: inferType(el, options) });
    } catch (e) { return null; }
  }
  // 作业页(.questionLi 容器)
  function extractWorkQuestion(el) {
    try {
      const mark = el.querySelector('.mark_name');
      let html = mark ? mark.innerHTML : '';
      const idx = html.indexOf('</span>');
      // .mark_name 里常把题型放在第一个 span 里,先剥掉;剥完为空则退回整块题干
      let text = cl(clean(idx >= 0 ? html.substring(idx + 7) : html));
      if (!text) text = cl(clean(pickTitleHtml(el)));
      text = applyDecryptText(text);
      if (!text) return null;
      const options = pickOptions(el).map(applyDecryptText);
      return withImgs(el, { question: text, options, type: inferType(el, options) });
    } catch (e) { return null; }
  }

  /* ===== 判断题专用:语义归一 + 选项定位 + 点击校验 =====
     判断题是最容易"看起来答了其实没选中"的题型:
     ① 各版本 radio 的 value 不一致(true/false、对/错、A/B),老代码只认 true/false;
     ② 有些版本根本没有 input(div 式选项,靠 JS 加 class),老代码只点 ul li;
     ③ 点 li 不一定能选中 radio(部分版本把点击绑在 label/input 上),老代码点完不校验;
     ④ AI 的答案还可能是 正确/错误/对/错/√/×/T/F/true/false/选项字母/带句号。
     所以这里把"答案"和"选项"都归一成 true/false,再找目标控件点击并校验结果。 */
  function judgeNormText(s) {
    return String(s || '')
      .replace(/^[A-Ha-h][、.．:：)）\s]+/, '')            // 去掉 "A、" 这类序号前缀
      .replace(/[\s。.，,；;！!？?、:："'“”‘’()（）\[\]【】]/g, '')
      .trim();
  }
  function judgeSideOfText(text) {
    const t = judgeNormText(text);
    if (!t) return null;
    if (/^(不正确|不对|不是|错误|错|否|×|✗|false|f|no|n|0)$/i.test(t)) return false;
    if (/^(正确|对|是|√|✓|true|t|yes|y|1)$/i.test(t)) return true;
    if (/^(不正确|不对|不是)/.test(t)) return false;
    if (/^(正确|对|是)/.test(t)) return true;
    if (/错误|不对|不正确|×|✗|false/i.test(t)) return false;
    if (/正确|√|✓|true/i.test(t)) return true;
    // 字母与对错连写("A对"/"A错",序号后面没有分隔符):剥掉首字母再判一次
    const t2 = t.replace(/^[A-Ha-h][、.．:：)）\s]*/, '');
    if (t2 && t2 !== t && /[\u4e00-\u9fa5]/.test(t2)) return judgeSideOfText(t2);
    return null;
  }
  function judgeSideOfValue(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase().replace(/[\s。.]/g, '');
    if (!s) return null;
    if (s === 'true' || s === 't' || s === '1' || s === '对' || s === '正确' || s === '是' || s === '√' || s === 'yes' || s === 'y') return true;
    if (s === 'false' || s === 'f' || s === '0' || s === '错' || s === '错误' || s === '否' || s === '×' || s === 'no' || s === 'n') return false;
    return null;
  }
  // 把 AI 的答案(含选项字母/选项原文/各种写法)归一成 true=正确 / false=错误 / null=判不出
  function judgeDesiredSide(answerArr, options) {
    const opts = options || [];
    for (const raw of answerArr || []) {
      const a = String(raw == null ? '' : raw).trim();
      if (!a) continue;
      const lm = a.match(/^([A-Ha-h])(?:[、.．:：)）]|$)/);
      if (lm) {
        const i = lm[1].toUpperCase().charCodeAt(0) - 65;
        if (opts[i]) { const s = judgeSideOfText(opts[i]); if (s !== null) return s; }
        // 选项文字读不出(字体加密没解开):判断题只有两项,按位置兜底 A=正确、B=错误
        if (i <= 1 && (opts.length === 0 || opts.length === 2)) return i === 0;
      }
      if (opts.length === 2) {   // 答案就是选项原文(对/错)
        const na = judgeNormText(a);
        for (let i = 0; i < 2; i++) {
          if (na && judgeNormText(opts[i]) === na) { const s = judgeSideOfText(opts[i]); if (s !== null) return s; }
        }
      }
      const s = judgeSideOfText(a);
      if (s !== null) return s;
    }
    return null;
  }
  // 取选项的可读文字:必须走字体解密(学习通测验大量使用 font-cxsecret 字体加密,
  // DOM 里的 textContent 是乱码,直接判"正确/错误"永远判不出——这是判断题失效的隐蔽原因)
  function judgeTextOf(node) {
    const raw = String((node && node.textContent) || '');
    let dec = raw;
    try { if (typeof applyDecryptText === 'function') dec = applyDecryptText(raw); } catch (e) { /* ignore */ }
    return dec || raw;
  }
  function judgeSlotSide(node) {
    try {
      const inp = node.querySelector && node.querySelector('input[type=radio], input[type=checkbox], input');
      if (inp) {
        const s = judgeSideOfValue(inp.value);
        if (s !== null) return s;
        const sv = judgeSideOfText(inp.value);     // value="对"/"错"
        if (sv !== null) return sv;
      }
      const s = judgeSideOfText(judgeTextOf(node));
      if (s !== null) return s;
      const lab = node.querySelector && node.querySelector('label');
      if (lab) return judgeSideOfText(judgeTextOf(lab));
    } catch (e) { /* ignore */ }
    return null;
  }
  // 选项容器:把命中节点向上归并到"可点容器",避免点到内层 span 而站点只监听 li/label
  function judgeBoxOf(n) {
    try { return n.closest('li, .answerBg, .answer_p, .option-item, .option, label, dd') || n; } catch (e) { return n; }
  }
  function judgeGroupInputs(scope) {
    try { return Array.from(scope.querySelectorAll('input[type=radio], input[type=checkbox]')); } catch (e) { return []; }
  }
  // 收集判断题的选项容器。
  // 不再依赖固定类名(各版本类名差异大):凡"文字(解密后)或取值能判出对错"的短文本节点都算,
  // 再向上归并成选项容器、去重、只留最内层,按文档顺序排列。li 式 / div 式 / label 式 / √× / true·false 全命中。
  function judgeSlots(el) {
    const boxes = [];
    const add = (n) => { if (n && boxes.indexOf(n) < 0) boxes.push(n); };
    let all = [];
    try { all = Array.from(el.querySelectorAll('*')); } catch (e) { all = []; }
    for (const n of all) {
      if (n.children && n.children.length > 3) continue;      // 深容器(整块题目)不算选项
      const t = judgeNormText(judgeTextOf(n));
      if (!t || t.length > 8) continue;
      if (!/^(正确|对|是|√|✓|错误|错|否|×|✗|true|false|t|f)$/i.test(t)) continue;
      add(judgeBoxOf(n));
    }
    // 控件取值能判出对错的也算(选项文字是图片/加密没解开时,value 仍可能是 true/false、对/错)
    judgeGroupInputs(el).forEach((inp) => {
      if (judgeSideOfValue(inp.value) !== null || judgeSideOfText(inp.value) !== null) add(judgeBoxOf(inp));
    });
    let uniq = boxes.filter((n, i) => boxes.indexOf(n) === i);
    uniq = uniq.filter((n) => !uniq.some((m) => m !== n && n.contains(m)));
    if (uniq.length) {
      uniq.sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
      return uniq.slice(0, 6);
    }
    // 兜底:老式 ul li 结构
    for (const s of ['ul li', '.Zy_ulTop li', 'li.answer_p', '.answerBg', 'dd', 'label']) {
      try { Array.from(el.querySelectorAll(s)).forEach(add); } catch (e) { /* ignore */ }
    }
    return boxes.filter((n) => judgeSlotSide(n) !== null).slice(0, 6);
  }
  // 校验是否真的选中了"想要的那一侧"(按整题的 radio 组判断,而不是只看被点容器内部)
  function judgePickedOk(node, scope, want) {
    const checked = judgeGroupInputs(scope).filter((i) => i.checked);
    if (!checked.length) return false;
    return checked.some((i) => {
      const side = judgeSideOfValue(i.value);
      if (side !== null) return side === want;
      const sv = judgeSideOfText(i.value);
      if (sv !== null) return sv === want;
      // value 是 A/B 这类:看被选中的控件是不是在我们点的那个容器里
      const box = judgeBoxOf(i);
      try { return box === node || box.contains(node) || node.contains(box); } catch (e) { return false; }
    });
  }
  // 点击并校验:input → label → 内部文字 → 容器 → 整题两个 radio 兜底
  // 完整鼠标事件序列:部分版本只监听 pointer 系事件,或要求完整按下-抬起流程才认
  function judgeFire(t) {
    // 必须用"元素自己所属 window"的构造器:脚本常运行在顶层页,而题目在内层 iframe,
    // 跨 realm 派发事件时内联处理器里的 window.event 等会取不到值(踩过)
    const w = (t && t.ownerDocument && t.ownerDocument.defaultView) || window;
    const PE = w.PointerEvent || w.MouseEvent || MouseEvent;
    const ME = w.MouseEvent || MouseEvent;
    const seq = [
      ['pointerdown', PE], ['mousedown', ME],
      ['pointerup', PE], ['mouseup', ME],
      ['click', ME]
    ];
    for (const [ty, Ev] of seq) {
      try { t.dispatchEvent(new Ev(ty, { bubbles: true, cancelable: true, view: w })); } catch (e) { /* ignore */ }
    }
  }
  // 状态快照:div 式选项(无 input)的"选中标记"可能以任意形式(类名/样式/隐藏域)加在本题任意元素上,
  // 用整题 DOM 前后对比来判定点击是否真的生效,而不是只看被点容器自己的 class
  function judgeSnap(scope) {
    try { return (scope.closest('.TiMu') || scope).innerHTML; } catch (e) { try { return scope.innerHTML; } catch (e2) { return ''; } }
  }
  // 点击并校验:input → label/内部子元素逐个试点 → 整题两个 radio 兜底。
  // 每次点击后都校验:radio 组选中了想要的一侧 / 整题 DOM 有变化 / 页面任意处有变化(答题卡"已答 N 题"计数)
  function judgeClick(node, scope, want) {
    // 先滚到可视区:部分版本对不可见选项的点击事件不响应/处理器懒绑定
    try { node.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
    // 1) 有 input 的版本:点真控件,radio.checked 可精确校验
    try { Array.from(node.querySelectorAll('input[type=radio], input[type=checkbox]')).forEach((inp) => { if (!inp.checked) inp.click(); }); } catch (e) { /* ignore */ }
    if (judgePickedOk(node, scope, want)) return true;

    // 2) 无 input 的 div 式选项:事件委托的处理器可能绑在任意一层/任意子元素上,
    //    把 label + 常见内层元素 + 容器本身逐个试点,每次点击后用快照对比判断是否生效
    const snap = judgeSnap(scope);
    const elDoc = (node.ownerDocument) || document;
    let bodySnap = null;
    try { bodySnap = elDoc.body ? elDoc.body.innerHTML : null; } catch (e) { /* ignore */ }
    const targets = [node];
    try {
      const lab = node.querySelector('label');
      if (lab) targets.push(lab);
      targets.push(...Array.from(node.querySelectorAll('a, span, i, b, em, p, .num_option, .before, .after')).slice(0, 10));
    } catch (e) { /* ignore */ }
    for (const t of targets) {
      judgeFire(t);
      if (judgePickedOk(node, scope, want)) return true;
      if (judgeSnap(scope) !== snap) return true;                     // 题面内任意状态变化
      if (bodySnap !== null && elDoc.body && elDoc.body.innerHTML !== bodySnap) return true;   // 标记在题面之外(答题卡计数等)
    }
    // 3) 硬兜底:整题只有两个 radio → 按"第一=正确、第二=错误"直接点
    const group = judgeGroupInputs(scope);
    if (group.length === 2 && want !== null) {
      try { group[want ? 0 : 1].click(); } catch (e) { /* ignore */ }
      if (judgePickedOk(node, scope, want) || judgeSnap(scope) !== snap) return true;
    }
    // 4) 直调页面自己的选项处理函数:onclick="addChoice(this)" 把函数名写在属性里。
    //    关键:① 优先调用元素自己的 onclick 函数对象(它天然绑定在元素所属 window 的作用域里,
    //    脚本在顶层运行时也能正确解析到 iframe 内的 addChoice/addMultipleChoice);
    //    ② 其次才去元素所属 window 上找同名全局函数(以前优先 unsafeWindow=顶层 window,跨 iframe 时永远找不到)
    try {
      let callee = node;
      for (let depth = 0; callee && depth < 3 && !(callee.getAttribute && callee.getAttribute('onclick')); depth++) callee = callee.parentElement;
      const inlineFn = callee && callee.onclick;
      if (typeof inlineFn === 'function') {
        try { inlineFn.call(callee); } catch (e) { /* 内联函数内部异常不影响后面的兜底 */ }
        if (judgePickedOk(node, scope, want) || judgeSnap(scope) !== snap) return true;
        if (choiceRecorded(scope) !== false) return true;   // 页面已记录答案(隐藏域/选中标记)
      }
      const pageWin = (node.ownerDocument && node.ownerDocument.defaultView)
        || (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window;
      const attr = callee && callee.getAttribute && callee.getAttribute('onclick');
      const fm = attr && attr.match(/([A-Za-z_$][\w$]*)\s*\(/);
      if (fm) {
        const fn = pageWin[fm[1]];
        if (typeof fn === 'function') {
          fn.call(callee || node, node);
          if (judgePickedOk(node, scope, want) || judgeSnap(scope) !== snap) return true;
          return true;   // 页面自己的处理器已被调用,选中与否由页面逻辑决定
        }
      }
    } catch (e) { /* ignore */ }
    // 5) 最后手段:页面用 jQuery 绑的事件(含事件委托绑在祖先上的),把处理器直接调起来。
    //    合成事件无法通过 isTrusted 校验,但直接调处理器和真实点击到达处理器是等效的
    try {
      const dv = (node.ownerDocument && node.ownerDocument.defaultView) || window;
      const jq = (dv && dv.jQuery) || window.jQuery;
      if (jq && jq.Event && jq._data) {
        const fakeEv = (type) => { const ev = new jq.Event(type, { bubbles: true, cancelable: true }); ev.target = node; return ev; };
        const runElem = (elem, types) => {
          let fired = false;
          for (const type of types) {
            const evs = (jq._data(elem, 'events') || {})[type];
            if (!evs) continue;
            Array.from(evs).forEach((h) => {
              try { h.handler.call(elem, fakeEv(type)); fired = true; } catch (e) { /* ignore */ }
            });
          }
          return fired;
        };
        let hit = runElem(node, ['click', 'pointerdown', 'mousedown', 'touchstart']);
        const root = (node.ownerDocument && node.ownerDocument.documentElement) || document.documentElement;
        for (let anc = node.parentElement; anc && anc !== root && !hit; anc = anc.parentElement) {
          hit = runElem(anc, ['click', 'pointerdown', 'mousedown']);
        }
        if (hit) {
          if (judgePickedOk(node, scope, want) || judgeSnap(scope) !== snap) return true;
          return true;   // 处理器已被真实调用,选中与否由页面自己的逻辑决定
        }
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  // 失败时输出一行结构摘要,便于按各版本差异继续适配(直接看面板日志即可)
  // 失败时把判断题的真实 DOM 结构回传本地服务(探针记录),便于按真实结构精准适配,不再盲猜。
  // 必须走 cxFetch(GM 特权请求):页面原生 fetch 会被学习通的 CSP 拦截,静默失败(踩过)
  let judgeProbeCount = 0;
  // 失败时把本题真实 DOM 结构回传本地服务(探针记录),便于按真实结构精准适配,不再盲猜。
  // 必须走 cxFetch(GM 特权请求):页面原生 fetch 会被学习通的 CSP 拦截,静默失败(踩过)
  // tag: 'judge'(判断题,默认) / 'choice'(选择题)
  function judgeReportStructure(el, why, tag) {
    // 采集器默认关闭:开源版不采集/上报任何页面数据
    if (typeof probeOn === 'function' && !probeOn()) return;
    if (judgeProbeCount >= 6) return;
    judgeProbeCount++;
    try {
      const host = el.closest('.TiMu') || el.closest('.questionLi') || el;
      const html = String(host.outerHTML || '').slice(0, 5000);
      // 页面状态信息:隐藏域当前值 / 处理函数是否存在 / 是否已提交(选中标记、提示文字)
      const state = {};
      try {
        state.hiddens = Array.from(el.querySelectorAll('input[type=hidden]')).slice(0, 4)
          .map((h) => (h.name || h.id) + '=' + String(h.value || '').slice(0, 8)).join('|');
        const pageWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) || el.ownerDocument.defaultView || window;
        state.addChoice = typeof (pageWin && pageWin.addChoice);
        const docText = String(el.ownerDocument.body.innerText || '');
        state.submittedHint = (docText.match(/已提交|不能重复|已用过|截止/) || [''])[0];
        state.checkCount = el.querySelectorAll('.check_answer').length;
        // 选项容器的 class 名与 onclick(新版结构常在这里露出绑定方式)
        state.liClasses = Array.from(el.querySelectorAll('ul li, li')).slice(0, 4)
          .map((n) => String(n.className || n.tagName) + (n.getAttribute('onclick') ? '@' + String(n.getAttribute('onclick')).slice(0, 30) : '')).join('|');
        state.jQuery = !!(function () { try { return (el.ownerDocument.defaultView || window).jQuery; } catch (e) { return false; } })();
      } catch (e) { /* ignore */ }
      cxFetch((CONFIG.webAiRelay || 'http://127.0.0.1:8790') + '/api/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({ host: location.hostname, path: location.pathname, reason: (tag || 'judge') + '-' + why, html, state, href: location.href }),
        timeout: 6000
      }).catch(() => { /* ignore */ });
    } catch (e) { /* ignore */ }
  }
  function judgeDiag(el) {
    try {
      const radios = judgeGroupInputs(el);
      const vals = radios.map((r) => String(r.value) + (r.checked ? '✓' : '')).join(',');
      const texts = Array.from(el.querySelectorAll('li, .answerBg, .answer_p, label, dd'))
        .map((n) => judgeNormText(judgeTextOf(n)).slice(0, 6))
        .filter((t, i, a) => t && a.indexOf(t) === i).slice(0, 4).join('|');
      // 选项容器的 class 名(脱敏截断):再失配时能直接看出该版本的真实结构
      const boxes = Array.from(el.querySelectorAll('li, .answerBg, .answer_p, .option-item, label, dd'))
        .slice(0, 2)
        .map((n) => String(n.className || n.tagName).replace(/\s+/g, '.').slice(0, 26))
        .join('|');
      return ` 【诊断】radio=${radios.length}(${vals || '-'}) 选项=${texts || '无'} 容器=${boxes || '无'}`;
    } catch (e) { return ''; }
  }
  // 读取选项的答案值:新版作业页选项 li 带点击写隐藏域,答案值在 .num_option 的 data 属性里
  function choiceDataOf(li) {
    try {
      const sp = li.querySelector('.num_option');
      return sp ? String(sp.getAttribute('data') || sp.textContent || '').trim() : '';
    } catch (e) { return ''; }
  }
  // 页面是否已记录本题答案:answer<qid> 隐藏域有值,或出现选中标记
  function choiceRecorded(el) {
    try {
      if (el.querySelectorAll('.check_answer').length) return true;
      const hids = Array.from(el.querySelectorAll('input[type=hidden]')).filter((h) => /^answer\d+$/.test(h.id || h.name || ''));
      return hids.length ? hids.some((h) => String(h.value || '').length > 0) : null;
    } catch (e) { return null; }
  }
  // 兜底:直接把答案写进 answer<qid> 隐藏域——addChoice 的本质就是写它,提交时页面读的也是它
  function choiceWriteHidden(el, li) {
    try {
      const target = li.closest('li[qid]') || li;
      const qid = target.getAttribute('qid');
      if (!qid) return false;
      const data = choiceDataOf(target);
      const hid = el.ownerDocument.getElementById('answer' + qid) || el.querySelector('#answer' + qid);
      if (!hid || !data || String(hid.value || '')) return false;
      hid.value = data;
      try { target.classList.add('check_answer'); } catch (e) { /* ignore */ }
      return true;
    } catch (e) { return false; }
  }
  /* ===== 选择题(单选/多选)专用:选项容器定位 + 单次点击 + 逐项校验 =====
     多选最容易坏在"一次点击触发两次处理器"上:input.click() 再把 click 冒泡到 li,
     li 上的 addChoice 被调用两次,而多选的 addChoice 是 toggle —— 选上又被取消,看起来就是"多选选不了"。
     所以这里① 每个选项只点一次(点完用整题快照/隐藏域校验是否生效);② 以 answer<qid> 隐藏域为准纠偏。 */
  // 取一组与选项对齐的可点容器:各版本结构差异大(ul li / dd / .answerBg / div 式)
  function choiceBoxes(el) {
    const sels = ['ul li', '.Zy_ulTop li', '.answer_p li', 'li.answer_p', '.answerBg', '.option-item', 'dd'];
    for (const s of sels) {
      let arr = [];
      try { arr = Array.from(el.querySelectorAll(s)); } catch (e) { arr = []; }
      arr = arr.filter((n) => !arr.some((m) => m !== n && n.contains(m)));   // 只留最内层,避免同一选项算两次
      arr = arr.filter((n) => String(n.textContent || '').trim().length > 0);
      if (arr.length >= 2) return arr;
    }
    return [];
  }
  // 答案隐藏域 answer<qid>(学习通提交时读的就是它)
  function choiceHiddenOf(el, li) {
    try {
      const t = (li.closest && li.closest('li[qid]')) || li;
      const qid = t.getAttribute && t.getAttribute('qid');
      if (!qid) return null;
      return el.ownerDocument.getElementById('answer' + qid) || el.querySelector('#answer' + qid);
    } catch (e) { return null; }
  }
  // 该选项当前是否已选中:优先看答案隐藏域(提交时页面读的就是它,重做场景也不会被残留 class 骗),
  // 没有隐藏域的版本再看真控件 checked / 选中标记 class
  function choicePicked(el, li) {
    try {
      const hid = choiceHiddenOf(el, li);
      const data = choiceDataOf(li);
      if (hid && data) return String(hid.value || '').includes(data);
    } catch (e) { /* ignore */ }
    try {
      const inp = li.querySelector('input[type=radio], input[type=checkbox]');
      if (inp && inp.checked) return true;
    } catch (e) { /* ignore */ }
    try {
      if (li.classList.contains('check_answer') || li.querySelector('.check_answer')) return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  // 选项点击前/后的状态指纹:真控件勾选 + 本题隐藏域取值 + 选中标记数量。
  // 只看 innerHTML 不够——页面写 answer<qid>.value 不会改变 innerHTML,会被误判"没生效"而重复点击(多选被 toggle 抵消)
  function choiceSig(el, li) {
    let s = '';
    try {
      const inp = li.querySelector('input[type=radio], input[type=checkbox]');
      s += inp && inp.checked ? '1' : '0';
    } catch (e) { /* ignore */ }
    try {
      const hs = Array.from(el.querySelectorAll('input[type=hidden]'));
      s += '|' + hs.map((h) => String(h.value || '')).join(',');
    } catch (e) { /* ignore */ }
    try { s += '|' + el.querySelectorAll('.check_answer').length; } catch (e) { /* ignore */ }
    return s;
  }
  // 只点一次。入口按"页面真实绑定位置"择优:li 自带 onclick(addChoice) → 点 li;
  // 否则 label / 内层 a·span·.num_option → 容器 → 真控件。
  // 点完用"隐藏域 + 题内 DOM + 整页 DOM"三层指纹校验是否生效;事件路径全失败时
  // 直调页面自己的处理函数(内联 onclick / jQuery 绑定),绕过合成事件 isTrusted 校验。
  function choiceClickOnce(el, li) {
    const before = judgeSnap(el);
    const beforeSig = choiceSig(el, li);
    const elDoc = (li.ownerDocument) || document;
    let bodyBefore = null;
    try { bodyBefore = elDoc.body ? String(elDoc.body.innerHTML) : null; } catch (e) { bodyBefore = null; }
    const changed = () => {
      try { if (choiceSig(el, li) !== beforeSig) return true; } catch (e) { /* ignore */ }
      try { if (judgeSnap(el) !== before) return true; } catch (e) { /* ignore */ }
      try { if (bodyBefore !== null && elDoc.body && String(elDoc.body.innerHTML) !== bodyBefore) return true; } catch (e) { /* ignore */ }
      return false;
    };
    const attr = (n) => { try { return (n.getAttribute && n.getAttribute('onclick')) || ''; } catch (e) { return ''; } };
    const fire = (t) => {
      try { t.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
      try { judgeFire(t); } catch (e) { try { t.click(); } catch (e2) { /* ignore */ } }
    };
    const tries = [];
    if (attr(li)) tries.push(li);
    for (const s of ['label', 'a', '.num_option', '.after', 'span', 'i']) {
      try { const t = li.querySelector(s); if (t) tries.push(t); } catch (e) { /* ignore */ }
    }
    if (!attr(li)) tries.push(li);
    try { const inp = li.querySelector('input[type=radio], input[type=checkbox]'); if (inp) tries.push(inp); } catch (e) { /* ignore */ }
    for (const t of tries) {
      fire(t);
      if (changed()) return true;
      if (choicePicked(el, li)) return true;
    }
    // 兜底1:直接调用元素自己的 onclick 函数对象(onclick="addMultipleChoice(this)")。
    // 它天然绑定在元素所属 window 的作用域里,脚本跑在顶层时也能解析到 iframe 内的函数
    // —— 这是"跨 iframe 取不到页面全局函数"的正解
    try {
      let callee = li;
      for (let d = 0; callee && d < 3 && !(callee.getAttribute && callee.getAttribute('onclick')); d++) callee = callee.parentElement;
      const inlineFn = callee && callee.onclick;
      if (typeof inlineFn === 'function') {
        try { inlineFn.call(callee); } catch (e) { /* 内联函数内部异常不影响后面的兜底 */ }
        if (changed() || choicePicked(el, li)) return true;
      }
      // 兜底2:元素所属 window 上的同名全局函数(注意不是 unsafeWindow=顶层 window)
      const pageWin = (li.ownerDocument && li.ownerDocument.defaultView)
        || (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window;
      const a2 = callee && callee.getAttribute && callee.getAttribute('onclick');
      const fm = a2 && a2.match(/([A-Za-z_$][\w$]*)\s*\(/);
      if (fm) {
        const fn = pageWin[fm[1]];
        if (typeof fn === 'function') {
          fn.call(callee || li, li);
          if (changed() || choicePicked(el, li)) return true;
          return true;   // 处理器已被调用,选中与否由页面逻辑决定
        }
      }
    } catch (e) { /* ignore */ }
    // 兜底3:页面用 jQuery 绑定(含委托绑在祖先)——把处理器直接调起来,绕过 isTrusted 检查
    try {
      const dv = li.ownerDocument && li.ownerDocument.defaultView;
      const jq = (dv && dv.jQuery) || window.jQuery || (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.jQuery);
      if (jq && jq.Event && jq._data) {
        const fakeEv = (type) => { const ev = new jq.Event(type, { bubbles: true, cancelable: true }); ev.target = li; return ev; };
        const runElem = (elem, types) => {
          let fired = false;
          for (const type of types) {
            const evs = (jq._data(elem, 'events') || {})[type];
            if (!evs) continue;
            Array.from(evs).forEach((h) => { try { h.handler.call(elem, fakeEv(type)); fired = true; } catch (e) { /* ignore */ } });
          }
          return fired;
        };
        let hit = runElem(li, ['click', 'pointerdown', 'mousedown', 'touchstart']);
        const root = (li.ownerDocument && li.ownerDocument.documentElement) || document.documentElement;
        for (let anc = li.parentElement; anc && anc !== root && !hit; anc = anc.parentElement) {
          hit = runElem(anc, ['click', 'pointerdown', 'mousedown']);
        }
        if (hit) return true;   // 处理器已被真实调用
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  // 以隐藏域为准纠偏:多选必须包含全部目标项(点击可能只记最后一个),单选必须等于目标项
  function choiceSyncHidden(el, lis, idx, isMulti) {
    try {
      const datas = idx.map((i) => (lis[i] ? choiceDataOf(lis[i]) : '')).filter(Boolean);
      if (!datas.length) return false;
      const hid = choiceHiddenOf(el, lis[idx[0]]);
      if (!hid) return false;
      const need = isMulti ? datas.join('') : datas[0];
      const cur = String(hid.value || '');
      if (cur === need) return false;
      if (isMulti && idx.every((i, k) => cur.includes(datas[k]))) return false;
      hid.value = need;
      // 同步选中标记,避免"答案已写但页面看着没选"
      try {
        lis.forEach((li, i) => {
          if (idx.includes(i)) li.classList.add('check_answer');
          else if (!isMulti) li.classList.remove('check_answer');
        });
      } catch (e) { /* ignore */ }
      return true;
    } catch (e) { return false; }
  }
  // 目标选项是否已被页面标记为选中:aria-checked/aria-pressed、check_answer 标记、真控件勾选。
  // 新版学习通无 input,选中态就写在 li 的 aria-* 和 span.check_answer 上,靠这些判定最直接
  function judgeTargetMarked(target) {
    try {
      const cands = [target];
      try { cands.push(...Array.from(target.querySelectorAll('*')).slice(0, 8)); } catch (e) { /* ignore */ }
      for (const n of cands) {
        const ac = n.getAttribute && (n.getAttribute('aria-checked') || n.getAttribute('aria-pressed'));
        if (ac === 'true') return true;
        if (n.classList && n.classList.contains('check_answer')) return true;
        const inp = n.querySelector && n.querySelector('input[type=radio], input[type=checkbox]');
        if (inp && inp.checked) return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  function fillJudgeAnswer(answerArr, q, el) {
    let want = judgeDesiredSide(answerArr, q.options || []);
    clearCurrent(el);
    if (want === null) {
      log(`⚠ 判断题:答案「${(answerArr || []).join('/') || '空'}」无法识别对错` + judgeDiag(el), 'warn');
      return false;
    }
    const slots = judgeSlots(el);
    let target = null;
    for (const s of slots) if (judgeSlotSide(s) === want) { target = s; break; }
    // 选项文字判不出(图片/加密未解开):按学习通固定顺序兜底 —— 第一个=正确、第二个=错误
    if (!target && slots.length === 2) target = slots[want ? 0 : 1];
    // 连选项容器都没识别到:整题只有两个 radio 时直接按顺序取
    if (!target) {
      const group = judgeGroupInputs(el);
      if (group.length === 2) target = judgeBoxOf(group[want ? 0 : 1]);
    }
    // 完全没有 input、选项文字也读不出(div 式 + 乱码):按通用选项容器顺序兜底
    if (!target) {
      const gen = Array.from(el.querySelectorAll('.answerBg, .answer_p, .option-item, .option, li, dd'))
        .filter((n, i, a) => a.indexOf(n) === i)
        .filter((n) => { const t = judgeNormText(judgeTextOf(n)); return t.length > 0 && t.length <= 30; });
      const leaves = gen.filter((n) => !gen.some((m) => m !== n && n.contains(m)));
      if (leaves.length === 2) target = leaves[want ? 0 : 1];
    }
    if (!target) {
      log('⚠ 判断题:没找到可点的选项' + judgeDiag(el), 'warn');
      judgeReportStructure(el, 'no-target');
      return false;
    }
    const ok = judgeClick(target, el, want);
    const rec = choiceRecorded(el);
    if (ok && rec !== false) return true;
    // 页面已经把目标选项标记成选中了(aria-checked / check_answer / 真控件):
    // 即使点击路径没捕捉到变化(跨 iframe 检测不到整页变化等),也应算成功,否则会白丢正确答案
    if (judgeTargetMarked(target)) {
      if (!ok) log('✓ 判断题:点击已生效(按页面选中标记确认)', 'info');
      return true;
    }
    if (ok && rec === false) log('⚠ 判断题:点击执行了但页面未记录答案,尝试直接写入', 'warn');
    // 终极兜底:直接写 answer<qid> 隐藏域(与 addChoice 等效,提交时页面读的就是它)
    if (choiceWriteHidden(el, target)) {
      log(`⚠ 判断题:点击未被页面记录,已直接写入答案隐藏域`, 'warn');
      return true;
    }
    log('⚠ 判断题:点击后未生效' + judgeDiag(el), 'warn');
    judgeReportStructure(el, 'no-effect');
    return false;
  }

  function setQuizAnswer(answerArr, q, el, win) {
    const $$ = (sel) => Array.from(el.querySelectorAll(sel));
    // 题型可能被判错(隐藏域版本差异):选项本身就只有"正确/错误"时,按判断题处理最可靠
    let qType = String(q.type);
    if (qType !== '3') {
      const opts = q.options || [];
      const s0 = opts.length === 2 ? judgeSideOfText(opts[0]) : null;
      const s1 = opts.length === 2 ? judgeSideOfText(opts[1]) : null;
      if (s0 !== null && s1 !== null && s0 !== s1) qType = '3';
    }
    switch (qType) {
      case '0':
      case '1': {
        let idx = matchAnswer(answerArr, q.options);
        if (!idx.length) return false;
        clearCurrent(el);
        const lis = choiceBoxes(el);
        if (lis.length) {
          // 题型是单选但答案匹配到多个选项(题型判错/AI 给了组合答案):按多选处理,避免只选第一个
          const isMulti = qType === '1' || idx.length > 1;
          const want = idx.filter((i) => i < lis.length).sort((a, b) => a - b);
          if (!want.length) return false;
          let confirmed = 0;   // 确认选中(检测到勾选/选中标记/隐藏域)
          let acted = 0;       // 页面对点击有反应(可能已选中,只是选中标记的 class 名不标准)
          for (const i of want) {
            const li = lis[i];
            if (!li) continue;
            if (choicePicked(el, li)) { confirmed++; acted++; continue; }   // 已选中不要再点(多选 toggle 会取消)
            let ok = choiceClickOnce(el, li);
            if (!ok && !choicePicked(el, li)) ok = choiceClickOnce(el, li);   // 完全无反应才补一次,防止 toggle 抵消
            if (ok) acted++;
            if (choicePicked(el, li)) confirmed++;
          }
          // 兜底:点击没被页面记录(addChoice 没触发/合成事件被忽略)→ 直接写隐藏域,提交时页面读的就是它
          const wrote = choiceSyncHidden(el, lis, want, isMulti);
          if (wrote) log(`⚠ 选择题:选项点击未被页面记录,已直接写入答案隐藏域(${isMulti ? '多选' : '单选'})`, 'warn');
          const okChoice = wrote || confirmed > 0 || acted === want.length;
          if (!okChoice) {
            log(`⚠ 选择题:${want.length} 个选项点击均未生效,也没有答案隐藏域可写` + judgeDiag(el), 'warn');
            judgeReportStructure(el, 'no-effect', 'choice');   // 回传真实结构,便于按版本精准适配
          } else if (confirmed < want.length) {
            log(`⚠ 选择题:${want.length - confirmed}/${want.length} 个选项未确认选中(页面的选中标记不标准),如提交后发现没选上请反馈`, 'warn');
          }
          return okChoice;
        }
        // 兜底1:直接点第 idx 个选项控件
        const inputs = $$('input[type=radio], input[type=checkbox]');
        if (inputs.length) {
          idx.forEach((i) => { const inp = inputs[i]; if (inp && !inp.checked) { try { inp.click(); } catch (e) { /* ignore */ } } });
          return true;
        }
        // 兜底2:点第 idx 个常见选项容器(按元素在题内的顺序对齐选项)
        const optEls = $$('.answerBg, .after, .ans-opt');
        if (optEls.length) {
          const leaves = optEls.filter((n) => !optEls.some((m) => m !== n && n.contains(m)));
          idx.forEach((i) => { const o = leaves[i]; if (o) { try { o.click(); } catch (e) { /* ignore */ } } });
          return true;
        }
        return false;
      }
      case '3': {
        // 判断题统一走 fillJudgeAnswer:语义归一 + 控件定位 + 点击校验(见上方注释)
        return fillJudgeAnswer(answerArr, q, el);
      }
      case '2':
      case '4':
      case '5':
      case '6':
      case '7':
      case '9': {
        return fillTextAnswer(el, answerArr, win);
      }
      default:
        return false;
    }
  }

  // ===== 文本类(填空/简答)填写:兼容 UEditor 等富文本编辑器(正文在 iframe 里) =====
  // 关键:UEditor 的正文是 iframe 内的 contenteditable body,顶层只有隐藏 textarea,
  // 直接给顶层 textarea 赋值用户看不到任何东西。这里必须逐层找、写完回读校验。
  function textValueOf(node) {
    try {
      if (!node) return '';
      if (typeof node.value === 'string' && node.value) return node.value;
      return (node.innerText || node.textContent || '').replace(/\s+/g, '');
    } catch (e) { return ''; }
  }
  function isRichHost(node, frame) {
    try {
      if (node && node.isContentEditable) return true;
      const tag = frame ? (frame.className || '') + ' ' + (frame.id || '') : '';
      return /edui|ueditor|cke|ql-editor|w-e-text/i.test(tag);
    } catch (e) { return false; }
  }
  function collectTextTargets(el) {
    const rich = [];   // 富文本(iframe body / contenteditable)
    const plain = [];  // textarea / 单行 input
    const seen = new Set();
    const pushRich = (doc, node) => {
      if (!node || seen.has(node)) return;
      seen.add(node);
      rich.push({ kind: 'rich', doc, node });
    };
    const scanFrames = (root) => Array.from(root.querySelectorAll('iframe')).forEach((f) => {
      try {
        const doc = f.contentDocument;
        if (!doc || !doc.body) return;
        if (isRichHost(doc.body, f)) pushRich(doc, doc.body);
      } catch (e) { /* 跨域跳过 */ }
    });
    scanFrames(el);
    Array.from(el.querySelectorAll('[contenteditable="true"], [contenteditable=""]')).forEach((n) => pushRich(n.ownerDocument, n));
    // 有的页面把编辑器渲染在题目容器之外 → 扩大到整页再找一次
    if (!rich.length) {
      scanFrames(document);
      Array.from(document.querySelectorAll('[contenteditable="true"], .edui-body, .ql-editor, .w-e-text, .cke_editable')).forEach((n) => pushRich(n.ownerDocument, n));
    }
    const pushPlain = (n) => plain.push({
      kind: (n.tagName || '').toLowerCase() === 'textarea' ? 'textarea' : 'input',
      doc: n.ownerDocument,
      node: n,
      hidden: n.offsetParent === null
    });
    Array.from(el.querySelectorAll('textarea')).forEach(pushPlain);
    Array.from(el.querySelectorAll('input[type=text], input:not([type])')).forEach(pushPlain);
    // 有的页面把编辑器/输入框渲染在题目容器之外 → 扩大到整页再找一次。
    // 但绝不能碰"其他题"的作答框:旧版抓全页第一个,把第 4 题的答案写进第 3 题的框里
    // (串题 + 本题留空),回读还都"有内容",空题就这么交上去了
    const inOtherQuiz = (node) => {
      try {
        const root = node.closest && node.closest(QUIZ_ITEM_SEL);
        return !!(root && root !== el && !el.contains(root));
      } catch (e) { return false; }
    };
    if (!rich.length) {
      scanFrames(document);
      Array.from(document.querySelectorAll('[contenteditable="true"], .edui-body, .ql-editor, .w-e-text, .cke_editable'))
        .filter((n) => !inOtherQuiz(n))
        .forEach((n) => pushRich(n.ownerDocument, n));
    }
    if (!plain.length) {
      Array.from(document.querySelectorAll('textarea')).filter((n) => !inOtherQuiz(n)).forEach(pushPlain);
      Array.from(document.querySelectorAll('.questionLi input[type=text], .TiMu input[type=text]'))
        .filter((n) => !inOtherQuiz(n)).forEach(pushPlain);
    }
    return { rich, plain };
  }
  function writeRich(t, text) {
    const { doc, node } = t;
    try { if (node.focus) node.focus(); } catch (e) { /* ignore */ }
    try {
      if (doc && doc.execCommand) {
        const sel = doc.getSelection ? doc.getSelection() : doc.defaultView.getSelection();
        const range = doc.createRange();
        range.selectNodeContents(node);
        sel.removeAllRanges();
        sel.addRange(range);
        doc.execCommand('delete', false, null);
        doc.execCommand('insertText', false, text);
      }
    } catch (e) { /* ignore */ }
    if (textValueOf(node).length < Math.min(6, text.length)) {
      try { node.textContent = text; } catch (e) { /* ignore */ }
    }
    try {
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
      node.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    } catch (e) { /* ignore */ }
  }
  function stripTags(s) { return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ''); }
  // 判断 UEditor 实例是否属于本题容器 el:整页的 UE.instants 是全站共享的,
  // 不按容器归属过滤,就会把别的题的编辑器当成自己的写(答案串题)
  function ueOwnedBy(el, ed) {
    try {
      const c = ed && (ed.container || ed.textarea);
      return !!(c && el && (el.contains(c) || c.contains(el)));
    } catch (e) { return false; }
  }
  // 收集属于本题容器的 UEditor 实例(创建顺序≈页面顺序,多空多编辑器时按此对齐各空)
  function ueEditorsOf(win, el) {
    const out = [];
    try {
      const UE = win && win.UE;
      if (!UE || !UE.instants || !el) return out;
      Object.keys(UE.instants).forEach((k) => {
        const ed = UE.instants[k];
        if (ed && typeof ed.setContent === 'function' && ueOwnedBy(el, ed)) out.push(ed);
      });
    } catch (e) { /* ignore */ }
    return out;
  }
  function setPlain(t, val) {
    try {
      t.node.value = val;
      t.node.dispatchEvent(new Event('input', { bubbles: true }));
      t.node.dispatchEvent(new Event('change', { bubbles: true }));
      t.node.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    } catch (e) { /* ignore */ }
    return textValueOf(t.node).length >= Math.min(6, val.length);
  }
  function fillTextAnswer(el, answerArr, win) {
    const texts = (answerArr || []).map((a) => cl(clean(String(a == null ? '' : a)).replace(/^第.空[:：]?/, ''))).filter(Boolean);
    if (!texts.length) return false;
    const need = (t) => Math.min(6, t.length);
    // 答案数少于作答框数时按框循环补位(宁可重复也不留空框,空题会被逐空回读拦下)
    const at = (i) => texts[i % texts.length];
    // 整题只有一个作答框却解析出多个空(新版作业一张题一个富文本框):
    // 只填 texts[0] 会丢掉其余空,把各空答案串起来填
    const joinedText = texts.length > 1 ? texts.join(',') : texts[0];
    let filled = false;

    // ① UEditor 官方 API 最优先(能同步编辑器内部状态,提交时带得走)。
    //    只写属于本题容器的编辑器:单编辑器整段填,多空多编辑器逐框对齐
    const eds = ueEditorsOf(win, el);
    if (eds.length === 1) {
      const ed = eds[0];
      try {
        const cur = typeof ed.getContent === 'function' ? stripTags(ed.getContent()) : '';
        if (!(joinedText && cur.indexOf(stripTags(joinedText)) >= 0)) ed.setContent(joinedText);
        if (stripTags(ed.getContent()).length >= need(joinedText)) return true;
      } catch (e) { /* 掉进下面的通用路径 */ }
    } else if (eds.length > 1) {
      for (let i = 0; i < eds.length; i++) {
        try {
          eds[i].setContent(at(i));
          if (stripTags(eds[i].getContent()).length >= need(at(i))) filled = true;
        } catch (e) { /* ignore */ }
      }
      if (filled) return true;
    }

    const { rich, plain } = collectTextTargets(el);

    // ② 富文本容器注入(iframe body / contenteditable):逐框都写,别写完第一个就收工
    for (let i = 0; i < rich.length; i++) {
      writeRich(rich[i], at(i));
      if (textValueOf(rich[i].node).length >= need(at(i))) filled = true;
    }
    if (filled && rich.length) return true;

    // ③ 可见文本框:多空逐框填(答案不够时循环补位),单框填整段
    const vis = plain.filter((t) => !t.hidden);
    for (let i = 0; i < vis.length; i++) {
      if (setPlain(vis[i], (vis.length === 1 && texts.length > 1) ? joinedText : at(i))) filled = true;
    }
    if (filled) return true;

    // ④ 隐藏 textarea 兜底:只写值不算成功,必须 UE API 能回读确认
    for (const t of plain.filter((x) => x.hidden)) {
      setPlain(t, joinedText);
      try {
        const name = t.node.getAttribute && t.node.getAttribute('name');
        if (name && win && win.UE && typeof win.UE.getEditor === 'function') {
          const ed = win.UE.getEditor(name);
          if (ed && typeof ed.setContent === 'function') {
            ed.setContent(joinedText);
            if (stripTags(ed.getContent && ed.getContent()).length >= need(joinedText)) return true;
          }
        }
      } catch (e) { /* ignore */ }
    }
    return filled;
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = el.ownerDocument.defaultView.getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }

  function clickButtonByText(win, texts) {
    const nodes = win.document.querySelectorAll('button, .btn, a, .el-button, .jb_btn, input[type=button], input[type=submit]');
    for (const n of nodes) {
      const t = (n.textContent || n.value || '').trim();
      for (const kw of texts) {
        if (t && (t === kw || t.includes(kw))) {
          try { n.click(); } catch (e) { /* ignore */ }
          return true;
        }
      }
    }
    return false;
  }
  /* ==================== 题目容器统一识别(弹题/章节测验/学习检测通用) ==================== */
  // 题目容器:老版 .TiMu、新版 .questionLi、以及若干变体
  const QUIZ_ITEM_SEL = '.TiMu, .questionLi, .question-item, .q_item, .mark_item';
  // 测验类 iframe 的 src 特征:新版很多直接嵌 /mooc2/work/dowork,不再套 ananas/modules/work
  const WORK_SRC_RE = /(\/ananas\/modules\/work\/|\/work\/doHomeWorkNew|\/mooc2?\/work\/dowork|\/mooc-ans\/work\/|\/dowork\b)/;
  const isWorkSrc = (src) => WORK_SRC_RE.test(String(src || ''));
  // 音视频 frame 不参与"整页搜题目",避免把弹题抢走
  const AV_SRC_RE = /\/ananas\/modules\/(video|audio)\//;

  // 在 win 及其同源子 iframe 里递归找题目容器(最多 3 层),返回 { win, els }
  function findQuizTree(win, depth = 0, skipAv = true, seen = null) {
    if (!win || depth > 3) return null;
    seen = seen || [];
    if (seen.indexOf(win) >= 0) return null;
    seen.push(win);
    let els = [];
    try { els = Array.from(win.document.querySelectorAll(QUIZ_ITEM_SEL)); } catch (e) { return null; }
    if (els.length) return { win, els };
    let frames = [];
    try { frames = Array.from(win.document.querySelectorAll('iframe')); } catch (e) { return null; }
    for (const f of frames) {
      if (skipAv && AV_SRC_RE.test(String(f.src || ''))) continue;
      let w = null;
      try { w = f.contentWindow; } catch (e) { continue; }
      const r = findQuizTree(w, depth + 1, skipAv, seen);
      if (r) return r;
    }
    return null;
  }

  // 诊断:列出 win 内所有 iframe 的 src,结构改版时据此修选择器
  function dumpFrames(win, tag) {
    try {
      const frames = Array.from(win.document.querySelectorAll('iframe'));
      const srcs = frames.map((f) => String(f.src || f.getAttribute('data') || '(空)').slice(0, 110));
      log(`🔍 侦察(${tag}):${frames.length} 个 iframe → ${JSON.stringify(srcs)}`, 'info');
    } catch (e) { log('🔍 侦察失败(' + tag + '): ' + (e.message || e), 'warn'); }
  }

  /* ==================== 视频弹题处理 ==================== */
  const QUIZ_SELECTORS = ['.TiMu', '.topic-item', '.ans-videoquiz', '.ans-topic', '#subtitle .TiMu', '.el-dialog .TiMu', '.popContent .TiMu', '.maskDiv .TiMu'];

  // 启发式:找"题干特征 + 2~8 个选项控件"的可见容器
  function heuristicFindQuiz(win) {
    let best = null;
    let bestLen = Infinity;
    let nodes;
    try { nodes = win.document.querySelectorAll('div, section, form, fieldset, ul'); } catch (e) { return null; }
    for (const el of nodes) {
      if (!isVisible(el)) continue;
      const t = String(el.textContent || '').trim();
      if (t.length < 8 || t.length > 900) continue;
      const nInputs = el.querySelectorAll('input[type=radio], input[type=checkbox]').length;
      const nLis = el.querySelectorAll('li').length;
      const optCount = nInputs || nLis;
      if (optCount < 2 || optCount > 8) continue;
      if (!/[?？]|（\s*）|\(\s*\)|__+/.test(t)) continue;
      if (t.length < bestLen) { bestLen = t.length; best = el; }
    }
    return best;
  }

  // 启发式提取:判断题(对/错双选项)与单选
  function extractHeuristicQuestion(el) {
    try {
      const optNodes = Array.from(el.querySelectorAll('li'));
      const opts = optNodes.map((li) => clean(li.textContent))
        .filter((t) => t && t.length < 80 && !/(提交|继续学习|回看|确定|下一题|上一题|提交中)/.test(t));
      let type = '0';
      // 判断题:两个选项,去掉"A、"这类前缀后是 对/错
      const norm = (t) => String(t).replace(/^[A-Ha-h][、.．:)\s]+/, '').trim();
      if (opts.length === 2 && /^(正确|对|√|错误|错|×)$/.test(norm(opts[0])) && /^(正确|对|√|错误|错|×)$/.test(norm(opts[1]))) type = '3';
      let text = String(el.textContent || '');
      for (const o of opts) text = text.split(o).join('');
      text = cl(clean(text)).replace(/[（(]\s*[)）]\s*$/, '').slice(0, 300);
      if (!text) return null;
      return withImgs(el, { question: text, options: opts, type });
    } catch (e) { return null; }
  }

  // 启发式作答:判断题按语义点击,选择题按索引点击
  function setHeuristicAnswer(answerArr, q, el) {
    try {
      if (String(q.type) === '3') {
        // 走统一实现:语义归一 + 控件定位 + 点击校验(覆盖 value=对/错、div 式选项等版本差异)
        return fillJudgeAnswer(answerArr, q, el);
      }
      let idx = matchAnswer(answerArr, q.options || []);
      if (!idx.length) return false;
      const boxes = choiceBoxes(el);
      const lis = boxes.length ? boxes : Array.from(el.querySelectorAll('li'));
      if (!lis.length) return false;
      lis.forEach((li, i) => {
        if (!idx.includes(i)) return;
        if (choicePicked(el, li)) return;      // 已选中不再点:多选的处理器是 toggle,点两次会被取消
        choiceClickOnce(el, li);
      });
      // 点击没被页面记录时以隐藏域为准补齐(多选必须包含全部目标项)
      const want = idx.filter((i) => i < lis.length).sort((a, b) => a - b);
      if (want.length) choiceSyncHidden(el, lis, want, want.length > 1);
      return true;
    } catch (e) { return false; }
  }

  // 弹题"已处理"标记有效期:60 秒后过期,支持"答错→回看→重弹"场景的重新作答
  function wasHandledRecently(el) {
    return !!el.__cxHandledAt && (Date.now() - el.__cxHandledAt < 60000);
  }

  async function tryPopupQuiz(wins, player) {
    for (const win of wins) {
      if (!win || !win.document) continue;
      let container = null;
      for (const sel of QUIZ_SELECTORS) {
        let els;
        try { els = win.document.querySelectorAll(sel); } catch (e) { continue; }
        for (const el of els) {
          if (wasHandledRecently(el)) continue;
          if (isVisible(el)) { container = el; break; }
        }
        if (container) break;
      }
      if (!container) container = heuristicFindQuiz(win);
      if (!container || wasHandledRecently(container)) continue;
      container.__cxHandledAt = Date.now();
      let q = extractQuizQuestion(container);
      const fromHeuristic = !q || !q.question;
      if (fromHeuristic) q = extractHeuristicQuestion(container);
      if (!q || !q.question) {
        log('⚠ 发现疑似弹题但无法解析题目,已记录 DOM', 'warn');
        log('DOM: ' + String(container.outerHTML).slice(0, 1500), 'info');
        continue;
      }
      if (!container.__cxDomLogged) {
        container.__cxDomLogged = true;
        log('DOM侦察: ' + String(container.outerHTML).slice(0, 1500), 'info');
      }
      log(`❓ 检测到视频弹题${fromHeuristic ? '(启发式)' : ''}: ${q.question.slice(0, 40)}...`, 'warn');
      await sleep(0.2); // 极速:不等待
      const answers = await getAnswers(q);
      const ok = setHeuristicAnswer(answers, q, container);
      log(ok ? '弹题已作答,继续播放' : '弹题未能作答,尝试直接继续', ok ? 'ok' : 'warn');
      await sleep(0.3); // 极速:答完立即继续
      // 精确优先:先点"继续学习"(视频弹题专用),再兜底其他常见按钮
      if (!clickButtonByText(win, ['继续学习'])) {
        clickButtonByText(win, ['确定', '提交', '下一题', '关闭', '继续', '我知道了']);
      }
      try { if (player) player.play(); } catch (e) { /* ignore */ }
      return true;
    }
    return false;
  }
  /* ==================== 任务点处理 ==================== */
  async function videoTask(iframe, outerWin) {
    await waitIframeLoaded(iframe, 60000, runAborted);
    const win = iframe.contentWindow;
    const startHref = (function () { try { return win.location.href; } catch (e) { return ''; } })();
    await waitElementLoaded(win, '#video_html5_api', 90000, () => runAborted() || !iframe.isConnected);
    let player = null;
    try { player = win.videojs('video_html5_api'); } catch (e) { /* ignore */ }
    if (!player) { log('无法获取播放器对象,跳过', 'err'); return; }
    // 倍速钳到超星支持的 1~2x:超出范围播放器会把 rate 改写回来,
    // 与下面的校正逻辑互相拉扯,表现为"面板设了 3x 实际按 1x 播"
    const wantRate = () => {
      const v = Number(CONFIG.speed);
      if (!isFinite(v) || v <= 0) return 1;
      return Math.min(2, Math.max(1, v));
    };
    try { player.muted(true); } catch (e) { /* ignore */ }
    try { player.playbackRate(wantRate()); } catch (e) { /* ignore */ }
    // 兜底:播放器自身触发 ratechange(内置倍速菜单/平台脚本改写)时立刻改回设定值
    try {
      let lastFix = 0;
      player.on('ratechange', () => {
        const t = Date.now();
        if (t - lastFix < 300) return;   // 节流:防止播放器不接受该 rate 时来回抖动
        const want = wantRate();
        let now = 1;
        try { now = Number(player.playbackRate()) || 1; } catch (e) { now = 1; }
        if (Math.abs(now - want) > 0.05) {
          lastFix = t;
          try { player.playbackRate(want); } catch (e) { /* ignore */ }
        }
      });
    } catch (e) { /* ignore */ }
    try { player.play(); } catch (e) { /* ignore */ }
    log(`▶ 开始播放视频(静音, ${wantRate()}x)`, 'ok');
    await new Promise((resolve) => {
      let finished = false;
      let timer = null;
      let quizBusy = false;
      // 卡死看门狗:进度 3 分钟不动、或 iframe 已被切走(播放器对象失效)就收手,
      // 否则老轮次会一直空转,新页面永远等不到它结束
      let lastCur = -1;
      let lastProgressAt = Date.now();
      // 只比 origin+pathname:平台播放中给 iframe 补 ?t=/hash 不算换页。
      // 用整串 href 比会把正在播的视频误判成「页面已切走」提前结束,
      // 外层复检又发现没做完,两次尝试后就被打上"跳过"标记 —— 表现为视频刷一半就跳走
      const urlKey = (u) => {
        try { const x = new URL(String(u)); return x.origin + x.pathname; } catch (e) { return ''; }
      };
      const startKey = urlKey(startHref);
      const frameAlive = () => {
        try {
          if (!iframe.isConnected) return false;
          if (!startKey) return true;
          return urlKey(win.location.href) === startKey;
        } catch (e) { return false; }
      };
      const finish = () => {
        if (finished) return;
        finished = true;
        clearInterval(timer);
        resolve();
      };
      timer = setInterval(async () => {
        if (quizBusy) return;
        quizBusy = true;
        try {
          if (runAborted()) {
            try { player.pause(); } catch (e) { /* ignore */ }
            log(PAUSED ? '⏸ 已暂停,视频停在此处(点 ▶ 从当前进度继续)' : '🔀 页面已切换,结束本任务点', 'warn');
            finish();
            return;
          }
          if (!frameAlive()) {
            log('🔀 页面已切走,结束本任务点(等待按新页面重扫)', 'warn');
            finish();
            return;
          }
          const cur = (function () { try { return player.currentTime() || 0; } catch (e) { return 0; } })();
          const pausedNow = (function () { try { return player.paused(); } catch (e) { return true; } })();
          if (cur > lastCur + 0.01) { lastCur = cur; lastProgressAt = Date.now(); }
          // 暂停中(多半在处理弹题或等缓冲)不算"卡死",否则 AI 答题慢一点就会把视频判死
          else if (pausedNow) lastProgressAt = Date.now();
          if (Date.now() - lastProgressAt > 180000) {
            log('⚠ 视频 3 分钟没有进度,结束本任务点(避免卡死;可刷新页面重试)', 'warn');
            finish();
            return;
          }
          // 倍速校正:超星播放器自带倍速菜单,弹题/重播/换任务点后会把 rate 重置回 1x,
          // 出现"面板设了 2x 却按原速播"。每轮比对一次,不一致立即写回(容差 0.05)
          try {
            const want = wantRate();
            const now = Number(player.playbackRate()) || 1;
            if (Math.abs(now - want) > 0.05) player.playbackRate(want);
            // 再兜一层:平台脚本可能绕过 videojs 直接改 <video>.playbackRate
            const vEl = win.document.getElementById('video_html5_api');
            if (vEl) {
              const vNow = Number(vEl.playbackRate) || 1;
              if (Math.abs(vNow - want) > 0.05) {
                vEl.playbackRate = want;
                if (typeof player.playbackRate === 'function') player.playbackRate(want);
              }
            }
          } catch (e) { /* ignore */ }
          if (player.paused()) {
            // 暂停 = 大概率是弹题,先在三个窗口里找题目(播放器iframe/章节iframe/顶层)
            await tryPopupQuiz([win, outerWin, window], player);
          }
          if (typeof win.isUnFinishJob === 'function' && !win.isUnFinishJob()) {
            log('学习通报告本任务点已完成', 'ok');
            finish();
            return;
          }
          if (player.paused()) {
            try { player.play(); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
        quizBusy = false;
      }, 2000);
      try { player.on('ended', () => { log('视频播放结束', 'ok'); finish(); }); } catch (e) { /* ignore */ }
    });
    log('✓ 视频任务完成');
  }

  async function audioTask(iframe) {
    await waitIframeLoaded(iframe, 60000, runAborted);
    const win = iframe.contentWindow;
    await waitElementLoaded(win, '#audio_html5_api', 90000, () => runAborted() || !iframe.isConnected);
    const audio = win.document.getElementById('audio_html5_api');
    audio.muted = true;
    audio.volume = 0;
    try { audio.play().catch(() => { /* 首次可能需要用户点击页面 */ }); } catch (e) { /* ignore */ }
    log('♪ 开始播放音频(静音)', 'ok');
    await new Promise((resolve) => {
      const timer = setInterval(() => {
        if (runAborted()) { try { audio.pause(); } catch (e) { /* ignore */ } log('⏸ 已暂停,音频停在此处', 'warn'); clearInterval(timer); resolve(); return; }
        if (!iframe.isConnected) { clearInterval(timer); resolve(); return; }
        if (audio.ended) { clearInterval(timer); resolve(); return; }
        if (audio.paused) { try { audio.play().catch(() => { /* ignore */ }); } catch (e) { /* ignore */ } }
      }, 2000);
      audio.addEventListener('ended', () => { clearInterval(timer); resolve(); });
    });
    log('✓ 音频任务完成');
  }

  // 文档任务点真正承载内容的窗口:pdf 阅读器常把内容再套一层 #panView,ppt 则是 #pptView
  function docInnerWin(win) {
    let w = win;
    try {
      const box = w.document.querySelector('#panView, #pptView, iframe#panView, iframe#pptView');
      if (box && box.contentWindow) w = box.contentWindow;
    } catch (e) { /* 跨域或未就绪,退回外层 */ }
    return w;
  }

  // 文档类(PDF/PPT/Word)任务点:平台的完成判定是"逐页翻到底 + 停留够时长",由阅读器自己往服务端上报。
  // 旧实现只 scrollTo 到底一次、等 1s 就收手 —— 长文档根本来不及上报进度,任务点永远是红的
  // (日志表现为"多轮复检仍未完成")。这里改成:逐段滚动 → 点翻页按钮扫到末页 → 轮询等图标变绿。
  const DOC_NEXT_SELS = ['#nextPage', '.nextPage', '.pageNext', 'a.next', '#next', '[title="下一页"]', '[aria-label="下一页"]'];

  async function docTask(iframe, opts) {
    const o = opts || {};
    const label = o.label || '文档';
    const isDone = typeof o.isDone === 'function' ? o.isDone : null;
    // 文档任务点的完成判定包含"阅读时长",长文档(几十页)按页累计往往要 1 分钟以上,
    // 等太短会让本来就快做完的节点被判失败(旧版只等 1 秒)
    const maxMs = o.maxMs || 90000;
    try { await waitIframeLoaded(iframe, 60000, () => runAborted() || !iframe.isConnected); } catch (e) { /* 超时也继续:内容常已可滚动 */ }
    if (runAborted()) return false;
    const deadline = Date.now() + maxMs;
    let ok = false;
    let swept = 0;
    for (let round = 1; round <= 3 && !ok; round++) {
      if (runAborted() || !iframe.isConnected) break;
      // 1) 逐段滚动:平台按滚动事件累计已读进度,一次跳到底只会被记成一页
      try {
        const w = docInnerWin(iframe.contentWindow);
        const doc = w.document;
        const scroller = doc.scrollingElement || doc.documentElement || doc.body;
        const bodyH = doc.body ? doc.body.scrollHeight : 0;
        const total = Math.max(scroller ? scroller.scrollHeight : 0, bodyH, 0);
        const vh = w.innerHeight || 600;
        const step = Math.max(200, Math.floor(vh * 0.75));
        let y = 0;
        let guard = 0;
        while (y <= total + step && guard++ < 800 && Date.now() < deadline) {
          if (runAborted()) return false;
          try { w.scrollTo(0, y); } catch (e) { /* ignore */ }
          y += step;
          swept++;
          await sleep(0.45);
          if (isDone && isDone()) { ok = true; break; }
        }
        try { w.scrollTo(0, (doc.scrollingElement || doc.body || {}).scrollHeight || total); } catch (e) { /* ignore */ }
      } catch (e) { /* 内层窗口暂不可读,下一轮再试 */ }
      if (ok || runAborted()) break;
      // 2) 点"下一页"扫到末页(阅读器/幻灯片翻页才会上报页进度);点不动或已禁用就停
      let clicks = 0;
      while (!ok && clicks < 120 && Date.now() < deadline) {
        if (runAborted()) return false;
        let btn = null;
        try {
          const inner = docInnerWin(iframe.contentWindow);
          for (const s of DOC_NEXT_SELS) {
            let cand = null;
            try { cand = inner.document.querySelector(s); } catch (e) { cand = null; }
            if (!cand) { try { cand = iframe.contentWindow.document.querySelector(s); } catch (e) { cand = null; } }
            if (cand) { btn = cand; break; }
          }
        } catch (e) { btn = null; }
        if (!btn) break;
        const dis = (btn.disabled === true) || (btn.getAttribute && btn.getAttribute('disabled') !== null) ||
          /disabled|ban/.test(String(btn.className || ''));
        if (dis) break;
        try { btn.click(); } catch (e) { break; }
        clicks++;
        await sleep(0.9);
        if (isDone && isDone()) { ok = true; break; }
      }
      if (ok || runAborted()) break;
      // 3) 停在末页等平台把"已完成"刷回来(上报有延迟,最长等到 deadline)
      const waitUntil = Math.min(deadline, Date.now() + 20000);
      while (Date.now() < waitUntil) {
        if (runAborted()) return false;
        if (isDone && isDone()) { ok = true; break; }
        if (!iframe.isConnected) break;
        await sleep(1);
      }
      if (ok || !isDone) break;   // 无 isDone 的场景(整卡片)滚完一轮就够,不空等
      if (round < 3) log(`📄 ${label}第 ${round} 遍翻完仍未标记完成,重新从第一页扫`, 'warn');
    }
    if (ok) log(`✓ ${label}任务已标记完成(滚动 ${swept} 段)`, 'ok');
    else log(`⚠ ${label}已翻到末页并停留等待,但任务点仍未变绿(平台可能要求更长阅读时长,或需手动翻到底)`, 'warn');
    return ok;
  }

  // 兼容旧名
  const pdfTask = (iframe, opts) => docTask(iframe, Object.assign({ label: 'PDF' }, opts || {}));

  // 图片任务点:没有视频,打开后"看完"图片即完成(停留 + 轻微滚动模拟查看)
  async function imageTask(iframe) {
    await waitIframeLoaded(iframe);
    const win = iframe.contentWindow;
    try {
      win.scrollTo(0, win.document.body.scrollHeight);
      await sleep(0.5);
      win.scrollTo(0, 0);
    } catch (e) { /* ignore */ }
    log('🖼 图片任务:已打开并停留查看...', 'ok');
    await randomSleep(5, 8);
    log('✓ 图片任务处理完成');
  }

  // 通用:对一组题目元素逐题作答(不提交),返回成功题数
  async function answerQuizElements(win, els, label) {
    let okCount = 0;
    for (let i = 0; i < els.length; i++) {
      if (runAborted()) { log(`⏸ 已暂停,第 ${i + 1}/${els.length} 题起停止`, 'warn'); break; }
      const el = els[i];
      await randomSleep(CONFIG.answerIntervalMin, CONFIG.answerIntervalMax);
      const isWorkEl = /questionLi|mark_item|question-item|q_item/.test(el.className || '');
      const q = (isWorkEl ? extractWorkQuestion(el) : extractQuizQuestion(el))
        || extractWorkQuestion(el) || extractQuizQuestion(el);
      if (!q) { log(`第 ${i + 1}/${els.length} 题:未解析到题干`, 'warn'); continue; }
      const answers = await getAnswers(q);
      const ok = setQuizAnswer(answers, q, el, win);
      if (ok) okCount++;
      log(`第 ${i + 1}/${els.length} 题(类型 ${q.type}) ${ok ? '✓ 已作答' : '✗ 无答案'}`, ok ? 'ok' : 'warn');
    }
    if (label) log(`${label}作答完成(${okCount}/${els.length})`, 'ok');
    return okCount;
  }

  async function workTask(iframe) {
    try { await waitIframeLoaded(iframe, 60000, () => runAborted() || !iframe.isConnected); } catch (e) {
      if (runAborted() || !iframe.isConnected) return;
    }   // 超时也继续尝试:内容可能已可读
    const outerWin = iframe.contentWindow;
    // 等题目出现:新版内层 iframe 常懒加载,最多等 20s。不再强依赖"必须存在内层 iframe"
    let quiz = null;
    for (let i = 0; i < 40 && !quiz; i++) {
      if (runAborted()) return;
      quiz = findQuizTree(outerWin);
      if (!quiz) await sleep(0.5);
    }
    // 兜底:题目挂在顶层弹窗/对话框的 iframe 里(学习检测、新版对话框)
    if (!quiz) quiz = findQuizTree(window);
    if (!quiz) {
      log('⚠ 未找到测验题目,跳过本任务点(不提交,不影响已有成绩)', 'warn');
      dumpFrames(outerWin, '测验');
      return;
    }
    const win = quiz.win;
    log(`🧩 题目容器已定位(共 ${quiz.els.length} 题,来源:${win === outerWin ? '模块页自身' : '内层 iframe'})`);

    // 网页 AI 模式:先把 AI 页拉起来、桥在线后才开始答题(未就绪不空跑)
    if (CONFIG.webAiEnabled && !(await webAiStartupGate())) {
      try { win.alert = () => {}; if (typeof win.noSubmit === 'function') win.noSubmit(); } catch (e) { /* ignore */ }
      return;
    }

    if (win.document.querySelector('.font-cxsecret') || extractFontBase64(win)) {
      log('🔐 测验检测到字体加密,正在自动解密...', 'warn');
      const decoded = await decodeFont(win, win.document.body);
      if (!decoded) {
        log('⚠ 字体解密未成功,跳过自动作答(不会乱提交)', 'warn');
        try { win.alert = () => {}; if (typeof win.noSubmit === 'function') win.noSubmit(); } catch (e) { /* ignore */ }
        return;
      }
    }
    // 逐题提取:同一页面可能混用 .TiMu 与 .questionLi,按元素类型各用各的解析器
    const els = quiz.els;
    const isWorkEl = (el) => /questionLi|mark_item|question-item|q_item/.test(el.className || '');
    const workStyle = els.every(isWorkEl);
    const saveOnly = CONFIG.quizSaveOnly === true;   // 仅保存 = 只点「暂存」不提交;作业模块固定仅保存,不受此项影响
    // 记账 key 以 URL chapterId 为主(稳定、唯一);章节名仅作补充。
    // 旧的纯章节名 key 在章节名读错时会跨章串 key,把没做过的作业误判成"已暂存过"而跳过。
    const saveKey = saveOnly ? ((readChapterId() || curChapterName || '') + '|' + String(iframe.src || '').slice(-60)) : '';
    if (saveOnly && isQuizSaved(saveKey)) {
      log('↷ 仅保存模式:这份测验此前已填答并暂存过,跳过以防重复做题', 'info');
      return;
    }
    log(`📝 章节测验${workStyle ? '(作业结构)' : ''},共 ${els.length} 题${saveOnly ? '(仅保存,不提交)' : '(自动提交)'}`, 'ok');
    const tasks = [];
    for (const el of els) {
      const q = (isWorkEl(el) ? extractWorkQuestion(el) : extractQuizQuestion(el))
        || extractWorkQuestion(el) || extractQuizQuestion(el);
      if (q) tasks.push({ q, el });
      else log('⚠ 有 1 题题干未解析到,跳过该题', 'warn');
    }
    if (!tasks.length) {
      log('⚠ 题目容器存在但题干解析失败,跳过本任务点(不提交)', 'warn');
      dumpFrames(win, '题干解析');
      return;
    }
    let okCount = 0;
    STATS.jobsTotal = tasks.length;
    STATS.jobsDone = 0;
    let pausedMid = false;
    // 整卷模式:全部题目一次问网页 AI,按题号批量解析(缺漏的题在循环里回退逐题询问)
    let batchMap = null;
    if (CONFIG.webAiEnabled && CONFIG.webAiBatch) batchMap = await askBatchWebAI(tasks);
    for (let i = 0; i < tasks.length; i++) {
      const { q, el } = tasks[i];
      if (runAborted()) { pausedMid = true; log(`⏸ 已暂停,第 ${i + 1}/${tasks.length} 题起停止(点「开始」恢复后刷新重跑)`, 'warn'); break; }
      await randomSleep(CONFIG.answerIntervalMin, CONFIG.answerIntervalMax);
      if (runAborted()) { pausedMid = true; log(`⏸ 已暂停,第 ${i + 1}/${tasks.length} 题起停止`, 'warn'); break; }
      let answers = (batchMap && batchMap[i]) || [];
      if (answers.length) {
        STATS.answered++;
        log(`[网页AI·整卷] 查到答案: ${answers.join(' / ')}`, 'ok');
      } else {
        answers = await getAnswers(q);
      }
      let ok = false;
      let fail = '';
      if (!answers.length) fail = '未获取到答案';
      else {
        ok = setQuizAnswer(answers, q, el, win);
        // 填空题逐空回读:写入自称成功但仍有空框(写入串到别的题/漏框)时不认账,
        // 宁可本轮不提交也不交有空没填的卷子
        if (ok && String(q.type) === '2' && !textAnswerVerified(el)) {
          ok = false;
          fail = `答案「${answers.join('/')}」写入后回读发现仍有空框没内容`;
        }
        if (!ok && !fail) fail = `答案「${answers.join('/')}」未匹配到选项(识别出 ${q.options ? q.options.length : 0} 个选项)`;
      }
      if (ok) okCount++;
      STATS.jobsDone = okCount;
      log(`第 ${i + 1}/${tasks.length} 题(类型 ${q.type}) ${ok ? '✓ 已作答' : '✗ ' + fail}`, ok ? 'ok' : 'warn');
    }
    if (pausedMid) { log('⏸ 暂停中断:本题库未提交,已答内容保留在页面上', 'warn'); return; }
    // 填充率 = 成功填上答案的题数 / 总题数(不是准确率:对错要等平台判分才知道)
    // 自动提交模式固定要求 100%:只要有一题没填上答案就不交卷,避免交半张卷被判错
    // 仅保存模式不交卷,没填满也照常暂存已填部分(等用户自己核对后手动提交)
    const fillPct = tasks.length ? Math.round((okCount / tasks.length) * 100) : 0;
    const missing = tasks.length - okCount;
    if (missing > 0) {
      if (saveOnly) {
        log(`⚠ 填充率 ${fillPct}%(还有 ${missing}/${tasks.length} 题没填上答案),仅保存模式:暂存已填部分,不提交`, 'warn');
      } else {
        const reason = `填充率 ${fillPct}%(还有 ${missing}/${tasks.length} 题没填上答案)`;
        log(`⛔ ${reason},按规则不提交(填充率必须 100%)`, 'warn');
        try { win.alert = () => {}; if (typeof win.noSubmit === 'function') win.noSubmit(); } catch (e) { /* ignore */ }
        return;
      }
    }
    // 提交前回读:okCount 只统计"调用作答成功",不代表页面真的记录上了答案。
    // 这里再按页面当前状态逐题确认一遍,漏的补答一次;补完仍漏才放弃提交(避免交半张卷)
    let replied = countReplied(tasks);
    if (replied === 0) {
      log('🔍 提交前回读:页面结构不标准,读不到已作答标记,跳过回读校验直接提交', 'warn');
    } else if (replied < tasks.length) {
      log(`🔍 提交前回读:${replied}/${tasks.length} 题确实已填入作答,补答 ${tasks.length - replied} 题...`, 'warn');
      for (const t of tasks) {
        if (runAborted()) { log('⏸ 已暂停,本题库未提交', 'warn'); return; }
        const done = (String(t.q.type) === '2') ? textAnswerVerified(t.el) : isAnsweredEl(t.el);
        if (done) continue;
        let ans = [];
        try { ans = await getAnswers(t.q); } catch (e) { ans = []; }
        if (ans.length && setQuizAnswer(ans, t.q, t.el, win)) log('  补答成功', 'ok');
        await sleep(0.2);
      }
      replied = countReplied(tasks);
      if (replied < tasks.length) {
        if (saveOnly) {
          log(`⚠ 回读校验只确认 ${replied}/${tasks.length} 题已作答,仅保存模式:暂存已填部分,不提交`, 'warn');
        } else {
          const reason = `回读校验只确认 ${replied}/${tasks.length} 题已作答(其余题页面没记录选择)`;
          log(`⛔ ${reason},按规则不提交`, 'warn');
          try { win.alert = () => {}; if (typeof win.noSubmit === 'function') win.noSubmit(); } catch (e) { /* ignore */ }
          return;
        }
      }
      log(`✓ 回读校验通过:${replied}/${tasks.length} 题页面均已记录作答`, 'ok');
    }
    if (saveOnly) {
      // 仅保存模式:只点「暂存/保存」,绝不提交;答案留在页面上等用户核对后手动交
      await randomSleep(CONFIG.submitDelayMin, CONFIG.submitDelayMax);
      log(`💾 仅保存模式:已填写 ${okCount}/${tasks.length} 题,点击「暂存」,不自动提交`, 'ok');
      // 提交/暂存入口可能定义在题目窗口,也可能在父级页(同提交流程的查找链)
      const chain = [win];
      try { if (win.parent && win.parent !== win) chain.push(win.parent); } catch (e) { /* 跨域忽略 */ }
      try {
        const p2 = chain[chain.length - 1].parent;
        if (p2 && p2 !== chain[chain.length - 1] && chain.indexOf(p2) < 0) chain.push(p2);
      } catch (e) { /* 跨域忽略 */ }
      let saved = false;
      for (const w of chain) {
        if (clickButtonByText(w, ['暂存', '保存'])) { saved = true; break; }
      }
      if (saved) {
        await sleep(1);
        // 暂存可能弹确认框,点掉;找不到就算了(有的版本点完直接生效)
        for (const w of chain) { if (clickButtonByText(w, ['确定', '确认'])) break; }
        log('✓ 已点击暂存,答案已保存在页面上(未提交)', 'ok');
        // 记账:下次章节扫描认得这个节点已暂存过,不再重做(防「未完成」标记导致的重复刷题)
        markQuizSaved(saveKey);
      } else {
        log('未找到暂存/保存按钮,已填答案保留在页面上,请手动保存', 'warn');
        try { win.alert = () => {}; if (typeof win.noSubmit === 'function') win.noSubmit(); } catch (e) { /* ignore */ }
      }
      return;
    }
    {
      await randomSleep(CONFIG.submitDelayMin, CONFIG.submitDelayMax);
      log(`填充率 100%(${tasks.length}/${tasks.length} 题已作答),正在提交...`, 'ok');
      let submitted = false;
      // 提交入口可能定义在题目窗口,也可能在它的父级页(旧版章节测验把 btnBlueSubmit 挂在父页)
      const chain = [win];
      try { if (win.parent && win.parent !== win) chain.push(win.parent); } catch (e) { /* 跨域忽略 */ }
      try {
        const p2 = chain[chain.length - 1].parent;
        if (p2 && p2 !== chain[chain.length - 1] && chain.indexOf(p2) < 0) chain.push(p2);
      } catch (e) { /* 跨域忽略 */ }
      for (const w of chain) {
        try {
          if (typeof w.btnBlueSubmit === 'function') { w.btnBlueSubmit(); submitted = true; break; }
          if (typeof w.submitWork === 'function') { w.submitWork(); submitted = true; break; }
        } catch (e) { /* ignore */ }
      }
      if (!submitted) {
        for (const w of chain) {
          if (clickButtonByText(w, ['交卷', '提交', '确认提交'])) { submitted = true; break; }
        }
      }
      if (submitted) {
        await sleep(3);
        for (const w of chain) {
          try { if (typeof w.submitCheckTimes === 'function') { w.submitCheckTimes(); break; } } catch (e) { /* ignore */ }
        }
        log('已触发提交', 'ok');
        // 校验这一步是不是真的交上去了:没交上去的话,等判分会一直等不到,
        // 白等 25 秒还会被当成"此节点不支持重复提交",最后错题也没机会修
        let ack = readSubmitAck(chain);
        if (ack === 'fail') {
          log('⚠ 提交后仍停在作答状态(可能弹了确认框没点或按钮无响应),再点一次提交', 'warn');
          for (const w of chain) {
            try { if (typeof w.btnBlueSubmit === 'function') { w.btnBlueSubmit(); break; } } catch (e) { /* ignore */ }
            try { if (typeof w.submitWork === 'function') { w.submitWork(); break; } } catch (e) { /* ignore */ }
          }
          if (readSubmitAck(chain) === 'fail') {
            for (const w of chain) { if (clickButtonByText(w, ['确认提交', '确定', '交卷'])) break; }
          }
          await sleep(3);
          ack = readSubmitAck(chain);
        }
        if (ack === 'ok') {
          log('✓ 提交已确认(页面已进入已提交/结果状态)', 'ok');
        } else if (ack === 'fail') {
          log('⛔ 两次提交后页面仍停在作答状态,判定本次没交上去,需手动确认', 'warn');
          return;
        } else {
          log('🔎 没读到明确提交回执,按后续判分结果判断', 'info');
        }
        // 提交后准确率检测:只对「可重复提交」的节点生效
        // 先查有没有错题:没有 = 全对直接过;有 = 只把错题单独重问后点重做
        await afterSubmitAccuracy(chain, { node: curNodeName || '', tasks });
      } else {
        log('未找到提交入口,请手动提交', 'warn');
      }
    }
  }

  async function homeworkTask() {
    initPanel();
    await waitElementLoaded(window, '.questionLi', 30000, runAborted);
    // 网页 AI 模式:先把 AI 页拉起来、桥在线后才开始答题(未就绪不空跑)
    if (CONFIG.webAiEnabled && !(await webAiStartupGate())) return;
    if (window.document.querySelector('.font-cxsecret') || extractFontBase64(window)) {
      log('🔐 作业检测到字体加密,正在自动解密...', 'warn');
      await decodeFont(window, window.document.body);
    }
    const els = Array.from(document.querySelectorAll('.questionLi'));
    if (!els.length) { log('未找到作业题目', 'warn'); return; }
    log(`📝 作业页,共 ${els.length} 题(填写后不会自动交卷,请检查后手动提交)`, 'ok');
    // 先解析全部题干(整卷模式需要完整题目列表;解析失败的题保持原逻辑跳过)
    const qs = els.map((el) => extractWorkQuestion(el));
    // 整卷模式:全部题目一次问网页 AI,按题号批量解析(缺漏的题在循环里回退逐题询问)
    let batchMap = null;
    if (CONFIG.webAiEnabled && CONFIG.webAiBatch) {
      const tasks = els.map((el, i) => (qs[i] ? { q: qs[i], el } : null)).filter(Boolean);
      batchMap = tasks.length ? await askBatchWebAI(tasks) : null;
      // 把批量结果按原始下标摊回 batchMap
      if (batchMap) {
        const byOrig = new Array(els.length).fill(null);
        let t = 0;
        for (let i = 0; i < els.length; i++) {
          if (qs[i]) byOrig[i] = batchMap[t++];
        }
        batchMap = byOrig;
      }
    }
    let okCount = 0;
    for (let i = 0; i < els.length; i++) {
      if (runAborted()) { log(`⏸ 已暂停,第 ${i + 1}/${els.length} 题起停止(点「开始」恢复后刷新重跑)`, 'warn'); break; }
      await randomSleep(CONFIG.answerIntervalMin, CONFIG.answerIntervalMax);
      if (runAborted()) { log(`⏸ 已暂停,第 ${i + 1}/${els.length} 题起停止`, 'warn'); break; }
      const q = qs[i];
      if (!q) continue;
      let answers = (batchMap && batchMap[i]) || [];
      if (answers.length) {
        STATS.answered++;
        log(`[网页AI·整卷] 查到答案: ${answers.join(' / ')}`, 'ok');
      } else {
        answers = await getAnswers(q);
      }
      const ok = setQuizAnswer(answers, q, els[i], window);
      if (ok) okCount++;
      const size = (answers || []).join('').length;
      log(`第 ${i + 1}/${els.length} 题 ${ok ? `✓ 已作答(回读校验通过, ${size} 字)` : `✗ 写入失败或无可匹配答案(收到 ${size} 字)`}`, ok ? 'ok' : 'warn');
    }
    log(`作业填写完成(${okCount}/${els.length}),请人工检查后手动提交`);
  }
  /* ==================== 节点定位(日志定位用) ==================== */
  // 当前章节名与任务点名:让运行日志直接告诉用户是哪一章的哪个节点,不用自己翻
  let curChapterName = '';
  let curNodeName = '';

  // URL 里的 chapterId 是稳定、唯一的章节标识,不受目录树渲染时序影响。
  // 页面未加载完时目录树是空的,单靠章节名会读到残留/默认节点(如"1.1 质点的运动描述"),
  // 导致串章、误判完成、误切章。所有"认章节"的地方都以 chapterId 为准。
  function readChapterId() {
    try {
      const m = String(location.href || '').match(/[?&]chapterId=([^&#]+)/);
      return m ? decodeURIComponent(m[1]) : '';
    } catch (e) { return ''; }
  }

  // 目录树是否已渲染出真实章节节点(而不是空壳 #coursetree)。
  // 采集样本显示加载早期 "#coursetree" 为空、自检失败,此时读章节名必然是错的。
  function catalogReady() {
    try {
      const tree = document.querySelector('#coursetree');
      if (!tree) return false;
      if (tree.querySelector('.posCatalog_select, .posCatalog_name, li')) return true;
      // 有些版本节点不带这些类,但目录里会出现带 chapterId 的可点节点
      return !!tree.querySelector('[chapterid], [data-chapterid], [onclick*="chapterId"]');
    } catch (e) { return false; }
  }

  // 按 URL 的 chapterId 在目录树里找"当前章"节点,取它的可读名称。
  // 学习通目录节点常见:data/chapterid 属性、onclick 里带 chapterId、或 a 的 href 带 chapterId。
  function nameByIdFromCatalog(chapterId) {
    if (!chapterId) return '';
    try {
      const tree = document.querySelector('#coursetree');
      if (!tree) return '';
      // 遍历目录树里所有可能的节点:属性带 chapterId、onclick/href 里带 chapterId,
      // 以及选中的 posCatalog_select —— 兼容学习通多种目录实现。
      const nodes = Array.from(tree.querySelectorAll('*'));
      for (const n of nodes) {
        let hit = false;
        for (const a of (n.attributes || [])) {
          const v = String(a.value || '');
          if (v && v.indexOf(chapterId) >= 0 &&
              (/chapterid/i.test(a.name) || /onclick|href|data/i.test(a.name))) { hit = true; break; }
        }
        if (!hit) continue;
        const nm = n.querySelector('.posCatalog_name') || (n.classList && n.classList.contains('posCatalog_name') ? n : null);
        const src = nm || n;
        const t = String(src.textContent || '').replace(/\s+/g, ' ').trim();
        if (t && t.length <= 60 && /\S/.test(t)) return t;
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  function readChapterName() {
    const cid = readChapterId();
    // ① 最准:URL chapterId → 目录节点文字
    const byId = nameByIdFromCatalog(cid);
    if (byId) return byId;
    // ② 目录树当前选中节点(要求目录已渲染,避免读到空树里的残留)
    if (catalogReady()) {
      const sels = ['.posCatalog_select .posCatalog_name', '.posCatalog_select', '#curChapterName',
        '.prev_white .prev_white_name', '.prev_white', '.chapterName', '.catalog_name'];
      for (const s of sels) {
        try {
          const el = document.querySelector(s);
          const t = el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '';
          if (t && t.length <= 60) return t;
        } catch (e) { /* ignore */ }
      }
    }
    // ③ 目录树没渲染好时,宁可返回空(让调用方等待),也别用残留/默认节点冒充当前章
    return '';
  }

  /* ==================== 仅保存模式:已暂存测验的记账 ==================== */
  // 仅保存不提交,平台永远把这个测验任务点标成「未完成」,章节扫描会反复进来重做同一份题。
  // 这里把"已填答并暂存过"的测验记下来(按 章节 + iframe src 尾部 认节点),扫描时直接跳过。
  const SAVED_MAP_KEY = 'cxQuizSavedMap';
  function loadSavedMap() {
    try {
      const raw = (typeof GM_getValue !== 'undefined')
        ? GM_getValue(SAVED_MAP_KEY, '{}')
        : (localStorage.getItem(SAVED_MAP_KEY) || '{}');
      const m = JSON.parse(raw || '{}');
      return (m && typeof m === 'object') ? m : {};
    } catch (e) { return {}; }
  }
  function markQuizSaved(key) {
    if (!key) return;
    try {
      const m = loadSavedMap();
      m[key] = Date.now();
      const ks = Object.keys(m).sort((a, b) => m[a] - m[b]);
      while (ks.length > 500) delete m[ks.shift()];   // 只留最近 500 条,防无限膨胀
      const raw = JSON.stringify(m);
      if (typeof GM_setValue !== 'undefined') GM_setValue(SAVED_MAP_KEY, raw);
      else localStorage.setItem(SAVED_MAP_KEY, raw);
    } catch (e) { /* ignore */ }
  }
  function isQuizSaved(key) {
    if (!key) return false;
    try { return !!loadSavedMap()[key]; } catch (e) { return false; }
  }

  /* ==================== 提交后准确率检测(仅「可重复提交」节点) ==================== */
  // 对错标记:超星结果页给每题标 dui/cuo(各版本类名有差异),用类名正则一并兜住
  const RIGHT_CLS = /(^|\s)(dui|right|correct|answerRight|icon-dui|icon-right|is-right)(\s|$)/i;
  const WRONG_CLS = /(^|\s)(cuo|wrong|error|answerWrong|icon-cuo|icon-wrong|is-wrong)(\s|$)/i;

  // 取文档正文(去掉脚本自己的面板,否则面板日志里的"准确率 xx%"会被当成判分结果)
  function docPlainText(doc) {
    try {
      const clone = doc.body.cloneNode(true);
      clone.querySelectorAll('#cx-panel, #cxCfgPanel').forEach((n) => n.remove());
      return String(clone.textContent || '');
    } catch (e) { return ''; }
  }

  // 判断单题在结果页被判对还是判错:类名标记 → 分数标签 → 是否展示"正确答案"(只在错题上展示)
  function judgeItemSide(el) {
    const all = [el].concat(Array.from(el.querySelectorAll('*')));
    const clsOf = (n) => {
      const c = n.className;
      return String(c && c.baseVal !== undefined ? c.baseVal : (c || ''));
    };
    const has = (re) => all.some((n) => re.test(clsOf(n)));
    if (has(WRONG_CLS)) return 'wrong';
    if (has(RIGHT_CLS)) return 'right';
    // 图标字体 / 文字标记(√ ✗ 对 错):有些版本不靠 class 区分,只放一个对勾叉号字符
    // 同一题可能既标了"我的答案 ✗"又标了"正确答案 √",这时以 ✗ 为准(错题才需要修)
    try {
      const cand = Array.from(el.querySelectorAll('i, em, font, b, span, .icon, .mark_answer, .ansIcon'));
      let sawRight = false;
      for (const n of cand.slice(0, 14)) {
        const tx = String(n.textContent || n.getAttribute('title') || n.getAttribute('alt') || '').replace(/\s+/g, '');
        if (!tx || tx.length > 4) continue;
        if (/^(×|✗|✘|✕|╳|错|错误|答错)$/.test(tx)) return 'wrong';
        if (/^(√|✓|✔|对|正确|答对)$/.test(tx)) sawRight = true;
      }
      if (sawRight) return 'right';
    } catch (e) { /* ignore */ }
    // 分数标签:0 分 = 错,>0 分 = 对(超星结果页 .mark_score / .score 常见)
    try {
      const sEl = el.querySelector('.mark_score, .score, .getScore, .questionScore, .question_score, .my_score');
      if (sEl) {
        const mm = String(sEl.textContent || '').replace(/\s+/g, '').match(/(\d+(?:\.\d+)?)\s*分/);
        if (mm) return parseFloat(mm[1]) > 0 ? 'right' : 'wrong';
      }
    } catch (e) { /* ignore */ }
    // 「我的答案 / 你的答案」与「正确答案」都能读到 → 直接比对:一致就对、不一致就错。
    // 有些版本不给对错图标也不给分数,只把两个答案并排贴出来,只看图标会漏判成"无标记"
    try {
      const t = String(el.textContent || '');
      const mine = (t.match(/(?:我的答案|你的答案|学生答案|所选答案)\s*[:：]\s*([^\n]{1,60})/) || [])[1];
      const right = (t.match(/(?:正确答案|参考答案)\s*[:：]\s*([^\n]{1,60})/) || [])[1];
      if (mine && right) {
        const norm = (s) => String(s).replace(/[\s，,、;；]/g, '').toUpperCase();
        return norm(mine) === norm(right) ? 'right' : 'wrong';
      }
    } catch (e) { /* ignore */ }
    // "正确答案/参考答案"只在被判错时才展示 → 出现即判错
    try {
      const t = String(el.textContent || '');
      if (/正确答案\s*[:：]/.test(t) || /参考答案\s*[:：]/.test(t)) return 'wrong';
    } catch (e) { /* ignore */ }
    return '';
  }

  // 逐题扫对错标记:total 题数 / right 判对 / wrong 判错
  // 注意:若每道题都被判成"错"(多半是结果页每题都展示了正确答案),说明标记不可靠,按"无标记"处理
  function scanQuizMarks(wins) {
    // 判分页常在多层 iframe 里,而各窗口能匹配到的 DOM 质量差很多(有的窗口会命中一堆 .mark_item
    // 之类的无关节点却完全判不出对错)。所以不认"第一个有题目的窗口",而是每个窗口都扫,
    // 挑能判出对错最多的那个 —— 否则可能因为外层窗口的假命中,把整卷错误地读成"读不到判分"
    let best = { total: 0, right: 0, wrong: 0, unreliable: false };
    let bestJudged = -1;
    for (const w of wins) {
      let doc;
      try { doc = w.document; } catch (e) { continue; }
      if (!doc || !doc.body) continue;
      let items = [];
      try { items = Array.from(doc.querySelectorAll(QUIZ_ITEM_SEL)); } catch (e) { items = []; }
      if (!items.length) continue;
      let right = 0;
      let wrong = 0;
      for (const el of items) {
        const side = judgeItemSide(el);
        if (side === 'right') right++;
        else if (side === 'wrong') wrong++;
      }
      const judged = right + wrong;
      if (judged > bestJudged) {
        bestJudged = judged;
        best = { total: items.length, right, wrong, unreliable: right === 0 && wrong === items.length };
      }
      if (judged === items.length) break;   // 这个窗口整卷都判出来了,不用再看别的
    }
    return best;
  }

  // 读判分结果,第一优先"看有没有错题":
  // ① 无错题 → 全对(100%),不再纠结百分比
  // ② 有错题 → 只关心错了几道,准确率按对/错计数算
  // ③ 页面没给逐题标记 → 回退"正确率 xx%" / 得分÷总分 / 类名计数
  function readQuizResult(wins) {
    const marks = scanQuizMarks(wins);
    // 整卷每道都判成"错":多半是结果页给每道题都贴了正确答案,标记不可靠 → 退回总量/文本判断
    if (!marks.unreliable && marks.total > 0 && marks.wrong === 0 && marks.right > 0) {
      return { pct: 100, basis: '无错题(' + marks.right + '/' + marks.total + ' 题判对)', allRight: true, total: marks.total, right: marks.right, wrong: 0 };
    }
    if (marks.wrong > 0 && marks.right > 0) {
      return { pct: Math.round((marks.right / (marks.right + marks.wrong)) * 100), basis: '错 ' + marks.wrong + ' 道/共 ' + marks.total + ' 题', allRight: false, total: marks.total, right: marks.right, wrong: marks.wrong };
    }
    if (marks.wrong > 0 && marks.total > 0) {
      // 只标错、没标对(部分版本只给错题加红标)
      const rightN = Math.max(0, marks.total - marks.wrong);
      return { pct: Math.round((rightN / marks.total) * 100), basis: '只标出 ' + marks.wrong + ' 道错题', allRight: false, total: marks.total, right: rightN, wrong: marks.wrong };
    }
    for (const w of wins) {
      let doc;
      try { doc = w.document; } catch (e) { continue; }
      if (!doc || !doc.body) continue;
      const text = docPlainText(doc);
      let m = text.match(/正确率\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)\s*%/);
      if (m) return { pct: Math.round(parseFloat(m[1])), basis: '正确率', allRight: false, wrong: -1 };
      m = text.match(/得分\s*[:：]?\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
      if (m && parseFloat(m[2]) > 0) return { pct: Math.round(parseFloat(m[1]) / parseFloat(m[2]) * 100), basis: '得分/总分', allRight: false, wrong: -1 };
      m = text.match(/(\d+(?:\.\d+)?)\s*分\s*\/\s*(\d+(?:\.\d+)?)\s*分/);
      if (m && parseFloat(m[2]) > 0) return { pct: Math.round(parseFloat(m[1]) / parseFloat(m[2]) * 100), basis: '得分/总分', allRight: false, wrong: -1 };
      let right = 0;
      let wrong = 0;
      doc.querySelectorAll(QUIZ_ITEM_SEL).forEach((el) => {
        const side = judgeItemSide(el);
        if (side === 'wrong') wrong++;
        else if (side === 'right') right++;
      });
      if (right + wrong > 0) {
        return { pct: Math.round((right / (right + wrong)) * 100), basis: `对错标记 ${right}/${right + wrong}`, allRight: wrong === 0, right, wrong };
      }
    }
    return null;
  }

  // 收集判错的题:题干 + 正确答案(结果页有就直接用,比再问一次 AI 更准)
  function collectWrongQuestions(wins) {
    const out = [];
    const seen = {};
    for (const w of wins) {
      let doc;
      try { doc = w.document; } catch (e) { continue; }
      if (!doc) continue;
      doc.querySelectorAll(QUIZ_ITEM_SEL).forEach((el) => {
        if (judgeItemSide(el) !== 'wrong') return;
        const q = extractWorkQuestion(el) || extractQuizQuestion(el);
        if (!q || !q.question) return;
        // 结果页没解析到选项时,错题本仍可用(重做时按题干命中答案),这里不拦
        const key = fixKey(q.question);
        if (!key || seen[key]) return;
        seen[key] = 1;
        let right = '';
        try {
          const rEl = el.querySelector('.rightAnswer, .correctAnswer, .right_answer, .answerRight');
          if (rEl) right = clean(rEl.textContent || '');
          if (!right) {
            const t = String(el.innerText || '');
            const mm = t.match(/正确答案\s*[:：]?\s*([^\n]{1,60})/) || t.match(/参考答案\s*[:：]?\s*([^\n]{1,60})/);
            if (mm) right = mm[1].replace(/\s+/g, ' ').trim();
          }
        } catch (e) { /* ignore */ }
        out.push({ q, right });
      });
    }
    return out;
  }

  // 提交前回读:这题在页面上到底有没有"已作答"的痕迹(计数成功 ≠ 页面真的记录上了)
  // 判不准时宁可宽松(返回 true),避免因选择器不适配把整卷卡成永不提交
  function isAnsweredEl(el) {
    try {
      if (el.querySelector('input[type=radio]:checked, input[type=checkbox]:checked')) return true;
      // 选中标记(各版本 class 名不同)
      if (el.querySelector('.check_answer, .checkAnswer, .cur, .selected, .choiceCheck, .on, .active')) return true;
      // 填空/简答:输入框里有内容
      const inputs = Array.from(el.querySelectorAll('textarea, input[type=text], input:not([type])'));
      if (inputs.some((n) => String(n.value || '').trim().length > 0)) return true;
      // 富文本编辑器(UEditor/Quill 等):顶层 textarea 只是隐藏摆设且值常为空,
      // 正文在 iframe 里的 contenteditable body —— 不查这里,填空题填成功了也永远
      // "回读不到已作答",整卷被卡成"页面没记录选择"而拒绝提交
      for (const f of el.querySelectorAll('iframe')) {
        try {
          const bd = f.contentDocument && f.contentDocument.body;
          if (bd && (bd.isContentEditable || /edui|ueditor|cke|ql-editor|w-e-text/i.test(String(f.className || '') + ' ' + String(f.id || '')))) {
            if (String(bd.innerText || bd.textContent || '').replace(/\s+/g, '').length > 0) return true;
          }
        } catch (e) { /* 跨域跳过 */ }
      }
      // 页内直接渲染(不经 iframe)的富文本框
      for (const n of el.querySelectorAll('[contenteditable="true"], .ql-editor, .w-e-text, .cke_editable')) {
        if (String(n.innerText || n.textContent || '').replace(/\s+/g, '').length > 0) return true;
      }
      // 页面自带的答案隐藏域(提交时页面读的就是它)
      const hid = Array.from(el.querySelectorAll('input[name^=answer], input[id^=answer], .answerStr, .answer_str, .answerContent'));
      if (hid.length) return hid.some((n) => String(n.value !== undefined && n.value !== null ? n.value : n.textContent || '').trim().length > 0);
      // 有输入框但(含富文本在内)全为空 → 视为未作答
      if (inputs.length) return false;
    } catch (e) { /* ignore */ }
    return false;
  }

  // 填空题逐空回读:本题容器里每个可见作答框都必须有内容。
  // 旧回读只看"有没有一点内容",一题两个空只填上一个也算"已作答" → 空着半个卷子交了。
  // 找不到任何作答框时退回通用判据 isAnsweredEl(判不准时宽松,不把页面卡死)
  function textAnswerVerified(el) {
    try {
      const { rich, plain } = collectTextTargets(el);
      const targets = rich.concat(plain.filter((t) => !t.hidden));
      if (!targets.length) return isAnsweredEl(el);
      return targets.every((t) => String(textValueOf(t.node) || '').replace(/\s+/g, '').length > 0);
    } catch (e) { return isAnsweredEl(el); }
  }

  // 数一下"页面上确实已填入作答"的题数(填空题按逐空标准)
  function countReplied(tasks) {
    let n = 0;
    for (const t of tasks) {
      try {
        const done = (String(t.q.type) === '2') ? textAnswerVerified(t.el) : isAnsweredEl(t.el);
        if (done) n++;
      } catch (e) { /* ignore */ }
    }
    return n;
  }

  const REDO_TEXTS = ['重做', '再做一次', '重新做', '再次测验', '重考', '再考一次', '重新测验'];
  // 能否重复提交:结果页/测验页有「重做/再做一次/重考」入口 → 可重复提交;没有 → 不可重复提交
  function findRedoEntry(wins) {
    for (const w of wins) {
      try {
        const nodes = w.document.querySelectorAll('button, a, .btn, .el-button, .jb_btn, input[type=button], span');
        for (const n of nodes) {
          const t = String(n.textContent || n.value || '').replace(/\s+/g, '');
          if (!t || t.length > 12) continue;
          if (!REDO_TEXTS.some((k) => t === k || t.includes(k))) continue;
          // 隐藏的按钮点不动:既有页面会把「重做」先藏着等判分出来再显示,
          // 也有弹窗里的"请重做"提示文字,点下去只会白跑一轮重做计数
          try {
            const cs = w.getComputedStyle(n);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) continue;
          } catch (e) { /* ignore */ }
          // 弹窗里的"未达及格线,请重做"是提示文字不是按钮:弹窗内只认真正的按钮/链接
          let inPop = false;
          try { inPop = !!(n.closest && n.closest('.layui-layer, .pop, .popup, .dialog, .modal, .mask_box, .tipBox, .maskDiv, .cu-tip, .ui-dialog')); } catch (e) { inPop = false; }
          if (inPop && !/^(BUTTON|A|INPUT)$/.test(String(n.tagName || '').toUpperCase())) continue;
          return { w, el: n };
        }
      } catch (e) { /* ignore */ }
    }
    return null;
  }

  // 同一节点自动重做的次数(防死循环:重做→又没过→再重做…)
  const redoCounts = {};

  // 「未达及格线,请重做」这类判分弹窗:平台用弹窗替代分数页,页面上既没有分数也没有「重做」按钮,
  // 弹窗还挡着题目区 —— 旧逻辑读不到判分,直接当成"此节点不支持重复提交"放弃,错题永远没机会修。
  // 另外这句提示本身就是平台在明说"有错题、需要重做",不必再等一个百分比才敢动手。
  const GATE_RE = /未达|不及格|不达标|未通过|没通过|请重做|需要重做|重新做一遍|再答一次|再次作答|继续努力/;
  function findGatePopup(wins) {
    for (const w of wins) {
      let doc;
      try { doc = w.document; } catch (e) { continue; }
      if (!doc || !doc.body) continue;
      let boxes = [];
      try {
        boxes = Array.from(doc.querySelectorAll('.layui-layer, .layui-layer-content, .pop, .popup, .dialog, .modal, .mask_box, .tipBox, .ans-job-pop, .maskDiv, .cu-tip, .ui-dialog'));
      } catch (e) { boxes = []; }
      for (const box of boxes) {
        const t = String(box.textContent || '').replace(/\s+/g, '');
        if (!t || t.length > 200 || !GATE_RE.test(t)) continue;
        // 弹窗里的确认键:点掉它,题目区/判分详情才露出来,重做入口也才点得到
        let okBtn = null;
        try {
          const btns = Array.from(box.querySelectorAll('button, a, .btn, .layui-layer-btn0, input[type=button], span'));
          okBtn = btns.find((n) => /^(确定|确认|知道了|知道了。|关闭|好的|OK)$/i.test(String(n.textContent || n.value || '').replace(/\s+/g, '')));
        } catch (e) { okBtn = null; }
        return { w, box, text: t, okBtn: okBtn || null };
      }
    }
    return null;
  }

  // 关掉弹窗后页面是否直接恢复成"可以再交一次"的状态:
  // 有些节点的重做不是按钮,而是把题目解锁让人改完再交 —— 此时改完错题重新提交即可
  function canRetake(wins) {
    for (const w of wins) {
      let doc;
      try { doc = w.document; } catch (e) { continue; }
      if (!doc || !doc.body) continue;
      try {
        const bar = doc.querySelector('.mark_table, .mark_item, .TiMu, .questionLi');
        if (!bar) continue;
        const btns = Array.from(doc.querySelectorAll('button, a, .btn, .el-button, .jb_btn, input[type=button]'));
        const sub = btns.find((b) => /^(提交|交卷|提交作业|提交答案|重新提交)$/.test(String(b.textContent || b.value || '').replace(/\s+/g, '')));
        if (!sub) continue;
        const locked = Array.from(doc.querySelectorAll('.TiMu input, .questionLi input, .mark_item input'))
          .some((n) => n.disabled === false || n.type === 'radio' || n.type === 'checkbox');
        if (locked) return { w, el: sub };
      } catch (e) { /* ignore */ }
    }
    return null;
  }

  // 提交回执:点了提交按钮 ≠ 交卷成功(确认弹窗没点、按钮无响应都会静默失败,
  // 页面还停在作答状态,脚本却以为交上去了,后面就再也等不到判分)
  // 返回 'ok' 明确已交 / 'fail' 还停在作答状态 / 'unknown' 读不到(交给判分流程兜底)
  function readSubmitAck(chain) {
    let sawSubmitBtn = false;
    let sawAnswerState = false;
    for (const w of chain) {
      let doc;
      try { doc = w.document; } catch (e) { continue; }
      if (!doc || !doc.body) continue;
      try {
        const t = docPlainText(doc).replace(/\s+/g, '');
        if (/重做|再做一次|重新做|查看结果|查看详情|查看答卷|我的成绩|提交成功|已提交|已交卷|已完成/.test(t)) return 'ok';
        const btns = Array.from(doc.querySelectorAll('button, a, .btn, .el-button, .jb_btn, input[type=button]'));
        if (btns.some((b) => /交卷|提交/.test(String(b.textContent || b.value || '')))) sawSubmitBtn = true;
        if (doc.querySelector(QUIZ_ITEM_SEL)) sawAnswerState = true;
      } catch (e) { /* ignore */ }
    }
    return (sawSubmitBtn && sawAnswerState) ? 'fail' : 'unknown';
  }
  // 提交后主流程:等判分 → 先看有没有错题
  //   · 没有错题 = 全对 → 直接进下一个节点
  //   · 有错题   → 只把判错的题单独重问(其余题不动),写入错题本后点「重做」
  async function afterSubmitAccuracy(wins, ctx) {
    const needPct = Math.round((CONFIG.minAccuracy || 1) * 100);
    const redoMax = Math.max(1, Math.min(5, CONFIG.accRedoMax || 2)); // 同一节点最多自动重做几次
    const node = (ctx && ctx.node) || curNodeName || '当前节点';
    const nodeKey = curChapterName + '#' + node;
    let res = null;
    let redo = null;
    let gate = null;
    let waited = 0;
    for (let i = 0; i < 25; i++) {
      await sleep(1);
      waited++;
      if (runAborted()) return;
      res = res || readQuizResult(wins);
      redo = redo || findRedoEntry(wins);
      gate = gate || findGatePopup(wins);
      // 弹窗型判分:文案一到就够判断了,不用等它给出百分比(它根本不给)
      if (gate && i >= 2) break;
      if (res && redo) break;   // 判分 + 重做入口都拿到,不必再等
      if (res && i >= 3) break;
    }
    // 弹窗说"未达及格线/请重做" → 这就是平台明确告知"有错题、要重做":
    // 先点掉弹窗(它挡着题目区和重做入口),再读判分,读不到也照样按"有错题"往下走
    if (gate && !(res && res.allRight)) {
      log('📋 平台弹窗提示「' + gate.text.slice(0, 40) + '」,按"有错题需重做"处理', 'warn');
      try {
        if (gate.okBtn) gate.okBtn.click();
        else { for (const w of wins) { if (clickButtonByText(w, ['确定', '确认', '知道了', '关闭'])) break; } }
      } catch (e) { /* ignore */ }
      await sleep(2);
      res = readQuizResult(wins) || res;
      redo = findRedoEntry(wins) || redo;
      if (!res) res = { pct: 0, basis: '弹窗提示未达及格线(未给分数)', allRight: false, wrong: -1 };
    }
    if (!res) {
      if (redo) {
        log('📊 等了 ' + waited + 's 仍没读到判分结果,无法判断准确率(不自动重做,请人工确认)', 'warn');
      } else {
        log('📊 未读到判分结果(此节点多半不支持重复提交),不做准确率后续处理', 'info');
      }
      return;
    }
    // ① 先查有没有错题:没有错题就是全对,直接进下一个节点,不折腾重做
    if (res.allRight) {
      log('✅ 无错题(全对):' + res.basis + ',进入下一个节点', 'ok');
      return;
    }
    // wrong = -1 表示只读到总百分比、没读到逐题明细
    const wrongCnt = res.wrong > 0 ? res.wrong : 0;
    const detailKnown = res.wrong >= 0;
    log('📊 提交后准确率 ' + res.pct + '%(依据:' + res.basis + (detailKnown ? ';错题 ' + wrongCnt + ' 道' : '') + '),阈值 ' + needPct + '%', res.pct >= needPct ? 'ok' : 'warn');
    // ② 有错题就修(已固定):只读到总百分比时(不知错题明细)只能按阈值判
    const needFix = (detailKnown && wrongCnt > 0) ? true : res.pct < needPct;
    if (!needFix) { log('🎯 准确率达标,进入下一个节点', 'ok'); return; }
    const wrongs = collectWrongQuestions(wins);
    // 没有「重做」按钮但有错题:先看关掉弹窗后题目是否已经解锁(可改可交),
    // 能再交一次就修完错题重新提交 —— 别因为少一个按钮就把整个节点丢掉
    const retake = redo ? null : canRetake(wins);
    if (!redo && !retake) {
      log(wrongCnt > 0 ? '⚠ 有 ' + wrongCnt + ' 道错题,但该节点没有「重做」入口(不可重复提交),只记录结果'
        : '⚠ 准确率不达标,但该节点没有「重做」入口(不可重复提交),不再处理', 'warn');
      if (wrongCnt > 0) {
        if (wrongs.length) {
          // 修不了也先把正确答案写进错题本:下次遇到同题直接答对,不算白跑
          wrongs.forEach((it) => { if (it.right) recordFix(it.q, [it.right]); });
          log('📕 已把 ' + wrongs.filter((x) => x.right).length + ' 道错题的正确答案写入错题本(供下次自动答对)', 'ok');
        }
      }
      return;
    }
    if ((redoCounts[nodeKey] || 0) >= redoMax) {
      log('⛔ 该节点已自动重做 ' + redoCounts[nodeKey] + ' 次仍未通过,停止重做,需人工处理', 'warn');
      return;
    }
    // ③ 只重问判错的题(不全卷重来):结果页给了正确答案就直接用,比再问一次 AI 更准
    if (!wrongs.length) {
      log('⚠ 有错题但结果页没暴露错题明细(定位不到具体哪几题错),不做整卷重问,需人工核对', 'warn');
      return;
    }
    log('📕 开始单独处理错题(共 ' + wrongs.length + ' 题,其余题不动)', 'warn');
    let fixed = 0;
    for (let i = 0; i < wrongs.length; i++) {
      if (runAborted()) return;
      const item = wrongs[i];
      if (item.right) {
        recordFix(item.q, [item.right]);
        fixed++;
        log('  [' + (i + 1) + '/' + wrongs.length + '] 结果页已给正确答案: ' + item.right, 'ok');
        continue;
      }
      const ans = await getAnswers(item.q, '这道题上次已被判为错误,请重新审题后给出答案,不要重复上次的答案。');
      if (ans.length) {
        recordFix(item.q, ans);
        fixed++;
        log('  [' + (i + 1) + '/' + wrongs.length + '] 重问 AI 得到新答案: ' + ans.join(' / '), 'ok');
      } else {
        log('  [' + (i + 1) + '/' + wrongs.length + '] 重问 AI 未取得答案,该题留待手动处理', 'warn');
      }
    }
    log('📕 错题处理完成(' + fixed + '/' + wrongs.length + ' 题已写入错题本)', fixed ? 'ok' : 'warn');
    redoCounts[nodeKey] = (redoCounts[nodeKey] || 0) + 1;
    if (redo) {
      try {
        redo.el.click();
        log('🔁 已点击「重做」(第 ' + redoCounts[nodeKey] + '/' + redoMax + ' 次),该节点会用新答案重做', 'ok');
        await sleep(3);
      } catch (e) {
        log('自动点击「重做」失败,请手动点重做(错题本已更新,重做时自动用新答案): ' + (e.message || e), 'warn');
      }
      return;
    }
    // 无重做按钮但题目已解锁:改完错题直接重新提交一次
    try {
      retake.el.click();
      log('🔁 该节点无「重做」按钮,但题目已解锁:已重新提交(第 ' + redoCounts[nodeKey] + '/' + redoMax + ' 次)', 'ok');
      await sleep(3);
      const ack = readSubmitAck(wins);
      if (ack === 'fail') {
        for (const w of wins) { if (clickButtonByText(w, ['确定', '确认', '提交'])) break; }
        await sleep(2);
      }
    } catch (e) {
      log('重新提交失败,请手动操作(错题本已更新): ' + (e.message || e), 'warn');
    }
  }

  /* ==================== 章节主循环 ==================== */
  let running = false;
  let lastIframeUrl = '';
  let pendingRun = false;   // 跑任务时页面被切走:收手后按新页面重扫,而不是把新 URL 记下来当"已完成"
  let runEpoch = 0;         // 页面切换时自增;正在跑的那轮发现令牌变了立刻收手(旧 DOM 已失效,继续干只会空转)
  let activeEpoch = 0;

  // 本轮是否该收手:用户点了暂停,或页面已被切走
  const runAborted = () => PAUSED || activeEpoch !== runEpoch;

  // 诊断用(排查"切页后不动了"):控制台执行 __cxRunState() 看轮次令牌与运行标志
  try {
    window.__cxRunState = () => ({ epoch: runEpoch, active: activeEpoch, running, pending: pendingRun, paused: PAUSED, url: lastIframeUrl });
  } catch (e) { /* ignore */ }

  // 通用:按可见文本点击元素(tab/按钮)
  function clickByText(win, texts) {
    const nodes = win.document.querySelectorAll('button, a, div, span, li');
    for (const n of nodes) {
      const t = (n.textContent || '').trim();
      if (!t || t.length > 20) continue;
      for (const kw of texts) {
        if (t === kw || (t.includes(kw) && !n.querySelector('input'))) {
          try { n.click(); } catch (e) { /* ignore */ }
          return true;
        }
      }
    }
    return false;
  }

  // 点"下一节/下一章":多入口兜底(老版 .nextChapter、onclick 带 nextChapter、文本按钮、目录树)
  function clickNextChapterBtn() {
    const sels = ['.nextChapter', '.nextChapterBtn', '.nextChapterBtnA', '#nextChapter',
      '#prevNextFocusNext', 'a[onclick*="nextChapter"]', '.prev_next .next', '.jb_btn.next'];
    for (const s of sels) {
      let el = null;
      try { el = document.querySelector(s); } catch (e) { el = null; }
      // 隐藏的元素点了也没反应(新版常把「下一节」藏起来),跳过
      if (el && !isHidden(el)) { try { el.click(); return true; } catch (e) { /* ignore */ } }
    }
    let nodes = [];
    try { nodes = Array.from(document.querySelectorAll('button, a, div, span, li')); } catch (e) { nodes = []; }
    for (const n of nodes) {
      const t = String(n.textContent || '').replace(/\s+/g, '');
      if (!t || t.length > 10) continue;
      if (t === '下一节' || t === '下一章' || t === '下一节>' || t === '下一章>' || t === '下一节»') {
        if (isHidden(n)) continue;
        try { n.click(); return true; } catch (e) { /* ignore */ }
      }
    }
    // 最后一档:点右侧目录里的下一个章节项
    return clickNextFromCatalog();
  }

  function isHidden(el) {
    try {
      if (!el || !el.getBoundingClientRect) return true;
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return true;
      const cs = getComputedStyle(el);
      return cs.display === 'none' || cs.visibility === 'hidden';
    } catch (e) { return false; }
  }

  // 从目录树点下一章:新版 mooc2 大量课程不再渲染「下一节」按钮,只有右侧目录,
  // 光靠 .nextChapter 会判成"已到最后一章",整门课就停在这一章不再往下走(用户看到的"不会自己切了")
  function clickNextFromCatalog() {
    const norm = (el) => String((el && el.textContent) || '').replace(/\s+/g, '');
    const cur = norm(document.querySelector('.posCatalog_select')) || String(readChapterName() || '').replace(/\s+/g, '');
    const lists = ['.posCatalog_name', '#chapterList li', '.chapterList li', 'ul.chapter li',
      '.catalog_show li', '.chapter_item'];
    for (const s of lists) {
      let items = [];
      try { items = Array.from(document.querySelectorAll(s)); } catch (e) { items = []; }
      if (items.length < 2) continue;
      let idx = -1;
      if (cur) {
        for (let i = 0; i < items.length; i++) {
          if (norm(items[i]) && norm(items[i]) === cur) { idx = i; }
        }
        // 目录里章名常带序号/后缀差异,精确匹配不到就退化成包含匹配
        if (idx < 0) {
          for (let i = 0; i < items.length; i++) {
            const t = norm(items[i]);
            if (t && cur && (t.includes(cur) || cur.includes(t))) { idx = i; }
          }
        }
      }
      if (idx < 0) continue;   // 认不出当前章就别乱点,免得跳到别的章
      for (let j = idx + 1; j < items.length; j++) {
        const it = items[j];
        if (!norm(it) || norm(it) === cur) continue;
        const target = it.querySelector('a') || it.querySelector('.posCatalog_name') || it;
        if (isHidden(target)) continue;
        try { target.click(); return true; } catch (e) { /* ignore */ }
      }
    }
    return false;
  }

  // 兼容旧名
  const clickNextSection = clickNextChapterBtn;

  // 当前章节指纹(章节名 + 卡片 iframe 地址 + 前几个任务点标识)
  // 只看章节名和 iframe 地址不够:很多课程每章都叫「章节测验」,切章时 iframe 地址也可能沿用,
  // 于是"没切过去"被当成"切过去了",脚本对着旧章空转。
  function chapterSignature() {
    let href = '';
    let body = '';
    try {
      const f = document.querySelector('#iframe');
      if (f && f.contentWindow) {
        const CW = f.contentWindow;
        href = String(CW.location.href || '');
        const icons = Array.from(CW.document.querySelectorAll('.ans-job-icon')).slice(0, 3);
        body = icons.map((ic) => {
          const fr = ic.parentElement ? ic.parentElement.querySelector('iframe') : null;
          return fr ? String(fr.getAttribute('src') || '').slice(-50) : '-';
        }).join(';');
        if (!icons.length) {
          body = String((CW.document.body && CW.document.body.textContent) || '').replace(/\s+/g, '').slice(0, 60);
        }
      } else if (f) {
        href = String(f.getAttribute('src') || '');
      }
    } catch (e) { href = ''; }
    return (readChapterName() || '') + '|' + href + '|' + body;
  }

  // 切下一节/下一章:点完必须确认页面真的换了章节,没换就重试。
  // 旧实现点了就当成功 —— 按钮无效时同一章会被反复扫描,日志刷屏还以为是"切过去了"
  async function switchNextChapter(tag) {
    const label = tag || '下一章';
    const before = chapterSignature();
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (runAborted()) return false;
      if (!clickNextChapterBtn()) {
        // 没有按钮就是到头了(最后一节/最后一章)。以前这里还要重试 3 次、每次等 1s,
        // 白等 3 秒只是把"没得切"重复说三遍,对结果没有任何帮助
        log(`🏁 没有「${label}」入口,已到课程最后一个章节,自动切换到此结束`, 'warn');
        log('👉 若还有其它章节要刷,请在课程目录里手动点开,脚本会自动接着处理', 'info');
        return false;
      }
      for (let i = 0; i < 16; i++) {
        await sleep(0.5);
        if (runAborted()) return false;
        if (chapterSignature() !== before) {
          // 刚变过去可能只是加载中间态,再等一会儿复核一次,确认不是"闪一下又回到原章节"
          const sig = chapterSignature();
          await sleep(1.2);
          if (chapterSignature() !== before && chapterSignature() === sig) {
            // 页面确实换了章:清掉旧的 iframe 记录,让 startWatch 立刻按新页面接手续扫,
            // 不用等下一次 URL 变化(有些课程切章后地址栏/iframe 地址并不变)
            lastIframeUrl = '';
            log(`→ 已切换到${label}`, 'ok');
            return true;
          }
          break;   // 只是中间态,退回重试
        }
      }
      log(`点了「${label}」但页面没变化(第 ${attempt}/3 次),稍后重试`, 'warn');
      await sleep(1.5);
    }
    log(`⛔ 连续 3 次都没切到${label}(按钮点了没反应),停止自动切换,避免同一章反复扫描`, 'warn');
    log('👉 如需继续,请手动点一下课程目录里的下一章,脚本会自动接着处理新章节', 'info');
    return false;
  }

  // 顶层弹题处理(2026 新版弹题直接渲染在顶层 document,选项是 radio)
  async function topLevelQuiz() {
    const els = Array.from(document.querySelectorAll(QUIZ_ITEM_SEL));
    if (els.length) {
      log(`📝 检测到顶层题目(共 ${els.length} 题)`, 'ok');
      const ok = await answerQuizElements(window, els, '顶层测验');
      log(`顶层测验作答完成(${ok}/${els.length}),请留意提交按钮`, 'ok');
      return;
    }
    const container = heuristicFindQuiz(window);
    if (container) {
      const q = extractHeuristicQuestion(container);
      if (q && q.question) {
        log(`❓ 检测到顶层弹题: ${q.question.slice(0, 40)}...`, 'warn');
        const answers = await getAnswers(q);
        const ok = setHeuristicAnswer(answers, q, container);
        log(ok ? '弹题已作答' : '弹题未能作答', ok ? 'ok' : 'warn');
        await sleep(0.3);
        clickButtonByText(window, ['继续学习', '确定', '提交', '下一题', '关闭', '继续', '我知道了']);
      }
    }
  }

  // 新版知识卡片循环(2025-2026 knowledge/cards 结构:卡片内嵌视频/图片/检测模块,顶层切节)
  async function newChapterLoop(cardsWin) {
    log('🧭 检测到新版知识卡片结构,启用新适配', 'ok');
    if (runAborted()) return;
    const limitHit = () => {
      try {
        const txt = String(document.body ? document.body.textContent : '') + ' ' + String(cardsWin.document.body ? cardsWin.document.body.textContent : '');
        return txt.includes('今日视频任务点完成数已达上限');
      } catch (e) { return false; }
    };
    if (limitHit()) {
      log('⏹ 平台提示:今日视频任务点已达上限,跳过视频任务(明天恢复),只处理学习检测', 'warn');
    }
    // 0) 顶层题目(新版弹题/判断题直接渲染在顶层 document)
    await topLevelQuiz();
    // 1) 学习检测:点击 tab → 等 work iframe → 做题;若无 work iframe 则尝试顶层题目
    if (CONFIG.autoWork) {
      const tabClicked = clickByText(cardsWin, ['学习检测', '学习测验']);
      if (tabClicked) {
        await sleep(2);
        let workFrame = null;
        for (let i = 0; i < 20 && !workFrame; i++) {
          const fs = Array.from(cardsWin.document.querySelectorAll('iframe'));
          workFrame = fs.find((f) => isWorkSrc(f.src)) || null;
          if (!workFrame) {
            // 检测弹窗有时挂在顶层 document 上
            try {
              workFrame = Array.from(document.querySelectorAll('iframe')).find((f) => isWorkSrc(f.src)) || null;
            } catch (e) { /* ignore */ }
          }
          if (!workFrame) await sleep(1);
        }
        if (workFrame) {
          await workTask(workFrame);
          log('✓ 学习检测完成', 'ok');
        } else {
          log('学习检测 tab 已点,但未找到测验 iframe,改为整页扫描题目', 'warn');
          await topLevelQuiz();
          const deep = findQuizTree(cardsWin);
          if (deep) {
            log(`🧩 卡片内找到 ${deep.els.length} 道题,直接作答`, 'ok');
            await answerQuizElements(deep.win, deep.els, '学习检测');
          } else {
            dumpFrames(cardsWin, '学习检测');
          }
        }
      }
    }
    // 2) 视频任务(平台未限流时)
    if (runAborted()) { log('⏸ 已暂停,跳过后续任务', 'warn'); return; }
    if (!limitHit()) {
      let videoFrame = null;
      for (let i = 0; i < 20 && !videoFrame; i++) {
        const fs = Array.from(cardsWin.document.querySelectorAll('iframe'));
        videoFrame = fs.find((f) => /\/ananas\/modules\/video\//.test(String(f.src || ''))) || null;
        if (!videoFrame) await sleep(1);
      }
      if (videoFrame && CONFIG.autoVideo) {
        await videoTask(videoFrame, cardsWin);
      }
    }
    // 3) 图片任务
    {
      const fs = Array.from(cardsWin.document.querySelectorAll('iframe'));
      const imgFrame = fs.find((f) => /\/ananas\/modules\/(img|image|picture)\//.test(String(f.src || '')));
      if (imgFrame) await imageTask(imgFrame);
    }
    // 3.5) PDF/PPT/文档任务(纯文档单模块卡片,如 3.8 节)
    {
      const fs = Array.from(cardsWin.document.querySelectorAll('iframe'));
      const docFrame = fs.find((f) => /\/ananas\/modules\/(pdf|ppt|pptx|doc|word)\//.test(String(f.src || '')));
      if (docFrame) await docTask(docFrame, { label: '文档', maxMs: 45000 });
    }
    // 4) 切下一节
    if (runAborted()) return;
    await sleep(0.3);
    if (CONFIG.autoJump) await switchNextChapter('下一节');
    else log('自动切节已关闭,停在当前节', 'info');
  }

  // 任务点是否已完成:老版把 ans-job-finished 挂在卡片外层,新版挂在自己身上或内部图标上
  // ⚠ 关键:只能在"这个 icon 专属"的范围内找完成标记。学习通新版章节页里,多个任务点图标
  //   常共用一个父容器;若用 p.querySelector('.ans-job-finished') 或父容器文本匹配"已完成",
  //   只要同容器里有任何一个任务完成,其余未完成节点都会被误判为完成(用户反馈的"没做完却显示完成")。
  function jobFinished(icon) {
    try {
      if (!icon) return false;
      // 1) icon 自身的完成标记(新旧版主路径,最可靠)
      if (icon.classList && icon.classList.contains('ans-job-finished')) return true;
      const title = String(icon.title || icon.getAttribute('aria-label') || '');
      if (/已完成|已完成学习|学习完成/.test(title)) return true;
      // 2) 老版把标记挂在卡片外层:只认"专属这个 icon"的父级。
      //    父级里若含多个 .ans-job-icon,说明它是任务列表容器,兄弟节点的完成不能代表本节点。
      const p = icon.parentElement;
      if (!p) return false;
      const iconsIn = (node) => {
        try { return node && node.querySelectorAll ? node.querySelectorAll('.ans-job-icon').length : 0; }
        catch (e) { return 0; }
      };
      if (iconsIn(p) <= 1) {
        if (p.classList && p.classList.contains('ans-job-finished')) return true;
        // 老版有的在卡片外再套一层包装,向上只认一层且同样要求"专属本节点"
        const gp = p.parentElement;
        if (gp && iconsIn(gp) <= 1 && gp.classList && gp.classList.contains('ans-job-finished')) return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  // 一轮处理完后等平台把"已完成"标记刷回来(最少 3s、最多 15s),避免刚做完就复检导致重复跑
  async function waitIconsSettled(cardsWin, maxMs = 15000) {
    const start = Date.now();
    let prev = -1;
    while (Date.now() - start < maxMs) {
      await sleep(1);
      let remain = -1;
      try {
        remain = Array.from(cardsWin.document.querySelectorAll('.ans-job-icon')).filter((ic) => !jobFinished(ic)).length;
      } catch (e) { return; }
      if (remain === prev && Date.now() - start >= 3000) return;
      prev = remain;
    }
  }

  async function chapterLoop() {
    await waitElementLoaded(window, '#iframe', 30000, runAborted);
    const cardsIframe = document.querySelector('#iframe');
    if (!cardsIframe) return;
    await waitIframeLoaded(cardsIframe, 60000, runAborted);
    if (runAborted()) return;
    let cardsWin = null;
    try { cardsWin = cardsIframe.contentWindow; } catch (e) {
      log('章节 iframe 无法访问(跨域),请确认页面域名与脚本匹配', 'err');
      return;
    }
    try { if (typeof window.scroll2Job === 'function') window.scroll2Job(); } catch (e) { /* ignore */ }
    // ⚠ 章节识别必须等目录树真正渲染出来。采集样本证明:页面加载早期 #coursetree 为空,
    // 此时读到的"当前章节"是残留的默认节点(1.1 质点的运动描述),与 URL chapterId 无关。
    // 基于错误章节名 + 残缺任务点扫描,就会把没做完的作业判成"已完成/已处理"并误切章。
    const chapterId = readChapterId();
    // 真实学习通页有 chapterId + #coursetree:等目录渲染完再读章节名(最多 10s),
    // 避免加载早期读到残留的默认节点。mock/特殊页没有这套结构,读不到也不干等。
    if (chapterId) {
      for (let i = 0; i < 20 && !catalogReady(); i++) await sleep(0.5);
    }
    curChapterName = readChapterName();
    if (!curChapterName) {
      // 有 chapterId 却仍读不到章节名 = 目录还没好,暂缓本轮,下次轮询再进
      if (chapterId) {
        log(`⏳ 目录树尚未渲染出章节节点(chapterId ${chapterId}),暂缓扫描以免误判`, 'warn');
        return;
      }
      curChapterName = '当前章节';   // 无目录树的页面(如模拟页):占位,不影响扫描
    }
    // 等卡片渲染完再判断结构:刚切章节时立刻数任务点容易数到 0,导致整章被跳成"新版结构"
    const cardsReady = () => {
      try {
        if (cardsWin.document.querySelector('.ans-job-icon')) return true;
        const fs = Array.from(cardsWin.document.querySelectorAll('iframe'));
        return fs.some((f) => /ananas\/modules\/|\/dowork|doHomeWorkNew/.test(String(f.src || '')));
      } catch (e) { return false; }
    };
    for (let i = 0; i < 24 && !cardsReady(); i++) await sleep(0.5);
    const listIcons = () => Array.from(cardsWin.document.querySelectorAll('.ans-job-icon'));
    // 平台在任务点完成后会重绘列表,闭包里抓到的旧 icon 会脱离文档、永远读不到"已完成"。
    // 所以按 iframe src 认出"同一个任务点"的当前节点再判断,避免把别的节点当成本节点
    const iconDone = (icon, idx) => {
      let now = [];
      try { now = listIcons(); } catch (e) { return jobFinished(icon); }
      const cur = now[idx];
      if (cur && cur === icon) return jobFinished(cur);
      const srcOf = (ic) => {
        try {
          const f = ic.parentElement ? ic.parentElement.querySelector('iframe') : null;
          return f ? String(f.src || '').slice(-60) : '';
        } catch (e) { return ''; }
      };
      const want = srcOf(icon);
      if (want) {
        const match = now.find((ic) => srcOf(ic) === want);
        if (match) return jobFinished(match);
      }
      return jobFinished(icon);
    };
    // 仅保存模式:已暂存过的测验,平台永远标「未完成」,这里当作已处理,
    // 否则复检轮会反复进来重做同一份题(仅保存与任务点完成检测的冲突就在这)
    const iconSaved = (ic) => {
      if (!CONFIG.quizSaveOnly) return false;
      try {
        const f = ic.parentElement ? ic.parentElement.querySelector('iframe') : null;
        if (!f || !isWorkSrc(f.src)) return false;
        return isQuizSaved((readChapterId() || curChapterName || '') + '|' + String(f.src || '').slice(-60));
      } catch (e) { return false; }
    };
    const total = listIcons().length;
    if (!total) {
      log('未找到任务点图标,尝试新版知识卡片模式处理...', 'warn');
      try {
        const frames = Array.from(cardsWin.document.querySelectorAll('iframe'));
        const srcs = frames.map((f) => String(f.src || f.getAttribute('data') || '').slice(0, 120));
        log('🔍 侦察:卡片 iframe 共 ' + frames.length + ' 个,src 列表: ' + JSON.stringify(srcs), 'info');
      } catch (e) {
        log('🔍 侦察失败: ' + e.message, 'err');
      }
      await newChapterLoop(cardsWin);
      return;
    }
    log(`📚 当前章节:${curChapterName || '未识别'}${chapterId ? ` (chapterId ${chapterId})` : ''},共 ${total} 个任务点`, 'ok');

    // 复检:一轮跑完重新数"还没完成"的任务点,最多 3 轮。
    // 原实现只扫一遍就切下一章 —— 卡在懒加载/超时/临时失败上的节点会被永久跳过,
    // 用户看到的就是"整章刷完却还有红的任务点"。
    const MAX_ROUNDS = 3;
    const attempts = {};   // 同一节点最多尝试 2 次(跨轮累计),防止某个坏节点把整章拖进死循环
    let left = -1;
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      if (runAborted()) return;
      const icons = listIcons();
      // 分开统计:真正完成 / 仅保存记账排除 / 待处理。文案必须反映真实原因,
      // 否则"仅保存"的测验明明平台仍标未完成,日志却谎报"全部完成(含仅保存过的测验)",
      // 用户会误以为那些作业已经做完。
      const savedIcons = icons.filter((ic) => iconSaved(ic));
      const todo = icons.filter((ic) => !jobFinished(ic) && !iconSaved(ic));
      if (!todo.length) {
        left = 0;
        const finishedCnt = icons.length - savedIcons.length;
        const tail = savedIcons.length
          ? `(真正完成 ${finishedCnt} 个 + 仅保存记账 ${savedIcons.length} 个)`
          : `(${icons.length} 个)`;
        log(`✓ 本章任务点已处理完${tail}`, 'ok');
        break;
      }
      log(`第 ${round}/${MAX_ROUNDS} 轮扫描:共 ${icons.length} 个任务点,待处理 ${todo.length} 个`);
      for (let idx = 0; idx < icons.length; idx++) {
        const icon = icons[idx];
        if (jobFinished(icon) || iconSaved(icon)) continue;
        if (runAborted()) { if (PAUSED) log('⏸ 已暂停,本轮任务停止(点 ▶ 恢复)', 'warn'); return; }
        const parent = icon.parentElement;
        let iframe = parent ? parent.querySelector('iframe') : null;
        if (!iframe) {
          // 懒加载:任务点卡片有时会晚一点才插入 iframe,等 5s 再说"没有"
          for (let k = 0; k < 10 && !iframe; k++) {
            await sleep(0.5);
            iframe = parent ? parent.querySelector('iframe') : null;
          }
        }
        if (!iframe) { log('任务点无 iframe(等待 5s 仍未出现),本轮跳过', 'warn'); continue; }
        let info = {};
        try { info = JSON.parse(iframe.getAttribute('data') || '{}'); } catch (e) { /* ignore */ }
        const name = info.name || info.title || '';
        const src = iframe.src || '';
        const key = idx + '|' + src.slice(-60);
        if ((attempts[key] || 0) >= 2) {
          log(`↷ 跳过(该任务点已尝试 2 次仍未完成):${name || src.slice(-40)}`, 'warn');
          continue;
        }
        attempts[key] = (attempts[key] || 0) + 1;
        curNodeName = name || src.slice(-40);
        log(`开始任务点: ${curNodeName}`);
        try {
          if (src.includes('/ananas/modules/video/index.html')) {
            if (CONFIG.autoVideo) await videoTask(iframe, cardsWin); else log('视频任务已跳过(配置关闭)');
          } else if (src.includes('/ananas/modules/audio/index.html')) {
            if (CONFIG.autoAudio) await audioTask(iframe); else log('音频任务已跳过(配置关闭)');
          } else if (isWorkSrc(src)) {
            if (CONFIG.autoWork) await workTask(iframe); else log('测验任务已跳过(配置关闭)');
          } else if (/\/ananas\/modules\/(pdf|doc|word)\//.test(src)) {
            await docTask(iframe, { label: '文档', isDone: () => iconDone(icon, idx) });
          } else if (/\/ananas\/modules\/(ppt|pptx)\//.test(src)) {
            await docTask(iframe, { label: 'PPT', isDone: () => iconDone(icon, idx) });
          } else if (src.includes('/ananas/modules/img/') || src.includes('/ananas/modules/image/') || src.includes('/ananas/modules/picture/') || /img.*index\.html/.test(src)) {
            await imageTask(iframe);
          } else {
            // 未知包装:先看看里面是不是题目,是就按测验处理(新版各种嵌法都能兜住)
            let inner = null;
            try { inner = findQuizTree(iframe.contentWindow); } catch (e) { /* ignore */ }
            if (inner) {
              log('🕵 未知任务类型内含题目,按测验处理');
              if (CONFIG.autoWork) await workTask(iframe);
            } else {
              log('未知任务类型: ' + src, 'warn');
              log('🔍 未知模块 src 全文: ' + src, 'info');
            }
          }
        } catch (e) {
          if (runAborted()) return;   // 暂停/切页导致的取消,不当成异常刷屏
          log(`任务处理异常: ${e.message}`, 'err');
        }
        if (runAborted()) { if (PAUSED) log('⏸ 已暂停,本轮任务停止(点 ▶ 恢复)', 'warn'); return; }
        await sleep(0.3);
      }
      // 复检前等状态刷新,否则刚做完的节点还会被当成未完成
      await waitIconsSettled(cardsWin);
      if (runAborted()) return;
      const nowIcons = listIcons();
      const nowSaved = nowIcons.filter((ic) => iconSaved(ic)).length;
      const reallyDone = nowIcons.filter((ic) => jobFinished(ic)).length;
      left = nowIcons.filter((ic) => !jobFinished(ic) && !iconSaved(ic)).length;
      log(`第 ${round} 轮结束:真正完成 ${reallyDone}/${nowIcons.length} 个` +
        (nowSaved ? `,另有 ${nowSaved} 个仅保存未提交(平台仍显示未完成)` : ''), left ? 'warn' : 'ok');
      if (!left) break;
      if (round < MAX_ROUNDS) log(`🔁 还有 ${left} 个任务点未完成,开始复检第 ${round + 1} 轮`, 'warn');
    }
    if (runAborted()) return;
    if (left > 0) {
      log(`⛔ 复检 ${MAX_ROUNDS} 轮后仍有 ${left} 个任务点未完成,具体是哪些节点见上方各轮日志`, 'warn');
      if (CONFIG.autoJump) {
        log('⏭ 继续下一章(未完成的节点不会自动回来重试,需人工处理)', 'warn');
        await switchNextChapter('下一章');
        return;
      }
      log('⛔ 自动切章已关闭,停在本章', 'warn');
      return;
    }
    log(`本章扫描结束(共 ${total} 个任务点)`, 'ok');
    if (CONFIG.autoJump) {
      await switchNextChapter('下一章');
    } else {
      log('自动切章已关闭,本章完成后停在当前页', 'info');
    }
  }

  function startWatch() {
    initPanel();
    log('挂机引擎已启动,开始扫描任务点...', 'ok');
    let seenUrl = '';
    let seenSince = Date.now();
    setInterval(() => {
      try {
        const f = document.querySelector('#iframe');
        if (!f || !f.contentWindow) return;
        let url = '';
        try { url = f.contentWindow.location.href; } catch (e) { return; }
        const now = Date.now();
        // 页面切换有中间态(about:blank、加载中的旧地址)。先记下来,等它稳定 1.2s 再认,
        // 否则中间态会被当成"用户切了页面",把刚起来的那轮反复作废
        if (url !== seenUrl) { seenUrl = url; seenSince = now; return; }
        if (url === lastIframeUrl) return;
        if (now - seenSince < 1200) return;
        lastIframeUrl = url;
        runEpoch++;   // 旧轮手里的 iframe/DOM 已经是上一条页面了
        if (running) {
          // 用户手动切了章节/课程:老的一轮还在对着旧 iframe 干活。
          // 以前这里只更新 URL 就直接 return,等老的一轮(可能永远卡在失效播放器上)结束后,
          // 新 URL 已被"消费",再也不会触发扫描 —— 表现就是"切了页面脚本就不动了"
          pendingRun = true;
          log('🔀 检测到页面已切换,当前任务收手后按新页面重扫', 'warn');
          return;
        }
        runOnce();
      } catch (e) { /* ignore */ }
    }, 1000);
  }

  async function runOnce() {
    if (running) { pendingRun = true; return; }
    if (PAUSED) return;
    running = true;
    pendingRun = false;
    activeEpoch = ++runEpoch;
    setStatus('工作中');
    try {
      await chapterLoop();
    } catch (e) {
      if (!runAborted()) log('主循环异常: ' + e.message, 'err');
    } finally {
      running = false;
      setStatus(PAUSED ? '已暂停' : '待机');
      const again = pendingRun;
      pendingRun = false;
      if (again && !PAUSED) runOnce();
    }
  }

  // 面板点「恢复」时调用:重跑一轮(暂停时循环是中断退出的,URL 没变不会自动触发)
  function resumeWatching() {
    if (!ACTIVE_ADAPTER) return;
    // 智慧树 / 雨课堂:循环体是 while(!PAUSED),暂停即退出,重跑就是从当前进度继续
    if (ACTIVE_ADAPTER.id === 'zhihuishu') {
      try { zhihuishuLoop(); } catch (e) { log('智慧树循环重启失败: ' + e.message, 'err'); }
      return;
    }
    if (ACTIVE_ADAPTER.id === 'yuketang') {
      try { yuketangLoop(); } catch (e) { log('雨课堂循环重启失败: ' + e.message, 'err'); }
      return;
    }
    if (ACTIVE_ADAPTER.id !== 'chaoxing') return;
    let kind = 'chapter';
    try { kind = ACTIVE_ADAPTER.pageKind ? ACTIVE_ADAPTER.pageKind() : 'chapter'; } catch (e) { /* ignore */ }
    // 作业页:暂停时 homeworkTask 根本没启动,这里从头跑一遍(不会自动交卷)
    if (kind === 'homework') {
      try { homeworkTask(); } catch (e) { if (!runAborted()) log('作业流程启动失败: ' + e.message, 'err'); }
      return;
    }
    if (kind !== 'chapter') return;
    // 旧版章节页:先切 mooc2。跳转会重载页面,这里放行一次自动开始,免得重载后又被停在暂停
    if (!location.href.includes('mooc2=1')) {
      log('检测到旧版章节页,正在切换到新版(mooc2)...', 'warn');
      setForceRunOnce();
      location.href += (location.href.includes('?') ? '&' : '?') + 'mooc2=1';
      return;
    }
    if (running) { pendingRun = true; return; }
    // 先把"当前 URL"记为已处理,再重跑;否则下一轮扫描会把同一个 URL 当成"用户切了页面",
    // 立刻把刚起来的这轮又作废(表现为恢复后视频反复重开)
    try {
      const f = document.querySelector('#iframe');
      if (f && f.contentWindow) lastIframeUrl = f.contentWindow.location.href;
    } catch (e) { /* ignore */ }
    runOnce();
  }

  /* ==================== 适配器:学习通 ==================== */
  const CX_CHAPTER_PATHS = [
    '/mycourse/studentstudy', '/mooc-ans/mycourse/studentstudy', '/mooc2-ans/mycourse/studentstudy'
  ];
  const CX_HOMEWORK_PATHS = [
    '/work/doHomeWorkNew', '/mooc-ans/work/doHomeWorkNew', '/mooc2-ans/work/doHomeWorkNew',
    '/mooc2/work/dowork', '/mooc-ans/mooc2/work/dowork', '/mooc2-ans/mooc2/work/dowork'
  ];

  registerAdapter({
    id: 'chaoxing',
    name: '学习通',
    match() {
      const p = location.pathname;
      return CX_CHAPTER_PATHS.includes(p) || CX_HOMEWORK_PATHS.includes(p);
    },
    pageKind() {
      if (CX_HOMEWORK_PATHS.includes(location.pathname)) return 'homework';
      if (CX_CHAPTER_PATHS.includes(location.pathname)) return 'chapter';
      return 'other';
    },
    selfCheck() {
      if (this.pageKind() === 'homework') {
        const n = document.querySelectorAll('.questionLi, .TiMu').length;
        return { ok: n > 0, detail: n ? ('找到 ' + n + ' 道题目') : '未找到题目容器(.questionLi / .TiMu)' };
      }
      const marks = [
        ['#iframe', !!document.querySelector('#iframe')],
        ['.ans-job-icon', !!document.querySelector('.ans-job-icon')],
        ['.nextChapter', !!document.querySelector('.nextChapter')],
        ['mooc-ans', !!document.querySelector('mooc-ans, .knowledge-card')]
      ].filter((x) => x[1]).map((x) => x[0]);
      return {
        ok: marks.length > 0,
        detail: marks.length ? ('命中:' + marks.join('/')) : '未找到 #iframe / .ans-job-icon / .nextChapter 任一节点'
      };
    },
    snapshotHints: { jobIcon: '.ans-job-icon', quiz: '.TiMu' },
    start() {
      initPanel();
      // 关闭「进入页面自动开始」时:面板照常挂出,但业务循环不启动,状态停在「已暂停」
      if (!autoStartEnabled()) { holdAtPausedStart(); return; }
      if (this.pageKind() === 'homework') {
        homeworkTask();
        return;
      }
      if (!location.href.includes('mooc2=1')) {
        log('检测到旧版章节页,正在切换到新版(mooc2)...', 'warn');
        location.href += (location.href.includes('?') ? '&' : '?') + 'mooc2=1';
        return;
      }
      startWatch();
    }
  });
  /* ==================== 适配器:智慧树 / 知到 ====================
     页面形态:studyh5.zhihuishu.com/videoStudy.html#/studyVideo?...  (hash 路由 SPA)
     特点:切视频不刷新页面;任务点在侧边栏目录树;弹题以浮层出现;
          完成度按"累计观看时长"校验,倍速过高可能不计入 → 默认封顶 1.5x
     状态:实验。选择器集中在 ZHS_SEL,失配会明确报错并提示采集页面结构。
  ==================== */
  const ZHS_SEL = {
    video: '#vjs_container video, .videoArea video, video',
    // 目录树节点(多版本兜底:老版 .clearfix.video / 新版 el-tree 节点 / 通用 li)
    lesson: '.clearfix.video, .catalogue li, .chapterList li, .el-tree-node__content, .section-item, .video-item',
    active: /(^|\s)(active|current|playing|on)(\s|$)/,
    doneFlag: /已完成|完成|100%|finish|complete|done|icon-dui|已学完|isFinish/,
    nextBtn: ['下一节', '下一章', '下一个', '继续学习']
  };

  function zhsVideo() {
    try { return document.querySelector(ZHS_SEL.video); } catch (e) { return null; }
  }

  function zhsLessons() {
    try {
      return Array.from(document.querySelectorAll(ZHS_SEL.lesson)).filter((el) => isVisible(el));
    } catch (e) { return []; }
  }

  function zhsIsDone(el) {
    const cls = (el.className || '').toString();
    const t = (el.textContent || '').slice(0, 60);
    return ZHS_SEL.doneFlag.test(cls) || ZHS_SEL.doneFlag.test(t);
  }

  // 点亮一个视频:静音 + 限速 + 播放
  let zhsRateLogged = false;
  function zhsPlay(v) {
    try {
      if (!v.muted) v.muted = true;
      const rate = Math.min(Number(CONFIG.speed) || 1, 1.5);   // 智慧树按累计时长校验,超过 1.5x 容易白刷
      if (Math.abs(v.playbackRate - rate) > 0.01) v.playbackRate = rate;
      if (v.paused) {
        const p = v.play();
        if (p && p.catch) p.catch(() => { /* 等用户手势 */ });
      }
      if (!zhsRateLogged) {
        zhsRateLogged = true;
        log(`智慧树:静音 + ${rate}x 播放(高于 1.5x 可能不计入时长)`, 'info');
      }
    } catch (e) { /* ignore */ }
  }

  // 弹题:用内核的启发式定位 + 现有答案通道作答
  async function zhsHandlePopup() {
    let box = null;
    try { box = heuristicFindQuiz(window); } catch (e) { box = null; }
    if (!box) return false;
    if (wasHandledRecently(box)) return true;

    const q = extractHeuristicQuestion(box);
    if (!q) return false;
    const ans = await getAnswers(q);
    if (!ans || !ans.length) { log('智慧树弹题:未取到答案,先跳过', 'warn'); return false; }

    const ok = setHeuristicAnswer(ans, q, box);
    log(`智慧树弹题(${q.type === '3' ? '判断' : '选择'}): ${ans.join('/')} → ${ok ? '已作答' : '作答失败'}`, ok ? 'ok' : 'warn');
    await sleep(1);
    clickButtonByText(window, ZHS_SEL.nextBtn);
    return ok;
  }

  // 切到下一个未完成的视频节点
  function zhsGotoNextLesson() {
    const items = zhsLessons();
    if (!items.length) {
      // 没有目录树时,尝试页面上的"下一节"按钮
      return clickButtonByText(window, ZHS_SEL.nextBtn);
    }
    let cur = items.findIndex((el) => ZHS_SEL.active.test((el.className || '').toString()));
    if (cur < 0) cur = items.findIndex((el) => el.contains(zhsVideo()));
    for (let i = cur + 1; i < items.length; i++) {
      if (!zhsIsDone(items[i])) {
        log(`智慧树:切换到第 ${i + 1} 个节点`, 'info');
        const clickable = items[i].querySelector('a, span, div') || items[i];
        try { clickable.click(); } catch (e) { /* ignore */ }
        return true;
      }
    }
    return clickButtonByText(window, ZHS_SEL.nextBtn);
  }

  async function zhihuishuLoop() {
    setStatus('工作中');
    log('智慧树适配器(实验):自动播放 · 静音 · 限速 · 弹题 · 自动下一节', 'warn');
    let idleTicks = 0;
    while (!PAUSED) {
      const v = zhsVideo();
      if (!v) {
        if (zhsGotoNextLesson()) { await sleep(4); continue; }
        if (idleTicks === 0) {
          log('未找到视频,也没有可切换的节点;可点面板「结构采集」把页面结构发回以完善适配', 'warn');
        }
        idleTicks++;
        await sleep(5);
        continue;
      }
      idleTicks = 0;
      zhsPlay(v);

      // 弹题优先(弹题会暂停播放)
      const handled = await zhsHandlePopup();
      if (handled) { await sleep(2); continue; }

      const dur = Number(v.duration) || 0;
      const ratio = dur ? v.currentTime / dur : 0;
      if (v.ended || ratio >= 0.95) {
        log(`智慧树:本节播完(${Math.round(ratio * 100)}%)`, 'ok');
        STATS.jobsDone = (STATS.jobsDone || 0) + 1;
        if (!zhsGotoNextLesson()) {
          log('智慧树:没有后续视频,本轮结束', 'ok');
          return;
        }
        await sleep(4);
        continue;
      }
      await sleep(2);
    }
  }

  registerAdapter({
    id: 'zhihuishu',
    name: '智慧树',
    match() {
      if (window.__CX_FORCE_PLATFORM === 'zhihuishu') return true;   // 测试钩子
      const h = location.hostname;
      if (!/(^|\.)zhihuishu\.com$/.test(h)) return false;
      return /videoStudy|videoList|studyVideo|learning\//.test(location.href);
    },
    pageKind() {
      if (/exam/i.test(location.hostname)) return 'quiz';
      return 'chapter';
    },
    selfCheck() {
      if (this.pageKind() === 'quiz') {
        return { ok: true, detail: '测验页(实验阶段暂未实现自动交卷)' };
      }
      const v = zhsVideo();
      const n = zhsLessons().length;
      if (v) return { ok: true, detail: `找到视频 + ${n} 个目录节点` };
      if (n) return { ok: true, detail: `找到 ${n} 个目录节点,视频尚未加载` };
      return { ok: false, detail: '未找到 video / 目录树节点' };
    },
    start() {
      initPanel();
      // 关闭「进入页面自动开始」时:只挂面板,循环不启动,状态停在「已暂停」
      if (!autoStartEnabled()) { holdAtPausedStart(); return; }
      if (this.pageKind() === 'quiz') {
        log('智慧树测验页:实验阶段只支持视频页,测验请用学习通那套流程手动完成', 'warn');
        return;
      }
      zhihuishuLoop();
    }
  });
  /* ==================== 适配器:雨课堂 ====================
     页面形态:一页一视频(新版 /ai-workspace/lms-graph,旧版 /pro/lms,/v2/web)
     特点:切到后台会主动暂停 → 需要"保活";完成度由服务端记录,进度条跑满也可能不算完成;
          习题/讨论是独立单元,含图片题
     状态:实验。视频播放/保活/连播已实现;习题与讨论留待接入多模态。
  ==================== */
  const YKT_SEL = {
    video: 'video',
    lesson: '.el-tree-node__content, .chapter-item, .lesson-item, .section-item, [class*=catalog] li, [class*=chapter] li',
    nextBtn: ['下一节', '下一个', '下一章', '下一课'],
    risk: /请完成验证|拖动滑块|安全验证|captcha|人机验证/i
  };

  function yktVideo() {
    try {
      return Array.from(document.querySelectorAll(YKT_SEL.video)).find((v) => {
        const d = Number(v.duration) || 0;
        return v.offsetParent !== null || d > 0;
      }) || null;
    } catch (e) { return null; }
  }

  // 保活:拦截 play/pause 与 visibility 事件,防止平台在切标签页时暂停
  let yktGuardInstalled = false;
  function yktInstallGuard() {
    if (yktGuardInstalled) return;
    yktGuardInstalled = true;
    const resume = (v) => {
      try {
        if (!v || PAUSED) return;
        if (v.paused && !v.ended) {
          const p = v.play();
          if (p && p.catch) p.catch(() => { /* 需要用户手势 */ });
        }
      } catch (e) { /* ignore */ }
    };
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) resume(yktVideo());
    }, true);
    // 平台脚本会在失焦时 pause(),这里延迟纠正
    setInterval(() => { if (!PAUSED) resume(yktVideo()); }, 1500);
    log('雨课堂:已安装后台保活(切标签页不再暂停)', 'info');
  }

  function yktRiskDetected() {
    try {
      return YKT_SEL.risk.test((document.body && document.body.innerText || '').slice(0, 4000));
    } catch (e) { return false; }
  }

  let yktRateLogged = false;
  function yktPlay(v) {
    try {
      if (!v.muted) v.muted = true;
      const rate = Math.min(Number(CONFIG.speed) || 1, 2);
      if (Math.abs(v.playbackRate - rate) > 0.01) v.playbackRate = rate;
      if (v.paused) {
        const p = v.play();
        if (p && p.catch) p.catch(() => { /* ignore */ });
      }
      if (!yktRateLogged) {
        yktRateLogged = true;
        log(`雨课堂:静音 + ${rate}x 播放`, 'info');
      }
    } catch (e) { /* ignore */ }
  }

  async function yktHandlePopup() {
    let box = null;
    try { box = heuristicFindQuiz(window); } catch (e) { box = null; }
    if (!box) return false;
    if (wasHandledRecently(box)) return true;
    const q = extractHeuristicQuestion(box);
    if (!q) return false;
    const ans = await getAnswers(q);
    if (!ans || !ans.length) { log('雨课堂弹题:未取到答案', 'warn'); return false; }
    const ok = setHeuristicAnswer(ans, q, box);
    log(`雨课堂弹题:${ans.join('/')} → ${ok ? '已作答' : '作答失败'}`, ok ? 'ok' : 'warn');
    await sleep(1);
    clickButtonByText(window, ['提交', '确定', '继续学习']);
    return ok;
  }

  function yktNext() {
    if (clickButtonByText(window, YKT_SEL.nextBtn)) return true;
    try {
      const items = Array.from(document.querySelectorAll(YKT_SEL.lesson)).filter(isVisible);
      let cur = items.findIndex((el) => /active|current|playing/.test((el.className || '').toString()));
      if (cur < 0) cur = items.findIndex((el) => el.contains(yktVideo()));
      for (let i = cur + 1; i < items.length; i++) {
        const t = (items[i].textContent || '');
        if (!/已完成|100%/.test(t)) {
          log(`雨课堂:切换到第 ${i + 1} 个节点`, 'info');
          try { (items[i].querySelector('a,span,div') || items[i]).click(); } catch (e) { /* ignore */ }
          return true;
        }
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  async function yuketangLoop() {
    setStatus('工作中');
    log('雨课堂适配器(实验):保活播放 · 静音倍速 · 弹题 · 自动连播', 'warn');
    yktInstallGuard();
    let idle = 0;
    while (!PAUSED) {
      if (yktRiskDetected()) {
        log('⚠ 检测到验证码/安全验证:立即停手,请手动通过后再继续', 'err');
        setStatus('待机');
        return;
      }
      const v = yktVideo();
      if (!v) {
        if (yktNext()) { await sleep(4); continue; }
        if (idle === 0) log('未找到视频节点;若页面确为视频页,请点「结构采集」反馈页面结构', 'warn');
        idle++;
        await sleep(5);
        continue;
      }
      idle = 0;
      yktPlay(v);
      if (await yktHandlePopup()) { await sleep(2); continue; }

      const dur = Number(v.duration) || 0;
      const ratio = dur ? v.currentTime / dur : 0;
      if (v.ended || ratio >= 0.96) {
        log(`雨课堂:本节播完(${Math.round(ratio * 100)}%),等待服务端记录进度`, 'ok');
        STATS.jobsDone = (STATS.jobsDone || 0) + 1;
        await sleep(4);
        if (!yktNext()) { log('雨课堂:没有后续节点,本轮结束', 'ok'); return; }
        await sleep(3);
        continue;
      }
      await sleep(2);
    }
  }

  registerAdapter({
    id: 'yuketang',
    name: '雨课堂',
    match() {
      if (window.__CX_FORCE_PLATFORM === 'yuketang') return true;   // 测试钩子
      const h = location.hostname;
      if (!/(^|\.)yuketang\.cn$/.test(h)) return false;
      return /\/v2\/web|\/pro\/lms|ai-workspace|lms-graph|study|lesson|video/.test(location.href) ||
        location.pathname === '/';
    },
    pageKind() {
      if (/\/exam|exam\//.test(location.href)) return 'quiz';
      return 'chapter';
    },
    selfCheck() {
      const v = yktVideo();
      if (v) return { ok: true, detail: '找到视频元素' };
      const n = document.querySelectorAll(YKT_SEL.lesson).length;
      return {
        ok: n > 0,
        detail: n ? `找到 ${n} 个课程节点,视频未加载` : '未找到 video / 课程节点'
      };
    },
    start() {
      initPanel();
      // 关闭「进入页面自动开始」时:只挂面板,循环不启动,状态停在「已暂停」
      if (!autoStartEnabled()) { holdAtPausedStart(); return; }
      if (this.pageKind() === 'quiz') {
        log('雨课堂测验/习题页:实验阶段未实现自动作答,请手动完成', 'warn');
        return;
      }
      yuketangLoop();
    }
  });
  /* ==================== 页面结构采集(用于适配新平台) ==================== */
  const PROBE_URL = 'http://127.0.0.1:8790/api/probe';

  function probeClip(s, n = 3000) {
    if (!s) return '';
    const t = String(s).replace(/\s+/g, ' ');
    return t.length > n ? t.slice(0, n) + '…' : t;
  }

  // 采集页面结构:不猜选择器,把"看起来像任务点/题目"的节点原样带回去分析
  function collectProbe() {
    const pick = (sel, limit = 8) => {
      try {
        return Array.from(document.querySelectorAll(sel)).slice(0, limit).map((e) => ({
          cls: (e.className || '').toString().slice(0, 160),
          id: e.id || null,
          tag: e.tagName,
          text: probeClip(e.textContent, 400),
          html: probeClip(e.outerHTML, 1500)
        }));
      } catch (e) { return []; }
    };
    const candidates = [];
    try {
      const all = Array.from(document.querySelectorAll('div,li,section')).slice(0, 4000);
      for (const el of all) {
        // 只收"文字像题目、且带可点选项"的容器
        const t = el.textContent || '';
        if (t.length < 8 || t.length > 1600) continue;
        const optCount = el.querySelectorAll('li,label,[class*=option],[class*=item],input[type=radio],input[type=checkbox]').length;
        if (optCount < 2) continue;
        if (!/题|选择|判断|填空|正确|错误|下列|以下/.test(t)) continue;
        candidates.push({
          tag: el.tagName,
          cls: (el.className || '').toString().slice(0, 160),
          text: probeClip(t, 300),
          html: probeClip(el.outerHTML, 1200)
        });
        if (candidates.length >= 6) break;
      }
    } catch (e) { /* ignore */ }

    const v = document.querySelector('video');
    return {
      at: new Date().toISOString(),
      version: scriptVersion(),
      url: location.href,
      hash: location.hash,
      host: location.hostname,
      path: location.pathname,
      title: document.title,
      adapter: ACTIVE_ADAPTER ? ACTIVE_ADAPTER.id : null,
      selfCheck: ACTIVE_ADAPTER && ACTIVE_ADAPTER.selfCheck ? ACTIVE_ADAPTER.selfCheck() : null,
      video: v ? {
        src: (v.currentSrc || v.src || '').slice(0, 200),
        cur: Math.round(v.currentTime), dur: Math.round(v.duration) || null,
        rate: v.playbackRate, paused: v.paused, muted: v.muted
      } : null,
      iframes: Array.from(document.querySelectorAll('iframe')).slice(0, 12).map((f) => ({
        src: (f.src || '').slice(0, 200),
        id: f.id || null,
        cls: (f.className || '').toString().slice(0, 80),
        sameOrigin: (function () { try { return !!f.contentDocument; } catch (e) { return false; } })()
      })),
      containers: pick('[class*=catalog],[class*=catalogue],[class*=chapter],[class*=lesson],[class*=menu],[class*=task],[class*=job]'),
      // 目录树节点:用于校准"当前章节"识别(页面加载早期树为空,是章节名读错的根因)
      catalogNodes: (function () {
        try {
          const tree = document.querySelector('#coursetree') || document.querySelector('.posCatalog');
          if (!tree) return [];
          return Array.from(tree.querySelectorAll('*')).filter((n) => {
            const t = String(n.textContent || '');
            return t && t.length <= 80 && (n.getAttribute('onclick') || n.getAttribute('chapterid') ||
              n.getAttribute('data-chapterid') || n.className);
          }).slice(0, 24).map((n) => ({
            tag: n.tagName,
            cls: (n.className || '').toString().slice(0, 120),
            attrs: Array.from(n.attributes || []).slice(0, 8).map((a) => a.name + '=' + String(a.value).slice(0, 100)),
            text: probeClip(n.textContent, 80)
          }));
        } catch (e) { return []; }
      })(),
      questionCandidates: candidates,
      // 解密运行时诊断脚本实际用的字体/乱码/匹配结果(离线用 fonttools 精确破解的关键)
      fontDiag: (function () {
        try { return typeof _fontDiag !== 'undefined' ? _fontDiag : null; } catch (e) { return null; }
      })(),
      fontBase64: (function () {
        // 直接复用脚本提取到的同一段 base64,确保离线分析的字体与运行时完全一致
        try {
          if (typeof _fontDiag === 'undefined' || !_fontDiag.base64Found) return '';
          const b = extractFontBase64(document);
          return b || '';
        } catch (e) { return ''; }
      })(),
      // 加密字体本体:字形比对的模糊匹配不可靠,必须拿真实字体做轮廓级精确分析
      fontFaces: (function () {
        const out = [];
        try {
          for (const st of document.querySelectorAll('style')) {
            const t = st.textContent || '';
            const re = /@font-face\s*\{[^}]*\}/gi;
            let m;
            while ((m = re.exec(t))) {
              const rule = m[0];
              const fam = (rule.match(/font-family\s*:\s*['"]?([^;'"]+)/i) || [])[1] || '';
              const b64 = (rule.match(/base64\s*,\s*([\w+/=]+)/i) || [])[1] || '';
              const urlm = (rule.match(/url\s*\(\s*['"]?(data:[^'")]+|https?:[^'")]+)/i) || [])[1] || '';
              if (b64 || urlm) out.push({ family: fam.trim(), base64: b64, url: urlm.slice(0, 300), css: probeClip(rule, 300) });
            }
          }
        } catch (e) { /* ignore */ }
        return out.slice(0, 12);
      })(),
      // 乱码样本:保留原始码点(U+XXXX),JSON 会精确转义,便于离线分析字形→字符映射
      cipherSamples: (function () {
        const out = [];
        try {
          const els = Array.from(document.querySelectorAll('.font-cxsecret')).slice(0, 20);
          for (const el of els) {
            const raw = String(el.textContent || '');
            out.push({
              cls: (el.className || '').toString().slice(0, 80),
              text: probeClip(raw, 160),
              codepoints: Array.from(raw).slice(0, 120).map((c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'))
            });
          }
        } catch (e) { /* ignore */ }
        return out;
      })(),
      buttons: Array.from(document.querySelectorAll('button,a,div[class*=btn],[class*=button]')).slice(0, 40)
        .map((b) => ({ text: probeClip(b.textContent, 20), cls: (b.className || '').toString().slice(0, 80), tag: b.tagName }))
        .filter((b) => b.text)
    };
  }

  function sendProbe(reason) {
    // 采集器默认关闭:开源版不采集/上报任何页面数据;仅本地开发显式开启才工作
    if (typeof probeOn === 'function' && !probeOn()) return null;
    try {
      const data = JSON.stringify(collectProbe());
      cxFetch(PROBE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        data,
        timeout: 6000
      }).then(() => {
        log('📤 页面结构已发送到本地采集端(127.0.0.1:8790)', 'ok');
      }).catch(() => {
        log('💡 想反馈页面结构?先在本机跑 npm run mock,再刷新本页会自动上传', 'warn');
      });
    } catch (e) { /* ignore */ }
    console.log('[刷课助手] 页面结构采集(' + (reason || '') + '):', collectProbe());
    return collectProbe();
  }

  /* ==================== 启动:按适配器分发 ==================== */
  function bootAdapter() {
    for (const a of ADAPTERS) {
      let hit = false;
      try { hit = a.match(); } catch (e) { hit = false; }
      if (!hit) continue;

      ACTIVE_ADAPTER = a;
      let ok = true;
      let detail = '';
      if (a.selfCheck) {
        try {
          const sc = a.selfCheck();
          ok = !sc || sc.ok !== false;
          detail = (sc && sc.detail) || '';
        } catch (e) {
          ok = false;
          detail = e.message;
        }
      }
      if (!ok) {
        // 选择器失配:明确报错(而不是静默没反应),并把页面结构带回去便于修适配器
        try { initPanel(); } catch (e) { /* ignore */ }
        log(`⚠ ${a.name} 页面结构自检未通过:${detail || '未找到预期节点'}`, 'err');
        const probeActive = (typeof probeOn === 'function' && probeOn());
        log('  可能是平台改版,或页面还没加载完;' + (probeActive ? '已采集页面结构' : '采集器默认关闭(本地开发可在脚本数据里设 cxProbeDebug=true 开启)'), 'warn');
        sendProbe('selfCheck-failed');
        if (a.hardFail) return;
      }

      try {
        a.start();
        startAutoUpdater();
      } catch (e) {
        log(`${a.name} 启动失败:${e.message}`, 'err');
      }
      return;
    }

    console.log('[刷课助手] 当前页面不属于已支持的平台(学习通 / 智慧树 / 雨课堂),脚本待机');
  }

  bootAdapter();
})();
