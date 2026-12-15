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
