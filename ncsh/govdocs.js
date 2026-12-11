/* 公文簽稿：依工程資料自動帶入常用簽、函的草稿（可複製到公文系統或下載 Word）。 */
(function (G) {
  "use strict";
  const NF_ = new Intl.NumberFormat("en-US"); // 共用一個數字格式器（每次建立很慢）
  const C = () => G.Checklist;
  const num = v => Number(String(v == null ? "" : v).replace(/[,\s]/g, "")) || 0;
  const money = v => (num(v) ? NF_.format(num(v)) : "");
  const amt = v => (money(v) ? "新臺幣" + money(v) + "元" : "新臺幣○○元");
  /** 付款金額嚴格解析：只接受非負整數（可含正確的千分位逗號）；
      空白、負數、小數、科學記號（1e4）、全形數字一律回傳 null */
  const strictInt = v => {
    const t = String(v ?? "").trim();
    if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)$/.test(t)) return null;
    const n = Number(t.replace(/,/g, ""));
    return Number.isSafeInteger(n) ? n : null;
  };
  /** 付款簽呈的金額核對：回傳 { pay, blocked }，blocked 有文字時不得產出 */
  function payCheck(v) {
    const fin = strictInt(v.final),
      paid = strictInt(v.paid);
    if (fin === null || paid === null)
      return {
        pay: null,
        blocked:
          "請填結算金額與已付估驗計價款（未付款請填 0）：只接受非負整數，可含千分位逗號；" + "不接受空白、負數、小數、科學記號或全形數字。",
      };
    if (paid > fin) return { pay: null, blocked: "已付估驗計價款超過結算金額（超付），請核對金額。" };
    if (paid === fin) return { pay: 0, blocked: "結算金額等於已付金額，本案沒有應付尾款，不需產出付款簽呈。" };
    return { pay: fin - paid, blocked: "" };
  }
  const rocLong = d => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ""))) return "○○年○○月○○日";
    const [y, m, dd] = d.split("-").map(Number);
    return `${y - 1911}年${m}月${dd}日`;
  };
  const val = (v, ph) => (v !== undefined && v !== null && String(v).trim()) || ph || "○○";
  const NUMS = "一二三四五六七八九十";
  const today = () => G.Checklist.today();

  /** 施工契約名稱：優先用「施工」頁填的，否則由技術服務案名去掉「委託…」推得 */
  function projName(p) {
    const b = p.build || {};
    if (b.title) return b.title;
    const t = String(p.title || "")
      .replace(/(委託)?(規劃|設計|監造|技術服務|專案管理)[^工程]*$/, "")
      .replace(/委託$/, "");
    return t || p.name || "○○工程";
  }

  /* ---------- 同一次驗收只填一次 ----------
     簽請辦理驗收、驗收通知共用「驗收場次」的預定日期、時間、地點（存在 p.chk.sess，竣工驗收頁也看得到）；
     限期改正函引用當次「不合格」場次的實際辦理日、缺失項目、改正期限。
     p.gov[doc].ov＝這一份另改的值（只來自舊版草稿或承辦選「保留各自」），{ sid: 場次 id, 欄位: 值 } */
  const SESS_DOCS = ["acceptReq", "acceptNotice"];
  const SESS_BIND = { accDate: "date", accTime: "time", place: "place" };
  const FAIL_BIND = { kind: "kind", accDate: "held", defects: "defects", due: "fixDue" };
  /** 驗收預設值：學校設定「驗收公文」有填就用學校的，否則用內建值 */
  const DFT = { time: "上午9時30分", place: "本校工程現場", co: "監造單位及使用單位", sup: "主（會）計室" };
  function dftOf(school) {
    const sc = school || {},
      t = k => String(sc[k] ?? "").trim();
    const chiefs = [...new Set(String(sc.accChiefs || "").split(/[\n、,，]+/).map(x => x.trim()).filter(Boolean))];
    return {
      time: t("accTime") || DFT.time,
      place: t("accPlace") || DFT.place,
      co: t("accCo") || DFT.co,
      sup: t("accSup") || DFT.sup,
      chiefs,
    };
  }
  const BIND_LABEL = { accDate: "日期", accTime: "時間", place: "地點" };
  const gov = (p, id) => ((p.gov = p.gov || {})[id] = p.gov[id] || {});
  const govGet = (p, id) => (p.gov || {})[id] || {};
  const sid = () => "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  /** 本案是否要先辦初驗：個案選擇優先；金額只是建議 */
  function needPre(p, school) {
    const b = p.build || {},
      chk = p.chk || {},
      d = chk.dates || {};
    const m = C().money({ budget: b.budget, amount: b.amount, preTh: school.preTh, auditTh: school.auditTh, preMode: chk.preMode });
    return m.pre === true || (m.mode !== "exempt" && C().valid(d.pre));
  }
  // 舊版草稿：請示簽、通知各自存的日期、時間、地點（只適用本案第一場）
  function legacy(p, docId, k) {
    const v = govGet(p, docId)[k];
    return v === undefined ? undefined : String(v);
  }
  function legacyAny(p, k) {
    for (const d of SESS_DOCS) if (legacy(p, d, k) !== undefined) return legacy(p, d, k);
    return undefined;
  }
  /** 這一份簽／函對應的場次：承辦選定且尚未辦理的場次 → 最後一場尚未辦理的 → 尚未建立的下一場（虛擬） */
  function sessFor(p, docId, school) {
    const chk = p.chk || {},
      ss = C().sessState(chk, needPre(p, school)),
      want = govGet(p, docId).sess;
    const pick = want && ss.list.find(s => s.id === want && !s.result);
    if (pick || ss.cur) return { s: pick || ss.cur, real: true, ss, first: ss.list[0] === (pick || ss.cur) };
    if (!ss.next && ss.list.length) return { s: ss.list[ss.list.length - 1], real: true, ss, done: true, first: ss.list.length === 1 };
    const nx = ss.next || { kind: needPre(p, school) ? "初驗" : "驗收", re: "" },
      first = !ss.list.length;
    const leg = (k, dft) => (first && legacyAny(p, k) !== undefined ? legacyAny(p, k) : dft);
    const s = { id: "", kind: nx.kind, re: nx.re, date: leg("accDate", "") };
    const df = dftOf(school);
    Object.assign(s, { time: leg("accTime", df.time), place: leg("place", df.place) });
    return { s, real: false, ss, first };
  }
  /** 一份文件上某個場次欄位的值與來源：ov＝這份另改｜legacy＝舊版草稿的值｜sess＝場次 */
  function boundOf(p, docId, k, r) {
    const st = govGet(p, docId),
      ov = st.ov || {},
      sk = SESS_BIND[k],
      sv = r.s[sk] === undefined ? "" : String(r.s[sk]);
    if (r.s.id && ov.sid === r.s.id && ov[k] !== undefined) return { v: String(ov[k]), src: "ov", sv };
    if (r.first && st[k] !== undefined && String(st[k]) !== sv) return { v: String(st[k]), src: "legacy", sv };
    return { v: sv, src: "sess", sv };
  }
  /** 把尚未建立的場次存進本案（第一場時一併整理舊版草稿：和場次相同的刪掉，不同的保留為「這份另改」） */
  function materialize(p, school, docId) {
    const r = sessFor(p, docId, school);
    let s = r.s;
    if (!r.real) {
      s = Object.assign({}, s, { id: sid(), held: "", result: "" });
      p.chk = p.chk || {};
      p.chk.sess = (Array.isArray(p.chk.sess) ? p.chk.sess : []).concat([s]);
    }
    if (r.first) adoptLegacy(p, s);
    return s;
  }
  function adoptLegacy(p, s) {
    SESS_DOCS.forEach(d => {
      const st = govGet(p, d);
      Object.keys(SESS_BIND).forEach(k => {
        if (st[k] === undefined) return;
        const v = String(st[k]);
        if (v !== String(s[SESS_BIND[k]] ?? "")) {
          const g = gov(p, d);
          g.ov = g.ov && g.ov.sid === s.id ? g.ov : { sid: s.id };
          g.ov[k] = v;
        }
        delete gov(p, d)[k];
      });
    });
  }
  /** 限期改正函引用的不合格場次：承辦選定的 → 最近一場不合格；沒有不合格紀錄時回傳虛擬的一筆（填了才建立） */
  function failFor(p, school) {
    const chk = p.chk || {},
      list = C().sessList(chk),
      fails = list.filter(s => s.result === "不合格"),
      want = govGet(p, "fixNotice").sess;
    const f = (want && fails.find(s => s.id === want)) || fails[fails.length - 1];
    if (f) return { s: f, real: true, fails };
    const st = govGet(p, "fixNotice"),
      kind = C().valid((chk.dates || {}).pre) || needPre(p, school) ? "初驗" : "驗收";
    return {
      s: { id: "", kind, re: "", held: st.accDate || "", defects: st.defects || "", fixDue: st.due || "", result: "不合格" },
      real: false,
      fails,
    };
  }
  /** 依場次判斷是不是另一份已發文的版本和目前不同（改期提醒） */
  const svOf = g => ({ date: g.values.accDate || "", time: g.values.accTime || "", place: g.values.place || "" });
  const svTxt = v => `${rocLong(v.date)}${v.time || ""}・${v.place || ""}`;

  function facts(p, school, ev) {
    const b = p.build || {},
      chk = p.chk || {},
      d = chk.dates || {},
      m = C().money({ budget: b.budget, amount: b.amount, preTh: school.preTh, auditTh: school.auditTh, preMode: chk.preMode });
    const rows = (ev && ev.accept && ev.accept.rows) || [];
    const ct = p.contact || {},
      tel = [school.contactTel, school.contactExt ? "分機" + school.contactExt : ""].filter(Boolean).join(" ");
    const dep = (p.chk || {}).depLog || [];
    const back = dep.reduce((a, x) => a + (strictInt(x && x.amt) || 0), 0);
    return {
      school: school.party || "本校",
      unit: school.unit || "總務處",
      proj: projName(p),
      dft: dftOf(school),
      vendor: b.name || "",
      supervisor: p.super === "是" ? p.vendor || "" : b.supervisor || "",
      amount: b.amount,
      budget: b.budget,
      start: b.start,
      plan: ev && ev.plan ? ev.plan.date : "",
      d,
      pre: needPre(p, school),
      audit: m.audit === true,
      wEnd: (rows[31] || {}).due || "",
      years: d.years,
      contact: String(ct.name || "").trim() || school.contactName || "",
      phone: String(ct.tel || "").trim() || tel,
      dep: { paid: String(govGet(p, "payment").deposit || ""), back: back ? String(back) : "" },
    };
  }

  // 欄位：[鍵, 標籤, 類型(text/date/textarea/select), 預設值（可為依其他欄位計算的函式）, 說明, 選項]
  const lbOf = f => (f.sess && f.sess.label) || (f.pre ? "初驗" : "驗收");
  const DOCS = [
    {
      id: "acceptReq",
      item: 11,
      kind: "簽",
      label: "簽請辦理驗收",
      sess: true,
      fields: f => [
        ["date", "簽辦日期", "date", today()],
        ["accDate", lbOf(f) + "日期", "date", "", "同一場次，驗收通知會直接引用；還沒決定就留空"],
        ["accTime", "時間", "text", f.dft.time],
        ["place", "地點", "text", f.dft.place],
        ["chief", "主驗人員", "text", "", "不得為承辦採購人員", f.dft.chiefs],
        ["co", "會驗人員", "text", f.dft.co],
        ["sup", "監辦單位", "text", f.dft.sup],
      ],
      build: (f, v) => {
        const act = lbOf(f);
        const prePass = act === "驗收" && C().valid(f.d.pre) ? `本工程已於${rocLong(f.d.pre)}初驗合格，` : "";
        return {
          subject: `本校「${f.proj}」業已竣工，擬於${rocLong(v.accDate)}${val(v.accTime, "")}辦理${act}，並請指派主驗、會驗及監辦人員，簽請核示。`,
          items: [
            `本工程由${val(f.vendor, "○○營造有限公司")}承攬，契約金額${amt(f.amount)}，` +
              `於${rocLong(f.start)}開工，${
                f.d.verify
                  ? `經會同監造單位及廠商於${rocLong(f.d.verify)}查證竣工屬` +
                    `實${f.d.actual ? `，實際竣工日為${rocLong(f.d.actual)}` : ""}`
                  : "業已報請竣工"
              }。`,
            prePass +
              (f.d.docs
                ? `監造單位已於${rocLong(f.d.docs)}送達竣工圖表及結算資料，經審查完竣，依政府採購法及其施行細則規定辦理${act}。`
                : `竣工圖表及結算資料收件情形：○○（請承辦確認，並填「機關收受竣工文件日」）；俟資料齊備後，依政府採購法及其施行細則規定辦理${act}。`),
            `擬請指派${val(v.chief, "○○○")}為主驗人員、${val(v.co)}為會驗人員，並請${val(v.sup)}派員監辦${f.audit ? "；本工程達查核金額，另函報請上級機關派員監辦" : ""}。`,
            `${act}時間：${rocLong(v.accDate)}${val(v.accTime, "")}；地點：${val(v.place)}。`,
          ],
          after: `擬辦：奉核後，函請廠商、監造單位及相關人員依時辦理${act}。`,
        };
      },
    },
    {
      id: "acceptNotice",
      item: 12,
      kind: "函",
      label: "驗收通知",
      sess: true,
      fields: f => [
        ["date", "發文日期", "date", today()],
        ["to", "受文者", "text", f.vendor],
        ["accDate", lbOf(f) + "日期", "date", "", "與簽請辦理驗收同一場次；在這裡改也會一起改"],
        ["accTime", "時間", "text", f.dft.time],
        ["place", "地點", "text", f.dft.place],
        ["contact", "聯絡人", "text", f.contact, "預設取本案聯絡窗口或學校設定的公務聯絡人"],
        ["phone", "電話", "text", f.phone],
        ["cc", "副本", "text", [f.supervisor, "本校主（會）計室", f.audit ? "上級機關" : ""].filter(Boolean).join("、")],
      ],
      build: (f, v) => {
        const act = lbOf(f);
        return {
          subject: `本校「${f.proj}」訂於${rocLong(v.accDate)}${val(v.accTime, "")}辦理${act}，請 貴公司派員會同辦理，請 查照。`,
          items: [
            "依本校與 貴公司簽訂之工程契約辦理。",
            `${act}地點：${val(v.place)}。請 貴公司備妥契約、竣工圖、結算明細表及相關檢（試）驗資料，並指派熟悉本工程之人員到場說明。`,
            `${act}結果如有與契約、圖說或貨樣規定不符者，將依契約規定通知限期改正。`,
            `本案聯絡人：${val(v.contact, "○○○")}，電話：${val(v.phone, "○○")}。`,
          ],
          to: val(v.to, "○○營造有限公司"),
          cc: v.cc,
        };
      },
    },
    {
      id: "fixNotice",
      item: 16,
      kind: "函",
      label: "驗收不合格限期改正",
      fail: true,
      fields: f => [
        ["date", "發文日期", "date", today()],
        ["to", "受文者", "text", f.vendor],
        ["kind", "不合格的場次", "select", "初驗", "依當次驗收紀錄", ["初驗", "驗收"]],
        ["accDate", "實際辦理日（不合格那一次）", "date", "", "取自驗收場次的實際辦理日"],
        ["defects", "應改正項目（一行一項）", "textarea", "", "取自當次驗收紀錄的缺失項目"],
        ["due", "改正期限", "date", "", "當次書面確認的期限；複驗追蹤也引用這一天"],
        ["cc", "副本", "text", f.supervisor],
      ],
      build: (f, v) => {
        const defects = String(v.defects || "")
          .split(/\n+/)
          .map(s => s.trim())
          .filter(Boolean);
        const act = (f.fail && f.fail.label) || v.kind || "驗收";
        return {
          subject: `本校「${f.proj}」於${rocLong(v.accDate)}${act}結果與契約規定不符，請 貴公司於${rocLong(v.due)}前改正完成並通知本校辦理複驗，請 查照。`,
          items: [
            `依本校${rocLong(v.accDate)}${act}紀錄辦理。`,
            "應改正項目如下：" + (defects.length ? "\n" + defects.map((x, i) => `（${NUMS[i] || i + 1}）${x}`).join("\n") : "\n（一）○○"),
            "請於期限內改正完成並以書面通知本校，以憑辦理複驗；逾期未改正者，依契約規定計算逾期違約金。",
          ],
          to: val(v.to, "○○營造有限公司"),
          cc: v.cc,
        };
      },
    },
    {
      id: "payment",
      item: 25,
      kind: "簽",
      label: "驗收後付款",
      fields: f => [
        ["date", "簽辦日期", "date", today()],
        ["final", "結算金額（元）", "text", ""],
        ["paid", "已付估驗計價款（元）", "text", ""],
        ["deposit", "實繳保固保證金（元）", "text", "", "登錄後，保固保證金發還簽會直接帶入原繳金額"],
        ["source", "經費來源", "text", ""],
      ],
      build: (f, v) => {
        const { pay, blocked } = payCheck(v);
        return {
          blocked,
          subject: blocked ? "【金額待核對】" + blocked : `本校「${f.proj}」業經驗收合格，擬支付尾款${amt(pay)}，請核示。`,
          items: [
            `本工程由${val(f.vendor, "○○營造有限公司")}承攬，契約金額${amt(f.amount)}，於${rocLong(f.d.accept)}驗收合格，` +
              `結算驗收證明書於${rocLong(f.d.cert)}核定，結算金額${amt(v.final)}。`,
            `本工程已付估驗計價款${amt(v.paid)}，本次應付尾款${amt(pay)}。`,
            `廠商已繳納保固保證金${amt(v.deposit)}並提出請款單據，竣工計價前應辦事項均已辦妥，無待解決事項。`,
            `所需經費由${val(v.source, "○○")}項下支應。`,
          ],
          after: "擬辦：奉核後，依規定辦理付款。",
        };
      },
    },
    {
      id: "depositReturn",
      item: 32,
      kind: "簽",
      label: "保固保證金發還",
      fields: f => [
        ["date", "簽辦日期", "date", today()],
        ["wEnd", "保固期滿日", "date", f.wEnd],
        ["check", "保固期滿會勘日", "date", (f.d || {}).wcheck || ""],
        ["deposit", "原繳保固保證金（元）", "text", (f.dep || {}).paid || "", "取自「驗收後付款」簽登錄的實繳金額"],
        ["back", "先前已發還（元）", "text", (f.dep || {}).back || "", "取自下方登錄的實際發還紀錄；沒有就留空"],
        ["keep", "扣抵或續留（元）", "text", "", "有扣抵違約金、待修瑕疵或續留時填寫；沒有就留空"],
        ["amount", "本次擬發還（元）", "text", v => remain(v), "預設＝原繳－先前已發還－扣抵或續留"],
      ],
      build: (f, v) => {
        const c = depCheck(v),
          full = !c.blocked && !c.back && !c.keep;
        const vendor = val(f.vendor, "○○營造有限公司");
        return {
          blocked: c.blocked,
          subject: c.blocked
            ? "【金額待核對】" + c.blocked
            : `本校「${f.proj}」保固期已於${rocLong(v.wEnd)}屆滿，經會勘無待修瑕疵，擬無息發還保固保證金${amt(c.amount)}予${vendor}，請核示。`,
          items: [
            `本工程於${rocLong(f.d.accept)}驗收合格，保固期${val(f.years, "○")}年，於${rocLong(v.wEnd)}屆滿。`,
            `本校已於${rocLong(v.check)}會同${f.supervisor ? "監造單位及" : ""}廠商辦理保固期滿會勘，確認無待修瑕疵，亦無待解決事項。`,
            full
              ? `廠商原繳保固保證金${amt(c.dep)}，依契約規定，保固期滿且無待解決事項後，無息發還。`
              : [
                  `廠商原繳保固保證金${amt(c.dep)}`,
                  c.back ? `前已發還${amt(c.back)}` : "",
                  c.keep ? `扣抵或續留${amt(c.keep)}` : "",
                  `本次擬無息發還${amt(c.amount)}。`,
                ]
                  .filter(Boolean)
                  .join("，"),
          ],
          after: "擬辦：奉核後，通知廠商檢具收據領回保固保證金。",
        };
      },
    },
  ];
  /** 保固保證金：原繳－先前已發還－扣抵或續留＝尚可發還；本次擬發還不得超過（避免重複發還） */
  const int0 = v => (String(v ?? "").trim() === "" ? 0 : strictInt(v));
  function remain(v) {
    const dep = strictInt(v.deposit),
      back = int0(v.back),
      keep = int0(v.keep);
    if (dep === null || back === null || keep === null) return "";
    return String(Math.max(0, dep - back - keep));
  }
  function depCheck(v) {
    const dep = strictInt(v.deposit),
      back = int0(v.back),
      keep = int0(v.keep),
      amount = strictInt(v.amount);
    const out = { dep, back, keep, amount, blocked: "" };
    if (dep === null)
      out.blocked = "請填原繳保固保證金（可先在「驗收後付款」簽登錄實繳金額）：只接受非負整數，可含千分位逗號。";
    else if (back === null || keep === null || amount === null) out.blocked = "先前已發還、扣抵或續留、本次擬發還只接受非負整數（可含千分位逗號）。";
    else if (back + keep > dep) out.blocked = "先前已發還加上扣抵或續留，已超過原繳金額，請核對。";
    else if (amount === 0) out.blocked = dep - back - keep === 0 ? "尚可發還金額為 0（已全數發還或扣抵），不需要再產出發還簽。" : "本次擬發還為 0，請核對。";
    else if (back + keep + amount > dep)
      out.blocked = `本次擬發還超過尚可發還金額（原繳－已發還－扣抵或續留＝${money(dep - back - keep) || 0} 元），避免重複發還。`;
    return out;
  }

  /** 產生一份簽稿：回傳 { doc, fields, values, src, subject, items, after, to, cc, text, parts, notes, sess } */
  function make(id, p, school, ev) {
    const doc = DOCS.find(x => x.id === id) || DOCS[0];
    const f = facts(p, school, ev),
      stored = govGet(p, doc.id),
      chkList = C().sessList(p.chk || {});
    let r = null,
      fr = null;
    if (doc.sess) {
      r = sessFor(p, doc.id, school);
      f.sess = { label: C().sessLabel(r.s, chkList), id: r.s.id, real: r.real };
    }
    if (doc.fail) {
      fr = failFor(p, school);
      f.fail = { label: fr.real ? C().sessLabel(fr.s, chkList) : fr.s.kind, id: fr.s.id, real: fr.real };
    }
    const fields = doc.fields(f),
      values = {},
      src = {};
    fields.forEach(([k, , , dft]) => {
      if (r && SESS_BIND[k]) {
        const b = boundOf(p, doc.id, k, r);
        values[k] = b.v;
        src[k] = b;
      } else if (fr && FAIL_BIND[k]) values[k] = fr.s[FAIL_BIND[k]] === undefined ? "" : String(fr.s[FAIL_BIND[k]]);
      else if (typeof dft !== "function") values[k] = stored[k] !== undefined ? stored[k] : dft || "";
    });
    fields.forEach(([k, , , dft]) => {
      if (typeof dft === "function") values[k] = stored[k] !== undefined ? stored[k] : dft(values) || "";
    });
    const out = doc.build(f, values);
    const head =
      doc.kind === "簽"
        ? [`簽　於${f.unit}`, `日期：中華民國${rocLong(values.date)}`]
        : [
            `${f.school}　函`,
            `受文者：${out.to || ""}`,
            `發文日期：中華民國${rocLong(values.date)}`,
            "發文字號：",
            "速別：普通件",
            "密等及解密條件或保密期限：",
            "附件：",
          ];
    const body = out.items.map((x, i) => `${NUMS[i]}、${x}`);
    const tail =
      doc.kind === "簽" ? [out.after || "", "敬陳", "主任", "校長"].filter(Boolean) : [`正本：${out.to || ""}`, `副本：${out.cc || ""}`];
    const text = [...head, "", `主旨：${out.subject}`, "說明：", ...body, "", ...tail].join("\n");
    const issued = ((p.gov || {}).issued || []).filter(x => x && x.doc === doc.id);
    const g = Object.assign({ doc, fields, values, src, text, head, body, tail, explain: body.join("\n"), issued }, out);
    g.sess = r ? Object.assign({}, f.sess, { s: r.s, done: !!r.done, open: r.ss.list.filter(s => !s.result) }) : null;
    g.fail = fr ? Object.assign({}, f.fail, { s: fr.s, fails: fr.fails }) : null;
    g.notes = notesOf(p, school, doc, g, r, fr);
    return g;
  }
  /** 這份文件旁邊要提醒的事：另改的欄位、兩份舊草稿不一致、已發文版本與目前場次不同、缺不合格紀錄 */
  function notesOf(p, school, doc, g, r, fr) {
    const notes = [];
    if (r) {
      const other = SESS_DOCS.find(d => d !== doc.id),
        otherLabel = DOCS.find(d => d.id === other).label;
      Object.keys(SESS_BIND).forEach(k => {
        const mine = g.src[k],
          theirs = boundOf(p, other, k, r);
        if (mine.src !== "sess" && theirs.src === "sess")
          notes.push({
            kind: "warn",
            k,
            t: `這一份的${BIND_LABEL[k]}另改為「${mine.v || "（空白）"}」；這一場（${otherLabel}也用這個）是「${mine.sv || "（空白）"}」`,
            acts: ["sync", "useMine"],
            vals: { useMine: mine.v },
          });
        else if (mine.src === "sess" && theirs.src !== "sess")
          notes.push({
            kind: "warn",
            k,
            t: `「${otherLabel}」的${BIND_LABEL[k]}另改為「${theirs.v || "（空白）"}」，沒有跟著這一場（「${mine.v || "（空白）"}」）改`,
            acts: ["syncOther", "useOther"],
            vals: { useOther: theirs.v },
          });
        else if (mine.src !== "sess" && theirs.src !== "sess" && mine.v !== theirs.v)
          notes.push({
            kind: "warn",
            k,
            t: `兩份舊草稿的${BIND_LABEL[k]}不同：這一份「${mine.v || "（空白）"}」、「${otherLabel}」「${theirs.v || "（空白）"}」`,
            acts: ["useMine", "useOther"],
            vals: { useMine: mine.v, useOther: theirs.v },
          });
      });
      const cur = svOf({ values: Object.fromEntries(Object.keys(SESS_BIND).map(k => [k, String(r.s[SESS_BIND[k]] ?? "")])) });
      ((p.gov || {}).issued || [])
        .filter(x => x && x.sid && x.sid === r.s.id && x.sv && SESS_DOCS.includes(x.doc))
        .forEach(x => {
          if (svTxt(x.sv) !== svTxt(cur))
            notes.push({
              kind: "warn",
              t: `已${x.kind === "函" ? "發文" : "陳核"}的「${x.label}」（${C().roc(C().twDate(x.at))} 登錄）是 ${svTxt(x.sv)}，` +
                `目前這一場是 ${svTxt(cur)}；改期請另行${x.kind === "函" ? "發文通知" : "簽報"}，原版本保留在下方可查閱。`,
              issued: x.id,
            });
        });
      if (!r.real)
        notes.push({ kind: "info", t: `本案還沒有這一場的紀錄；填了日期、時間或地點就會建立「${g.sess.label}」場次（竣工驗收頁也看得到）。` });
      if (r.done) notes.push({ kind: "info", t: "本案已驗收合格；這裡顯示最後一場的內容，供查閱。" });
    }
    if (fr && !fr.real) {
      const d = (p.chk || {}).dates || {};
      notes.push({
        kind: "warn",
        t:
          "本案還沒有不合格的驗收紀錄" +
          (C().valid(d.pre) || C().valid(d.accept) ? "（目前只有初驗合格日或驗收合格日）" : "") +
          "。請補登不合格那一次的實際辦理日、缺失項目、改正期限；填了就會建立一筆不合格場次，複驗追蹤也會引用。",
      });
    }
    return notes;
  }
  /** 寫入一個欄位：場次欄位寫到場次（兩份一起改），其餘寫在這一份；回傳是否改到場次 */
  function setField(p, docId, k, value, school) {
    const doc = DOCS.find(x => x.id === docId);
    if (!doc) return false;
    if (doc.sess && SESS_BIND[k]) {
      const s = materialize(p, school, docId),
        st = gov(p, docId);
      s[SESS_BIND[k]] = value;
      if (st.ov && st.ov.sid === s.id) delete st.ov[k];
      cleanOv(st);
      return true;
    }
    if (doc.fail && FAIL_BIND[k]) {
      let fr = failFor(p, school);
      if (!fr.real) {
        const s = Object.assign({}, fr.s, { id: sid(), date: "", time: "", place: "" });
        p.chk = p.chk || {};
        p.chk.sess = (Array.isArray(p.chk.sess) ? p.chk.sess : []).concat([s]);
        ["accDate", "defects", "due"].forEach(x => delete gov(p, "fixNotice")[x]);
        fr = { s, real: true };
      }
      fr.s[FAIL_BIND[k]] = value;
      return true;
    }
    gov(p, docId)[k] = value;
    return false;
  }
  const cleanOv = st => {
    if (st.ov && Object.keys(st.ov).filter(x => x !== "sid").length === 0) delete st.ov;
  };
  /** 處理提醒上的按鈕：sync＝這份改回場次值｜syncOther＝另一份改回場次值｜useMine／useOther＝兩份都用某一個值 */
  function resolve(p, docId, k, act, school) {
    const other = SESS_DOCS.find(d => d !== docId);
    if (!SESS_BIND[k] || !other) return;
    const r = sessFor(p, docId, school),
      mineV = boundOf(p, docId, k, r).v,
      otherV = boundOf(p, other, k, r).v;
    const s = materialize(p, school, docId);
    const clear = d => {
      const st = gov(p, d);
      if (st.ov && st.ov.sid === s.id) delete st.ov[k];
      delete st[k];
      cleanOv(st);
    };
    if (act === "sync") clear(docId);
    else if (act === "syncOther") clear(other);
    else if (act === "useMine" || act === "useOther") {
      s[SESS_BIND[k]] = act === "useMine" ? mineV : otherV;
      clear(docId);
      clear(other);
    }
  }
  /** 登錄為已陳核／已發文：保存這一版的全文（之後改期也能照原內容查閱、重新下載） */
  function snapshot(g) {
    return {
      id: "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      doc: g.doc.id,
      label: g.doc.label,
      kind: g.doc.kind,
      sid: (g.sess && g.sess.id) || (g.fail && g.fail.id) || "",
      sv: g.sess ? svOf(g) : null,
      subject: g.subject,
      head: g.head,
      body: g.body,
      tail: g.tail,
    };
  }
  const snapText = x => [...(x.head || []), "", `主旨：${x.subject || ""}`, "說明：", ...(x.body || []), "", ...(x.tail || [])].join("\n");

  // ---------- Word（.docx） ----------
  const x = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // left／hanging 以 twip 計（14pt 一個中文字約 280）
  function para(text, o) {
    o = o || {};
    const ind = o.left || o.hanging ? `<w:ind w:left="${o.left || 0}" w:hanging="${o.hanging || 0}"/>` : "";
    const rpr = o.size ? `<w:rPr>${o.b ? "<w:b/>" : ""}<w:sz w:val="${o.size * 2}"/><w:szCs w:val="${o.size * 2}"/></w:rPr>` : "";
    return (
      `<w:p><w:pPr>${o.keep ? "<w:keepNext/>" : ""}<w:spacing w:after="${o.after || 0}" ` +
      `w:line="400" w:lineRule="exact"/>${ind}${
        o.center ? "<w:jc " + 'w:val="center"/>' : ""
      }${rpr}</w:pPr><w:r>${rpr}<w:t xml:space="preserve">${x(text)}</w:t></w:r></w:p>`
    );
  }
  function documentXml(g) {
    const ps = [];
    g.head.forEach((h, i) => ps.push(i === 0 ? para(h, { size: 20, b: true, center: g.doc.kind === "函", after: 160 }) : para(h)));
    ps.push(para(""));
    ps.push(para(`主旨：${g.subject}`, { left: 840, hanging: 840, after: 60 }));
    ps.push(para("說明：", { keep: true }));
    g.body.forEach(b => {
      const lines = b.split("\n");
      ps.push(para(lines[0], { left: 1120, hanging: 560 }));
      lines.slice(1).forEach(l => ps.push(para(l, { left: 1960, hanging: 840 })));
    });
    ps.push(para(""));
    g.tail.forEach(t => ps.push(para(t, t.startsWith("擬辦") ? { left: 840, hanging: 840 } : {})));
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ` +
      `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:body>${ps.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" ` +
      `w:right="1304" w:bottom="1440" w:left="1304" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>`
    );
  }
  const STYLES =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ` +
    `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults>` +
    `<w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" ` +
    `w:eastAsia="標楷體" w:cs="Times New Roman"/><w:sz w:val="28"/><w:szCs w:val="28"/><w:lang ` +
    `w:val="en-US" w:eastAsia="zh-TW"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing ` +
    `w:after="0" w:line="400" w:lineRule="exact"/></w:pPr></w:pPrDefault></w:docDefaults><w:style ` +
    `w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`;
  async function docx(JSZip, g) {
    if (g.blocked) throw new Error(g.blocked);
    if (!g.doc || !g.doc.kind) g = Object.assign({}, g, { doc: { kind: g.kind } }); // 已登錄版本（snapshot）
    const z = new JSZip();
    z.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types ` +
        `xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default ` +
        `Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/><Override ` +
        `PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wo` +
        `rdprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ` +
        `ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`
    );
    z.file(
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships ` +
        `xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship ` +
        `Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeD` +
        `ocument" Target="word/document.xml"/></Relationships>`
    );
    z.file(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships ` +
        `xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship ` +
        `Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    );
    z.file("word/document.xml", documentXml(g));
    z.file("word/styles.xml", STYLES);
    return z.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }

  G.GovDocs = { DOCS, make, docx, projName, rocLong, strictInt, payCheck, depCheck };
  Object.assign(G.GovDocs, { setField, resolve, snapshot, snapText, sessFor, needPre });
})(typeof globalThis !== "undefined" ? globalThis : this);
