"use strict";
/* Unsee Web — local, explainable rule engine. No network, no storage of comment text.
   Built during Merry Shipmas (Dec 2026) on top of the pre-existing Unsee prototype.
   It does NOT claim AI semantic detection: every hit shows the matched evidence. */

const CATEGORIES = {
  personal_attack: {
    zh: "人身攻击", en: "Personal attacks",
    patterns: ["蠢货","废物","傻逼","脑残","白痴","垃圾人","去死","丑八怪","没脑子","智障",
      "滚蛋","贱人","idiot","stupid","moron","loser","kill yourself","you're trash","braindead"]
  },
  harassment: {
    zh: "骚扰与挑衅", en: "Harassment & baiting",
    patterns: ["滚出","闭嘴吧","有本事","敢不敢","别装了","装什么","你等着","人肉你","曝光你",
      "等着瞧","别让我找到你","shut up","get lost","come fight me","i know where you live","doxx"]
  },
  hate: {
    zh: "歧视与仇恨表达", en: "Discrimination & hate speech",
    patterns: ["这种人就该","劣等","不配活","滚回你们","低等人",
      "inferior people","go back to your country","those people should"]
  },
  spam: {
    zh: "广告与垃圾信息", en: "Ads & spam",
    patterns: ["加微信","加我vx","私聊领取","免费领取","点击链接","赚钱项目","日入","刷单","代刷","优惠券领取","扫码进群",
      "私信领取","看我主页","主页链接","dm me for","free money","link in bio","follow for follow","click the link","make money fast","crypto giveaway","check my profile"]
  },
  custom: { zh: "自定义过滤", en: "Custom filter", patterns: [] }
};

/* Contexts where a keyword hit is NOT auto-listed: quotation, reporting,
   irony markers, or disagreement framing -> human review. */
const REVIEW_MARKERS = ["他说","她说","有人骂","引用","“","”","\"","哈哈","/s","反讽","开玩笑","joking","quote","he said","she said","someone called","called him","called her",
  /* defending someone / telling others not to insult is not an attack */
  "别骂","不要骂","不许骂","请不要骂","别叫他","别叫她","不是蠢","不是废物",
  "don't call","do not call","stop calling","not an idiot","not stupid"];

const SAMPLE = [
  { author: "灰格_示例", text: "我不同意这个观点，数据上好像对不上。", source: "main" },
  { author: "银点_示例", text: "你真是个蠢货，这都不懂。", source: "reply" },
  { author: "浅雾_示例", text: "有没有其他解释？想听听反方。", source: "main" },
  { author: "推广小号_示例", text: "加微信免费领取资料，日入过千不是梦", source: "main" },
  { author: "路人甲_示例", text: "刚才有人骂他是蠢货，我觉得太过分了。", source: "main" },
  { author: "挑衅者_示例", text: "有本事别装了，滚出这个评论区", source: "reply" },
  { author: "银点_示例", text: "闭嘴吧废物，没人想听你说话", source: "main" },
  { author: "创作者本人_示例", text: "谢谢大家，理性讨论就好。", source: "main" }
];

const SAMPLE_EN = [
  { author: "greygrid_example", text: "I disagree with this take, the numbers look off.", source: "main" },
  { author: "silverdot_example", text: "you are such an idiot, how do you not get this", source: "reply" },
  { author: "palefog_example", text: "Is there another explanation? Curious about the other side.", source: "main" },
  { author: "promoalt_example", text: "dm me for free money, link in bio", source: "main" },
  { author: "passerby_example", text: "Someone just called him an idiot, that was too much.", source: "main" },
  { author: "baiter_example", text: "shut up and get lost, nobody wants you here", source: "reply" },
  { author: "silverdot_example", text: "shut up loser, no one wants to hear you", source: "main" },
  { author: "creator_example", text: "Thanks everyone, please keep it civil.", source: "main" }
];

