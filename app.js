'use strict';
/* ホーム画面アイコン最強決定戦
   画像解析・ステータス判定・対戦はすべてブラウザ内（このファイル）で完結する。
   Node から require すると純粋関数だけが使える（テスト用）。 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rngFromSeed(seedStr) {
  let a = hashString(seedStr) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function todayString(d) {
  d = d || new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/* ---------- 色解析 ---------- */
function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, mx === 0 ? 0 : d / mx, mx];
}

/* アイコン切り抜き（正方形RGBA）から色の特徴を取り出す。
   角の丸みの外側（壁紙）が混ざらないよう、内側だけを見る。 */
function analyzeIconPixels(data, w, h) {
  const hueHist = new Array(12).fill(0);
  const colorBins = new Map();
  let satSum = 0, valSum = 0, lumSum = 0, lumSq = 0, n = 0;
  let white = 0, black = 0, colorful = 0, rSum = 0, gSum = 0, bSum = 0;
  let edgeSum = 0, edgeN = 0;
  const x0 = Math.floor(w * 0.07), x1 = Math.ceil(w * 0.93);
  const y0 = Math.floor(h * 0.07), y1 = Math.ceil(h * 0.93);
  const step = Math.max(1, Math.floor(Math.min(w, h) / 64));
  let prevRow = null;
  for (let y = y0; y < y1; y += step) {
    let prev = null; const row = [];
    for (let x = x0; x < x1; x += step) {
      const i = (y * w + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const [hue, sat, val] = rgbToHsv(r, g, b);
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      satSum += sat; valSum += val; lumSum += lum; lumSq += lum * lum; n++;
      rSum += r; gSum += g; bSum += b;
      if (val > 0.92 && sat < 0.14) white++;
      if (val < 0.14) black++;
      if (sat > 0.45 && val > 0.25) colorful++;
      if (sat > 0.18 && val > 0.12) {
        hueHist[Math.floor(((hue + 15) % 360) / 30)] += sat * (0.35 + val);
      }
      const bin = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      colorBins.set(bin, (colorBins.get(bin) || 0) + 1);
      if (prev) { edgeSum += Math.max(Math.abs(r - prev[0]), Math.abs(g - prev[1]), Math.abs(b - prev[2])); edgeN++; }
      if (prevRow && prevRow[row.length]) {
        const p = prevRow[row.length];
        edgeSum += Math.max(Math.abs(r - p[0]), Math.abs(g - p[1]), Math.abs(b - p[2])); edgeN++;
      }
      prev = [r, g, b]; row.push(prev);
    }
    prevRow = row;
  }
  const hueTotal = hueHist.reduce((a, b) => a + b, 0) || 1;
  const hueRatio = hueHist.map(v => v / hueTotal);
  let domBin = 0;
  hueRatio.forEach((v, i) => { if (v > hueRatio[domBin]) domBin = i; });
  let entropy = 0;
  colorBins.forEach(c => { const p = c / n; entropy -= p * Math.log2(p); });
  const lumMean = lumSum / n;
  return {
    hueRatio,
    dominantHue: domBin * 30,
    dominantRatio: hueRatio[domBin],
    sat: satSum / n,
    val: valSum / n,
    contrast: Math.sqrt(Math.max(0, lumSq / n - lumMean * lumMean)),
    edge: edgeN ? (edgeSum / edgeN) / 255 : 0,
    whiteRatio: white / n,
    blackRatio: black / n,
    colorfulRatio: colorful / n,
    entropy: clamp(entropy / 6, 0, 1),
    avg: [Math.round(rSum / n), Math.round(gSum / n), Math.round(bSum / n)],
  };
}

/* 同じアイコンなら（同じ日は）同じステータスになるための指紋。
   8x8に縮めて色を粗く丸めるので、スクショを撮り直してもほぼ同じになる。
   通知バッジは右上の色が変わるので指紋も変わる（仕様として許容）。 */
function signatureFromPixels(data, w, h) {
  const G = 8, parts = [];
  const inset = 0.08;
  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const xa = Math.floor(w * (inset + (1 - 2 * inset) * gx / G));
      const xb = Math.max(xa + 1, Math.floor(w * (inset + (1 - 2 * inset) * (gx + 1) / G)));
      const ya = Math.floor(h * (inset + (1 - 2 * inset) * gy / G));
      const yb = Math.max(ya + 1, Math.floor(h * (inset + (1 - 2 * inset) * (gy + 1) / G)));
      let r = 0, g = 0, b = 0, n = 0;
      const step = Math.max(1, Math.floor((xb - xa) / 6));
      for (let y = ya; y < yb; y += step) for (let x = xa; x < xb; x += step) {
        const i = (y * w + x) * 4; r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
      }
      parts.push(((r / n) >> 5) + ',' + ((g / n) >> 5) + ',' + ((b / n) >> 5));
    }
  }
  return parts.join(';');
}

/* ---------- 属性と技 ---------- */
const ELEMENTS = {
  fire:    { label: '炎タイプ',   colorName: '赤い',   skills: [
    { name: 'バーニングタップ', desc: '大ダメージ＋やけど', mult: 1.65, burn: 2 },
    { name: '爆炎プッシュ',     desc: '特大ダメージ',       mult: 1.95, critBonus: 0.08 } ] },
  gold:    { label: '金タイプ',   colorName: '金色の', skills: [
    { name: 'ゴールドラッシュ', desc: 'ダメージ＋会心率アップ', mult: 1.45, critBonus: 0.35 },
    { name: 'きらめきバースト', desc: '大ダメージ',             mult: 1.8 } ] },
  thunder: { label: '雷タイプ',   colorName: '黄色い', skills: [
    { name: 'サンダーボルト',   desc: 'ダメージ＋追撃',   mult: 1.3, extraHit: 0.55 },
    { name: 'フラッシュショック', desc: '大ダメージ',     mult: 1.7, critBonus: 0.15 } ] },
  nature:  { label: '自然タイプ', colorName: '緑の',   skills: [
    { name: 'リーフヒーリング', desc: '大きく回復＋毒',   mult: 0.9, heal: 0.2, poison: 3 },
    { name: 'つるのムチ',       desc: 'ダメージ＋毒',     mult: 1.4, poison: 3 } ] },
  water:   { label: '水タイプ',   colorName: '青い',   skills: [
    { name: 'アクアウェーブ',   desc: 'ダメージ＋回復',   mult: 1.4, heal: 0.1 },
    { name: 'バブルシールド',   desc: 'ダメージ＋バリア', mult: 1.25, shield: 0.22 } ] },
  ice:     { label: '氷タイプ',   colorName: '水色の', skills: [
    { name: 'フリーズタップ',   desc: 'ダメージ＋相手の攻撃ダウン', mult: 1.4, atkDown: 3 },
    { name: 'ブリザード',       desc: '大ダメージ',                 mult: 1.75 } ] },
  violet:  { label: '幻タイプ',   colorName: '紫の',   skills: [
    { name: 'ミラージュ',       desc: 'ダメージ＋魅了（相手がたまに失敗）', mult: 1.35, charm: 3 },
    { name: 'アメジストレイ',   desc: '防御無視ダメージ',                   mult: 1.5, ignoreDef: true } ] },
  sakura:  { label: '桜タイプ',   colorName: '桃色の', skills: [
    { name: 'さくらふぶき',     desc: 'ダメージ＋回復',           mult: 1.3, heal: 0.14 },
    { name: 'ときめきチャーム', desc: 'ダメージ＋魅了',           mult: 1.3, charm: 3, heal: 0.06 } ] },
  light:   { label: '光タイプ',   colorName: '白い',   skills: [
    { name: 'ホーリーライト',   desc: 'ダメージ＋大きなバリア', mult: 1.2, shield: 0.3 },
    { name: 'リカバリービーム', desc: 'ダメージ＋大きく回復',   mult: 1.15, heal: 0.24 } ] },
  dark:    { label: '闇タイプ',   colorName: '黒い',   skills: [
    { name: 'シャドウドレイン', desc: '防御無視＋吸収', mult: 1.45, ignoreDef: true, drain: 0.5 },
    { name: 'ナイトメア',       desc: '特大ダメージ',   mult: 1.9 } ] },
  iron:    { label: '鉄タイプ',   colorName: '灰色の', skills: [
    { name: 'アイアンウォール', desc: '防御アップ＋反撃ダメージ', mult: 1.0, defUp: 3, reflect: true },
    { name: 'ヘビープレス',     desc: '防御の分だけ重い一撃',     mult: 1.25, defStrike: true } ] },
  rainbow: { label: '虹タイプ',   colorName: '虹色の', skills: [
    { name: 'レインボーフィーバー', desc: '何が起きるか分からない大技', mult: 1.55, rainbow: true },
    { name: 'カラフルバースト',     desc: '大ダメージ＋回復＋バリア',   mult: 1.5, heal: 0.1, shield: 0.15 } ] },
};

function elementFromFeatures(f) {
  const hueBinsUsed = f.hueRatio.filter(v => v > 0.09).length;
  if (f.colorfulRatio > 0.42 && hueBinsUsed >= 4 && f.dominantRatio < 0.42) return 'rainbow';
  if (f.blackRatio > 0.42 || (f.val < 0.3 && f.sat < 0.45)) return 'dark';
  if (f.whiteRatio > 0.5 || (f.val > 0.86 && f.sat < 0.22)) return 'light';
  if (f.sat < 0.16) return 'iron';
  const h = f.dominantHue;
  if (h < 15 || h >= 345) return 'fire';
  if (h < 45) return f.val < 0.62 && f.sat < 0.75 ? 'gold' : 'fire';
  if (h < 75) return 'thunder';
  if (h < 165) return 'nature';
  if (h < 195) return f.val > 0.72 ? 'ice' : 'water';
  if (h < 255) return 'water';
  if (h < 300) return 'violet';
  return 'sakura';
}

/* 色の特徴＋日付からステータスを決める。
   土台は色で決まり、日付シードのランダムで少しだけ振れる。
   同じアイコン・同じ日なら何度やっても同じ。翌日は振れ方が変わる。 */
function statsFromFeatures(f, signature, dateStr) {
  const rng = rngFromSeed(signature + '|' + dateStr);
  const hr = f.hueRatio;
  const warm = hr[0] + hr[1] + hr[2] + hr[11] * 0.6;
  const cool = hr[5] + hr[6] + hr[7] + hr[8];
  const green = hr[3] + hr[4];
  const hpScore = clamp(0.34 * green + 0.3 * cool + 0.2 * (1 - f.sat) + 0.16 * f.val + 0.12 * f.whiteRatio, 0, 1);
  const atkScore = clamp(0.42 * warm + 0.3 * f.sat + 0.22 * f.contrast * 2.2 + 0.18 * f.edge * 3, 0, 1);
  const defScore = clamp(0.34 * cool + 0.3 * (1 - f.sat) + 0.2 * f.blackRatio + 0.16 * (1 - f.contrast * 2), 0, 1);
  const spdScore = clamp(0.4 * (hr[2] + hr[5]) + 0.3 * f.val + 0.3 * f.contrast * 2.2, 0, 1);

  let hp = 94 + 42 * hpScore + (rng() * 2 - 1) * 11;
  let atk = 16 + 9.5 * atkScore + (rng() * 2 - 1) * 2.6;
  let def = 2 + 8.5 * defScore + (rng() * 2 - 1) * 2.4;
  let spd = 9 + 10 * spdScore + (rng() * 2 - 1) * 2.5;
  const crit = clamp(0.05 + 0.16 * f.sat + 0.12 * f.entropy + (rng() - 0.5) * 0.05, 0.03, 0.3);

  hp = Math.round(clamp(hp, 76, 168));
  atk = Math.round(clamp(atk, 11, 30));
  def = Math.round(clamp(def, 0, 15));
  spd = Math.round(clamp(spd, 6, 22));

  const element = elementFromFeatures(f);
  const skill = ELEMENTS[element].skills[Math.floor(rng() * 2) % 2];
  const lucky = element === luckElement(dateStr);
  if (lucky) { hp += 10; atk += 2; }
  const power = Math.round(hp * 0.55 + atk * 3.2 + def * 4.2 + spd * 1.1 + crit * 60);
  return { hp, atk, def, spd, crit, element, skill, power, lucky };
}

