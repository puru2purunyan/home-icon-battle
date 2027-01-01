'use strict';
const fs = require('fs');
const path = require('path');
const core = require('../app.js');

let failures = 0;
function check(name, cond, detail) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (detail ? '  ' + detail : ''));
  if (!cond) failures++;
}

/* --- 検出テスト --- */
for (const name of ['iphone_dark', 'iphone_light_widget', 'android5', 'no_icons', 'few_icons', 'ios_dark', 'ios_real']) {
  const meta = JSON.parse(fs.readFileSync(path.join(__dirname, name + '.json'), 'utf8'));
  const data = new Uint8ClampedArray(fs.readFileSync(path.join(__dirname, name + '.rgba')));
  const t0 = Date.now();
  const res = core.detectIcons({ data, width: meta.width, height: meta.height });
  const ms = Date.now() - t0;
  const included = res.boxes.filter(b => b.included);
  let hit = 0;
  const used = new Set();
  for (const [ex, ey, es] of meta.expected) {
    let bestI = -1, bestD = 1e9;
    included.forEach((b, i) => {
      const d = Math.hypot(b.x + b.s / 2 - ex, b.y + b.s / 2 - ey);
      if (d < bestD) { bestD = d; bestI = i; }
    });
    if (bestI >= 0 && bestD < es * 0.38 && !used.has(bestI)) { hit++; used.add(bestI); }
  }
  const falsePos = included.length - used.size;
  console.log(`\n[${name}] ok=${res.ok} reason=${res.reason} 検出=${included.length} 候補=${res.boxes.length} ` +
    `正解=${meta.expected.length} 一致=${hit} 誤検出=${falsePos} 平均score=${res.meanScore.toFixed(2)} ${ms}ms`);
  res.boxes.forEach(b => console.log(
    `   ${b.included ? '参加' : '候補'} x=${Math.round(b.x)} y=${Math.round(b.y)} s=${Math.round(b.s)} score=${b.score.toFixed(2)}${b.dock ? ' dock' : ''}`));
  if (name === 'no_icons') check(name + ' は認識失敗になる', !res.ok);
  else {
    check(name + ' 認識成功', res.ok);
    check(name + ' 9割以上一致', hit >= Math.ceil(meta.expected.length * 0.9), `${hit}/${meta.expected.length}`);
    check(name + ' 誤検出2個以下', falsePos <= 2, '誤検出=' + falsePos);
  }
}

/* --- ステータス決定性テスト --- */
function fakeIcon(r, g, b, pattern) {
  const w = 120, h = 120, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    let rr = r, gg = g, bb = b;
    if (pattern === 'circle' && Math.hypot(x - 60, y - 60) < 30) { rr = 255; gg = 255; bb = 255; }
    if (pattern === 'stripe' && (x % 24) < 12) { rr = 255 - r; gg = 255 - g; bb = 255 - b; }
    data[i] = rr; data[i + 1] = gg; data[i + 2] = bb; data[i + 3] = 255;
  }
  return { data, w, h };
}
const icons = [
  fakeIcon(230, 40, 40, 'circle'), fakeIcon(40, 90, 230, 'circle'),
  fakeIcon(40, 190, 80, 'stripe'), fakeIcon(245, 245, 245, 'circle'),
  fakeIcon(25, 25, 30, 'circle'), fakeIcon(250, 210, 40, 'stripe'),
  fakeIcon(150, 60, 210, 'circle'), fakeIcon(255, 140, 180, 'circle'),
];
function fighterOf(icon, no, date) {
  return core.makeFighter({
    no, features: core.analyzeIconPixels(icon.data, icon.w, icon.h),
    signature: core.signatureFromPixels(icon.data, icon.w, icon.h),
  }, date);
}
const day1 = icons.map((ic, i) => fighterOf(ic, i + 1, '2027-01-02'));
const day1again = icons.map((ic, i) => fighterOf(ic, i + 1, '2027-01-02'));
const day2 = icons.map((ic, i) => fighterOf(ic, i + 1, '2027-01-03'));
check('同じ日は同じステータス', day1.every((f, i) =>
  f.hp === day1again[i].hp && f.atk === day1again[i].atk && f.def === day1again[i].def &&
  f.skill.name === day1again[i].skill.name));
const changed = day1.filter((f, i) => f.hp !== day2[i].hp || f.atk !== day2[i].atk || f.def !== day2[i].def).length;
check('翌日はステータスが変わる（大半）', changed >= 6, changed + '/8');
day1.forEach((f, i) => console.log(
  `  ${f.name} ${f.typeLabel} HP${f.hp} 攻${f.atk} 防${f.def} 速${f.spd} 技:${f.skill.name} 総合${f.power}` +
  `  →翌日 HP${day2[i].hp} 攻${day2[i].atk} 防${day2[i].def} 技:${day2[i].skill.name}`));