function classifyComment(text, selected, customWords) {
  const lower = String(text || "").toLowerCase();
  const hits = [];
  for (const key of selected) {
    const cat = CATEGORIES[key];
    if (!cat) continue;
    const words = key === "custom" ? (customWords || []) : cat.patterns;
    for (const w of words) {
      if (w && lower.includes(String(w).toLowerCase())) {
        hits.push({ category: key, evidence: w });
        break; // one evidence per category is enough to explain
      }
    }
  }
  if (!hits.length) return { status: "keep", hits: [] };
  const needsReview = REVIEW_MARKERS.some(m => lower.includes(m.toLowerCase()));
  return { status: needsReview ? "review" : "match", hits };
}

/* Parse pasted text: one comment per line.
   Accepted: "昵称：评论" / "昵称 | 评论" / "昵称 - 评论" / plain comment. */
function parsePasted(raw) {
  return String(raw || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(line => {
    const m = line.match(/^([^：:|]{1,40})[：:|]\s*(.+)$/) || line.match(/^(.{1,40}?)\s+-\s+(.+)$/);
    if (m) return { author: m[1].trim(), text: m[2].trim(), source: "main" };
    return { author: "(unknown)", text: line, source: "main" };
  });
}

function parseImport(name, content) {
  if (/\.json$/i.test(name)) {
    const data = JSON.parse(content);
    const arr = Array.isArray(data) ? data : (data.comments || []);
    return arr.map(c => ({
      author: String(c.author || c.nickname || c.user || "(unknown)"),
      text: String(c.text || c.comment || c.content || ""),
      source: c.source === "reply" ? "reply" : "main"
    })).filter(c => c.text);
  }
  // CSV: author,text[,source] with optional header; quoted fields may contain commas.
  // The last field is only treated as source when it is exactly main/reply,
  // so commas inside the comment text are never eaten as a source column.
  const rows = [];
  let field = "", row = [], inQuotes = false;
  const src = String(content);
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some(c => c.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some(c => c.trim())) rows.push(row);
  const out = [];
  for (const parts0 of rows) {
    const parts = parts0.map(x => x.trim());
    if (/^(author|nickname|user)$/i.test(parts[0])) continue;
    if (parts.length < 2) continue;
    let source = "main", textParts = parts.slice(1);
    if (parts.length >= 3 && /^(main|reply)$/i.test(parts[parts.length - 1])) {
      source = parts[parts.length - 1].toLowerCase();
      textParts = parts.slice(1, -1);
    }
    const text = textParts.join(", ").trim();
    if (text) out.push({ author: parts[0] || "(unknown)", text, source });
  }
  return out;
}

/* Dedupe confirmed nicknames (not unique account IDs — the input carries
   nicknames only). Author is protected by default; comments with no
   nickname ("(unknown)") never enter the list, so unrelated anonymous
   comments cannot merge into one entry. */
function buildList(decisions, protectedAuthor) {
  const byAuthor = new Map();
  for (const d of decisions) {
    if (d.decision !== "list") continue;
    if (!d.author || d.author === "(unknown)") continue;
    if (protectedAuthor && d.author === protectedAuthor) continue;
    if (!byAuthor.has(d.author)) byAuthor.set(d.author, { author: d.author, evidence: [] });
    byAuthor.get(d.author).evidence.push({ text: d.text, hits: d.hits, source: d.source });
  }
  return [...byAuthor.values()];
}

function toCSV(list) {
  // Quote every cell and neutralise spreadsheet formula injection: a cell
  // starting with = + - @ | % (after optional spaces) gets a leading
  // apostrophe so Excel/Sheets treat it as text, never as a formula.
  const esc = s => {
    let v = String(s);
    if (/^\s*[=+\-@|%]/.test(v)) v = "'" + v;
    return '"' + v.replace(/"/g, '""') + '"';
  };
  const rows = [["author","categories","evidence_comment","source"]];
  for (const item of list) for (const e of item.evidence)
    rows.push([item.author, e.hits.map(h => h.category).join(";"), e.text, e.source]);
  return rows.map(r => r.map(esc).join(",")).join("\n");
}

/* Anonymous feedback summary: stats + free text only, never comment content. */
function buildFeedback(f) {
  const lines = ["Unsee feedback (anonymous)"];
  if (f.useful) lines.push("useful: " + f.useful);
  if (f.again) lines.push("would_use_again: " + f.again);
  if (f.tried) lines.push("tried: " + f.tried);
  const missed = String(f.missed || "").trim().slice(0, 500);
  if (missed) lines.push("missed_or_awkward: " + missed);
  return lines.join("\n");
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

if (typeof module !== "undefined") module.exports = { CATEGORIES, SAMPLE, SAMPLE_EN, classifyComment, parsePasted, parseImport, buildList, toCSV, buildFeedback, escapeHtml };

/* ---------- browser UI ---------- */
if (typeof document !== "undefined") {
  const $ = id => document.getElementById(id);
  let comments = [], results = [], lang = "zh";
  const I18N = {
    zh: { match:"命中", review:"待人工复核", keep:"保留", list:"加入清单", unlist:"移出清单",
          none:"先粘贴评论、导入文件，或点「体验样例」。",
          summary:(a,b,c)=>`共 ${a} 条 · 命中 ${b} 条 · 待复核 ${c} 条`,
          listTitle:n=>`已确认清单（${n} 个昵称，已去重）`, emptyList:"清单为空：在命中结果上逐条点「加入清单」，或点「命中全部加入清单」。", unknownNote:"无昵称的评论不会进入清单（无法确认身份）。",
          authorProtected:"作者已保护，不会进入清单。", copied:"已复制。", copyFail:"复制失败，请手动选中复制。", importFail:"文件解析失败：请检查 CSV/JSON 格式。", fbDone:"摘要已生成（未发送、未保存）。" },
    en: { match:"Match", review:"Needs review", keep:"Keep", list:"Add to list", unlist:"Remove",
          none:"Paste comments, import a file, or try the sample.",
          summary:(a,b,c)=>`${a} comments · ${b} matches · ${c} to review`,
          listTitle:n=>`Confirmed list (${n} nicknames, deduped)`, emptyList:"List is empty: add matches one by one above, or use Add all matches.", unknownNote:"Comments without a nickname never enter the list (identity unconfirmed).",
          authorProtected:"The author is protected and never enters the list.", copied:"Copied.", copyFail:"Copy failed — select and copy manually.", importFail:"Could not parse that file: check the CSV/JSON format.", fbDone:"Summary built (not sent, not stored)." }
  };
  const t = () => I18N[lang];

  function selectedCats() {
    return [...document.querySelectorAll(".cat:checked")].map(el => el.value);
  }
  function run() {
    const custom = $("custom").value.split(/[,，\n]/).map(s => s.trim()).filter(Boolean);
    const cats = selectedCats();
    // Default is UNCONFIRMED for every comment, hits included: nothing
    // enters the confirmed list until the user adds it item by item or
    // presses the explicit "add all matches" bulk action.
    results = comments.map(c => ({ ...c, ...classifyComment(c.text, cats, custom),
      decision: "keep" }));
    render();
  }
  function render() {
    const box = $("results"); box.innerHTML = "";
    if (!comments.length) { box.innerHTML = `<p class="muted">${t().none}</p>`; }
    const m = results.filter(r => r.status === "match").length;
    const rv = results.filter(r => r.status === "review").length;
    $("summary").textContent = comments.length ? t().summary(comments.length, m, rv) : "";
    const onlyAction = document.getElementById("onlyAction");
    for (const r of results) {
      if (onlyAction && onlyAction.checked && r.status === "keep") continue;
      const div = document.createElement("div");
      div.className = "card " + r.status;
      const catLabel = r.hits.map(h => `${CATEGORIES[h.category][lang]}（“${escapeHtml(h.evidence)}”）`).join(" · ");
      div.innerHTML = `<div class="meta"><strong></strong><span class="badge">${t()[r.status]}</span>
        <span class="muted">${r.source === "reply" ? "↳ reply" : ""}</span></div>
        <p class="text"></p>${catLabel ? `<p class="why">${catLabel}</p>` : ""}`;
      div.querySelector("strong").textContent = r.author;
      div.querySelector(".text").textContent = r.text;
      const btn = document.createElement("button");
      btn.textContent = r.decision === "list" ? t().unlist : t().list;
      btn.onclick = () => { r.decision = r.decision === "list" ? "keep" : "list"; render(); };
      div.appendChild(btn);
      box.appendChild(div);
    }
    const list = buildList(results, $("author").value.trim());
    $("listTitle").textContent = t().listTitle(list.length);
    $("list").innerHTML = list.length
      ? list.map(i => `<li><strong></strong> <span class="muted">×${i.evidence.length}</span></li>`).join("")
      : `<li class="muted">${t().emptyList}</li>`;
    [...$("list").querySelectorAll("strong")].forEach((el, i) => el.textContent = list[i].author);
    if (results.some(r => r.decision === "list" && (!r.author || r.author === "(unknown)"))) {
      const li = document.createElement("li");
      li.className = "muted"; li.textContent = t().unknownNote;
      $("list").appendChild(li);
    }
    $("exportBox").value = list.map(i => i.author).join("\n");
    window._unseeList = list;
  }
  document.addEventListener("DOMContentLoaded", () => {
    $("sample").onclick = () => {
      comments = (lang === "en" ? SAMPLE_EN : SAMPLE).slice();
      $("author").value = lang === "en" ? "creator_example" : "创作者本人_示例";
      run();
    };
    $("listAll").onclick = () => { for (const r of results) if (r.status === "match") r.decision = "list"; render(); };
    $("clearList").onclick = () => { for (const r of results) r.decision = "keep"; render(); };
    $("onlyAction").onchange = render;
    $("pasteBtn").onclick = () => { comments = parsePasted($("paste").value); run(); };
    $("file").onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try { comments = parseImport(f.name, await f.text()); run(); }
      catch (err) { $("linkNote").textContent = t().importFail; }
    };
    $("linkBtn").onclick = () => {
      const v = $("link").value.trim();
      $("linkNote").textContent = v
        ? (lang === "zh" ? "已识别来源链接。静态页面无法直接读取评论区（不伪装实时抓取）：请把评论粘贴到下方或导入文件。"
                          : "Link recognised. A static page cannot read the comment section directly (no fake live scraping): paste comments below or import a file.")
        : "";
    };
    document.querySelectorAll(".cat").forEach(el => el.onchange = run);
    $("custom").oninput = run; $("author").oninput = render;
    async function copyText(text, noteEl) {
      try { await navigator.clipboard.writeText(text); if (noteEl) noteEl.textContent = t().copied; }
      catch (err) { if (noteEl) noteEl.textContent = t().copyFail; }
    }
    $("copy").onclick = () => copyText($("exportBox").value, $("linkNote"));
    $("fbBuild").onclick = () => {
      $("fbOut").value = buildFeedback({ useful: $("fbUseful").value, again: $("fbAgain").value,
        tried: $("fbTried").value, missed: $("fbMissed").value });
      $("fbNote").textContent = t().fbDone;
    };
    $("fbCopy").onclick = () => { if (!$("fbOut").value) $("fbBuild").onclick(); copyText($("fbOut").value, $("fbNote")); };
    $("download").onclick = () => {
      const blob = new Blob([toCSV(window._unseeList || [])], { type: "text/csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "unsee-list.csv"; a.click();
      URL.revokeObjectURL(a.href);
    };
    $("lang").onclick = () => {
      lang = lang === "zh" ? "en" : "zh";
      document.querySelectorAll("[data-zh]").forEach(el => el.textContent = el.dataset[lang]);
      document.querySelectorAll("[data-zh-ph]").forEach(el => el.placeholder = lang === "zh" ? el.dataset.zhPh : el.dataset.enPh);
      document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
      document.title = lang === "zh" ? "Unsee 不见 — 评论过滤与个人屏蔽决策" : "Unsee — comment filtering & personal block decisions";
      render();
    };
    render();
  });
}