const LUCK_ELEMENTS = ['fire', 'water', 'thunder', 'nature', 'ice', 'light', 'dark', 'sakura', 'gold', 'violet'];
function luckElement(dateStr) {
  return LUCK_ELEMENTS[hashString('luck|' + dateStr) % LUCK_ELEMENTS.length];
}

function makeFighter(base, dateStr) {
  const st = statsFromFeatures(base.features, base.signature, dateStr);
  const el = ELEMENTS[st.element];
  return Object.assign({}, base, st, {
    name: base.name || ('No.' + base.no + ' ' + el.colorName + 'アイコン'),
    typeLabel: el.label,
    maxHp: st.hp,
  });
}

/* ---------- 対戦エンジン（1ターンずつ進む。飛ばし再生でも同じ結果） ---------- */
class MatchEngine {
  constructor(a, b, seedStr) {
    this.rng = rngFromSeed(seedStr);
    this.sides = [a, b].map(f => ({
      f, hp: f.maxHp, shield: 0, gauge: 5 + Math.floor(this.rng() * 55),
      burn: 0, poison: 0, atkDown: 0, defUp: 0, charm: 0,
    }));
    this.first = (a.spd === b.spd) ? (this.rng() < 0.5 ? 0 : 1) : (a.spd > b.spd ? 0 : 1);
    this.turnCount = 0;
    this.done = false;
    this.winner = null;
  }
  snapshot() {
    return this.sides.map(s => ({
      hp: Math.max(0, Math.round(s.hp)), maxHp: s.f.maxHp,
      shield: Math.round(s.shield), gauge: Math.round(clamp(s.gauge, 0, 100)),
    }));
  }
  damageCalc(atkSide, defSide, mult, ignoreDef, critBonus) {
    const a = atkSide.f, d = defSide.f;
    const desperate = atkSide.hp < a.maxHp * 0.32;
    const atkVal = a.atk * (atkSide.atkDown > 0 ? 0.72 : 1) * (desperate ? 1.18 : 1);
    const defVal = ignoreDef ? 0 : d.def + (defSide.defUp > 0 ? 6 : 0);
    const crit = this.rng() < a.crit + (critBonus || 0);
    let dmg = atkVal * mult * (0.78 + this.rng() * 0.44) * 100 / (100 + defVal * 6.5);
    if (crit) dmg *= 1.6;
    return { dmg: Math.max(1, Math.round(dmg)), crit };
  }
  applyDamage(defSide, dmg) {
    let rest = dmg;
    if (defSide.shield > 0) {
      const absorbed = Math.min(defSide.shield, rest);
      defSide.shield -= absorbed; rest -= absorbed;
    }
    defSide.hp -= rest;
    defSide.gauge = clamp(defSide.gauge + (defSide.hp < defSide.f.maxHp * 0.32 ? 30 : 16), 0, 100);
    return rest;
  }
  /* 1ターン進めてイベントを返す。終わっていたら null。 */
  nextTurn() {
    if (this.done) return null;
    const ai = (this.first + this.turnCount) % 2;
    const di = 1 - ai;
    const A = this.sides[ai], D = this.sides[di];
    this.turnCount++;
    const ev = {
      turn: this.turnCount, actor: ai, defender: di, type: 'attack',
      damage: 0, crit: false, heal: 0, shieldGain: 0, missed: false,
      dotDamage: 0, skillName: null, notes: [],
    };
    // やけど・毒
    let dot = 0;
    if (A.burn > 0) { dot += 5; A.burn--; ev.notes.push('やけど'); }
    if (A.poison > 0) { dot += 4; A.poison--; ev.notes.push('毒'); }
    if (dot > 0) {
      A.hp -= dot; ev.dotDamage = dot;
      if (A.hp <= 0) return this.finish(ev, di);
    }
    // 魅了で失敗
    if (A.charm > 0) {
      A.charm--;
      if (this.rng() < 0.38) {
        ev.missed = true; ev.type = 'miss';
        A.gauge = clamp(A.gauge + 20, 0, 100);
        ev.after = this.snapshot();
        return ev;
      }
    }
    if (A.hp < A.f.maxHp * 0.32) ev.notes.push('底力');
    const useSkill = A.gauge >= 100;
    if (useSkill) {
      A.gauge = 0;
      const sk = A.f.skill;
      ev.type = 'skill'; ev.skillName = sk.name;
      let mult = sk.mult;
      const extra = {};
      if (sk.rainbow) {
        const roll = this.rng();
        if (roll < 0.3) { mult = 2.15; ev.notes.push('虹の大爆発'); }
        else if (roll < 0.55) { extra.heal = 0.18; ev.notes.push('虹の回復'); }
        else if (roll < 0.8) { extra.shield = 0.25; ev.notes.push('虹のバリア'); }
        else { extra.burn = 2; extra.poison = 2; ev.notes.push('虹の状態異常'); }
      }
      const { dmg, crit } = this.damageCalc(A, D, mult, sk.ignoreDef, sk.critBonus);
      ev.crit = crit;
      ev.damage = this.applyDamage(D, dmg);
      if (sk.defStrike) {
        const bonus = Math.round(A.f.def * 1.1);
        ev.damage += this.applyDamage(D, bonus);
      }
      if (sk.extraHit && D.hp > 0) {
        const second = this.damageCalc(A, D, sk.extraHit, false, 0);
        ev.damage += this.applyDamage(D, second.dmg);
        ev.notes.push('追撃');
      }
      const healRatio = (sk.heal || 0) + (extra.heal || 0);
      if (healRatio > 0) {
        const before = A.hp;
        A.hp = Math.min(A.f.maxHp, A.hp + A.f.maxHp * healRatio);
        ev.heal = Math.round(A.hp - before);
      }
      if (sk.drain) {
        const before = A.hp;
        A.hp = Math.min(A.f.maxHp, A.hp + ev.damage * sk.drain);
        ev.heal += Math.round(A.hp - before);
      }
      const shieldRatio = (sk.shield || 0) + (extra.shield || 0);
      if (shieldRatio > 0) {
        ev.shieldGain = Math.round(A.f.maxHp * shieldRatio);
        A.shield += ev.shieldGain;
      }
      if (sk.burn || extra.burn) D.burn = Math.max(D.burn, sk.burn || extra.burn);
      if (sk.poison || extra.poison) D.poison = Math.max(D.poison, sk.poison || extra.poison);
      if (sk.atkDown) D.atkDown = Math.max(D.atkDown, sk.atkDown);
      if (sk.charm) D.charm = Math.max(D.charm, sk.charm);
      if (sk.defUp) A.defUp = Math.max(A.defUp, sk.defUp);
      if (sk.reflect && D.hp > 0) {
        const refl = Math.round(4 + A.f.def * 0.9);
        ev.damage += this.applyDamage(D, refl);
        ev.notes.push('反撃');
      }
    } else {
      A.gauge = clamp(A.gauge + 36, 0, 100);
      const dodgeChance = clamp(0.035 + (D.f.spd - A.f.spd) * 0.008, 0.01, 0.12);
      if (this.rng() < dodgeChance) {
        ev.missed = true; ev.type = 'dodge';
        ev.after = this.snapshot();
        return ev;
      }
      const { dmg, crit } = this.damageCalc(A, D, 1, false, 0);
      ev.crit = crit;
      ev.damage = this.applyDamage(D, dmg);
    }
    if (A.atkDown > 0 && ev.type !== 'skill') A.atkDown--;
    if (A.defUp > 0) A.defUp--;
    if (D.hp <= 0) return this.finish(ev, ai);
    if (this.turnCount >= 80) {
      // 長引いたら残りHP割合で判定
      const ra = this.sides[0].hp / this.sides[0].f.maxHp;
      const rb = this.sides[1].hp / this.sides[1].f.maxHp;
      ev.notes.push('判定');
      return this.finish(ev, ra === rb ? ai : (ra > rb ? 0 : 1));
    }
    ev.after = this.snapshot();
    return ev;
  }
  finish(ev, winnerIdx) {
    this.done = true;
    this.winner = this.sides[winnerIdx].f;
    this.loser = this.sides[1 - winnerIdx].f;
    ev.finished = true;
    ev.winner = winnerIdx;
    ev.after = this.snapshot();
    return ev;
  }
}

function simulateMatch(a, b, seedStr) {
  const engine = new MatchEngine(a, b, seedStr);
  const events = [];
  let ev;
  while ((ev = engine.nextTurn()) !== null) events.push(ev);
  return { winner: engine.winner, loser: engine.loser, events, turns: engine.turnCount };
}

/* 総合力順のシードでトーナメント表を作る（上位は不戦勝になることがある） */
function buildBracket(fighters) {
  const seeded = fighters.slice().sort((x, y) => y.power - x.power || x.no - y.no);
  let size = 2;
  while (size < seeded.length) size *= 2;
  // 標準シード順（1位と最下位が当たる並び）
  let order = [0, 1];
  while (order.length < size) {
    const next = [];
    const sum = order.length * 2 - 1;
    order.forEach(s => { next.push(s); next.push(sum - s); });
    order = next;
  }
  const slots = order.map(s => seeded[s] || null);
  return { slots, size, seeded };
}
function roundName(remaining) {
  if (remaining <= 2) return '決勝';
  if (remaining <= 4) return '準決勝';
  if (remaining <= 8) return '準々決勝';
  return '第' + Math.round(Math.log2(remaining)) + 'ラウンド';
}

/* ---------- アイコン検出 ----------
   ホーム画面は「等間隔の格子に角丸四角が並ぶ」ので、
   格子の候補（列数・アイコン大きさ・間隔・開始位置）を総当たりし、
   枠の縁に強い色の段差がある格子を選ぶ。ドックは別に探す。 */
function downsampleImageData(img, targetW) {
  if (img.width <= targetW + 40) return img;
  const scale = targetW / img.width;
  const w = targetW, h = Math.round(img.height * scale);
  const data = new Uint8ClampedArray(w * h * 4);
  const block = img.width / w;
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y * block), sy1 = Math.max(sy0 + 1, Math.floor((y + 1) * block));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(x * block), sx1 = Math.max(sx0 + 1, Math.floor((x + 1) * block));
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) {
        const i = (sy * img.width + sx) * 4;
        r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++;
      }
      const o = (y * w + x) * 4;
      data[o] = r / n; data[o + 1] = g / n; data[o + 2] = b / n; data[o + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

function buildEdgeIntegral(img) {
  const { data, width: w, height: h } = img;
  const edge = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let m = 0;
      if (x + 1 < w) {
        const j = i + 4;
        m = Math.max(m, Math.abs(data[i] - data[j]), Math.abs(data[i + 1] - data[j + 1]), Math.abs(data[i + 2] - data[j + 2]));
      }
      if (y + 1 < h) {
        const j = i + w * 4;
        m = Math.max(m, Math.abs(data[i] - data[j]), Math.abs(data[i + 1] - data[j + 1]), Math.abs(data[i + 2] - data[j + 2]));
      }
      edge[y * w + x] = Math.min(m, 90);
    }
  }
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += edge[y * w + x];
      integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + rowSum;
    }
  }
  return { integral, w, h };
}
function rectMean(E, xa, ya, xb, yb) {
  xa = clamp(Math.round(xa), 0, E.w); xb = clamp(Math.round(xb), 0, E.w);
  ya = clamp(Math.round(ya), 0, E.h); yb = clamp(Math.round(yb), 0, E.h);
  if (xb <= xa || yb <= ya) return 0;
  const I = E.integral, W = E.w + 1;
  const sum = I[yb * W + xb] - I[ya * W + xb] - I[yb * W + xa] + I[ya * W + xa];
  return sum / ((xb - xa) * (yb - ya));
}

