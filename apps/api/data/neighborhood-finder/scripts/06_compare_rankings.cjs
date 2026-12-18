"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "../../../../..");
const base = process.argv[2] || "7c92f06";
const processed = path.resolve(__dirname, "../processed");
const dataset = path.join(processed, "neighborhood_dataset_final.csv");
const web = "apps/web/app/tools/neighborhood-finder/page.tsx";
const mobile = "mobile/app/tools/neighborhood-finder.tsx";

function parseCSV(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"'; i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      row.push(field); field = "";
    } else if (c === "\n" && !quoted) {
      row.push(field.replace(/\r$/, ""));
      rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (row.length || field) rows.push([...row, field.replace(/\r$/, "")]);
  const [headers, ...data] = rows;
  return data.filter(r => r.length > 1).map(r => {
    assert.equal(r.length, headers.length);
    return Object.fromEntries(headers.map((h, i) => [h, r[i]]));
  });
}

function loadFunctions(source) {
  function body(name) {
    const re = new RegExp("function " + name + "\\([\\s\\S]*?\\)\\s*\\{([\\s\\S]*?)\\n\\}");
    const match = source.match(re);
    assert.ok(match, "Function not found: " + name);
    return match[1];
  }
  const code = [
    "function clamp(value,min,max) {" + body("clamp") + "}",
    "function computeAIScore(item,profile,goal,marketAvg) {" + body("computeAIScore") + "}",
    "function getDisplayScore(item,profile,goal,marketAvg) {" + body("getDisplayScore") + "}",
    "({compute:computeAIScore, display:getDisplayScore})"
  ].join("\n");
  return vm.runInNewContext(code, {}, {timeout: 1000});
}

function old(file) {
  return loadFunctions(execFileSync("git", ["show", base + ":" + file], {
    cwd: root, encoding: "utf8", maxBuffer: 10 * 1024 * 1024
  }));
}
function current(file) {
  return loadFunctions(fs.readFileSync(path.join(root, file), "utf8"));
}

const raw = fs.readFileSync(dataset);
const rows = parseCSV(raw.toString("utf8").replace(/^\uFEFF/, "")).map(r => ({
  name: r.name,
  pricePerSqm: Number(r.price_per_sqm),
  avgPrice: Number(r.avg_price),
  rentYield: Number(r.rent_yield),
  growth: Number(r.growth_percent),
  aiScore: Number(r.ai_score),
  ruleScore: Number(r.ai_score_rule_based),
  scores: {
    schools: Number(r.schools_score),
    transport: Number(r.transport_score),
    amenities: Number(r.amenities_score),
    safety: Number(r.safety_score)
  }
}));
assert.equal(rows.length, 18);
assert.equal(new Set(rows.map(r => r.name)).size, rows.length);
for (const r of rows) {
  for (const v of [r.pricePerSqm,r.avgPrice,r.rentYield,r.growth,r.aiScore,r.ruleScore,...Object.values(r.scores)]) assert.ok(Number.isFinite(v));
  assert.ok(r.pricePerSqm > 0);
  assert.ok(r.aiScore >= 45 && r.aiScore <= 92);
}
const avg = rows.reduce((sum, r) => sum + r.pricePerSqm, 0) / rows.length;
const oldWeb = old(web), oldMobile = old(mobile);
const newWeb = current(web), newMobile = current(mobile);

let checks = 0;
for (const profile of ["all","family","investor","expat"]) {
  for (const goal of ["all","live","invest","retire"]) {
    for (const row of rows) {
      const a = oldWeb.display(row,profile,goal,avg);
      const b = newWeb.display(row,profile,goal,avg);
      assert.equal(a, oldMobile.display(row,profile,goal,avg), "Old web/mobile mismatch");
      assert.equal(b, newMobile.display(row,profile,goal,avg), "New web/mobile mismatch");
      assert.equal(b, oldWeb.compute(row,profile,goal,avg), "Deterministic score mismatch");
      assert.ok(Number.isInteger(b) && b >= 45 && b <= 92);
      for (const aiScore of [null,0,100]) {
        const altered = {...row, aiScore};
        assert.equal(newWeb.display(altered,profile,goal,avg), b, "Web depends on stored AI score");
        assert.equal(newMobile.display(altered,profile,goal,avg), b, "Mobile depends on stored AI score");
      }
      checks++;
    }
  }
}

const scenarios = [
  ["default","all","all",Infinity],
  ["family","family","all",Infinity],
  ["investment_goal","all","invest",Infinity],
  ["investor","investor","invest",Infinity],
  ["expat_live","expat","live",Infinity],
  ["retirement","all","retire",Infinity],
  ["budget_400000","all","all",400000]
];

const details = [], summary = [];
for (const [scenario,profile,goal,budget] of scenarios) {
  const set = rows.filter(r => r.avgPrice <= budget).map(r => ({
    scenario, name:r.name,
    hybrid_rf:oldWeb.display(r,profile,goal,avg),
    hybrid_rule:oldWeb.display({...r,aiScore:r.ruleScore},profile,goal,avg),
    direct:newWeb.display(r,profile,goal,avg)
  }));
  for (const r of set) {
    for (const k of ["hybrid_rf","hybrid_rule","direct"])
      r[k+"_rank"] = 1 + set.filter(x=>x[k] > r[k]).length;
    r.score_delta = r.direct-r.hybrid_rf;
    r.rank_delta = r.direct_rank-r.hybrid_rf_rank;
    details.push(r);
  }
  summary.push({
    scenario, zones:set.length,
    changed_ranks:set.filter(r=>r.rank_delta!==0).length,
    max_score_delta:Math.max(...set.map(r=>Math.abs(r.score_delta))),
    rf_vs_rule_changed_ranks:set.filter(r=>r.hybrid_rf_rank!==r.hybrid_rule_rank).length,
    rf_vs_rule_max_score_delta:Math.max(...set.map(r=>Math.abs(r.hybrid_rf-r.hybrid_rule))),
    best_hybrid:set.filter(r=>r.hybrid_rf_rank===1).map(r=>r.name).join(" / "),
    best_direct:set.filter(r=>r.direct_rank===1).map(r=>r.name).join(" / ")
  });
}
const keys = Object.keys(details[0]);
const csv = [keys.join(","), ...details.map(r=>keys.map(k=>'"'+String(r[k]).replace(/"/g,'""')+'"').join(","))].join("\n")+"\n";
fs.writeFileSync(path.join(processed,"neighborhood_ranking_comparison.csv"),csv);
fs.writeFileSync(path.join(processed,"neighborhood_ranking_comparison.json"),JSON.stringify({
  baseline:execFileSync("git",["rev-parse",base],{cwd:root,encoding:"utf8"}).trim(),
  dataset_sha256:crypto.createHash("sha256").update(raw).digest("hex"),
  market_average:avg, tested_zone_profile_goal_combinations:checks,
  ranking:"competition ranking: ties share the same rank",
  summary
},null,2)+"\n");

console.log("PASS:",checks,"zone/profile/goal combinations; web/mobile parity and AI-score independence");
console.table(summary);
console.log("CSV and JSON comparison exported.");