/* --- 対戦バランス --- */
let totalTurns = 0, matches = 0, strongerWins = 0, decisive = 0;
for (let t = 0; t < 300; t++) {
  const a = day1[t % day1.length], b = day1[(t * 3 + 1) % day1.length];
  if (a === b) continue;
  const r = core.simulateMatch(a, b, 'test|' + t);
  totalTurns += r.turns; matches++;
  if (Math.abs(a.power - b.power) >= 8) {
    decisive++;
    if (r.winner.power > r.loser.power) strongerWins++;
  }
}
console.log(`\n対戦 ${matches}試合 平均ターン ${(totalTurns / matches).toFixed(1)} ` +
  `総合力で8以上差がある試合で強い方が勝つ率 ${(strongerWins / decisive * 100).toFixed(0)}% (${strongerWins}/${decisive})`);
check('試合が長すぎない（平均25ターン以下）', totalTurns / matches <= 25);
check('試合が短すぎない（平均6ターン以上）', totalTurns / matches >= 6);
check('強い方がだいたい勝つが番狂わせもある', strongerWins / decisive > 0.55 && strongerWins / decisive < 0.98);

/* トーナメント全体 */
function runTournament(fighters, date) {
  let slots = core.buildBracket(fighters).slots;
  let round = 0, matchNo = 0;
  while (slots.length > 1) {
    const next = [];
    for (let i = 0; i < slots.length; i += 2) {
      const a = slots[i], b = slots[i + 1];
      if (!a || !b) { next.push(a || b); continue; }
      matchNo++;
      next.push(core.simulateMatch(a, b, date + '|r' + round + '|m' + matchNo).winner);
    }
    slots = next; round++;
  }
  return slots[0];
}
const champ1 = runTournament(day1, '2027-01-02');
const champ1b = runTournament(day1, '2027-01-02');
check('同じ日は同じ優勝者', champ1 === champ1b, champ1.name);
console.log('優勝:', champ1.name, champ1.typeLabel);

/* 名前付けと優勝履歴 */
const sigA = day1[0].signature;
const names = {}; names[sigA] = 'カレンダー';
check('付けた名前が同じアイコンに当たる', core.findCustomName(names, sigA) === 'カレンダー');
const sigBadge = sigA.split(';').map((cell, i) => i < 2 ? '7,0,0' : cell).join(';');
check('通知バッジ程度の違いでも名前が当たる', core.findCustomName(names, sigBadge) === 'カレンダー',
  '距離' + core.signatureDistance(sigA, sigBadge).toFixed(3));
check('違うアイコンには名前が当たらない', core.findCustomName(names, day1[3].signature) === null);
let hist = core.mergeHistoryEntry([], { date: '2027-01-02', name: 'A', demo: false });
hist = core.mergeHistoryEntry(hist, { date: '2027-01-02', name: 'サンプル優勝', demo: true });
check('本物の記録をサンプルで上書きしない', hist.length === 1 && hist[0].name === 'A');
hist = core.mergeHistoryEntry(hist, { date: '2027-01-03', name: 'B', demo: true });
hist = core.mergeHistoryEntry(hist, { date: '2027-01-03', name: 'C', demo: false });
check('同じ日は1件で新しい方が残る', hist.length === 2 && hist[0].date === '2027-01-03' && hist[0].name === 'C');

/* 物理バトル */
{
  const bodies = [
    { x: 60, y: 200, vx: -500, vy: 0, r: 60, homeSide: 0, angle: 0, squash: 0, dead: false },
    { x: 660, y: 200, vx: 500, vy: 0, r: 60, homeSide: 1, angle: 0, squash: 0, dead: false },
  ];
  core.physicsStep(bodies, 720, 430, 1 / 60);
  check('壁で跳ね返る', bodies[0].vx > 0 && bodies[1].vx < 0);
  const pair = [
    { x: 300, y: 200, vx: 420, vy: 0, r: 60, homeSide: 0, angle: 0, squash: 0, dead: false },
    { x: 410, y: 200, vx: -420, vy: 0, r: 60, homeSide: 1, angle: 0, squash: 0, dead: false },
  ];
  core.physicsStep(pair, 720, 430, 1 / 60);
  check('アイコン同士がぶつかって離れる', pair[0].vx < 420 && pair[1].vx > -420 &&
    Math.hypot(pair[1].x - pair[0].x, pair[1].y - pair[0].y) >= 118);
  const faller = [{ x: 360, y: 340, vx: 0, vy: 500, r: 60, homeSide: 0, angle: 0, squash: 0, dead: false }];
  core.physicsStep(faller, 720, 430, 1 / 60);
  check('床で跳ね上がる', faller[0].vy < 0 && faller[0].y <= 430 - 26 - 60 + 0.01);
  const dead = [{ x: 360, y: 330, vx: 0, vy: 500, r: 60, homeSide: 0, angle: 0, squash: 0, dead: true }];
  core.physicsStep(dead, 720, 430, 1 / 60);
  check('負けたアイコンは床を抜けて落ちる', dead[0].y > 330 && dead[0].vy > 0);
}

console.log(failures ? `\n${failures}件 FAIL` : '\n全部 PASS');
process.exit(failures ? 1 : 0);