/* 枠1つ分の「アイコンらしさ」0..1 */
function borderScoreOf(E, x, y, s, lrOnly) {
  const t = Math.max(2, s * 0.055);
  // ドックは背景の上下の縁に引っ張られるので、左右の縁だけで見る
  const sides = (lrOnly ? [
    rectMean(E, x - t / 2, y + s * 0.2, x + t / 2, y + s * 0.8),
    rectMean(E, x + s - t / 2, y + s * 0.2, x + s + t / 2, y + s * 0.8),
  ] : [
    rectMean(E, x + s * 0.2, y - t / 2, x + s * 0.8, y + t / 2),
    rectMean(E, x + s * 0.2, y + s - t / 2, x + s * 0.8, y + s + t / 2),
    rectMean(E, x - t / 2, y + s * 0.2, x + t / 2, y + s * 0.8),
    rectMean(E, x + s - t / 2, y + s * 0.2, x + s + t / 2, y + s * 0.8),
  ]).map(v => clamp(v / 20, 0, 1));
  const mean = sides.reduce((a, b) => a + b, 0) / sides.length;
  const min = Math.min.apply(null, sides);
  // ウィジェットの一部や空き行は2辺だけ強いので、弱い辺がある枠を割り引く
  return mean * (0.42 + 0.58 * Math.sqrt(mean > 0 ? min / mean : 0));
}
function cellScore(E, x, y, s, isDock) {
  const borderScore = borderScoreOf(E, x, y, s, isDock);
  const inner = rectMean(E, x + s * 0.15, y + s * 0.15, x + s * 0.85, y + s * 0.85);
  const innerScore = clamp(inner / 17, 0, 1);
  if (isDock) return 0.84 * borderScore + 0.16 * innerScore;
  const label = rectMean(E, x + s * 0.16, y + s * 1.05, x + s * 0.84, y + s * 1.34);
  const labelScore = clamp(label / 11, 0, 1);
  return 0.74 * borderScore + 0.12 * innerScore + 0.14 * labelScore;
}

function gridCells(E, p) {
  const cells = [];
  for (let r = 0; r < 9; r++) {
    const cy = p.cy0 + r * p.py;
    if (cy + p.s / 2 > E.h * 0.94) break;
    if (cy - p.s / 2 < E.h * 0.018) continue;
    for (let c = 0; c < p.cols; c++) {
      const cx = p.cx0 + c * p.px;
      const x = cx - p.s / 2, y = cy - p.s / 2;
      cells.push({ x, y, s: p.s, score: cellScore(E, x, y, p.s, false), dock: false });
    }
  }
  return cells;
}
function gridValue(cells) {
  let v = 0;
  cells.forEach(c => { v += Math.pow(Math.max(0, c.score - 0.32), 1.15); });
  return v - cells.length * 0.012;
}

function searchGrid(E) {
  const W = E.w, H = E.h;
  let best = null;
  const consider = p => {
    // 実機であり得ない格子（小さすぎる枠・列数と合わない間隔）は候補から外す
    const ratio = p.s / p.px;
    if (ratio < 0.54 || ratio > 0.86) return;
    if (p.px < W / p.cols * 0.93 || p.px > W / p.cols * 1.05) return;
    if (p.cols === 4 && (p.s < W * 0.132 || p.s > W * 0.205)) return;
    if (p.cols === 5 && (p.s < W * 0.104 || p.s > W * 0.168)) return;
    if (p.py < p.px * 0.96 || p.py > p.px * 1.56) return;
    const cells = gridCells(E, p);
    if (cells.length < p.cols * 2) return;
    const ratioPenalty = 1 - 0.55 * Math.min(1, Math.abs(ratio - 0.68) / 0.18);
    // 列が多い格子は枠の数で稼げてしまうので、列数で割って比べる
    const v = gridValue(cells) * ratioPenalty / Math.pow(p.cols / 4, 1.15);
    if (!best || v > best.value) best = { params: Object.assign({}, p), value: v, cells };
  };
  [4, 5].forEach(cols => {
    const sBase = W * (cols === 4 ? 0.16 : 0.135);
    for (let s = sBase * 0.84; s <= sBase * 1.18; s += W * 0.01) {
      for (let px = W / cols * 0.96; px <= W / cols * 1.02; px += W * 0.01) {
        for (let off = -W * 0.02; off <= W * 0.02; off += W * 0.014) {
          const cx0 = (W - (cols - 1) * px) / 2 + off;
          for (let py = px * 0.99; py <= px * 1.52; py += W * 0.025) {
            for (let cy0 = H * 0.075; cy0 <= H * 0.235; cy0 += Math.max(6, H * 0.014)) {
              consider({ cols, s, px, cx0, py, cy0 });
            }
          }
        }
      }
    }
  });
  // 実機の標準的な配置（4列・行間隔は列間隔の約1.04〜1.12倍など）を種として細かく見る
  [4, 5].forEach(cols => {
    const px = W / cols;
    const sRatios = cols === 4 ? [0.15, 0.16, 0.17, 0.18] : [0.125, 0.135, 0.145];
    const pyRatios = cols === 4 ? [1.02, 1.06, 1.1, 1.16] : [1.35, 1.45, 1.52];
    sRatios.forEach(sr => pyRatios.forEach(pr => {
      for (let off = -4; off <= 4; off += 4) {
        for (let cy0 = H * 0.08; cy0 <= H * 0.21; cy0 += 2) {
          consider({
            cols, s: W * sr, px, py: px * pr, cy0,
            cx0: (W - (cols - 1) * px) / 2 + off,
          });
        }
      }
    }));
  });
  const refine = () => {
    if (!best) return;
    const steps = { s: W * 0.008, px: W * 0.008, off: W * 0.01, py: W * 0.02, cy0: Math.max(4, H * 0.0075) };
    for (let round = 0; round < 3; round++) {
      Object.keys(steps).forEach(k => { steps[k] /= 2.2; });
      for (let iter = 0; iter < 3; iter++) {
        Object.keys(steps).forEach(key => {
          const b = best.params;
          const base = {
            cols: b.cols, s: b.s, px: b.px, py: b.py, cy0: b.cy0,
            off: b.cx0 - (W - (b.cols - 1) * b.px) / 2,
          };
          for (let d = -3; d <= 3; d++) {
            if (!d) continue;
            const q = Object.assign({}, base);
            q[key] += d * steps[key];
            consider({
              cols: q.cols, s: q.s, px: q.px, py: q.py, cy0: q.cy0,
              cx0: (W - (q.cols - 1) * q.px) / 2 + q.off,
            });
          }
        });
      }
    }
  };
  refine();
  // 開始位置の位相をずらした候補も見る（暗いアイコンでは本物の枠の山が細く、
  // 粗い刻みで外すとラベル側の山に捕まることがある。縦と横を分けて1px刻みで見る）
  if (best) {
    const phaseScanY = () => {
      const b = best.params;
      for (let ds = -6; ds <= 6; ds += 1.5)
        for (let dpy = -6; dpy <= 6; dpy += 1.5)
          for (let dcy = -b.py / 2; dcy <= b.py / 2; dcy += 1) {
            consider({
              cols: b.cols, s: b.s + ds, px: b.px, cx0: b.cx0,
              py: b.py + dpy, cy0: b.cy0 + dcy,
            });
          }
    };
    const phaseScanX = () => {
      const b = best.params;
      for (let ds = -4.5; ds <= 4.5; ds += 1.5)
        for (let dcx = -b.px / 2; dcx <= b.px / 2; dcx += 1) {
          consider({
            cols: b.cols, s: b.s + ds, px: b.px, cx0: b.cx0 + dcx,
            py: b.py, cy0: b.cy0,
          });
        }
    };
    phaseScanY(); phaseScanX(); phaseScanY();
    // 縦横・大きさ・間隔が同時にずれている山も拾う
    {
      const b = best.params;
      for (let ds = -4.5; ds <= 4.5; ds += 4.5)
        for (let dpx = -3; dpx <= 3; dpx += 3)
          for (let dpy = -3; dpy <= 3; dpy += 3)
            for (let dcx = -6; dcx <= 6; dcx += 1.5)
              for (let dcy = -b.py / 2; dcy <= b.py / 2; dcy += 2) {
                consider({
                  cols: b.cols, s: b.s + ds, px: b.px + dpx, cx0: b.cx0 + dcx,
                  py: b.py + dpy, cy0: b.cy0 + dcy,
                });
              }
    }
    refine();
  }
  return best;
}

