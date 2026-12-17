const assert = require("assert");
const { classifyComment, parsePasted, parseImport, buildList, toCSV, buildFeedback, SAMPLE } = require("../docs/app.js");
const all = ["personal_attack","harassment","hate","spam","custom"];

// sample flow
const res = SAMPLE.map(c => ({ ...c, ...classifyComment(c.text, all, []) }));
assert.strictEqual(res[0].status, "keep");
assert.strictEqual(res[1].status, "match");
assert.ok(res[1].hits.some(h => h.category === "personal_attack"));
assert.strictEqual(res[3].status, "match"); // spam
assert.strictEqual(res[4].status, "review"); // quoting someone else's insult
assert.strictEqual(res[5].status, "match"); // harassment, multi-label ok
// custom words
assert.strictEqual(classifyComment("这剧透了结局", all, ["剧透"]).status, "match");
assert.strictEqual(classifyComment("这剧透了结局", ["spam"], []).status, "keep");
// parse pasted
const p = parsePasted("小明：你好\n小红 | 蠢货\nplain line");
assert.deepStrictEqual(p.map(x => x.author), ["小明","小红","(unknown)"]);
// import json/csv
assert.strictEqual(parseImport("a.json", JSON.stringify([{author:"A",text:"hi"}]))[0].author, "A");
assert.strictEqual(parseImport("a.csv", "author,text,source\nB,hello,reply")[0].source, "reply");
// dedupe + author protection
const decisions = res.map(r => ({ ...r, decision: r.status === "match" ? "list" : "keep" }));
decisions.push({ author: "创作者本人_示例", text: "蠢货", hits: [], source: "main", decision: "list" });
const list = buildList(decisions, "创作者本人_示例");
assert.ok(!list.some(i => i.author === "创作者本人_示例"));
assert.strictEqual(list.filter(i => i.author === "银点_示例").length, 1);
assert.strictEqual(list.find(i => i.author === "银点_示例").evidence.length, 2);
assert.ok(toCSV(list).startsWith('"author"'));
assert.ok(buildFeedback({useful:"yes",again:"maybe",tried:"sample",missed:"x"}).includes("useful: yes"));
assert.ok(!buildFeedback({}).includes("missed"));
assert.strictEqual(classifyComment("看我主页 link in bio", all, []).status, "match");
console.log("ALL TESTS PASS", { sample: res.map(r => r.status), list: list.map(i => i.author) });
// --- 2026-12-15 additions ---
const { SAMPLE_EN } = require("../docs/app.js");
assert.deepStrictEqual(
  SAMPLE_EN.map(c => classifyComment(c.text, all, []).status),
  ["keep","match","keep","match","review","match","match","keep"]);
// defending someone is review, not a match; spam sample unaffected by negation words
assert.strictEqual(classifyComment("别骂他，他不是蠢货", all, []).status, "review");
assert.strictEqual(classifyComment("加微信免费领取，日入过千不是梦", all, []).status, "match");
// CSV: quoted commas inside text, and commas without a source column
const q = parseImport("a.csv", 'author,text,source\n"Ann","hello, world, again",reply\nBob,hi there, friend');
assert.strictEqual(q[0].text, "hello, world, again");
assert.strictEqual(q[0].source, "reply");
assert.strictEqual(q[1].text, "hi there, friend");
assert.strictEqual(q[1].source, "main");
console.log("2026-12-15 additions pass");

// --- 2026-12-17 GPT-review fixes ---
const { escapeHtml } = require("../docs/app.js");
// unknown-identity comments never enter the list / never merge
const unk = buildList([
  { author: "(unknown)", text: "蠢货", hits: [], source: "main", decision: "list" },
  { author: "(unknown)", text: "废物", hits: [], source: "main", decision: "list" },
  { author: "甲", text: "蠢货", hits: [], source: "main", decision: "list" }
], "");
assert.deepStrictEqual(unk.map(i => i.author), ["甲"]);
// CSV formula injection neutralised
const evil = toCSV([{ author: "=2+5", evidence: [{ text: "@SUM(1+1)", hits: [{ category: "spam" }], source: "main" }] }]);
assert.ok(evil.includes('"\'=2+5"'), evil);
assert.ok(evil.includes('"\'@SUM(1+1)"'), evil);
// HTML escaping for custom-keyword evidence
assert.strictEqual(escapeHtml('<img src=x onerror="1">'), "&lt;img src=x onerror=&quot;1&quot;&gt;");
console.log("2026-12-17 additions pass");