function detectIcons(imageData) {
  const origW = imageData.width, origH = imageData.height;
  const img = downsampleImageData(imageData, 360);
  const E = buildEdgeIntegral(img);
  const aspect = origH / origW;
  const best = searchGrid(E);
  if (!best) return { ok: false, reason: 'grid', boxes: [], width: origW, height: origH };
  const p = best.params;
  let cells = best.cells.slice();

  // ドック（下部の列）を別に探す
  let dockBest = null;
  for (let cy = E.h * 0.855; cy <= E.h * 0.97; cy += 2) {
    const strongRow = cells.filter(c => Math.abs((c.y + c.s / 2) - cy) < p.s * 0.9);
    if (strongRow.length && strongRow.reduce((a, c) => a + c.score, 0) / strongRow.length >= 0.45) continue;
    const dockCells = [];
    for (let c = 0; c < p.cols; c++) {
      const cx = p.cx0 + c * p.px;
      const x = cx - p.s / 2, y = cy - p.s / 2;
      dockCells.push({ x, y, s: p.s, score: cellScore(E, x, y, p.s, true), dock: true });
    }
    const v = gridValue(dockCells);
    const avg = dockCells.reduce((a, c) => a + c.score, 0) / dockCells.length;
    const metric = v + avg * 0.5;
    if (!dockBest || metric > dockBest.metric) dockBest = { value: v, metric, cells: dockCells };
  }
  // ドック背景の上下の縁が見つかれば、その中心をドックの列とする
  // （暗いドックではアイコン自体の縁が弱くても背景の帯は見つけやすい）
  {
    let bgBest = null;
    for (let top = E.h * 0.84; top <= E.h * 0.94; top += 1) {
      const topEdge = rectMean(E, E.w * 0.08, top - 1, E.w * 0.92, top + 1);
      if (topEdge < 12) continue;
      for (let bottom = top + E.h * 0.055; bottom <= Math.min(E.h * 0.995, top + E.h * 0.14); bottom += 1) {
        const bottomEdge = rectMean(E, E.w * 0.08, bottom - 1, E.w * 0.92, bottom + 1);
        if (bottomEdge < 10) continue;
        const metric = Math.min(topEdge, bottomEdge) - Math.abs((bottom - top) / E.h - 0.1) * 60;
        if (!bgBest || metric > bgBest.metric) bgBest = { top, bottom, metric };
      }
    }
    if (bgBest) {
      const cy = (bgBest.top + bgBest.bottom) / 2;
      const lastMainCy = Math.max.apply(null, cells.map(c => c.y + c.s / 2));
      if (cy > lastMainCy + p.py * 0.5) {
        const dockCells = [];
        for (let c = 0; c < p.cols; c++) {
          const cx = p.cx0 + c * p.px;
          const x = cx - p.s / 2, y = cy - p.s / 2;
          dockCells.push({ x, y, s: p.s, score: Math.max(0.3, cellScore(E, x, y, p.s, true)), dock: true });
        }
        dockBest = { value: 1, metric: 999, cells: dockCells };
      }
    }
  }
  if (dockBest) {
    const dockScores = dockBest.cells.map(c => c.score);
    const dockAvg = dockScores.reduce((a, b) => a + b, 0) / dockScores.length;
    const dockMin = Math.min.apply(null, dockScores);
    const dockOk = dockBest.value > 0.12 || (dockAvg >= 0.17 && dockMin >= 0.12);
    if (dockOk) {
      const dockCy = dockBest.cells[0].y + dockBest.cells[0].s / 2;
      const overlap = cells.filter(c => Math.abs((c.y + c.s / 2) - dockCy) < p.s * 0.9);
      const overlapAvg = overlap.length ? overlap.reduce((a, c) => a + c.score, 0) / overlap.length : 0;
      if (!overlap.length || dockAvg > overlapAvg + 0.03) {
        cells = cells.filter(c => overlap.indexOf(c) < 0).concat(dockBest.cells);
      }
    }
  }

  cells = cells.slice().sort((a, b) => b.score - a.score).filter((cell, i, arr) =>
    arr.slice(0, i).every(kept => {
      const dist = Math.hypot(
        (cell.x + cell.s / 2) - (kept.x + kept.s / 2),
        (cell.y + cell.s / 2) - (kept.y + kept.s / 2));
      return dist >= Math.max(cell.s, kept.s) * 0.78;
    }));

  // 枠ごとに数pxだけ位置・大きさを寄せて、切り抜きを正確にする
  cells.forEach(cell => {
    if (cell.score < 0.3) return;
    let bx = cell.x, by = cell.y, bs = cell.s;
    let bObj = cell.score * 0.6 + borderScoreOf(E, cell.x, cell.y, cell.s, cell.dock) * 0.4;
    for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) for (let ds = -3; ds <= 6; ds += 1.5) {
      const nx = cell.x + dx - ds / 2, ny = cell.y + dy - ds / 2, ns = cell.s + ds;
      const obj = cellScore(E, nx, ny, ns, cell.dock) * 0.6 + borderScoreOf(E, nx, ny, ns, cell.dock) * 0.4 - Math.abs(ds) * 0.01 - (Math.abs(dx) + Math.abs(dy)) * 0.004;
      if (obj > bObj) { bObj = obj; bx = nx; by = ny; bs = ns; }
    }
    cell.x = bx; cell.y = by; cell.s = bs;
    cell.score = cellScore(E, bx, by, bs, cell.dock);
  });

  const scale = origW / img.width;
  const boxes = cells
    .filter(c => c.score >= 0.3 || (c.dock && c.score >= 0.14))
    .sort((a, b) => (Math.round(a.y / (a.s * 0.7)) - Math.round(b.y / (b.s * 0.7))) || (a.x - b.x))
    .map(c => ({
      x: c.x * scale, y: c.y * scale, s: c.s * scale,
      score: c.score, dock: c.dock,
      included: c.score >= 0.42 && !(c.s > p.s * 1.14 && c.score < 0.65),
    }));
  const rowGroups = [];
  boxes.slice().sort((a, b) => (a.y + a.s / 2) - (b.y + b.s / 2)).forEach(b => {
    const cy = b.y + b.s / 2;
    let group = rowGroups.find(g => g.dock === !!b.dock && Math.abs(g.cy - cy) < b.s * 0.45);
    if (!group) { group = { dock: !!b.dock, cy, boxes: [] }; rowGroups.push(group); }
    group.boxes.push(b);
  });
  rowGroups.forEach(group => {
    const groupBoxes = group.boxes;
    if (groupBoxes.length < 3) return;
    const avg = groupBoxes.reduce((a, b) => a + b.score, 0) / groupBoxes.length;
    const min = Math.min.apply(null, groupBoxes.map(b => b.score));
    const includedCount = groupBoxes.filter(b => b.included).length;
    if (group.dock) {
      if (avg >= 0.17 && min >= 0.12) groupBoxes.forEach(b => { if (b.score >= 0.15) b.included = true; });
    } else if (includedCount >= Math.ceil(groupBoxes.length / 2)) {
      groupBoxes.forEach(b => { if (b.score >= 0.34) b.included = true; });
    }
  });
  const included = boxes.filter(b => b.included);
  const meanScore = included.length ? included.reduce((a, b) => a + b.score, 0) / included.length : 0;
  let ok = true, reason = null;
  if (aspect < 1.32) { ok = false; reason = 'aspect'; }
  else if (included.length < 2) { ok = false; reason = 'few'; }
  else if (meanScore < 0.48 && included.length < 6) { ok = false; reason = 'weak'; }
  return {
    ok, reason, boxes, width: origW, height: origH,
    count: included.length, meanScore,
    grid: { cols: p.cols, iconSize: p.s * scale, px: p.px * scale, cx0: p.cx0 * scale, py: p.py * scale, cy0: p.cy0 * scale },
  };
}

/* 付けた名前の照合。指紋が完全一致しなくても、通知バッジ程度の違いなら同じアイコンとみなす */
function signatureDistance(a, b) {
  const pa = String(a).split(';'), pb = String(b).split(';');
  if (pa.length !== pb.length) return Infinity;
  let sum = 0, n = 0;
  for (let i = 0; i < pa.length; i++) {
    const ca = pa[i].split(','), cb = pb[i].split(',');
    for (let k = 0; k < 3; k++) { sum += Math.abs(Number(ca[k]) - Number(cb[k])); n++; }
  }
  return n ? sum / n : Infinity;
}
function findCustomName(names, signature) {
  if (!names || !signature) return null;
  if (names[signature]) return names[signature];
  let best = null, bestDist = 0.28;
  Object.keys(names).forEach(sig => {
    const dist = signatureDistance(sig, signature);
    if (dist < bestDist) { bestDist = dist; best = names[sig]; }
  });
  return best;
}
/* 優勝履歴は1日1件。本物のスクショの記録をサンプルで上書きしない */
function mergeHistoryEntry(entries, entry) {
  const list = (entries || []).filter(e => e && e.date);
  const existing = list.find(e => e.date === entry.date);
  if (existing && !existing.demo && entry.demo) return list;
  const next = list.filter(e => e.date !== entry.date);
  next.push(entry);
  next.sort((a, b) => (a.date < b.date ? 1 : -1));
  return next.slice(0, 60);
}

/* 跳ね回る物理バトルの物理ステップ。勝敗は対戦エンジンが決め、こちらは見た目だけ */
function physicsStep(bodies, W, H, dt) {
  const floor = H - 26, gravity = 980;
  bodies.forEach(b => {
    b.vy += gravity * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.86; b.squash = 1; }
    if (b.x > W - b.r) { b.x = W - b.r; b.vx = -Math.abs(b.vx) * 0.86; b.squash = 1; }
    if (b.y < b.r) { b.y = b.r; b.vy = Math.abs(b.vy) * 0.8; }
    if (!b.dead && b.y > floor - b.r) {
      b.y = floor - b.r;
      if (Math.abs(b.vy) > 130) b.squash = 1;
      b.vy = -Math.abs(b.vy) * 0.78;
      if (Math.abs(b.vy) < 95) b.vy = -95 - Math.abs(b.vx) * 0.12; // 止まらず跳ね続ける
      b.vx *= 0.985;
    }
    if (Math.abs(b.vx) < 55 && !b.dead) b.vx += (b.homeSide === 0 ? 1 : -1) * 160 * dt;
    b.angle += b.vx * dt * 0.0016 + (b.dead ? 5.2 * dt : 0);
    b.angle = clamp(b.angle, -0.42, 0.42) * (b.dead ? 1 : 0.995);
    if (b.dead) b.angle += 4.5 * dt;
    b.squash = Math.max(0, (b.squash || 0) - dt * 5);
  });
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
    const a = bodies[i], b = bodies[j];
    if (a.dead || b.dead) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    const dist = Math.hypot(dx, dy), min = a.r + b.r;
    if (dist > 0 && dist < min) {
      const nx = dx / dist, ny = dy / dist, overlap = (min - dist) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const vn = rvx * nx + rvy * ny;
      if (vn < 0) {
        const impulse = -vn * 0.92;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
        a.squash = 1; b.squash = 1;
      }
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    clamp, hashString, rngFromSeed, todayString, analyzeIconPixels,
    signatureFromPixels, elementFromFeatures, statsFromFeatures, makeFighter,
    MatchEngine, simulateMatch, buildBracket, roundName, detectIcons, luckElement,
    downsampleImageData, ELEMENTS, signatureDistance, findCustomName, mergeHistoryEntry, physicsStep, _buildEdgeIntegral: buildEdgeIntegral, _cellScore: cellScore, _borderScoreOf: borderScoreOf, _rectMean: rectMean, _searchGrid: searchGrid,
  };
}

/* ---------- ここから画面（ブラウザだけ） ---------- */
if (typeof document !== 'undefined') {
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const dateStr = todayString();
  const state = {
    source: null, sourceW: 0, sourceH: 0, boxes: [], addMode: false,
    speed: 1, paused: false, skipMatch: false, skipAll: false,
    runId: 0, soundOn: false, audio: null, champion: null, wins: {}, predictId: null, roundFactor: 1, isDemo: false,
  };

  const d = new Date();
  $('dateBadge').textContent = '📅 ' + d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() +
    '日のステータス（同じ日は同じ・翌日は変わるよ）／今日のラッキーは' +
    ELEMENTS[luckElement(dateStr)].label + '✨';

  function loadJson(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || 'null');
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function saveJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }

  function cropDataUrl(box, padRatio, outSize) {
    const pad = box.s * padRatio;
    const c = document.createElement('canvas');
    c.width = c.height = outSize;
    const ctx = c.getContext('2d');
    ctx.drawImage(state.source,
      box.x - pad, box.y - pad, box.s + pad * 2, box.s + pad * 2,
      0, 0, outSize, outSize);
    return c;
  }
  function buildFighter(box) {
    const exact = cropDataUrl(box, 0, 160);
    const data = exact.getContext('2d').getImageData(0, 0, 160, 160).data;
    const features = analyzeIconPixels(data, 160, 160);
    const signature = signatureFromPixels(data, 160, 160);
    const customName = findCustomName(loadJson('iconBattleNames', {}), signature);
    const fighter = makeFighter({ no: box.no, features, signature, name: customName || undefined }, dateStr);
    fighter.customName = customName || null;
    fighter.defaultName = 'No.' + box.no + ' ' + ELEMENTS[fighter.element].colorName + 'アイコン';
    fighter.img = cropDataUrl(box, 0.045, 240).toDataURL('image/png');
    fighter.id = 'f' + box.no + '-' + hashString(signature).toString(36);
    return fighter;
  }
  function rebuildFighters() {
    state.boxes.sort((a, b) =>
      (Math.round(a.y / (a.s * 0.7)) - Math.round(b.y / (b.s * 0.7))) || (a.x - b.x));
    state.boxes.forEach((box, i) => { box.no = i + 1; box.fighter = buildFighter(box); });
  }

  function showUploadError(html) {
    $('uploadMsg').innerHTML = '<div class="alert error">' + html + '</div>';
  }

  function processSource(source, w, h, isDemo) {
    state.runId++;
    state.isDemo = !!isDemo;
    state.source = source; state.sourceW = w; state.sourceH = h;
    $('uploadMsg').innerHTML = '<div class="alert ok">アイコンを探してるよ…（画像はこの端末の中だけで解析してるよ）</div>';
    $('confirmCard').classList.add('hidden');
    $('battleCard').classList.add('hidden');
    $('champCard').classList.add('hidden');
    setTimeout(() => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(source, 0, 0);
      let imgData;
      try { imgData = ctx.getImageData(0, 0, w, h); }
      catch (e) {
        showUploadError('この画像は読み取れなかったよ。別のスクショを選んでね。');
        return;
      }
      const res = detectIcons(imgData);
      state.boxes = res.boxes.map(b => Object.assign({}, b));
      if (!res.ok && state.boxes.filter(b => b.included).length < 2) {
        const why = res.reason === 'aspect'
          ? '縦長のスマホ画面のスクショじゃないみたい。'
          : 'アイコンがうまく見つからなかったよ。';
        showUploadError('<b>認識できなかったので、画像を選び直してね。</b><br>' + why +
          '<br>ホーム画面をそのまま切り取らずに撮ったスクショだと見つけやすいよ。' +
          'ウィジェットや写真の壁紙が多い画面は苦手なことがあるよ。');
        $('uploadCard').scrollIntoView({ behavior: 'smooth' });
        return;
      }
      $('uploadMsg').innerHTML = '';
      rebuildFighters();
      renderConfirm(res, isDemo);
    }, 60);
  }

  function renderConfirm(res, isDemo) {
    const included = state.boxes.filter(b => b.included);
    $('confirmText').innerHTML =
      (isDemo ? 'サンプルのホーム画面だよ。' : '') +
      '<b>' + included.length + '個</b>のアイコンを見つけたよ。' +
      '色から決めた今日のステータスが下に出てるよ。違うものが混ざってたら枠をタップして外してね。';
    $('confirmMsg').innerHTML = (!res.ok)
      ? '<div class="alert warn">見つけ方が少し不安な画面だよ。枠が合ってるか確認して、' +
        '合ってなければ「別の画像を選ぶ」で選び直してね。枠の追加・除外でも直せるよ。</div>'
      : '';
    // プレビュー（縮小版）
    const pw = Math.min(720, state.sourceW);
    const pc = document.createElement('canvas');
    pc.width = pw; pc.height = Math.round(state.sourceH * pw / state.sourceW);
    pc.getContext('2d').drawImage(state.source, 0, 0, pc.width, pc.height);
    $('previewImg').src = pc.toDataURL('image/jpeg', 0.88);
    renderBoxes();
    renderRoster();
    $('confirmCard').classList.remove('hidden');
    $('confirmCard').scrollIntoView({ behavior: 'smooth' });
  }

  function renderBoxes() {
    const layer = $('boxLayer');
    layer.innerHTML = '';
    state.boxes.forEach(box => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'box' + (box.included ? '' : ' off') + (box.included && box.score < 0.56 ? ' low' : '');
      el.style.left = (box.x / state.sourceW * 100) + '%';
      el.style.top = (box.y / state.sourceH * 100) + '%';
      el.style.width = (box.s / state.sourceW * 100) + '%';
      el.style.height = (box.s / state.sourceH * 100) + '%';
      el.innerHTML = '<span class="num">' + box.no + '</span>';
      el.setAttribute('aria-label', box.fighter.name + (box.included ? 'を除外' : 'を参加させる'));
      el.addEventListener('click', ev => {
        ev.stopPropagation();
        box.included = !box.included;
        renderBoxes(); renderRoster();
      });
      layer.appendChild(el);
    });
    const n = state.boxes.filter(b => b.included).length;
    $('startBtn').disabled = n < 2;
    $('startBtn').textContent = n < 2 ? '2個以上選んでね' : n + '個でトーナメント開始';
  }

  function statLines(f) {
    const line = (label, val, max, cls) =>
      '<div class="statline"><span>' + label + '</span><span class="bar ' + cls + '"><i style="width:' +
      clamp(val / max * 100, 3, 100) + '%"></i></span><span>' + val + '</span></div>';
    return line('HP', f.hp, 170, '') + line('攻撃', f.atk, 30, 'atk') + line('防御', f.def, 15, 'def');
  }
  function reasonText(f) {
    const feat = f.features || {};
    const sat = feat.sat > 0.55 ? '鮮やか' : feat.sat > 0.28 ? 'ほどよい色' : '落ち着いた色';
    const val = feat.val > 0.72 ? '明るめ' : feat.val < 0.34 ? '暗め' : '中くらいの明るさ';
    const dom = Math.round((feat.dominantRatio || 0) * 100);
    return '色の判定：' + ELEMENTS[f.element].colorName.replace(/の$/, '') + '系' + dom + '%・' + sat + '・' + val;
  }
  function renderPredictOptions() {
    const sel = $('predictSelect');
    const included = state.boxes.filter(b => b.included).map(b => b.fighter);
    const prev = state.predictId;
    sel.innerHTML = '<option value="">予想しない</option>' + included.map(f =>
      '<option value="' + f.id + '">' + esc(f.name) + '（総合力' + f.power + '）</option>').join('');
    if (prev && included.some(f => f.id === prev)) sel.value = prev;
    else { sel.value = ''; state.predictId = null; }
  }
  function renderRoster() {
    const roster = $('roster');
    roster.innerHTML = '';
    state.boxes.forEach(box => {
      const f = box.fighter;
      const el = document.createElement('div');
      el.className = 'fightercard' + (box.included ? '' : ' off');
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', f.name + (box.included ? 'を除外' : 'を参加させる'));
      el.innerHTML =
        '<div class="top"><img class="icon" src="' + f.img + '" alt="">' +
        '<div><div class="name">' + esc(f.name) + '</div>' +
        '<div class="type">No.' + f.no + '・' + esc(f.typeLabel) + (box.dock ? '・ドック' : '') + '</div></div></div>' +
        statLines(f) +
        '<div class="skill">技：<b>' + esc(f.skill.name) + '</b><br>' + esc(f.skill.desc) + '</div>' +
        '<div class="muted" style="font-size:11.5px;margin-top:7px">' + esc(reasonText(f)) + '</div>' +
        '<div class="power">総合力 ' + f.power + (f.lucky ? ' ✨ラッキー' : '') + (box.included ? '' : '（除外中）') + '</div>' +
        '<button class="btn small renamebtn" type="button">✏️ ' + (f.customName ? '名前を変える' : '名前を付ける') + '</button>';
      el.addEventListener('click', () => {
        box.included = !box.included;
        renderBoxes(); renderRoster();
      });
      el.querySelector('.renamebtn').addEventListener('click', ev => {
        ev.stopPropagation();
        const input = prompt('このアイコンの名前は？（例：カレンダー、Chrome）\n空っぽにすると名前を消すよ。次に同じアイコンが出たら自動で付くよ。', f.customName || '');
        if (input === null) return;
        const name = input.trim().slice(0, 24);
        const names = loadJson('iconBattleNames', {});
        if (name) names[f.signature] = name; else delete names[f.signature];
        saveJson('iconBattleNames', names);
        f.customName = name || null;
        f.name = name || f.defaultName;
        renderBoxes(); renderRoster();
      });
      roster.appendChild(el);
    });
    renderPredictOptions();
  }

  /* --- 画像の受け取り --- */
  function loadFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      showUploadError('画像ファイルじゃないみたい。ホーム画面のスクショを選んでね。');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { processSource(img, img.naturalWidth, img.naturalHeight, false); };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showUploadError('この画像は開けなかったよ。別のスクショを選んでね。（HEIC形式は開けないことがあるよ）');
    };
    img.src = url;
  }
  $('pickBtn').addEventListener('click', () => $('fileInput').click());
  $('reselectBtn').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', e => { loadFile(e.target.files[0]); e.target.value = ''; });
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', e => loadFile(e.dataTransfer.files && e.dataTransfer.files[0]));
  document.addEventListener('paste', e => {
    const item = Array.from(e.clipboardData ? e.clipboardData.items : []).find(i => /^image\//.test(i.type));
    if (item) loadFile(item.getAsFile());
  });

  $('addModeBtn').addEventListener('click', () => {
    state.addMode = !state.addMode;
    $('addModeBtn').classList.toggle('on', state.addMode);
    $('addModeBtn').textContent = state.addMode ? '追加モード中（画面をタップ）' : '枠を追加する';
  });
  $('previewWrap').addEventListener('click', e => {
    if (!state.addMode) return;
    const rect = $('previewWrap').getBoundingClientRect();
    const cx = (e.clientX - rect.left) / rect.width * state.sourceW;
    const cy = (e.clientY - rect.top) / rect.height * state.sourceH;
    const sizes = state.boxes.map(b => b.s).sort((a, b) => a - b);
    const s = sizes.length ? sizes[Math.floor(sizes.length / 2)] : state.sourceW * 0.16;
    if (state.boxes.some(b => Math.hypot(b.x + b.s / 2 - cx, b.y + b.s / 2 - cy) < s * 0.6)) return;
    state.boxes.push({
      x: clamp(cx - s / 2, 0, state.sourceW - s), y: clamp(cy - s / 2, 0, state.sourceH - s),
      s, score: 1, dock: false, included: true,
    });
    rebuildFighters(); renderBoxes(); renderRoster();
  });

  /* --- サンプル生成 --- */
  function makeDemoCanvas() {
    const W = 1125, H = 2436;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d');
    const grad = x.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#1b2456'); grad.addColorStop(1, '#4a1e63');
    x.fillStyle = grad; x.fillRect(0, 0, W, H);
    const bubbleRng = rngFromSeed('demo-wallpaper');
    for (let i = 0; i < 40; i++) {
      x.fillStyle = 'rgba(140,180,255,0.07)';
      x.beginPath();
      x.arc(bubbleRng() * W, bubbleRng() * H, 40 + bubbleRng() * 160, 0, 7);
      x.fill();
    }
    x.fillStyle = '#fff'; x.font = 'bold 46px sans-serif';
    x.fillText('9:41', 70, 100);
    const apps = [
      ['#2ecc71', '💬', 'トーク'], ['#3498db', '🌐', 'ブラウザ'], ['#e74c3c', '▶️', '動画'], ['#f1c40f', '📝', 'メモ'],
      ['#9b59b6', '🎵', '音楽'], ['#1abc9c', '🗺️', '地図'], ['#e67e22', '🛒', '買い物'], ['#34495e', '⚙️', '設定'],
      ['#ffffff', '📷', '写真'], ['#16161e', '🎮', 'ゲーム'], ['#ff69b4', '🌸', '花'], ['#00bfff', '☁️', '天気'],
      ['#7cfc00', '🏃', '運動'], ['#ffd700', '⭐', 'お気に入り'], ['#8a2be2', '🔮', '占い'], ['#ff4500', '🔥', '炎'],
      ['#008080', '📚', '本'], ['#dc143c', '❤️', '健康'], ['#4169e1', '✈️', '旅行'], ['#228b22', '🌿', '自然'],
      ['#ff8c00', '🍊', 'みかん'], ['#4b0082', '🌙', '睡眠'], ['#00ced1', '💧', '水'], ['#c71585', '🎀', 'リボン'],
    ];
    const s = 180, px = 281, py = 302, x0 = 146, y0 = 352;
    const rr = (a, b, w, h, r) => {
      x.beginPath();
      x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r);
      x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath();
    };
    apps.forEach((app, i) => {
      const cx = x0 + (i % 4) * px, cy = y0 + Math.floor(i / 4) * py;
      x.fillStyle = app[0]; rr(cx - s / 2, cy - s / 2, s, s, 44); x.fill();
      x.font = '92px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(app[1], cx, cy + 6);
      x.fillStyle = '#fff'; x.font = '34px sans-serif';
      x.fillText(app[2], cx, cy + s / 2 + 34);
      if (i === 0 || i === 9) {
        x.fillStyle = '#ff2837'; x.beginPath();
        x.arc(cx + s / 2 - 8, cy - s / 2 + 8, 30, 0, 7); x.fill();
        x.fillStyle = '#fff'; x.font = 'bold 36px sans-serif';
        x.fillText('3', cx + s / 2 - 8, cy - s / 2 + 10);
      }
    });
    x.fillStyle = 'rgba(255,255,255,0.22)'; rr(26, 2096, W - 52, 284, 64); x.fill();
    [['#2ecc71', '📞'], ['#3498db', '✉️'], ['#e74c3c', '🧭'], ['#f39c12', '⏰']].forEach((app, i) => {
      const cx = x0 + i * px, cy = 2238;
      x.fillStyle = app[0]; rr(cx - s / 2, cy - s / 2, s, s, 44); x.fill();
      x.font = '92px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(app[1], cx, cy + 6);
    });
    return c;
  }
  $('demoBtn').addEventListener('click', () => {
    const c = makeDemoCanvas();
    processSource(c, c.width, c.height, true);
  });

  /* --- 音 --- */
  function beep(freq, dur, type) {
    if (!state.soundOn || !state.audio) return;
    const t = state.audio.currentTime;
    const o = state.audio.createOscillator(), g = state.audio.createGain();
    o.type = type || 'square'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(state.audio.destination);
    o.start(t); o.stop(t + dur);
  }
  $('soundBtn').addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    if (state.soundOn && !state.audio) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) state.audio = new AC();
    }
    if (state.audio && state.audio.state === 'suspended') state.audio.resume();
    $('soundBtn').textContent = state.soundOn ? '音 オン' : '音 オフ';
    $('soundBtn').classList.toggle('on', state.soundOn);
    beep(880, 0.12, 'sine');
  });

  /* --- トーナメント再生 --- */
  function sideHtml(f, side) {
    return '<div class="name"><img class="miniicon" src="' + f.img + '" alt="">' + esc(f.name) + '</div>' +
      '<div class="type">' + esc(f.typeLabel) + '・総合力' + f.power + '</div>' +
      '<div class="hpwrap"><div class="hpbar" id="hpbar-' + side + '"><i style="width:100%"></i></div>' +
      '<div class="hptext"><span>HP</span><span id="hptext-' + side + '">' + f.maxHp + ' / ' + f.maxHp + '</span></div>' +
      '<div class="gaugebar"><i id="gauge-' + side + '" style="width:20%"></i></div>' +
      '<div class="hptext"><span>技ゲージ</span><span>攻' + f.atk + ' 防' + f.def + '</span></div></div>';
  }
  function updateSide(side, snap) {
    const bar = $('hpbar-' + side);
    if (!bar) return;
    const ratio = snap.hp / snap.maxHp;
    bar.querySelector('i').style.width = clamp(ratio * 100, 0, 100) + '%';
    bar.classList.toggle('low', ratio < 0.32);
    $('hptext-' + side).textContent = snap.hp + ' / ' + snap.maxHp +
      (snap.shield > 0 ? '（バリア' + snap.shield + '）' : '');
    $('gauge-' + side).style.width = snap.gauge + '%';
  }
  function addLog(html) {
    const log = $('log');
    const div = document.createElement('div');
    div.innerHTML = html;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }
  function eventLog(ev, a, b) {
    const atk = ev.actor === 0 ? a : b, def = ev.actor === 0 ? b : a;
    let s = '';
    if (ev.dotDamage) s += '<b>' + esc(atk.name) + '</b>は' + ev.notes.filter(n => n === 'やけど' || n === '毒').join('・') +
      'で' + ev.dotDamage + 'ダメージ。';
    if (ev.type === 'miss') return s + '<b>' + esc(atk.name) + '</b>は魅了されて動けない！';
    if (ev.type === 'dodge') return s + '<b>' + esc(def.name) + '</b>は攻撃をかわした！';
    if (ev.type === 'skill') s += '✨<b>' + esc(atk.name) + '</b>の技「<b>' + esc(ev.skillName) + '</b>」！';
    else s += '<b>' + esc(atk.name) + '</b>の攻撃！';
    if (ev.crit) s += '会心の一撃！';
    s += '<b>' + esc(def.name) + '</b>に' + ev.damage + 'ダメージ。';
    const extra = ev.notes.filter(n => n !== 'やけど' && n !== '毒');
    if (extra.length) s += '（' + extra.join('・') + '）';
    if (ev.heal) s += 'HPが' + ev.heal + '回復。';
    if (ev.shieldGain) s += 'バリア' + ev.shieldGain + 'を張った。';
    return s;
  }

  async function waitWhilePaused(runId) {
    while (state.paused && runId === state.runId && !state.skipAll && !state.skipMatch) await sleep(120);
  }

  const ELEMENT_COLORS = {
    fire: '#ff6b35', gold: '#ffd166', thunder: '#ffe93d', nature: '#69f0ae',
    water: '#4db2ff', ice: '#a5f3fc', violet: '#c39bff', sakura: '#ff9ecb',
    light: '#fff3b0', dark: '#8b7bb8', iron: '#c0c8d8', rainbow: '#ff8fab',
  };
  function createPhysicsArena(a, b, seedStr) {
    const canvas = $('physicsCanvas');
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height, floor = H - 26;
    const rng = rngFromSeed(seedStr + '|physics');
    const bodies = [a, b].map((f, i) => {
      const img = new Image();
      img.src = f.img;
      return {
        f, img, homeSide: i, r: 60,
        x: i === 0 ? 150 : W - 150, y: 92 + rng() * 50,
        vx: (i === 0 ? 1 : -1) * (190 + rng() * 90), vy: -60 - rng() * 80,
        angle: 0, squash: 0, dead: false, flash: 0,
      };
    });
    const particles = [], floaters = [];
    let raf = 0, last = performance.now(), running = true, shake = 0, winnerIdx = -1;
    const dots = Array.from({ length: 46 }, () => [rng() * W, rng() * (H - 90), 1.5 + rng() * 3]);

    function burst(x, y, color, count, power) {
      for (let i = 0; i < count; i++) {
        const ang = rng() * Math.PI * 2, sp = (0.35 + rng()) * (power || 260);
        particles.push({
          x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 130,
          life: 0.55 + rng() * 0.45, maxLife: 1, color, size: 3 + rng() * 6,
        });
      }
    }
    function floater(body, text, color, size) {
      floaters.push({ x: body.x, y: body.y - body.r - 18, text, color: color || '#fff', size: size || 40, life: 1 });
    }
    function roundRectPath(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
    function drawBody(body) {
      const s = body.r * 2;
      ctx.save();
      ctx.translate(body.x, body.y);
      // 影
      ctx.save();
      ctx.translate(0, floor - body.y);
      const sh = clamp(1 - (floor - body.y) / 420, 0.18, 0.75);
      ctx.fillStyle = 'rgba(0,0,0,' + (0.34 * sh) + ')';
      ctx.beginPath(); ctx.ellipse(0, 8, body.r * 0.82 * sh + 14, 11, 0, 0, 7); ctx.fill();
      ctx.restore();
      ctx.rotate(body.angle);
      const sq = body.squash || 0;
      ctx.scale(1 + sq * 0.13, 1 - sq * 0.13);
      if (body.dead) ctx.globalAlpha = clamp(1.35 - (body.y - floor) / 260, 0, 1);
      roundRectPath(-body.r, -body.r, s, s, 30);
      ctx.save(); ctx.clip();
      if (body.img.complete && body.img.naturalWidth) ctx.drawImage(body.img, -body.r, -body.r, s, s);
      else {
        const avg = body.f.features && body.f.features.avg ? body.f.features.avg : [90, 100, 160];
        ctx.fillStyle = 'rgb(' + avg.join(',') + ')'; ctx.fillRect(-body.r, -body.r, s, s);
      }
      if (body.flash > 0) {
        ctx.fillStyle = 'rgba(255,255,255,' + (body.flash * 0.65) + ')';
        ctx.fillRect(-body.r, -body.r, s, s);
      }
      ctx.restore();
      ctx.strokeStyle = ELEMENT_COLORS[body.f.element] || '#fff';
      ctx.lineWidth = 4;
      roundRectPath(-body.r, -body.r, s, s, 30); ctx.stroke();
      ctx.restore();
      // 名前
      const label = body.f.name.length > 14 ? body.f.name.slice(0, 14) + '…' : body.f.name;
      ctx.font = '800 21px sans-serif';
      const tw = ctx.measureText(label).width + 24;
      const lx = clamp(body.x - tw / 2, 6, W - tw - 6);
      const ly = clamp(body.y + body.r + 10, 8, H - 38);
      ctx.fillStyle = 'rgba(8,10,28,0.72)';
      roundRectPath(lx, ly, tw, 31, 16); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + tw / 2, ly + 17);
    }
    function draw() {
      ctx.save();
      if (shake > 0) ctx.translate((rng() - 0.5) * shake, (rng() - 0.5) * shake);
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#232a5e'); grad.addColorStop(0.72, '#171b3d'); grad.addColorStop(1, '#10142b');
      ctx.fillStyle = grad; ctx.fillRect(-20, -20, W + 40, H + 40);
      ctx.fillStyle = 'rgba(170,200,255,0.35)';
      dots.forEach(d => { ctx.beginPath(); ctx.arc(d[0], d[1], d[2], 0, 7); ctx.fill(); });
      ctx.fillStyle = 'rgba(255,209,102,0.16)';
      ctx.fillRect(0, floor, W, H - floor);
      ctx.fillStyle = '#ffd166'; ctx.fillRect(0, floor, W, 4);
      ctx.font = '1000 italic 44px sans-serif'; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,209,102,0.2)';
      ctx.fillText('VS', W / 2, 62);
      bodies.forEach(drawBody);
      particles.forEach(pt => {
        ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
        ctx.fillStyle = pt.color;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size, 0, 7); ctx.fill();
      });
      ctx.globalAlpha = 1;
      floaters.forEach(fl => {
        ctx.globalAlpha = clamp(fl.life, 0, 1);
        ctx.font = '1000 ' + fl.size + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(20,8,20,0.75)';
        ctx.strokeText(fl.text, fl.x, fl.y);
        ctx.fillStyle = fl.color;
        ctx.fillText(fl.text, fl.x, fl.y);
      });
      ctx.globalAlpha = 1;
      ctx.restore();
    }
    function frame(now) {
      if (!running) return;
      const rawDt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!state.paused) {
        let simDt = rawDt * state.speed * state.roundFactor;
        const steps = Math.min(14, Math.max(1, Math.ceil(simDt / (1 / 60))));
        const dt = simDt / steps;
        for (let i = 0; i < steps; i++) {
          if (winnerIdx >= 0) {
            const w = bodies[winnerIdx];
            if (!w.dead && w.y >= floor - w.r - 2 && w.vy > -160) w.vy = -560;
          }
          physicsStep(bodies, W, H, dt);
        }
        bodies.forEach(body => { body.flash = Math.max(0, body.flash - rawDt * 4.5); });
        for (let i = particles.length - 1; i >= 0; i--) {
          const pt = particles[i];
          pt.life -= rawDt * state.speed;
          pt.vy += 620 * rawDt; pt.x += pt.vx * rawDt; pt.y += pt.vy * rawDt;
          if (pt.life <= 0) particles.splice(i, 1);
        }
        for (let i = floaters.length - 1; i >= 0; i--) {
          const fl = floaters[i];
          fl.life -= rawDt * 1.15; fl.y -= 62 * rawDt;
          if (fl.life <= 0) floaters.splice(i, 1);
        }
        shake = Math.max(0, shake - rawDt * 34);
      }
      draw();
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);

    return {
      bodies,
      launch(ev) {
        const atk = bodies[ev.actor], def = bodies[ev.defender];
        const dir = def.x >= atk.x ? 1 : -1;
        const power = ev.type === 'skill' ? 640 : 500;
        atk.vx = dir * power;
        atk.vy = Math.min(atk.vy, ev.type === 'skill' ? -430 : -330);
        atk.squash = 0.6;
        if (ev.type === 'skill') burst(atk.x, atk.y, ELEMENT_COLORS[atk.f.element], 22, 240);
      },
      distance() {
        return Math.hypot(bodies[1].x - bodies[0].x, bodies[1].y - bodies[0].y);
      },
      impact(ev) {
        const atk = bodies[ev.actor], def = bodies[ev.defender];
        const dir = def.x >= atk.x ? 1 : -1;
        def.flash = 1; def.squash = 1;
        def.vx = dir * (ev.type === 'skill' ? 560 : 400);
        def.vy = ev.type === 'skill' ? -520 : -390;
        atk.vx = -dir * 190;
        burst(def.x, def.y, ELEMENT_COLORS[atk.f.element], ev.type === 'skill' ? 42 : 20,
          ev.type === 'skill' ? 390 : 270);
        floater(def, '-' + ev.damage + (ev.crit ? ' 会心!' : ''), ev.crit ? '#ffd166' : '#ffffff',
          ev.crit || ev.type === 'skill' ? 48 : 40);
        if (ev.type === 'skill' || ev.crit) shake = 15;
      },
      dodge(ev) {
        const def = bodies[ev.defender];
        def.vx = (def.x < W / 2 ? -1 : 1) * 470;
        def.vy = -560;
        floater(def, 'かわした!', '#6ee7ff', 34);
      },
      miss(ev) {
        const atk = bodies[ev.actor];
        atk.vx *= 0.25; atk.squash = 1;
        floater(atk, '動けない…', '#c39bff', 32);
      },
      heal(ev) {
        const atk = bodies[ev.actor];
        burst(atk.x, atk.y, '#69f0ae', 24, 190);
        floater(atk, '+' + ev.heal, '#69f0ae', 38);
      },
      dot(ev) {
        floater(bodies[ev.actor], '-' + ev.dotDamage, '#ff9ecb', 32);
      },
      finish(winner) {
        winnerIdx = winner;
        const loser = bodies[1 - winner];
        loser.dead = true;
        loser.vx = (loser.x < W / 2 ? -1 : 1) * 260;
        loser.vy = -430;
        burst(bodies[winner].x, bodies[winner].y - 40, '#ffd166', 52, 360);
      },
      stop() { running = false; cancelAnimationFrame(raf); },
    };
  }

  async function playMatch(a, b, runId) {
    const engine = new MatchEngine(a, b, dateStr + '|' + a.signature + '|' + b.signature);
    $('sideL').innerHTML = sideHtml(a, 'L');
    $('sideR').innerHTML = sideHtml(b, 'R');
    $('sideL').className = 'side'; $('sideR').className = 'side';
    const snap0 = engine.snapshot();
    updateSide('L', snap0[0]); updateSide('R', snap0[1]);
    $('skillBanner').textContent = '';
    addLog('⚔️ <b>' + esc(a.name) + '</b>（' + esc(a.typeLabel) + '） vs <b>' + esc(b.name) + '</b>（' + esc(b.typeLabel) + '）');
    const arena = createPhysicsArena(a, b, dateStr + '|' + a.signature + '|' + b.signature);
    const sides = [$('sideL'), $('sideR')];
    const waitMs = async ms => {
      let waited = 0;
      while (waited < ms && runId === state.runId && !state.skipAll && !state.skipMatch) {
        await waitWhilePaused(runId);
        await sleep(30);
        waited += 30 * state.speed * state.roundFactor;
      }
    };
    await waitMs(620); // アイコンが落ちて跳ね始めるのを見せる
    let ev;
    while ((ev = engine.nextTurn()) !== null) {
      if (runId !== state.runId) { arena.stop(); return null; }
      if (state.skipAll || state.skipMatch) {
        let last = ev;
        while (!last.finished) { const n = engine.nextTurn(); if (!n) break; last = n; }
        updateSide('L', last.after[0]); updateSide('R', last.after[1]);
        sides[last.winner].classList.remove('down');
        sides[1 - last.winner].classList.add('down');
        arena.finish(last.winner);
        addLog('🏆 <b>' + esc(engine.winner.name) + '</b>の勝ち！（' + engine.turnCount + 'ターン）');
        state.skipMatch = false;
        await sleep(state.skipAll ? 160 : 520);
        arena.stop();
        return engine.winner;
      }
      await waitWhilePaused(runId);
      if (runId !== state.runId) { arena.stop(); return null; }
      $('skillBanner').textContent = ev.type === 'skill' ? '✨ ' + ev.skillName + ' ✨' : '';
      if (ev.type === 'miss') {
        arena.miss(ev);
        await waitMs(520);
      } else {
        arena.launch(ev);
        // ぶつかるまで待つ（長くても上限まで）
        let waited = 0;
        const limit = ev.type === 'skill' ? 780 : 640;
        while (runId === state.runId && !state.skipAll && !state.skipMatch && waited < limit) {
          await waitWhilePaused(runId);
          await sleep(24);
          waited += 24 * state.speed * state.roundFactor;
          if (waited > 170 && arena.distance() < 132) break;
        }
        if (runId !== state.runId) { arena.stop(); return null; }
        if (ev.type === 'dodge') arena.dodge(ev);
        else if (ev.damage > 0) {
          arena.impact(ev);
          beep(ev.type === 'skill' ? 220 : 330, 0.14, 'square');
        }
        await waitMs(ev.type === 'skill' ? 430 : 300);
      }
      if (ev.heal > 0) arena.heal(ev);
      if (ev.dotDamage) arena.dot(ev);
      updateSide('L', ev.after[0]); updateSide('R', ev.after[1]);
      addLog(eventLog(ev, a, b));
      if (ev.finished) {
        sides[1 - ev.winner].classList.add('down');
        arena.finish(ev.winner);
        $('skillBanner').textContent = '🏆 ' + engine.winner.name + ' の勝ち！';
        addLog('🏆 <b>' + esc(engine.winner.name) + '</b>の勝ち！');
        beep(660, 0.16, 'sine'); setTimeout(() => beep(880, 0.2, 'sine'), 140);
        await sleep(1150 / Math.min(state.speed, 2));
        arena.stop();
        return engine.winner;
      }
      await waitMs(240);
    }
    arena.stop();
    return engine.winner;
  }

  function renderAlive(fighters, aliveIds) {
    $('aliveList').innerHTML = fighters.map(f =>
      '<span class="' + (aliveIds.has(f.id) ? '' : 'out') + '"><img src="' + f.img + '" alt="">' +
      esc(f.name.replace(/^No\.\d+ /, '')) + '</span>').join('');
  }

  async function runTournament() {
    const fighters = state.boxes.filter(b => b.included).map(b => b.fighter);
    if (fighters.length < 2) return;
    const runId = ++state.runId;
    state.paused = false; state.skipMatch = false; state.skipAll = false;
    $('pauseBtn').textContent = '一時停止';
    state.wins = {};
    fighters.forEach(f => { state.wins[f.id] = []; });
    const aliveIds = new Set(fighters.map(f => f.id));
    let slots = buildBracket(fighters).slots;
    const totalMatches = fighters.length - 1;
    let played = 0, roundIdx = 1;
    $('champCard').classList.add('hidden');
    $('battleCard').classList.remove('hidden');
    $('log').innerHTML = ''; $('results').innerHTML = '';
    renderAlive(fighters, aliveIds);
    $('battleCard').scrollIntoView({ behavior: 'smooth' });
    addLog('🎉 ' + fighters.length + '個のアイコンでトーナメント開始！総合力の高い順にシードされるよ。');
    const resultLines = [];
    while (slots.length > 1) {
      state.roundFactor = slots.length > 8 ? 1.9 : slots.length > 4 ? 1.25 : slots.length === 2 ? 0.82 : 1;
      const label = slots.length <= 8 ? roundName(slots.length) : roundIdx + '回戦';
      const next = [];
      let matchInRound = 0;
      const pairs = [];
      for (let i = 0; i < slots.length; i += 2) pairs.push([slots[i], slots[i + 1]]);
      const realMatches = pairs.filter(p => p[0] && p[1]).length;
      for (const [a, b] of pairs) {
        if (runId !== state.runId) return;
        if (!a || !b) {
          const w = a || b;
          next.push(w);
          resultLines.push(label + '：<b>' + esc(w.name) + '</b> 不戦勝');
          continue;
        }
        matchInRound++; played++;
        $('roundLabel').textContent = label + (realMatches > 1 ? '　第' + matchInRound + '試合 / ' + realMatches + '試合' : '');
        $('matchLabel').textContent = a.name + ' vs ' + b.name;
        const predicted = fighters.find(f => f.id === state.predictId);
        $('progressLine').textContent = '残り' + aliveIds.size + '個 ・ 全' + totalMatches + '試合中 ' + played + '試合目' +
          (predicted ? ' ・ 🔮予想：' + predicted.name + (aliveIds.has(predicted.id) ? '（生存中）' : '（敗退…）') : '');
        const winner = await playMatch(a, b, runId);
        if (!winner || runId !== state.runId) return;
        const loser = winner === a ? b : a;
        aliveIds.delete(loser.id);
        state.wins[winner.id].push(loser);
        resultLines.push(label + '：<b>' + esc(winner.name) + '</b> ○―● ' + esc(loser.name));
        if (loser.power - winner.power >= 18) addLog('😲 番狂わせ！総合力' + winner.power + 'の<b>' + esc(winner.name) + '</b>が格上を倒した！');
        $('results').innerHTML = resultLines.map(l => '<div>' + l + '</div>').join('');
        renderAlive(fighters, aliveIds);
        next.push(winner);
        if (!state.skipAll) await sleep(500 / state.speed / state.roundFactor);
      }
      slots = next; roundIdx++;
    }
    state.champion = slots[0];
    showChampion(fighters);
  }

  function historyThumb(imgSrc) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 96;
          c.getContext('2d').drawImage(img, 0, 0, 96, 96);
          resolve(c.toDataURL('image/jpeg', 0.82));
        } catch (e) { resolve(''); }
      };
      img.onerror = () => resolve('');
      img.src = imgSrc;
    });
  }
  async function recordChampionHistory(f, total) {
    const entry = {
      date: dateStr, name: f.name, typeLabel: f.typeLabel, power: f.power,
      skill: f.skill.name, total, demo: state.isDemo,
      sig: hashString(f.signature).toString(36),
      img: await historyThumb(f.img),
    };
    const merged = mergeHistoryEntry(loadJson('iconBattleHistory', []), entry);
    saveJson('iconBattleHistory', merged);
    renderHistory();
    return merged.filter(e => e.sig === entry.sig).length;
  }
  function renderHistory() {
    const list = loadJson('iconBattleHistory', []);
    const box = $('historyList');
    if (!list.length) {
      box.innerHTML = '<p class="muted">まだ優勝者はいないよ。トーナメントを最後まで見ると、ここに日ごとの優勝アイコンが残るよ🏆</p>';
      return;
    }
    const counts = {};
    list.forEach(e => { counts[e.name] = (counts[e.name] || 0) + 1; });
    const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    box.innerHTML =
      (counts[top] >= 2 ? '<p class="muted">👑 最多優勝：<b style="color:var(--text)">' + esc(top) + '</b>（' + counts[top] + '回）</p>' : '') +
      list.slice(0, 14).map(e =>
        '<div class="histrow">' +
        (e.img ? '<img src="' + e.img + '" alt="">' : '<span class="histnoimg">🏆</span>') +
        '<div class="histmain"><b>' + esc(e.name) + '</b>' + (e.demo ? ' <span class="histdemo">サンプル</span>' : '') +
        '<div class="muted" style="font-size:12.5px">' + esc(e.typeLabel) + '・総合力' + e.power +
        '・技「' + esc(e.skill) + '」・' + e.total + '個の中で1位</div></div>' +
        '<div class="histdate">' + esc(e.date.replace(/-/g, '/')) + '</div></div>').join('') +
      (list.length > 14 ? '<p class="muted">ほか' + (list.length - 14) + '日分あるよ。</p>' : '');
  }

  function showChampion(fighters) {
    const f = state.champion;
    const beaten = state.wins[f.id] || [];
    const colors = ['#ffd166', '#6ee7ff', '#ff6b81', '#69f0ae', '#c39bff', '#ffffff'];
    let confetti = '';
    for (let i = 0; i < 90; i++) {
      confetti += '<span class="confetti" style="left:' + (Math.random() * 100) + '%;background:' +
        colors[i % colors.length] + ';animation-duration:' + (2.2 + Math.random() * 2.4) +
        's;animation-delay:' + (Math.random() * 1.2) + 's"></span>';
    }
    $('champCard').innerHTML = confetti +
      '<div class="trophy">🏆</div>' +
      '<div class="roundlabel">CHAMPION</div>' +
      '<img class="icon" src="' + f.img + '" alt="">' +
      '<h2>' + esc(f.name) + ' 優勝！</h2>' +
      '<div class="type" style="color:var(--accent2)">' + esc(f.typeLabel) + '・総合力 ' + f.power + '</div>' +
      '<div style="max-width:340px;margin:14px auto;text-align:left">' + statLines(f) +
      '<div class="skill">技：<b>' + esc(f.skill.name) + '</b><br>' + esc(f.skill.desc) + '</div></div>' +
      '<p class="path">' + predictResultHtml(f) +
      fighters.length + '個のアイコンの中で今日いちばん強かったのはこの子だよ🎉<br>' +
      (beaten.length ? '倒した相手：' + beaten.map(x => esc(x.name)).join(' → ') : '') +
      '<br><span id="champHistoryLine"></span></p>' +
      '<div class="btnrow" style="justify-content:center">' +
      '<button class="btn primary" id="againBtn" type="button">もう一度見る</button>' +
      '<button class="btn blue" id="cardBtn" type="button">優勝カードを保存</button>' +
      '<button class="btn" id="copyBtn" type="button">結果をコピー</button>' +
      '<button class="btn" id="newImageBtn" type="button">別の画像で遊ぶ</button></div>' +
      '<p class="muted">今日中にもう一度やっても同じステータス・同じ結果になるよ。明日はステータスが変わるから、また優勝が変わるかも。</p>';
    $('champCard').classList.remove('hidden');
    $('champCard').scrollIntoView({ behavior: 'smooth' });
    beep(523, 0.18, 'sine');
    setTimeout(() => beep(659, 0.18, 'sine'), 160);
    setTimeout(() => beep(784, 0.3, 'sine'), 320);
    $('againBtn').addEventListener('click', runTournament);
    $('newImageBtn').addEventListener('click', () => {
      $('uploadCard').scrollIntoView({ behavior: 'smooth' });
      $('fileInput').click();
    });
    $('copyBtn').addEventListener('click', async () => {
      const text = '🏆 ホーム画面アイコン最強決定戦（' + dateStr + '）\n優勝：' + f.name + '（' + f.typeLabel + '）\n' +
        'HP' + f.hp + ' 攻撃' + f.atk + ' 防御' + f.def + ' 技「' + f.skill.name + '」総合力' + f.power + '\n' +
        fighters.length + '個のアイコンの中で1位だったよ！';
      try {
        await navigator.clipboard.writeText(text);
        $('copyBtn').textContent = 'コピーしたよ';
      } catch (e) {
        $('copyBtn').textContent = 'コピーできなかった…';
      }
    });
    $('cardBtn').addEventListener('click', () => saveChampionCard(f, fighters.length));
    recordChampionHistory(f, fighters.length).then(count => {
      const line = $('champHistoryLine');
      if (line) line.textContent = count >= 2
        ? '👑 このアイコンは通算' + count + '回目の優勝だよ！'
        : '📖 優勝履歴に記録したよ。「優勝履歴」欄で見返せるよ。';
    });
  }

  function predictResultHtml(champion) {
    if (!state.predictId) return '';
    const hit = state.predictId === champion.id;
    let record = { attempts: 0, hits: 0, lastDate: null };
    try { record = JSON.parse(localStorage.getItem('iconBattlePredict') || 'null') || record; } catch (e) { /* 保存できない環境では記録なし */ }
    if (record.lastDate !== dateStr) {
      record.attempts++; if (hit) record.hits++;
      record.lastDate = dateStr;
      try { localStorage.setItem('iconBattlePredict', JSON.stringify(record)); } catch (e) { /* 同上 */ }
    }
    return hit
      ? '🔮 優勝予想的中！すごい！（通算 ' + record.hits + ' / ' + record.attempts + ' 回的中）<br>'
      : '🔮 優勝予想は外れ…（通算 ' + record.hits + ' / ' + record.attempts + ' 回的中）明日また当ててね。<br>';
  }

  function saveChampionCard(f, total) {
    const c = document.createElement('canvas');
    c.width = 1080; c.height = 1350;
    const x = c.getContext('2d');
    const grad = x.createLinearGradient(0, 0, 0, 1350);
    grad.addColorStop(0, '#232a5e'); grad.addColorStop(1, '#10142b');
    x.fillStyle = grad; x.fillRect(0, 0, 1080, 1350);
    const colors = ['#ffd166', '#6ee7ff', '#ff6b81', '#69f0ae', '#c39bff'];
    for (let i = 0; i < 130; i++) {
      x.fillStyle = colors[i % colors.length];
      x.save();
      x.translate(Math.random() * 1080, Math.random() * 1350);
      x.rotate(Math.random() * 3);
      x.fillRect(-7, -11, 14, 22);
      x.restore();
    }
    x.textAlign = 'center';
    x.font = '110px sans-serif'; x.fillText('🏆', 540, 190);
    x.fillStyle = '#6ee7ff'; x.font = 'bold 40px sans-serif';
    x.fillText('ホーム画面アイコン最強決定戦', 540, 285);
    x.fillStyle = '#aab2d8'; x.font = '34px sans-serif';
    x.fillText(dateStr + ' ・ ' + total + '個の中で1位', 540, 345);
    const img = new Image();
    img.onload = () => {
      const s = 430, ix = 540 - s / 2, iy = 400;
      x.save();
      x.beginPath();
      const r = 100;
      x.moveTo(ix + r, iy); x.arcTo(ix + s, iy, ix + s, iy + s, r); x.arcTo(ix + s, iy + s, ix, iy + s, r);
      x.arcTo(ix, iy + s, ix, iy, r); x.arcTo(ix, iy, ix + s, iy, r); x.closePath();
      x.clip(); x.drawImage(img, ix, iy, s, s); x.restore();
      x.fillStyle = '#ffe9a8'; x.font = 'bold 64px sans-serif';
      x.fillText(f.name + ' 優勝！', 540, 950);
      x.fillStyle = '#f4f6ff'; x.font = '42px sans-serif';
      x.fillText(f.typeLabel + '・総合力 ' + f.power, 540, 1030);
      x.font = '40px sans-serif';
      x.fillText('HP ' + f.hp + '　攻撃 ' + f.atk + '　防御 ' + f.def, 540, 1115);
      x.fillStyle = '#ffd166';
      x.fillText('技「' + f.skill.name + '」', 540, 1195);
      const a = document.createElement('a');
      a.download = 'icon-champion-' + dateStr + '.png';
      a.href = c.toDataURL('image/png');
      a.click();
    };
    img.src = f.img;
  }

  renderHistory();
  $('clearDataBtn').addEventListener('click', () => {
    if (!confirm('付けた名前・優勝履歴・優勝予想の記録を全部消すよ。いい？')) return;
    ['iconBattleNames', 'iconBattleHistory', 'iconBattlePredict'].forEach(k => {
      try { localStorage.removeItem(k); } catch (e) { /* 消せない環境ではそのまま */ }
    });
    renderHistory();
    if (state.boxes.length) { rebuildFighters(); renderBoxes(); renderRoster(); }
  });
  $('predictSelect').addEventListener('change', e => { state.predictId = e.target.value || null; });
  $('startBtn').addEventListener('click', runTournament);
  $('pauseBtn').addEventListener('click', () => {
    state.paused = !state.paused;
    $('pauseBtn').textContent = state.paused ? '再開する' : '一時停止';
  });
  document.querySelectorAll('.speedBtn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.speed = Number(btn.dataset.speed);
      document.querySelectorAll('.speedBtn').forEach(b => b.classList.toggle('on', b === btn));
    });
  });
  $('skipMatchBtn').addEventListener('click', () => { state.skipMatch = true; state.paused = false; $('pauseBtn').textContent = '一時停止'; });
  $('skipAllBtn').addEventListener('click', () => { state.skipAll = true; state.paused = false; $('pauseBtn').textContent = '一時停止'; });

  /* 動作確認用：?demo=1 でサンプル自動開始、?selftest=1 で検出結果をtitleに出す */
  const params = new URLSearchParams(location.search);
  if (params.has('selftest')) {
    const c = makeDemoCanvas();
    const ctx = c.getContext('2d');
    const res = detectIcons(ctx.getImageData(0, 0, c.width, c.height));
    document.title = 'SELFTEST ok=' + res.ok + ' count=' + res.count +
      ' candidates=' + res.boxes.length + ' mean=' + res.meanScore.toFixed(2);
    const div = document.createElement('div');
    div.id = 'selftest';
    div.textContent = document.title;
    document.body.appendChild(div);
  } else if (params.has('demo')) {
    const c = makeDemoCanvas();
    processSource(c, c.width, c.height, true);
  }
}
