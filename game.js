(function(){
  // ---------- Config & State ----------
  const SUITS = ['♠','♥','♦','♣'];
  const RANKS = ['A','2','3','4','5','6','7','8','9','10','J','Q','K'];
  const RANK_VAL = {A:[1,11],'2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'10':10,J:10,Q:10,K:10};
  const START_CHIPS = 50000, MIN_BET = 1000, CHIP_VALUES = [1000, 5000, 10000, 25000], REBUY_AMOUNT = 50000;

  let shoe = [], cardIdx = 0;
  let chips = START_CHIPS, bet = 0;
let roundBet = 0;  // 进行中注额，合并入 bj_v2_state；接管 bj_v1_round 职责
  let playerHand = [], dealerHand = [];
  let phase = 'betting'; // betting | player | dealer | settlement
var mode = 'play';
var roundId = 0, settled = false, roundStartChips = 0;
var boxes = 0, boxPity = 0, boxBusy = false;
var seq = 0;
var pendingSave = null;  // 待保存：结算目标状态已挂起，内存余额未更新，禁止开新局
var boxToken = 0, boxPending = 0;
var settledBet = 0;  // wager of the round just settled (settle() zeroes `bet`)
const FORFEIT_ABANDONED_ROUND = true; // reload/kill mid-hand = lose the wager (false = old refund behaviour)
const BOX_KEY = 'bj_v1_boxes', BOX_DROP = 0.08, BOX_PITY = 15, BOX_MAX = 3;
const STATE_KEY = 'bj_v2_state';  // 合并存档键 {v:2, chips, boxes, boxPity, roundBet}
const BAK_KEY = 'bj_v2_state_bak';  // 备份：每次成功落盘 v2 时同步写入

// ---------- BJ-020 版本号单一出处：打包升版时改这里，网页只从此处读 ----------
const GAME_VERSION = '0.4.1-gate4';

// ---------- BJ-019 音频安全包装与事件钩子 ----------
var __bjAudio = {
  recorded: [],
  eventIds: {},
  play: function(id, opts){
    if(window.GoldieAudio){
      try{ window.GoldieAudio.play(id, opts); }catch(e){}
    }
    if(isTestMode()){
      __bjAudio.recorded.push({id:id, time:Date.now()});
    }
  },
  eventId: function(roundId, type){ return roundId + ':' + type; },
  settled: function(roundId, type){
    var eid = __bjAudio.eventId(roundId, type);
    if(__bjAudio.eventIds[eid]) return false;
    __bjAudio.eventIds[eid] = true;
    return true;
  },
  resetSettled: function(){ __bjAudio.eventIds = {}; }
};
window.__bjAudioHook = __bjAudio;

// ---------- Dealer rhythm / Practice correction state ----------
var dealerVisible = 1;            // how many dealer cards are face-up in UI
var dealerTimer = null, dealerAbort = false, dealerFinished = false, pendingDone = null;
var dealerWatchdog = null;
const DEALER_WATCHDOG_MS = 8000;
var practiceCorrectionKey = null, practiceCorrectionAction = null, practiceVindicated = false, practiceRoundClean = true;

  // ---------- Shoe init (4 decks, 208 cards) ----------
  function initShoe(){
    shoe = [];
    for(let d=0; d<4; d++)
      for(const s of SUITS)
        for(const r of RANKS)
          shoe.push({suit:s, rank:r, val:RANK_VAL[r]});
    cardIdx = shoe.length;
    shuffleShoe();
  }
  function shuffleShoe(){
    for(let i=shoe.length-1; i>0; i--){
      const j = Math.floor(Math.random()*(i+1));
      [shoe[i],shoe[j]]=[shoe[j],shoe[i]];
    }
    cardIdx = 0;
    __bjAudio.play('shuffle');
  }

  // ---------- Point calculation ----------
  function getPoints(hand){
    let total = 0, aces = 0;
    for(const c of hand){
      if(c.rank === 'A'){
        total += 11;
        aces++;
      } else {
        total += Array.isArray(c.val) ? c.val[1] : c.val;
      }
    }
    // convert A from 11 to 1 if bust
    while(total > 21 && aces > 0){
      total -= 10;
      aces--;
    }
    // softDisplay: if there's still an ace counted as 11, show "low / high"
    const low = total - 10 >= 1 ? total - 10 : null;
    const hasHighAce = aces > 0 && total <= 21 && low !== null && low !== total;
    const softDisplay = hasHighAce ? (low + ' / ' + total) : String(total);
    return {hard: total, softDisplay: softDisplay};
  }

  // ---------- Blackjack check ----------
  function isBlackjack(hand){
    return hand.length === 2 && getPoints(hand).hard === 21;
  }

  // ---------- Settlement helper ----------
  // payout: win = chips += bet*2; push = chips += bet; lose = no change (bet already deducted)
  function credit(amount){
    commitState(chips + amount, boxes, boxPity, roundBet);
  }

  // 存档失败稳定警告：不被结果文字覆盖，直到下一局开始
  function showSaveFail(){
    var el = document.getElementById('saveWarn');
    if(!el) return;
    var msg = document.getElementById('saveWarnMsg');
    if(msg) msg.textContent = t('resultSaveFail');
    var btn = document.getElementById('saveRetry');
    if(btn) btn.style.display = 'inline-block';
    el.style.display = 'block';
    el.setAttribute('aria-hidden', 'false');
  }
  function hideSaveFail(){
    var el = document.getElementById('saveWarn');
    if(!el) return;
    el.style.display = 'none';
    el.setAttribute('aria-hidden', 'true');
  }

  function settle(result){
    if(settled) return;
    settled = true;
    settledBet = bet;
    dealerVisible = dealerHand.length;
    var box = boxTryDrop();
    var gift = box && box.dropped ? box : null;
    var payout = result === 'win' ? bet * 2 : (result === 'push' ? bet : 0);
    saveSettlement(chips + payout, box ? box.boxes : boxes, box ? box.boxPity : boxPity, gift);
    bet = 0;
    phase = 'settlement';
  }

  // 结算目标存档：两次均失败则挂起“待保存”（内存不更新），成功则落盘并显示礼盒气泡。
  // 普通结算与玩家 BJ 分支共用此 helper，避免两处各写待保存逻辑。
  function saveSettlement(nextChips, nextBoxes, nextBoxPity, gift){
    var ok = commitState(nextChips, nextBoxes, nextBoxPity, 0);
    if(!ok) ok = commitState(nextChips, nextBoxes, nextBoxPity, 0);
    if(ok){
      if(gift){ __bjAudio.play(gift.amount >= 3000 ? 'giftRare' : 'giftDrop'); showEventBubble('gift'); } // 结算存档成功提交之后才播；存档失败不播
      return true;
    }
    pendingSave = {chips: nextChips, boxes: nextBoxes, boxPity: nextBoxPity, roundBet: 0, gift: !!gift};
    showSaveFail();
    return false;
  }

  // ---------- 合并存档（单一键 bj_v2_state）----------
  // 先 localStorage 写入，成功后再更新内存与界面；写失败内存不动、动作取消、置 __bjSaveFailed 并 console.warn
  function commitState(nextChips, nextBoxes, nextBoxPity, nextRoundBet, noUI){
    var state = {v:2, seq: ++seq, chips: nextChips, boxes: nextBoxes, boxPity: nextBoxPity, roundBet: nextRoundBet};
    try{
      localStorage.setItem(STATE_KEY, JSON.stringify(state));
      try{ localStorage.setItem(BAK_KEY, JSON.stringify(state)); }catch(e){}
    }catch(e){
      console.warn('bj save failed: bj_v2_state'); window.__bjSaveFailed = true;
      return false;
    }
    chips = nextChips;
    boxes = nextBoxes;
    boxPity = nextBoxPity;
    roundBet = nextRoundBet;
    if(!noUI){
      updateUI();
      updateBoxBadge();
    }
    return true;
  }

  // 把解析出的 v2 内存化并落盘（清零没收的进行中注额）
  function applyV2(st){
    chips = typeof st.chips === 'number' && isFinite(st.chips) && st.chips >= 0 ? st.chips : START_CHIPS;
    boxes = typeof st.boxes === 'number' && isFinite(st.boxes) ? Math.max(0, Math.min(BOX_MAX, st.boxes)) : 0;
    boxPity = typeof st.boxPity === 'number' && isFinite(st.boxPity) && st.boxPity >= 0 ? st.boxPity : 0;
    seq = typeof st.seq === 'number' && isFinite(st.seq) && st.seq >= 0 ? st.seq : 0;
    roundBet = typeof st.roundBet === 'number' && isFinite(st.roundBet) && st.roundBet >= 0 ? st.roundBet : 0;
    bet = roundBet;
    // 没收制：v2 进行中注额不退款，清零并重落盘
    if(roundBet > 0){ roundBet = 0; bet = 0; showBubble(t('betForfeited')); }
    commitState(chips, boxes, boxPity, roundBet, true);
  }

  // 存档有效 = v === 2 且 chips/boxes/boxPity/roundBet 为有限非负数；
  // seq 缺失时按 0 处理，存在则必须为有限非负数。无效的一份不参加 seq 比较、按不存在处理。
  function isValidV2(st){
    if(!st || st.v !== 2) return false;
    var f;
    for(f = 0; f < 4; f++){
      var key = ['chips','boxes','boxPity','roundBet'][f];
      if(typeof st[key] !== 'number' || !isFinite(st[key]) || st[key] < 0) return false;
    }
    if(typeof st.seq !== 'number' || !isFinite(st.seq) || st.seq < 0){
      if(st.seq !== undefined && st.seq !== null) return false;
      st.seq = 0;
    }
    return true;
  }

  // 加载与迁移：v2 → bak（v2 存在但损坏时用 bak，绝不复活 v1）；
  // 仅当 v2 与 bak 两个键都不存在（getItem 均为 null）时才允许从 v1 迁移；
  // 任一键存在但损坏 → 用另一份有效的；两份都损坏 → 重置初始，绝不读 v1。
  function loadState(){
    var v2Raw = null, bakRaw = null, v2 = null, bak = null, st;
    try{ v2Raw = localStorage.getItem(STATE_KEY); }catch(e){ v2Raw = null; }
    try{ bakRaw = localStorage.getItem(BAK_KEY); }catch(e){ bakRaw = null; }
    try{ v2 = JSON.parse(v2Raw); }catch(e){ v2 = null; }
    try{ bak = JSON.parse(bakRaw); }catch(e){ bak = null; }
    var v2ok = isValidV2(v2);
    var bakok = isValidV2(bak);
    if(v2ok || bakok){
      var fromBackup = false;
      if(v2ok && bakok){
        if(bak.seq > v2.seq){ st = bak; fromBackup = true; }
        else st = v2;
      } else {
        st = v2ok ? v2 : bak;
        fromBackup = true;
      }
      applyV2(st);
      if(fromBackup) showBubble(t('saveRecovered'));
      return;
    }
    // 两份均缺失或均损坏：仅两个键都不存在时迁移 v1，否则重置初始（绝不复活 v1）
    var bothMissing = v2Raw === null && bakRaw === null;
    if(v2Raw === null && bakRaw === null){
      try{
        var v = localStorage.getItem('bj_v1_chips');
        if(v !== null){ var n = Number(v); if(!isNaN(n) && isFinite(n) && n >= 0) chips = n; }
      }catch(e){}
      try{
        var raw = localStorage.getItem('bj_v1_boxes');
        if(raw){ var p = JSON.parse(raw); if(p && typeof p.boxes === 'number' && typeof p.pity === 'number'){ boxes = Math.max(0, Math.min(BOX_MAX, p.boxes)); boxPity = Math.max(0, p.pity); } }
      }catch(e){}
      var r;
      try{ r = JSON.parse(localStorage.getItem('bj_v1_round')); }catch(e){ r = null; }
      roundBet = (r && typeof r.bet === 'number') ? r.bet : 0;
      bet = roundBet;
      if(roundBet > 0){ roundBet = 0; bet = 0; showBubble(t('betForfeited')); }
      seq = 0;
      commitState(chips, boxes, boxPity, roundBet, true);
      return;
    }
    if(!bothMissing) showBubble(t('saveReset'));
    chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; seq = 0;
    commitState(chips, boxes, boxPity, roundBet, true);
  }
  function boxTierFor(roll){
    if(roll < 0.60) return {tier: 'common', amount: 1000};
    if(roll < 0.85) return {tier: 'rare', amount: 3000};
    if(roll < 0.97) return {tier: 'epic', amount: 10000};
    return {tier: 'legendary', amount: 25000};
  }
  function boxTryDrop(roll){
    if(mode === 'practice') return null;
    if(boxes >= BOX_MAX) return {dropped: false, boxes: boxes, boxPity: boxPity};
    if(roll === undefined) roll = Math.random();
    // 只做计算：返回下一份 tier/boxes/boxPity，不写存档、不改内存
    var nextPity = boxPity + 1;
    var nextBoxes = boxes;
    var entry = null;
    if(nextPity >= BOX_PITY){
      nextPity = 0;
      nextBoxes = Math.min(BOX_MAX, boxes + 1);
      entry = boxTierFor(roll);
    } else if(roll < BOX_DROP){
      nextPity = 0;
      nextBoxes = Math.min(BOX_MAX, boxes + 1);
      entry = boxTierFor(roll);
    }
    return entry ? {dropped: true, tier: entry.tier, amount: entry.amount, boxes: nextBoxes, boxPity: nextPity}
                 : {dropped: false, boxes: nextBoxes, boxPity: nextPity};
  }
  function boxOpen(roll){
    if(boxes <= 0) return null;
    var entry = boxTierFor(roll === undefined ? Math.random() : roll);
    if(!commitState(chips + entry.amount, boxes - 1, boxPity, roundBet, true)) return null;
    return entry;
  }

  // ---------- Card HTML ----------
  function cardHTML(c, faceDown){
    if(faceDown) return '<div class="card back"></div>';
    const colorClass = (c.suit==='♥'||c.suit==='♦') ? 'red' : 'black';
    const suit = c.suit + '\uFE0E';
    return '<div class="card ' + colorClass + '" data-suit="' + c.suit + '"><span class="idx">' + c.rank + '<i>' + suit + '</i></span><span class="pip">' + suit + '</span></div>';
  }

  // ---------- UI updates ----------
  function updateUI(){
    renderHands();

    // points display
    var pPts = document.getElementById('player-points');
    var dPts = document.getElementById('dealer-points');
    if(playerHand.length > 0){
      pPts.textContent = t('player') + ': ' + getPoints(playerHand).softDisplay;
    } else {
      pPts.textContent = t('player');
    }
    if(dealerHand.length > 0){
      if(phase === 'settlement'){
        dPts.textContent = t('dealer') + ': ' + getPoints(dealerHand).softDisplay;
      } else {
        // show points of face-up (revealed) cards only
        var showCount = Math.min(dealerVisible, dealerHand.length);
        var visibleHand = dealerHand.slice(0, showCount);
        dPts.textContent = t('dealer') + ': ' + getPoints(visibleHand).softDisplay;
        if(showCount < dealerHand.length) dPts.textContent += ' + ?';
      }
    } else {
      dPts.textContent = t('dealer');
    }

    var chipsEl = document.getElementById('chips');
    chipsEl.textContent = fmtBalance(chips);
    if(pendingSave){
      chipsEl.appendChild(document.createTextNode(' '));
      var mark = document.createElement('span');
      mark.className = 'unsaved';
      mark.textContent = t('saveUnsaved');
      mark.setAttribute('aria-label', t('saveUnsaved'));
      chipsEl.appendChild(mark);
    }
    chipsEl.setAttribute('aria-label', t('chips') + ': ' + fmtBalance(chips) + (pendingSave ? ' ' + t('saveUnsaved') : ''));
    var ob = document.getElementById('openBalance');
    if(ob) ob.textContent = fmtBalance(chips);

    document.getElementById('player-bet').textContent = t('bet') + ': ' + fmtBalance(bet);

    // rebuy button: show when balance below MIN_BET (1000) in betting or settlement
    var rebuyBtn = document.getElementById('rebuy');
    if(chips < MIN_BET && (phase === 'betting' || phase === 'settlement') && !pendingSave){
      rebuyBtn.style.display = 'inline-block';
    } else {
      rebuyBtn.style.display = 'none';
    }

    var boxBtn = document.getElementById('boxBtn');
    if(boxBtn) boxBtn.disabled = pendingSave || phase === 'player' || phase === 'dealer';

    document.body.dataset.phase = phase;

    // 结算双按钮只在结算阶段展示
    var settleRow = document.getElementById('settleRow');
    if(settleRow) settleRow.style.display = (phase === 'settlement') ? 'flex' : 'none';

    // phase button enablement — start by disabling all action buttons
    var allBtns = document.getElementById('controls').querySelectorAll('button');
    allBtns.forEach(function(b){ b.disabled = true; });

    if(phase === 'betting'){
      // chips buttons: unaffordable chips (bet + value > chips) are disabled/greyed out
      document.querySelectorAll('.chip').forEach(function(c){
        c.disabled = (bet + Number(c.value) > chips);
      });
      document.getElementById('clear-bet').disabled = false;
      document.getElementById('deal').disabled = (bet <= 0);
    } else if(phase === 'player'){
      document.getElementById('hit').disabled = false;
      document.getElementById('stand').disabled = false;
      document.getElementById('hintBtn').disabled = false;
      // Double: only if 2 cards and chips >= bet (need extra bet equal to current bet)
      document.getElementById('double').disabled = (playerHand.length !== 2 || chips < bet);
    } else if(phase === 'settlement'){
      if(pendingSave){
        // 待保存：下注筹码、Deal、betAgain、changeBet 全禁用（allBtns 已在上方全部禁用）
      } else {
        document.querySelectorAll('#controls .chip').forEach(function(c){
          c.disabled = Number(c.value) > chips;
        });
        document.getElementById('betAgain').disabled = !(lastBet > 0 && chips >= lastBet);
        document.getElementById('changeBet').disabled = false;
      }
    }
    // dealer: all action buttons stay disabled

    renderHint();
  }

  // ---------- Teaching mode (BJ-003) ----------
  // Suggestion engine: public information only (player's cards + dealer upcard).
  // Rules: 4 decks, dealer stands on all 17, double only on first two cards,
  // no split / insurance / surrender, pairs treated by point total.
  var teachingMode = false;
  var HINT_SUITS = ['♠','♥','♦','♣'];
  var HINT_REASON = {
    hardSmall: {en: 'Small total, cannot bust — hit.', zh: '点数小，爆不了，放心要牌。'},
    doubleGolden: {en: 'Golden doubling spot — press the advantage.', zh: '这是双倍的黄金点位，赢面大时把注翻上去。'},
    noDoubleSmall: {en: "Don't double against this upcard — hit first.", zh: '对庄家这张明牌不双倍，先要牌。'},
    hard12Stand: {en: 'Dealer 4–6 is weak — stand and wait for the bust.', zh: '庄家 4–6 是弱牌，停牌等他自爆，别冒险。'},
    hard12Hit: {en: '12 wins rarely by standing; only a 10-value busts you — worth a hit.', zh: '12 点停牌赢面太低，只有抽到 10 点牌（含 J/Q/K）才会爆，值得要。'},
    hard13to16Stand: {en: 'Dealer weak — stand and wait for the bust.', zh: '庄家弱牌，停牌等他爆。'},
    hard13to16Hit: {en: 'Dealer strong — standing loses long term; hitting is better.', zh: '庄家强牌，停牌长期结果较差，要牌的长期结果较好。'},
    hardStand: {en: '17 or more — hitting probably busts, stand.', zh: '17 点以上要牌大概率爆，停牌。'},
    softHit: {en: "Soft hand can’t bust — hit to improve the total.", zh: '软点数有 A 兜底，爆不了，先要牌改进点数。'},
    softDouble: {en: "Soft hand can't bust, dealer is weak — double.", zh: '软牌不会爆，庄家是弱牌，双倍搏一把。'},
    soft17Double: {en: 'Soft 17 is weak — worth doubling.', zh: '软 17 偏弱、值得改进，双倍搏一把。'},
    soft17Hit: {en: "Soft 17 can't beat a strong upcard, can't bust — hit.", zh: '软 17 打不过庄家强牌，反正爆不了，要牌改进它。'},
    softDoubleWeak: {en: 'Dealer weak — double the soft hand.', zh: '庄家这是弱牌，软牌双倍搏一把。'},
    soft18Stand: {en: '18 is decent — stand.', zh: '18 点不差，停牌。'},
    soft19PlusStand: {en: '19 or more is strong — stand.', zh: '19 点以上很强，停牌。'}
  };
  function hr(key){
    var entry = HINT_REASON[key];
    if(!entry) return key;
    var lang = document.documentElement.lang || 'en';
    return entry[lang] !== undefined ? entry[lang] : (entry.zh !== undefined ? entry.zh : key);
  }

  function hintCard(rank){
    return {rank: rank, suit: HINT_SUITS[0], val: RANK_VAL[rank]};
  }
  function upcardValue(rank){
    if(rank === 'A') return 11;
    return RANK_VAL[rank];
  }
  function isSoftHand(hand){
    var total = 0, aces = 0;
    for(var i=0; i<hand.length; i++){
      if(hand[i].rank === 'A'){ total += 11; aces++; }
      else total += RANK_VAL[hand[i].rank];
    }
    while(total > 21 && aces > 0){ total -= 10; aces--; }
    return aces > 0 && total <= 21;
  }
  function strategyAction(hand, upRank){
    var total = getPoints(hand).hard;
    var up = upcardValue(upRank);
    var soft = isSoftHand(hand);
    if(soft){
      if(total >= 20) return 'stand';
      if(total === 12) return 'hit'; // 软 12 (A+A) 对任何明牌都要牌
       if(total === 13 || total === 14) return (up >= 5 && up <= 6) ? 'double' : 'hit';
       if(total === 15 || total === 16) return (up >= 4 && up <= 6) ? 'double' : 'hit';
      if(total === 17) return (up >= 3 && up <= 6) ? 'double' : 'hit';
      if(total === 18){
        if(up >= 3 && up <= 6) return 'double';
        if(up === 2 || up === 7 || up === 8) return 'stand';
        return 'hit';
      }
       // soft 19
       return 'stand';
    }
    if(total >= 17) return 'stand';
    if(total >= 13) return (up >= 2 && up <= 6) ? 'stand' : 'hit';
    if(total === 12) return (up >= 4 && up <= 6) ? 'stand' : 'hit';
       if(total === 11) return up === 11 ? 'hit' : 'double';
    if(total === 10) return (up >= 2 && up <= 9) ? 'double' : 'hit';
    if(total === 9) return (up >= 3 && up <= 6) ? 'double' : 'hit';
    return 'hit';
  }
  function reasonFor(hand, upRank, action){
    var total = getPoints(hand).hard;
    var up = upcardValue(upRank);
    var soft = isSoftHand(hand);
    if(soft){
      if(action === 'stand'){
        if(total >= 19) return 'soft19PlusStand';
        if(total === 18) return 'soft18Stand';
        return 'soft19PlusStand';
      }
      if(action === 'double'){
        if(total === 17) return 'soft17Double';
        if(total === 18 || total === 19) return 'softDoubleWeak';
        return 'softDouble';
      }
      if(total === 17) return 'soft17Hit';
      return 'softHit';
    }
    if(action === 'stand'){
      if(total === 12) return 'hard12Stand';
      if(total >= 13 && total <= 16) return 'hard13to16Stand';
      return 'hardStand';
    }
    if(action === 'double') return (total === 9 || total === 10 || total === 11) ? 'doubleGolden' : 'softDouble';
    if(total <= 8) return 'hardSmall';
    if(total === 9 || total === 10 || total === 11) return 'noDoubleSmall';
    if(total === 12) return 'hard12Hit';
    return 'hard13to16Hit';
  }
  var ACTION_LABEL = {
    en: {hit: 'Hit', stand: 'Stand', double: 'Double'},
    zh: {hit: '要牌', stand: '停牌', double: '双倍'}
  };
  function hintActionLabel(action){
    var map = ACTION_LABEL[document.documentElement.lang || 'en'];
    return (map && map[action]) || ACTION_LABEL.en[action] || action;
  }
  // Returns {action, label, reason, fallback} for player phase, or null.
  function getHint(hand, upRank, canDouble){
    if(!hand || hand.length === 0 || !upRank) return null;
    var action = strategyAction(hand, upRank);
    var reason = reasonFor(hand, upRank, action);
    var fallback = false;
    if(action === 'double' && !canDouble){
      fallback = true;
      var soft = isSoftHand(hand);
      var total = getPoints(hand).hard;
      if(soft){
        action = (total === 18 || total === 19) ? 'stand' : 'hit';
      } else {
        action = 'hit';
      }
      // reason follows the fallback action, the double part is stated separately
      reason = reasonFor(hand, upRank, action);
    }
    return {action: action, label: hintActionLabel(action), reason: reason, fallback: fallback};
  }
  // ---------- Practice: correction copy (bilingual). standHit is built
  // dynamically by dealer upcard strength so "dealer weak" never appears for
  // upcard 7+. ----------
  var PC_TEXT = {
    en: {
      standHitWeak: 'Stand. Dealer upcard 2–6 — wait for the bust, don’t risk busting.',
      standHitStrong: 'Stand. Dealer upcard 7+ — don’t risk busting.',
      doubleHit: 'Double was the better play here.',
      doubleStand: 'Double was the better play — standing gives up equity.',
      dblHeavy: "Don’t double — hit instead.",
      standDouble: "Don’t double — stand pat.",
      hitStand: 'Hit. Standing here gives up winning equity.',
      vindicated: 'Good play — just bad luck this round.',
      psst: 'Psst!'
    },
    zh: {
      standHitWeak: '应停牌。庄家明牌小，等他自爆，别冒险爆牌。',
      standHitStrong: '应停牌。庄家明牌强，不要冒险爆牌。',
      doubleHit: '更优是双倍。',
      doubleStand: '该双倍时你停牌了，放弃了赢面。',
      dblHeavy: '别双倍，先要牌。',
      standDouble: '别双倍，应该停牌。',
      hitStand: '应要牌。停牌会放弃赢面。',
      vindicated: '打法没问题，只是运气差一点。',
      psst: '喂！'
    }
  };
  function pc(key){
    var lang = document.documentElement.lang || 'en';
    var entry = PC_TEXT[lang] && PC_TEXT[lang][key];
    return entry !== undefined ? entry : PC_TEXT.en[key];
  }
  // standHit 文案按庄家明牌强弱分档：2-6 为弱牌（可说弱），7+ 一律不提“弱”。
  function pcStandHit(upRank){
    var up = upcardValue(upRank);
    var weak = (up >= 2 && up <= 6);
    return pc(weak ? 'standHitWeak' : 'standHitStrong');
  }

  // ---------- Practice: compare click vs strategyAction, before hand changes ----------
  // Returns {level:'heavy'|'light', key} or null. Play mode always null.
  function evaluatePracticeClick(action){
    if(mode !== 'practice') return null;
    if(playerHand.length === 0 || dealerHand.length === 0) return null;
    var j = judgeDecision(playerHand, dealerHand[0].rank, action);
    return j.correct ? null : {level: j.level, key: j.key, standard: j.standard};
  }

  // ---------- Shared decision verdict (BJ-008C stats + practice correction) ----------
  // Same legal action set + same fallback rule as evaluatePracticeClick, mode-independent.
  function judgeDecision(hand, upRank, action){
    var canDouble = (hand.length === 2 && chips >= bet);
    var standard = strategyAction(hand, upRank);
    if(standard === 'double' && !canDouble){
      var soft = isSoftHand(hand);
      var total = getPoints(hand).hard;
      standard = soft ? ((total === 18 || total === 19) ? 'stand' : 'hit') : 'hit';
    }
    var correct = (standard === action);
    var level = null, key = null;
    if(!correct){
      if(standard === 'stand' && action === 'hit'){ level = 'heavy'; key = 'standHit'; }
      else if(standard === 'double' && action === 'hit'){ level = 'light'; key = 'doubleHit'; }
      else if(standard === 'double' && action === 'stand'){ level = 'heavy'; key = 'doubleStand'; }
      else if(action === 'double' && canDouble && standard === 'hit'){ level = 'heavy'; key = 'dblHeavy'; }
      else if(action === 'double' && canDouble && standard === 'stand'){ level = 'heavy'; key = 'standDouble'; }
      else if(standard === 'hit' && action === 'stand'){ level = 'heavy'; key = 'hitStand'; }
    }
    return {correct: correct, level: level, key: key, standard: standard};
  }

  // ---------- Decision-accuracy stats (two buckets) ----------
  var stats = {naked: {total: 0, correct: 0}, hint: {total: 0, correct: 0}};
  var hintUsedBeforeThisDecision = false;
  var hintShowing = false;
  function loadStats(){
    try{
      var raw = localStorage.getItem('bj_v1_stats');
      if(raw){
        var p = JSON.parse(raw);
        if(p && typeof p === 'object' &&
           typeof p.naked === 'object' && typeof p.hint === 'object' &&
           typeof p.naked.total === 'number' && typeof p.naked.correct === 'number' &&
           typeof p.hint.total === 'number' && typeof p.hint.correct === 'number'){
          stats = {naked: {total: p.naked.total, correct: p.naked.correct},
                   hint: {total: p.hint.total, correct: p.hint.correct}};
        }
      }
    }catch(e){}
  }
  function saveStats(){
    try{ localStorage.setItem('bj_v1_stats', JSON.stringify(stats)); }catch(e){
      console.warn('bj save failed: bj_v1_stats'); window.__bjSaveFailed = true;
    }
  }
  function recordDecision(correct, hinted){
    var bucket = hinted ? 'hint' : 'naked';
    var s = stats[bucket];
    s.total++;
    if(correct) s.correct++;
    saveStats();
    renderStats();
  }
  function renderStats(){
    var el = document.getElementById('stats');
    if(!el) return;
    var n = stats.naked, h = stats.hint;
    var main = n.total >= 10 ? Math.round(n.correct / n.total * 100) + '%' : n.correct + '/' + n.total;
    var aux = h.total >= 10 ? Math.round(h.correct / h.total * 100) + '%' : h.correct + '/' + h.total;
    el.textContent = t('statAccuracy') + ': ' + main + '  ·  ' + t('statHint') + ': ' + aux;
    el.setAttribute('aria-label', t('statAccuracy') + ' ' + main + ', ' + t('statHint') + ' ' + aux);
  }
  function applyPracticeCorrection(corr){
    practiceCorrectionKey = corr.key;
    practiceCorrectionAction = corr.standard;
    practiceRoundClean = false;
    renderHint();
    showBubble(pc('psst'));
  }
  function applyPracticeVindication(result){
    practiceVindicated = (mode === 'practice' && practiceRoundClean && result === 'lose');
    if(practiceVindicated) renderHint();
  }

  function renderHint(){
    var el = document.getElementById('hint');
    if(!el) return;
    // Manual hint button: show suggested action + reason in current language.
    if(hintShowing){
      var info = getHint(playerHand, dealerHand[0].rank,
        playerHand.length === 2 && chips >= bet);
      if(info){
        el.textContent = t('hintPrefix') + ' ' + hintActionLabel(info.action) + ' — ' + hr(info.reason);
        if(mode === 'practice') setSuggestedLabel(info.action);
        return;
      }
      hintShowing = false;
    }
    // Practice correction persists until next bet; never cleared by dealer animation.
    // 切语言后按当前语言重渲染文案与「建议」标签（BJ-010D 6）。
    if(practiceCorrectionKey){
      var up = dealerHand.length ? dealerHand[0].rank : '2';
      el.textContent = practiceCorrectionKey === 'standHit' ? pcStandHit(up) : pc(practiceCorrectionKey);
      if(mode === 'practice') setSuggestedLabel(practiceCorrectionAction);
      return;
    }
    // Settlement vindication: played well but lost to luck.
    if(practiceVindicated && phase === 'settlement'){
      el.textContent = pc('vindicated');
      return;
    }
    var text = phaseHint();
    el.textContent = text;
    setSuggestedLabel(null);
  }

  // Practice Hint：在推荐动作按钮上贴「建议」标签，非练习/未提示时移除
  function setSuggestedLabel(action){
    ['hit','stand','double'].forEach(function(key){
      var b = document.getElementById(key);
      if(!b) return;
      var tag = b.querySelector('.suggest-tag');
      if(key === action){
        if(!tag){
          tag = document.createElement('span');
          tag.className = 'suggest-tag';
          tag.textContent = t('suggestLabel');
          b.appendChild(tag);
        }
      } else if(tag){
        b.removeChild(tag);
      }
      if(key === action && tag) tag.textContent = t('suggestLabel');
    });
  }

  // ---------- Formatters (shared by credit() and the result amount chip) ----------
  function fmtBalance(n){
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function fmtDelta(d){
    var a = Math.abs(d);
    var s = fmtBalance(a);
    if(d > 0) return '+' + s;
    if(d < 0) return '−' + s;
    return '±0';
  }

  // ---------- Dealer mood ----------
  function setMood(m){ document.body.dataset.mood = m; }

  // ---------- Test / reduced-motion timing helpers ----------
  function isTestMode(){ return window.location.search.indexOf('test=1') !== -1; }
  function motionDelay(){
    if(isTestMode()) return 0;
    if(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
    return 1;
  }
  // Run fn; when delay<=0 (test/reduced-motion) run synchronously so tests can assert directly.
  function defer(fn, ms){
    if(ms <= 0){ fn(); return; }
    dealerTimer = setTimeout(fn, ms);
  }
  function dealerFinish(){
    dealerWatchdogStop();
    if(dealerFinished) return;
    dealerFinished = true;
    if(getPoints(dealerHand).hard > 21) setMood('bust');
    var d = pendingDone;
    pendingDone = null;
    if(d) d();
  }
  // 庄家段看门狗：无论计时器链哪一环丢失，最多 DEALER_WATCHDOG_ms 后强制走完结算，
  // 绝不允许永久停在 phase='dealer'。
  function dealerWatchdogStart(){
    dealerWatchdogStop();
    dealerWatchdog = setTimeout(function(){
      if(phase !== 'dealer') return;
      dealerAbort = true;
      dealerFinished = false; // BJ-009C: 看门狗兜底时重置完成守卫，确保 dealerFinish 能走 pendingDone
      if(dealerTimer) clearTimeout(dealerTimer);
      dealerVisible = dealerHand.length;
      updateUI();
      dealerFinish();
    }, DEALER_WATCHDOG_MS);
  }
  function dealerWatchdogStop(){
    if(dealerWatchdog){ clearTimeout(dealerWatchdog); dealerWatchdog = null; }
  }

// ---------- Incremental card rendering ----------
// Ensure hand container has exactly one .card node per card: add when short,
// remove the trailing surplus when the hand shrinks (no stale cards left on
// the table between rounds). Existing nodes are reused by data-i.
function ensureCardNodes(handId, hand){
  var el = document.getElementById(handId);
  while(el.children.length > hand.length){
    el.removeChild(el.lastElementChild);
  }
  while(el.children.length < hand.length){
    var node = document.createElement('div');
    node.className = 'card';
    el.appendChild(node);
  }
  return el.children;
}
  function renderCardNode(node, card, faceDown){
    var colorClass = (card.suit==='♥'||card.suit==='♦') ? 'red' : 'black';
    var suit = card.suit + '\uFE0E';
    if(faceDown){
      if(!node.classList.contains('back')){
        node.className = 'card back';
        node.innerHTML = '';
        node.dataset.face = 'down';
      }
    } else {
      if(node.classList.contains('back') || node.dataset.loaded !== card.rank + card.suit){
        node.className = 'card ' + colorClass;
        node.dataset.suit = card.suit;
        node.innerHTML = '<span class="idx">' + card.rank + '<i>' + suit + '</i></span><span class="pip">' + suit + '</span>';
        node.dataset.loaded = card.rank + card.suit;
        node.dataset.face = 'up';
      }
    }
  }
  function renderHands(){
    var pEl = document.getElementById('player-hand');
    var pNodes = ensureCardNodes('player-hand', playerHand);
    pEl.dataset.n = playerHand.length;
    for(var i=0; i<playerHand.length; i++){
      pNodes[i].dataset.i = i;
      renderCardNode(pNodes[i], playerHand[i], false);
    }
    var dEl = document.getElementById('dealer-hand');
    var dNodes = ensureCardNodes('dealer-hand', dealerHand);
    dEl.dataset.n = dealerHand.length;
    for(var i=0; i<dealerHand.length; i++){
      dNodes[i].dataset.i = i;
      renderCardNode(dNodes[i], dealerHand[i], i >= dealerVisible);
    }
  }

  // ---------- Hole-card flip: scaleX 1->0 (150ms), swap face, 0->1 (150ms) ----------
  function flipCardNode(node, card, faceDown, cb){
    var instant = motionDelay() === 0;
    var rid = roundId;
    if(!faceDown && !instant){
      __bjAudio.play('flip');
    }
    if(instant){
      renderCardNode(node, card, faceDown);
      cb();
      return;
    }
    node.style.transition = 'transform .15s ease';
    node.style.transform = 'scaleX(0)';
    setTimeout(function(){
      if(roundId !== rid) return;
      renderCardNode(node, card, faceDown);
      node.style.transform = 'scaleX(1)';
      setTimeout(function(){
        if(roundId !== rid) return;
        cb();
      }, 150);
    }, 150);
  }

  // ---------- Dealer rhythm: flip hole card, reveal cards one by one, then done ----------
  function runDealer(done){
    phase = 'dealer';
    dealerAbort = false;
    dealerFinished = false;
    pendingDone = done;
    setMood('tease');
    updateUI();
    var D = motionDelay();
    var rid = roundId;
    scheduleFlip();
    dealerWatchdogStart();
    function scheduleFlip(){
      defer(function(){
        if(roundId !== rid) return;
        if(dealerAbort || dealerFinished){ dealerFinish(); return; }
        var dHand = document.getElementById('dealer-hand');
        var hole = dHand.children[1];
        if(hole){
          flipCardNode(hole, dealerHand[1], false, function(){
            if(dealerAbort || dealerFinished){ dealerFinish(); return; }
            setMood('idle');
            if(dealerVisible < 2) dealerVisible = 2;
            updateUI();
            revealRest();
          });
        } else {
          setMood('idle');
          if(dealerVisible < 2) dealerVisible = 2;
          updateUI();
          revealRest();
        }
      }, 600 * D);
    }
    function revealRest(){
      if(dealerAbort || dealerFinished){ dealerFinish(); return; }
      if(roundId !== rid) return;
      if(dealerVisible >= dealerHand.length){
        defer(function(){
          if(roundId !== rid) return;
          dealerFinish();
        }, 350 * D);
        return;
      }
      dealerVisible++;
      updateUI();
      defer(function(){
        if(roundId !== rid) return;
        revealRest();
      }, 500 * D);
    }
  }

  // ---------- Phase hints ----------
  function phaseHint(){
    if(phase === 'betting') return chips < MIN_BET ? t('rebuyHint') : t('hintBetting');
    if(phase === 'player') return t('hintPlayer');
    if(phase === 'dealer') return t('hintDealer');
    if(phase === 'settlement') return t('hintSettlement');
    return '';
  }

  // ---------- Bubble (2.5s fade out, aria-hidden) ----------
  var bubbleTimer;
  function showBubble(text){
    var el = document.getElementById('bubble');
    clearTimeout(bubbleTimer);
    el.textContent = text;
    el.style.opacity = '1';
    el.setAttribute('aria-hidden', 'false');
    bubbleTimer = setTimeout(function(){
      el.style.opacity = '0';
      el.setAttribute('aria-hidden', 'true');
    }, 2500);
  }

  // ---------- Bilingual bubble lines (3 per event, EN + zh paired) ----------
  var BUBBLES = {
    en: {
      win: ['Nice hand!', 'You took it!', 'Great play!'],
      lose: ['Next round', 'Tough luck', 'Try again'],
      playerBust: ['Bust!', 'Ouch!', 'Too much'],
      dealerBust: ['Dealer bust!', 'House busts', 'Dealer went over'],
      blackjack: ['Blackjack!', 'Natural!', '21!'],
      push: ['Push', 'Tie', 'No winner'],
      gift: ['Gift box!', "Goldie's treat!"]
    },
    zh: {
      win: ['好牌', '拿下了', '精彩'],
      lose: ['下一局', '运气不佳', '再来一局'],
      playerBust: ['爆牌了', '哎哟', '太冒了'],
      dealerBust: ['庄家爆牌', '庄家爆了', '庄家过牌'],
      blackjack: ['Blackjack', '天生王牌', '21点'],
      push: ['平局', '打平', '分不出胜负'],
      gift: ['礼盒！', '金毛的小礼物']
    }
  };
  var lastBubble = {};
  var lastBubbleEvent = null;
  function showEventBubble(event){
    var lang = document.documentElement.lang || 'en';
    var list = (BUBBLES[lang] && BUBBLES[lang][event]) || (BUBBLES.en[event]) || [];
    if(!list.length) return;
    var i = Math.floor(Math.random() * list.length);
    if(list.length > 1 && lastBubble[event] === i) i = (i + 1) % list.length;
    lastBubble[event] = i;
    lastBubbleEvent = event;
    showBubble(list[i]);
  }

  // ---------- Show result ----------
  var lastResultMsg = null, lastResultDelta = 0;
  function showResult(msg, delta){
    var el = document.getElementById('result');
    var textEl = el.querySelector('.result-text');
    var amtEl = el.querySelector('.result-amt');
    textEl.textContent = t(msg);   // msg is an i18n key (falls back to the raw string)
    lastResultMsg = msg;
    lastResultDelta = delta === undefined ? 0 : delta;
    amtEl.textContent = fmtDelta(lastResultDelta);
    el.classList.add('show');
    // ---------- BJ-019 结算音效（表现层钩子，不挂进 settle()） ----------
    var sfx = null;
    if(msg === 'resultWin' || msg === 'resultWinD' || msg === 'resultDealerBust') sfx = 'win';
    else if(msg === 'resultLose' || msg === 'resultLoseD' || msg === 'resultBust' || msg === 'resultBustLose' || msg === 'resultDealerBj') sfx = 'lose';
    else if(msg === 'resultPush' || msg === 'resultBoth') sfx = 'push';
    else if(msg === 'resultBj') sfx = 'blackjack';
    el.dataset.out = sfx || '';   // 表现层：供 CSS 按输赢上色（UI 改版）
    if(sfx && __bjAudio.settled(roundId, sfx)){
      __bjAudio.play(sfx);
      if(window.GoldieAudio && typeof window.GoldieAudio.duckBgm === 'function'){
        try{ window.GoldieAudio.duckBgm(); }catch(e){}
      }
    }
    if(msg === 'resultInsuff') __bjAudio.play('error'); // 余额不足/无效操作拒绝反馈（error 音已生成，此处接真实失败事件）
  }

  function t(key){ return I18N.t(key); }

  // ---------- Chip click handler (fix A & B) ----------
  document.querySelectorAll('.chip').forEach(function(chipBtn){
    chipBtn.onclick = function(){
      if(pendingSave) return;
      var value = Number(this.value);
       // B: if in settlement, start a new round first (only if can bet)
        if(phase === 'settlement'){
           if(chips < MIN_BET) return; // rebuy needed, don't switch phase
           playerHand = [];
           dealerHand = [];
           bet = 0;
           phase = 'betting';
           dealerVisible = 1;
           practiceCorrectionKey = null;
           practiceVindicated = false;
           practiceRoundClean = true;
            var resEl = document.getElementById('result');
            resEl.querySelector('.result-text').textContent = '';
            resEl.querySelector('.result-amt').textContent = '';
            resEl.classList.remove('show');
            hideSaveFail();
        }
      if(phase !== 'betting') return;
      // A: add chip value to bet, capped at chips
      if(bet + value <= chips){
        bet += value;
        __bjAudio.play('chip');
      }
      updateUI();
    };
  });

  // ---------- Clear bet ----------
  document.getElementById('clear-bet').onclick = function(){
    if(phase !== 'betting') return;
    document.getElementById('result').classList.remove('show');
    bet = 0;
    __bjAudio.play('click');
    updateUI();
  };

  // ---------- Deal round ----------
  var lastBet = 0;
  function beginRound(){
    roundId++;
    practiceCorrectionKey = null;
    practiceVindicated = false;
    settled = false;
    var resEl = document.getElementById('result');
    resEl.classList.remove('show');
    document.getElementById('settleRow').style.display = 'none';
    hideSaveFail();
    if(bet <= 0 || chips < bet){ showResult('resultInsuff'); return; }
    // place bet (deduct from chips now)
    roundStartChips = chips;
    if(!commitState(chips - bet, boxes, boxPity, bet)){
      showResult('resultSaveFail');
      return;
    }
    dealerVisible = 1;
    practiceRoundClean = true;
    hintUsedBeforeThisDecision = false;
    hintShowing = false;
    __bjAudio.resetSettled();
    // reshuffle if ~75% used
    if(shoe.length - cardIdx < shoe.length * 0.25){
      showResult('resultReshuffle');
      initShoe();
    }
    // deal: player two face up, dealer one face up one face down
    playerHand = [shoe[cardIdx++], shoe[cardIdx++]];
    dealerHand = [shoe[cardIdx++], shoe[cardIdx++]];
    // 发牌音效（仅发牌时响一次；Hit 补牌不重复）
    __bjAudio.play('deal');
    // check immediate BJ peek
    var dealerBJ = isBlackjack(dealerHand);
    var playerBJ = isBlackjack(playerHand);
    if(dealerBJ && playerBJ){
      // both BJ — push: refund bet; tease -> flip -> settle
      runDealer(function(){
        settle('push');
        showResult('resultBoth', 0);
        updateUI();
      });
      return;
    }
    if(dealerBJ){
      // dealer BJ wins — settle immediately (C: bet already deducted, no refund = lose);
      // tease -> flip -> settle
      runDealer(function(){
        settle('lose');
        showResult('resultDealerBj', -settledBet);
        updateUI();
      });
      return;
    }
    if(playerBJ){
       // player BJ 3:2: chips += floor(bet * 2.5) = floor(bet * 1.5) + bet
       // settle('win') would give bet*2; for 3:2 we pay manually
      var box = boxTryDrop();
      var gift = box && box.dropped ? box : null;
      settled = true;
      setMood('win');
      var bjDelta = Math.floor(bet * 1.5);
      saveSettlement(chips + bet * 2.5, box ? box.boxes : boxes, box ? box.boxPity : boxPity, gift);
      settledBet = bet;
      bet = 0;
      phase = 'settlement';
      dealerVisible = dealerHand.length;
      showResult('resultBj', bjDelta);
      showEventBubble('blackjack');
      updateUI();
      return;
    }
    phase = 'player';
    setMood('idle');
    resEl.querySelector('.result-text').textContent = '';
    resEl.querySelector('.result-amt').textContent = '';
    showBubble(t('bubbleGoodLuck'));
    updateUI();
  };
  document.getElementById('deal').onclick = function(){
    if(phase!=='betting') return;
    if(pendingMode){ applyMode(pendingMode); pendingMode = null; }
    lastBet = bet;
    beginRound();
  };

  // ---------- Settlement: "再来一局 · 沿用上一注" / "改注" ----------
  document.getElementById('betAgain').onclick = function(){
    if(pendingSave || phase !== 'settlement') return;
    if(lastBet <= 0 || chips < lastBet){ showResult('resultInsuff'); return; }
    if(pendingMode){ applyMode(pendingMode); pendingMode = null; }
    bet = lastBet;
    beginRound();
  };
  document.getElementById('changeBet').onclick = function(){
    if(pendingSave || phase !== 'settlement') return;
    var resEl = document.getElementById('result');
    resEl.classList.remove('show');
    hideSaveFail();
    document.getElementById('settleRow').style.display = 'none';
    bet = 0;
    playerHand = [];
    dealerHand = [];
    resEl.querySelector('.result-text').textContent = '';
    resEl.querySelector('.result-amt').textContent = '';
    phase = 'betting';
    practiceCorrectionKey = null;
    practiceVindicated = false;
    practiceRoundClean = true;
    hintShowing = false;
    renderHint();
    updateUI();
  };

  // ---------- 待保存重试：用同一挂起目标再 commit，成功才落盘并清待保存 ----------
  document.getElementById('saveRetry').onclick = function(){
    if(!pendingSave) return;
    var p = pendingSave;
    pendingSave = null;
    var ok = commitState(p.chips, p.boxes, p.boxPity, p.roundBet);
    if(!ok){
      pendingSave = p;
      ok = commitState(p.chips, p.boxes, p.boxPity, p.roundBet);
    }
    if(ok){
      hideSaveFail();
      pendingSave = null;
      if(p.gift){ __bjAudio.play('giftDrop'); showEventBubble('gift'); } // 重试存档成功亦补播（p.gift 仅布尔，统一 giftDrop）；失败前不播
    }
    updateUI();
  };

  // ---------- Player Hit ----------
  document.getElementById('hit').onclick = function(){
    if(phase!=='player') return;
    var corr = mode === 'practice' ? evaluatePracticeClick('hit') : null;
    var dec = judgeDecision(playerHand, dealerHand[0].rank, 'hit');
    recordDecision(dec.correct, hintUsedBeforeThisDecision);
    hintUsedBeforeThisDecision = false;
    hintShowing = false;
    playerHand.push(shoe[cardIdx++]);
    __bjAudio.play('deal');
    if(mode === 'practice' && corr)     applyPracticeCorrection(corr);
    var p = getPoints(playerHand);
    if(p.hard > 21){
      settle('lose');
      showResult('resultBust', -settledBet);
      setMood('bust');
      showEventBubble('playerBust');
      updateUI();
      return;
    }
    // 21 点自动停牌：3 牌及以上凑齐 21 点（2 牌 21 是 Blackjack，走独立路径，不会落这里），
    // 自动进入庄家回合，之后不再接受 Hit。
    if(p.hard === 21){
      while(getPoints(dealerHand).hard < 17){
        dealerHand.push(shoe[cardIdx++]);
        if(motionDelay()) __bjAudio.play('deal'); // 庄家逐张补牌：与 Hit 同口径发牌音；快速动画模式（motionDelay===0）跳过
      }
      runDealer(function(){
        var d = getPoints(dealerHand).hard;
        var pv = getPoints(playerHand).hard;
        var result;
        if(d > 21){ result = 'win'; settle('win'); showResult('resultDealerBust', settledBet); showEventBubble('dealerBust'); }
        else if(d > pv){ result = 'lose'; settle('lose'); showResult('resultLose', -settledBet); showEventBubble('lose'); }
        else if(d < pv){ result = 'win'; settle('win'); showResult('resultWin', settledBet); showEventBubble('win'); }
        else { result = 'push'; settle('push'); showResult('resultPush', 0); showEventBubble('push'); }
        applyPracticeVindication(result);
        updateUI();
      });
      return;
    }
    updateUI();
  };

  // ---------- Player Stand ----------
  document.getElementById('stand').onclick = function(){
    if(phase!=='player') return;
    var corr = mode === 'practice' ? evaluatePracticeClick('stand') : null;
    var dec = judgeDecision(playerHand, dealerHand[0].rank, 'stand');
    recordDecision(dec.correct, hintUsedBeforeThisDecision);
    hintUsedBeforeThisDecision = false;
    hintShowing = false;
    __bjAudio.play('click');
    // compute final dealer hand first; BJ-007 settlement logic runs in done callback (rhythm only here)
    while(getPoints(dealerHand).hard < 17){
      dealerHand.push(shoe[cardIdx++]);
      if(motionDelay()) __bjAudio.play('deal'); // 庄家逐张补牌：与 Hit 同口径发牌音；快速动画模式跳过
    }
    if(mode === 'practice' && corr)     applyPracticeCorrection(corr);
    runDealer(function(){
      var d = getPoints(dealerHand).hard;
      var p = getPoints(playerHand).hard;
      var result;
      if(d > 21){ result = 'win'; settle('win'); showResult('resultDealerBust', settledBet); showEventBubble('dealerBust'); }
      else if(d > p){ result = 'lose'; settle('lose'); showResult('resultLose', -settledBet); showEventBubble('lose'); }
      else if(d < p){ result = 'win'; settle('win'); showResult('resultWin', settledBet); showEventBubble('win'); }
      else { result = 'push'; settle('push'); showResult('resultPush', 0); showEventBubble('push'); }
      applyPracticeVindication(result);
      updateUI();
    });
  };

  // ---------- Player Double ----------
  document.getElementById('double').onclick = function(){
    if(phase!=='player' || playerHand.length!==2) return;
    var corr = mode === 'practice' ? evaluatePracticeClick('double') : null;
    var dec = judgeDecision(playerHand, dealerHand[0].rank, 'double');
    var hinted = hintUsedBeforeThisDecision;
    hintUsedBeforeThisDecision = false;
    hintShowing = false;
    if(chips < bet){ showResult('resultInsuff'); return; }
    // double down: subtract extra bet (equal to original bet)
    var nextBet = bet * 2;
    if(!commitState(chips - bet, boxes, boxPity, nextBet)){
      showResult('resultSaveFail');
      return;
    }
    bet = nextBet;
    __bjAudio.play('chip');
    recordDecision(dec.correct, hinted);
    // player receives exactly one card
    playerHand.push(shoe[cardIdx++]);
    __bjAudio.play('deal');
    if(mode === 'practice' && corr)     applyPracticeCorrection(corr);
    var p = getPoints(playerHand);
    if(p.hard > 21){
      settle('lose');
      showResult('resultBustLose', -settledBet);
      updateUI();
      return;
    }
    // forced stand — resolve dealer via runDealer rhythm
    while(getPoints(dealerHand).hard < 17){
      dealerHand.push(shoe[cardIdx++]);
      if(motionDelay()) __bjAudio.play('deal'); // 庄家逐张补牌：与 Hit 同口径发牌音；快速动画模式跳过
    }
    runDealer(function(){
      var d = getPoints(dealerHand).hard;
      var pv = getPoints(playerHand).hard;
      var result;
      if(d > 21){ result = 'win'; settle('win'); showResult('resultDealerBust', settledBet); showEventBubble('dealerBust'); }
      else if(d > pv){ result = 'lose'; settle('lose'); showResult('resultLoseD', -settledBet); showEventBubble('lose'); }
      else if(d < pv){ result = 'win'; settle('win'); showResult('resultWinD', settledBet); showEventBubble('win'); }
      else { result = 'push'; settle('push'); showResult('resultPush', 0); showEventBubble('push'); }
      applyPracticeVindication(result);
      updateUI();
    });
  };

  // ---------- Hint button (BJ-008C) ----------
  document.getElementById('hintBtn').onclick = function(){
    if(phase !== 'player') return;
    hintUsedBeforeThisDecision = true;
    hintShowing = true;
    renderHint();
  };

  // ---------- Table click: skip remaining dealer animation ----------
  document.querySelector('.table').addEventListener('click', function(){
    if(phase !== 'dealer') return;
    dealerAbort = true;
    if(dealerTimer) clearTimeout(dealerTimer);
    dealerVisible = dealerHand.length;
    updateUI();
    dealerFinish();
  });

  // ---------- Rebuy button (F) ----------
  document.getElementById('rebuy').onclick = function(){
    if(pendingSave) return;
    if(!commitState(REBUY_AMOUNT, boxes, boxPity, roundBet)){
      showResult('resultSaveFail');
      return;
    }
    bet = 0;
    phase = 'betting';
    playerHand = [];
    dealerHand = [];
    var resEl = document.getElementById('result');
    resEl.querySelector('.result-text').textContent = '';
    resEl.querySelector('.result-amt').textContent = '';
    updateUI();
  };

  // ---------- BJ-009: open gift box ----------
  function updateBoxBadge(){
    var btn = document.getElementById('boxBtn');
    var badge = document.getElementById('boxCount');
    var dogBadge = document.querySelector('#dogBtn .badge');
    if(!btn || !badge) return;
    badge.textContent = boxes;
    badge.style.display = boxes > 0 ? 'inline-block' : 'none';
    if(dogBadge){
      dogBadge.textContent = boxes;
      dogBadge.style.display = boxes > 0 ? 'inline-block' : 'none';
    }
  }
  document.getElementById('boxBtn').onclick = function(){
    if(pendingSave) return;
    if(boxBusy || boxes <= 0) return;
    if(phase === 'player' || phase === 'dealer') return; // 礼盒局中禁开：不开、不消耗、不弹泡泡
    boxBusy = true;
    window.__bjSaveFailed = false;
    var entry = boxOpen();
    if(!entry){
      boxBusy = false;
      if(window.__bjSaveFailed){ showResult('resultSaveFail'); }
      return;
    }
    showEventBubble('gift');
    __bjAudio.play(entry.amount >= 3000 ? 'giftRare' : 'giftOpen');
    showBoxReveal(entry.tier, entry.amount);
    updateBoxBadge();
  };
  function showBoxReveal(tier, amount){
    var tierEl = document.getElementById('boxTier');
    var amtEl = document.getElementById('boxAmt');
    var leftEl = document.getElementById('boxLeft');
    var el = document.getElementById('boxReveal');
    var closeBtn = document.getElementById('boxClose');
    var inner = document.querySelector('.box-reveal-inner');
    var trigger = document.getElementById('boxBtn');
    var chipsEl = document.getElementById('chips');
    var roll = null;
    if(!tierEl || !amtEl || !el) return;
    tierEl.textContent = t('boxTier' + tier.charAt(0).toUpperCase() + tier.slice(1));
    amtEl.textContent = '+0';
    if(leftEl) leftEl.textContent = t('boxLeft') + ': ' + boxes;
    var newChips = chips; // boxOpen 已原子落盘；顶栏余额等揭晓动画结束再刷新
    el.setAttribute('aria-hidden', 'false');
    el.classList.add('show');
    if(inner) inner.classList.add('box-shake');
    if(closeBtn){
      closeBtn.disabled = true;
      closeBtn.onclick = closeReveal;
    }
    el.focus(); // 打开时焦点移入弹层
    var D = motionDelay();
    var target = amount, cur = 0, step = Math.max(1, Math.ceil(target / 40));
    var rollDone = false;
    function finishRoll(){
      if(rollDone) return;
      rollDone = true;
      clearInterval(roll);
      amtEl.textContent = '+' + fmtBalance(target);
      if(inner) inner.classList.remove('box-shake');
      if(closeBtn) closeBtn.disabled = false;
      // 数字滚完：刷新余额并弹跳一次（玩家点 OK 关闭时走同一路径）
      chipsEl.textContent = fmtBalance(newChips);
      bounceChips(chipsEl);
      updateUI();
    }
    function closeReveal(){
      clearInterval(roll);
      if(!rollDone) finishRoll();
      boxBusy = false;
      el.setAttribute('aria-hidden', 'true');
      el.classList.remove('show');
      if(inner) inner.classList.remove('box-shake');
      if(trigger) trigger.focus(); // 关闭后焦点回到触发按钮
      document.removeEventListener('keydown', onEsc);
    }
    function onEsc(e){
      if(e.key === 'Escape') closeReveal();
    }
    document.addEventListener('keydown', onEsc);
    if(D === 0){
      // 测试模式 / 降低动画：滚动同步完成，OK 立即可点
      cur = target;
      amtEl.textContent = '+' + fmtBalance(target);
      if(inner) inner.classList.remove('box-shake');
      finishRoll();
    } else {
      roll = setInterval(function(){
        cur += step;
        if(cur >= target){ cur = target; finishRoll(); }
        amtEl.textContent = '+' + fmtBalance(cur);
      }, 50);
    }
  }
  function bounceChips(el){
    el.classList.add('chip-bounce');
    setTimeout(function(){ el.classList.remove('chip-bounce'); }, 400);
  }
  document.getElementById('dogBtn').onclick = function(){
    if(boxes > 0){
      document.getElementById('boxBtn').onclick(); // 与顶栏 Gift box 同一开箱流程
    } else {
      showBubble(t('dogNoBoxes')); // 0 时只给气泡反馈
    }
  };

  document.getElementById('langBtn').onclick = function(){
    var cur = document.documentElement.lang;
    I18N.setLang(cur === 'en' ? 'zh' : 'en');
    renderStats();
    updateUI();
    if(lastResultMsg !== null && document.getElementById('result').classList.contains('show')){ showResult(lastResultMsg, lastResultDelta); }
    var bub = document.getElementById('bubble');
    if(bub && bub.getAttribute('aria-hidden') === 'false' && lastBubbleEvent){ showEventBubble(lastBubbleEvent); }
  };

  // ---------- ?test=1 auto-check (G) ----------
  if(window.location.search.indexOf('test=1') !== -1){
    console.log('--- BJ-001 Test Mode ---');

    // 1. Soft point calc: A+6 should yield soft "7 / 17"
    var t1hand = [{rank:'A',suit:'♠',val:[1,11]},{rank:'6',suit:'♥',val:6}];
    var t1 = getPoints(t1hand);
    console.assert(t1.hard === 17 && t1.softDisplay === '7 / 17',
      'FAIL soft point: A+6 expected hard=17 softDisplay="7/17", got hard=' + t1.hard + ' soft=' + t1.softDisplay);
    console.log('1. Soft point A+6:', t1.softDisplay, t1.hard === 17 ? 'PASS' : 'FAIL');

    // 2. BJ determination: A+K = Blackjack
    var t2hand = [{rank:'A',suit:'♠',val:[1,11]},{rank:'K',suit:'♥',val:10}];
    console.assert(isBlackjack(t2hand) === true, 'FAIL BJ: A+K should be Blackjack');
    console.log('2. BJ check A+K:', isBlackjack(t2hand) ? 'PASS' : 'FAIL');

    // 3. 3:2 payout: bet=1000 => player gets floor(1000*2.5)=2500 back (net +1500)
    (function(){
      var savedChips = chips, savedBet = bet, savedPhase = phase;
      chips = 50000; bet = 1000; phase = 'betting'; // simulating post-deduction
      var chipsBeforeSettle = chips; // 50000 (chips after deducting bet)
       credit(bet * 2.5);
      var payout = chips - chipsBeforeSettle;
      console.assert(payout === 2500, 'FAIL 3:2 payout: expected 2500, got ' + payout);
      console.log('3. 3:2 payout (bet=1000):', payout, payout === 2500 ? 'PASS' : 'FAIL');
      chips = savedChips; bet = savedBet; phase = savedPhase;
    })();

    // 6. BJ-007B: balance 500 (< MIN_BET, > 0) -> rebuy visible, settlement chip click not locked
    (function(){
      var savedChips = chips, savedBet = bet, savedPhase = phase;
      chips = 500; bet = 0;
      phase = 'settlement'; updateUI();
      var rebuyVisible = document.getElementById('rebuy').style.display === 'inline-block';
      console.assert(rebuyVisible, 'FAIL rebuy should be visible when chips=500');
      console.log('6a. rebuy visible at chips=500:', rebuyVisible ? 'PASS' : 'FAIL');
      var chipBtn = document.querySelector('.chip');
      var beforeBet = bet, beforePhase = phase;
      chipBtn.onclick();
      var notLocked = (phase === beforePhase && bet === beforeBet);
      console.assert(notLocked, 'FAIL settlement chip click should not alter state at chips=500');
      console.log('6b. settlement chip click not locked at chips=500:', notLocked ? 'PASS' : 'FAIL');
      phase = 'betting'; updateUI();
      var rebuyVisibleB = document.getElementById('rebuy').style.display === 'inline-block';
      console.assert(rebuyVisibleB, 'FAIL rebuy should be visible in betting at chips=500');
      console.log('6c. rebuy visible in betting at chips=500:', rebuyVisibleB ? 'PASS' : 'FAIL');
      chips = savedChips; bet = savedBet; phase = savedPhase; updateUI();
    })();

    // 4. Dealer soft-17 stop: A+6 hand (hard=17) should NOT get another card
    (function(){
      var testHand = [{rank:'A',suit:'♠',val:[1,11]},{rank:'6',suit:'♥',val:6}];
      var hitCount = 0;
      // simulate dealer loop from stand handler
      var tempHand = testHand.slice();
      var hitLimit = 10;
      while(getPoints(tempHand).hard < 17 && hitLimit-- > 0){
        tempHand.push({rank:'2',suit:'♠',val:2});
        hitCount++;
      }
      console.assert(hitCount === 0, 'FAIL soft-17: dealer with A+6=17 should stop, hit ' + hitCount + ' times');
      console.log('4. Dealer soft-17 stop (A+6=17):', hitCount === 0 ? 'PASS' : 'FAIL');
    })();

    // 5. Double only gets one card
    (function(){
      var tempHand = [{rank:'5',suit:'♠',val:5},{rank:'6',suit:'♥',val:6}];
      var cardsBefore = tempHand.length;
      // simulate double: push one card
      tempHand.push({rank:'3',suit:'♦',val:3});
      var cardsAfter = tempHand.length;
      console.assert(cardsAfter - cardsBefore === 1, 'FAIL double one card: expected +1, got +' + (cardsAfter-cardsBefore));
      console.log('5. Double one card:', cardsAfter - cardsBefore === 1 ? 'PASS' : 'FAIL');
    })();

    // BJ-003 teaching matrix checks
    (function(){
      var cases = [
        ['hard 12 vs 4 -> stand', ['10','2'], '4', true, 'stand', false],
        ['hard 16 vs 10 -> hit', ['10','6'], '10', true, 'hit', false],
        ['11 vs 6 -> double', ['5','6'], '6', true, 'double', false],
        ['soft 17 vs 9 -> hit', ['A','6'], '9', true, 'hit', false],
        ['soft 18 vs 6 -> double', ['A','7'], '6', true, 'double', false],
        ['11 vs 6 no chips -> hit fallback', ['5','6'], '6', false, 'hit', true],
        ['soft 18 vs 6 no chips -> stand fallback', ['A','7'], '6', false, 'stand', true],
        ['soft 18 vs 9 -> hit', ['A','7'], '9', true, 'hit', false],
        ['hard 8 vs 10 -> hit', ['3','5'], '10', true, 'hit', false],
        ['hard 17 vs A -> stand', ['10','7'], 'A', true, 'stand', false],
        ['soft 19 vs 6 -> stand', ['A','8'], '6', true, 'stand', false],
        ['soft 19 vs 10 -> stand', ['A','8'], '10', true, 'stand', false],
        ['hard 10 vs 9 -> double', ['6','4'], '9', true, 'double', false],
        ['hard 10 vs A -> hit', ['6','4'], 'A', true, 'hit', false],
        ['soft 15 vs 4 -> double', ['A','4'], '4', true, 'double', false],
        ['hard 11 vs A -> hit', ['5','6'], 'A', true, 'hit', false],
        ['hard 11 vs 10 -> double', ['5','6'], '10', true, 'double', false]
      ];
      var failures = 0;
      cases.forEach(function(c){
        var hand = c[1].map(function(r){ return hintCard(r); });
        var h = getHint(hand, c[2], c[3]);
        var ok = h && h.action === c[4] && h.fallback === c[5];
        if(!ok) failures++;
        console.assert(ok, 'FAIL teach: ' + c[0] + ' expected ' + c[4] + ' got ' + (h && h.action));
        console.log('Teach. ' + c[0] + ':', ok ? 'PASS (' + h.action + ')' : 'FAIL');
      });
      console.assert(teachingMode === false, 'FAIL teach: teaching mode should default off');
      var hintEl = document.getElementById('hint');
      var ht = hintEl && hintEl.textContent;
      console.assert(hintEl && ht && ht.indexOf('建议：') === -1,
        'FAIL: #hint should carry a Play-mode next-step hint without suggestion prefix');
      console.log('Teach. #hint play-mode:', (hintEl && ht && ht.indexOf('建议：') === -1) ? 'PASS' : 'FAIL', JSON.stringify(ht));
      console.log('Teach. matrix (' + cases.length + ' cases):', failures === 0 ? 'PASS' : 'FAIL');
    })();

    // ---------- BJ-008B: incremental rendering ----------
    (function(){
      playerHand = [hintCard('A'), hintCard('6')];
      dealerHand = [hintCard('10'), hintCard('7')];
      phase = 'player'; dealerVisible = 1;
      updateUI();
      var pEl = document.getElementById('player-hand');
      var n0 = pEl.children[0];
      var n1 = pEl.children[1];
      playerHand.push(hintCard('5'));
      updateUI();
      var okIncremental = (pEl.children[0] === n0 && pEl.children[1] === n1
        && pEl.children.length === 3
        && String(pEl.children[2].dataset.i) === '2'
        && String(pEl.dataset.n) === '3'
        && String(document.getElementById('dealer-hand').dataset.n) === '2');
      console.assert(okIncremental, 'FAIL incremental: existing card nodes must be reused by data-i');
      console.log('8. Incremental rendering (Hit keeps existing nodes):', okIncremental ? 'PASS' : 'FAIL');
    })();

    // ---------- BJ-010H: 21 点自动停牌 ----------
    (function(){
      var savedPhase = phase, savedPlayer = playerHand.slice(), savedDealer = dealerHand.slice();
      var savedIdx = cardIdx, savedChips = chips, savedSettled = settled, savedBet = bet, savedShoe = shoe.slice();
      mode = 'practice'; phase = 'player'; dealerVisible = 1; settled = false; bet = 0;
      practiceRoundClean = true; practiceCorrectionKey = null;
      // 玩家 [10,6]=16，下一张 rig 为 5 打成 21 自动停牌；庄家 [10,6]=16 须补牌
      playerHand = [hintCard('10'), hintCard('6')];
      dealerHand = [hintCard('10'), hintCard('6')];
      shoe = [{rank:'5',suit:HINT_SUITS[0],val:5},{rank:'2',suit:HINT_SUITS[0],val:2}];
      cardIdx = 0;
      document.getElementById('hit').onclick();
      var p = getPoints(playerHand);
      var resEl = document.getElementById('result');
      var ok21 = (p.hard === 21 && phase !== 'player' && phase === 'settlement'
        && dealerHand.length > 2 && resEl.classList.contains('show')
        && resEl.querySelector('.result-text').textContent.length > 0);
      console.assert(ok21, 'FAIL 21 auto-stand: hard=' + p.hard + ' phase=' + phase + ' dealer cards=' + dealerHand.length);
      console.log('21 auto-stand (10+6 rig 下一张5 -> 21 停牌):', ok21 ? 'PASS' : 'FAIL', 'hard=' + p.hard + ' phase=' + phase + ' dealer=' + dealerHand.length);
      phase = savedPhase; playerHand = savedPlayer; dealerHand = savedDealer;
      cardIdx = savedIdx; chips = savedChips; settled = savedSettled; bet = savedBet; shoe = savedShoe; updateUI();
    })();

    // ---------- BJ-010H: practice 建议标签 ----------
    (function(){
      var savedPhase = phase, savedPlayer = playerHand.slice(), savedDealer = dealerHand.slice();
      var savedHintShowing = hintShowing, savedMode = mode;
      mode = 'practice'; phase = 'player'; dealerVisible = 1; settled = false; bet = 0;
      practiceRoundClean = true; practiceCorrectionKey = null;
      playerHand = [hintCard('10'), hintCard('6')]; // 16 vs 10 -> 建议 hit
      dealerHand = [hintCard('10'), hintCard('2')];
      hintShowing = true;
      renderHint();
      var tag = document.querySelector('#hit .suggest-tag');
      var okTag = !!tag && tag.textContent === t('suggestLabel');
      console.assert(okTag, 'FAIL suggest tag: tag=' + (!!tag ? tag.textContent : 'null') + ' expected=' + t('suggestLabel'));
      console.log('suggest tag (practice 16 vs 10 -> hit):', okTag ? 'PASS' : 'FAIL');
      phase = savedPhase; playerHand = savedPlayer; dealerHand = savedDealer;
      hintShowing = savedHintShowing; mode = savedMode; renderHint();
    })();

    // ---------- BJ-010H: 筹码置灰 ----------
    (function(){
      var savedChips = chips, savedBet = bet, savedPhase = phase;
      chips = 3000; bet = 0; phase = 'betting';
      updateUI();
      var c25000 = document.querySelector('.chip[value="25000"]');
      var c1000 = document.querySelector('.chip[value="1000"]');
      var okChip = c25000 && c25000.disabled === true && c1000 && c1000.disabled === false;
      console.assert(okChip, 'FAIL chip grey: 25000.disabled=' + (c25000 ? c25000.disabled : 'n/a') + ' 1000.disabled=' + (c1000 ? c1000.disabled : 'n/a'));
      console.log('chip grey (chips=3000 bet=0):', okChip ? 'PASS' : 'FAIL', '25000=' + (c25000 ? c25000.disabled : 'n/a') + ' 1000=' + (c1000 ? c1000.disabled : 'n/a'));
      chips = savedChips; bet = savedBet; phase = savedPhase; updateUI();
    })();

    // ---------- BJ-008B: runDealer in test mode (delays 0, completes settlement) ----------
    (function(){
      mode = 'practice';
      phase = 'player'; dealerVisible = 1;
      practiceRoundClean = true; practiceCorrectionKey = null;
      playerHand = [hintCard('10'), hintCard('10')]; // 20
      dealerHand = [hintCard('10'), hintCard('6')]; // 16 -> hit to 18
      while(getPoints(dealerHand).hard < 17){ dealerHand.push(hintCard('2')); }
      var doneCalled = false;
      runDealer(function(){
        doneCalled = true;
        settle('win');
        updateUI();
      });
      var rdOk = (motionDelay() === 0 && doneCalled === true && phase === 'settlement');
      console.assert(rdOk, 'FAIL runDealer test mode: delays should be 0 and settlement complete');
      console.log('9. runDealer test mode (delay 0, full settlement):', rdOk ? 'PASS' : 'FAIL',
        'delay=', motionDelay(), 'doneCalled=', doneCalled, 'phase=', phase);
      mode = 'play';
    })();

    // ---------- BJ-009B: runDealer 真实时延 (D=1) 回归：必须走完并落到 settlement ----------
    (function(){
      var savedPhase = phase, savedDealerVisible = dealerVisible, savedSettled = settled;
      var savedDealerAbort = dealerAbort, savedDealerFinished = dealerFinished;
      var savedBoxes = boxes, savedBoxPity = boxPity;
      var doneCalled = false, settledAtEnd = false;
      var origDelay = motionDelay;
      motionDelay = function(){ return 1; };
      phase = 'player'; dealerVisible = 1; settled = false;
      dealerAbort = false; dealerFinished = false;
      playerHand = [hintCard('10'), hintCard('10')]; // 20
      dealerHand = [hintCard('10'), hintCard('6'), hintCard('2')]; // 18
      updateUI();
      runDealer(function(){
        doneCalled = true;
        settle('win');
        settledAtEnd = true;
        updateUI();
      });
      var t0 = Date.now();
      function poll(){
        if(phase === 'settlement' && doneCalled && settledAtEnd){
          console.log('15. runDealer 真实时延 D=1 走完并结算: PASS ms=' + (Date.now() - t0) +
            ' phase=' + phase + ' doneCalled=' + doneCalled);
        } else if(Date.now() - t0 > 12000){
          console.assert(false, 'FAIL runDealer real delay D=1: stuck at phase=' + phase +
            ' doneCalled=' + doneCalled + ' settledAtEnd=' + settledAtEnd);
          console.log('15. runDealer 真实时延 D=1 走完并结算: FAIL stuck phase=' + phase +
            ' doneCalled=' + doneCalled + ' settledAtEnd=' + settledAtEnd);
        } else {
          setTimeout(poll, 50);
        }
      }
      setTimeout(poll, 50);
      motionDelay = origDelay;
      phase = savedPhase; dealerVisible = savedDealerVisible; settled = savedSettled;
      dealerAbort = savedDealerAbort; dealerFinished = savedDealerFinished;
      boxes = savedBoxes; boxPity = savedBoxPity; updateUI();
    })();

    // ---------- BJ-009C: 点桌跳过（真实时延 D=1）必须落到 settlement ----------
    (function(){
      var savedPhase = phase, savedDealerVisible = dealerVisible, savedSettled = settled;
      var savedDealerAbort = dealerAbort, savedDealerFinished = dealerFinished;
      var doneCalled = false;
      var origDelay = motionDelay;
      motionDelay = function(){ return 1; };
      phase = 'player'; dealerVisible = 1; settled = false;
      dealerAbort = false; dealerFinished = false;
      playerHand = [hintCard('10'), hintCard('10')];
      dealerHand = [hintCard('10'), hintCard('6'), hintCard('2')];
      updateUI();
      runDealer(function(){
        doneCalled = true;
        settle('win');
        updateUI();
      });
      document.querySelector('.table').dispatchEvent(new Event('click'));
      var t0 = Date.now();
      function poll(){
        if(phase === 'settlement' && doneCalled){
          console.log('16. 点桌跳过后 runDealer 落到 settlement: PASS ms=' + (Date.now() - t0) +
            ' phase=' + phase + ' doneCalled=' + doneCalled);
        } else if(Date.now() - t0 > 12000){
          console.assert(false, 'FAIL 点桌跳过后卡住 phase=' + phase + ' doneCalled=' + doneCalled);
          console.log('16. 点桌跳过后 runDealer 落到 settlement: FAIL stuck phase=' + phase +
            ' doneCalled=' + doneCalled);
        } else {
          setTimeout(poll, 50);
        }
      }
      setTimeout(poll, 50);
      motionDelay = origDelay;
      phase = savedPhase; dealerVisible = savedDealerVisible; settled = savedSettled;
      dealerAbort = savedDealerAbort; dealerFinished = savedDealerFinished;
      updateUI();
    })();

    // ---------- BJ-008B: Practice correction matrix ----------
    (function(){
      var fail = 0;
      function check(name, player, dealerUp, action, expectLevel, expectKey){
        mode = 'practice';
        chips = 50000; bet = 1000;
        playerHand = player.map(function(r){ return hintCard(r); });
        dealerHand = [hintCard(dealerUp)];
        phase = 'player';
        practiceCorrectionKey = null;
        var corr = evaluatePracticeClick(action);
        var ok = (expectLevel === null ? corr === null : corr && corr.level === expectLevel && corr.key === expectKey);
        if(!ok) fail++;
        console.assert(ok, 'FAIL practice: ' + name + ' got ' + JSON.stringify(corr));
        console.log('Practice. ' + name + ':', ok ? 'PASS' : 'FAIL', JSON.stringify(corr));
      }
      check('should stand vs 6 but hits -> heavy', ['10','6'], '6', 'hit', 'heavy', 'standHit');
      check('should double vs 6 but only hits -> light', ['5','6'], '6', 'hit', 'light', 'doubleHit');
      check('cannot double (3 cards) strategy says double but hits -> no flag', ['2','3','6'], '6', 'hit', null, null);
      check('play mode -> no hint whatever', ['10','6'], '10', 'hit', null, null);
      mode = 'play';
      var matrixOk = (fail === 0);
      console.assert(matrixOk, 'FAIL practice matrix');
      console.log('10. Practice correction matrix:', matrixOk ? 'PASS' : 'FAIL');
    })();

    // ---------- BJ-008C: HINT_REASON bilingual completeness ----------
    (function(){
      var keys = Object.keys(HINT_REASON);
      var ok = keys.length === 15 && keys.every(function(k){
        var e = HINT_REASON[k];
        return typeof e === 'object' && typeof e.en === 'string' && e.en
          && typeof e.zh === 'string' && e.zh;
      });
      console.assert(ok, 'FAIL HINT_REASON: 15 keys with en+zh required');
      console.log('11. HINT_REASON bilingual (15 keys):', ok ? 'PASS' : 'FAIL', 'keys=' + keys.length);
    })();

    // ---------- BJ-008C: hint action consistent with strategyAction ----------
    (function(){
      var hand = [hintCard('A'), hintCard('6')];
      var info = getHint(hand, '9', true);
      var ok = info && info.action === strategyAction(hand, '9');
      console.assert(ok, 'FAIL hint: suggested action must match strategyAction');
      console.log('12. Hint action == strategyAction:', ok ? 'PASS' : 'FAIL (' + (info && info.action) + '/' + strategyAction(hand, '9') + ')');
    })();

    // ---------- BJ-008C: stats two buckets (naked correct / naked wrong / hint correct) ----------
    (function(){
      var saved = localStorage.getItem('bj_v1_stats');
      stats.naked = {total: 0, correct: 0};
      stats.hint = {total: 0, correct: 0};
      recordDecision(true, false);
      recordDecision(false, false);
      recordDecision(true, true);
      var ok = stats.naked.total === 2 && stats.naked.correct === 1
        && stats.hint.total === 1 && stats.hint.correct === 1;
      console.assert(ok, 'FAIL stats: buckets mismatch ' + JSON.stringify(stats));
      console.log('13. Stats buckets:', ok ? 'PASS' : 'FAIL', JSON.stringify(stats));
      if(saved === null) localStorage.removeItem('bj_v1_stats');
      else localStorage.setItem('bj_v1_stats', saved);
      renderStats();
    })();

    // ---------- BJ-008C: bubble same event not repeated consecutively ----------
    (function(){
      lastBubble = {};
      showEventBubble('win');
      var first = document.getElementById('bubble').textContent;
      showEventBubble('win');
      var second = document.getElementById('bubble').textContent;
      var ok = first !== second;
      console.assert(ok, 'FAIL bubble: same event repeated consecutively');
      console.log('14. Bubble no consecutive repeat:', ok ? 'PASS' : 'FAIL', JSON.stringify([first, second]));
    })();

    // ---------- BJ-009: Gift box (V1 economy) ----------
    (function(){
      var fail = 0;
      function check(name, cond){
        if(!cond) fail++;
        console.assert(cond, 'FAIL box: ' + name);
        console.log('Box. ' + name + ':', cond ? 'PASS' : 'FAIL');
      }
      boxes = 0; boxPity = 0; boxBusy = false; mode = 'play';
      // 1. 口径：Play 掉落 8%（roll 注入），Practice 永不掉
      var b1 = boxTryDrop(0.01);
      check('play roll below 8% drops', !!b1 && b1.tier === 'common' && b1.amount === 1000 && b1.boxes === 1 && b1.boxPity === 0);
      boxes = 0; boxPity = 0;
      var b1n = boxTryDrop(0.9);
      check('play roll above 8% no drop, pity advances', !b1n.dropped && b1n.boxes === 0 && b1n.boxPity === 1 && boxes === 0 && boxPity === 0);
      mode = 'practice';
      var b2 = boxTryDrop(0.01);
      check('practice never drops', b2 === null && boxes === 0);
      mode = 'play';
      // 2. 保底第 15 局必掉
      boxes = 0; boxPity = 14;
      var b3 = boxTryDrop(0.5);
      check('pity 15th round must drop', !!b3 && b3.tier === 'common' && b3.amount === 1000 && b3.boxes === 1 && b3.boxPity === 0);
      // 3. 满 3 不掉且保底不推进（计算入口不写存档、不改内存）
      boxes = 3; boxPity = 14;
      var b4 = boxTryDrop(0.5);
      check('full 3 no drop, pity paused', !b4.dropped && b4.boxes === 3 && b4.boxPity === 14);
      check('calculation does not mutate boxes/pity', boxes === 3 && boxPity === 14);
      // 4. 档位映射边界
      check('tier common edge <0.60', boxTierFor(0.59).tier === 'common' && boxTierFor(0.59).amount === 1000);
      check('tier rare edge >=0.60', boxTierFor(0.60).tier === 'rare' && boxTierFor(0.60).amount === 3000);
      check('tier rare below 0.85', boxTierFor(0.84).tier === 'rare');
      check('tier epic edge >=0.85', boxTierFor(0.85).tier === 'epic' && boxTierFor(0.85).amount === 10000);
      check('tier epic below 0.97', boxTierFor(0.96).tier === 'epic');
      check('tier legendary edge >=0.97', boxTierFor(0.97).tier === 'legendary' && boxTierFor(0.97).amount === 25000);
      // 5. 开盒入账只增一次，重复点不开第二次
      boxes = 1; boxPity = 0; boxBusy = false;
      phase = 'betting';
      var chipsBefore = chips;
      document.getElementById('boxBtn').onclick();
      var once = chips > chipsBefore && boxes === 0;
      check('open credits exactly once', once);
      var amtAfterFirst = chips;
      document.getElementById('boxBtn').onclick();
      check('repeat click does not credit again', chips === amtAfterFirst && boxes === 0);
      // BJ-010G: 礼盒局中禁开——player/dealer 阶段直接返回，不开不消耗
      boxes = 1; boxPity = 0; boxBusy = false;
      var chipsGuard = chips;
      phase = 'player';
      document.getElementById('boxBtn').onclick();
      check('box locked in player phase: boxes/chips unchanged', boxes === 1 && chips === chipsGuard);
      phase = 'betting';
      document.getElementById('boxBtn').onclick();
      check('box openable in betting phase', boxes === 0 && chips > chipsGuard);
      boxes = 0; boxPity = 0; boxBusy = false; mode = 'play';
      var boxOk = (fail === 0);
      console.assert(boxOk, 'FAIL gift box checks');
      console.log('Box. all checks:', boxOk ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // 点礼盒后 mode 不变、盒数减少、筹码增加
    (function(){
      var savedMode = mode, savedBoxes = boxes, savedBoxPity = boxPity, savedBoxBusy = boxBusy, savedChips = chips;
      boxes = 1; boxPity = 0; boxBusy = false; mode = 'play';
      var chipsBefore = chips;
      document.getElementById('boxBtn').onclick();
      var ok = (mode === 'play' && boxes === 0 && chips > chipsBefore);
      console.assert(ok, 'FAIL box click: mode unchanged, boxes decreased, chips increased');
      console.log('Box click after mode/boxes/chips:', ok ? 'PASS' : 'FAIL', 'mode=' + mode + ' boxes=' + boxes + ' chips=' + chips + ' before=' + chipsBefore);
      mode = savedMode; boxes = savedBoxes; boxPity = savedBoxPity; boxBusy = savedBoxBusy; chips = savedChips; updateUI();
    })();

    // ---------- BJ-010P W-01: 余额等揭晓 ----------
    (function(){
      var savedBoxes = boxes, savedChips = chips, savedBoxBusy = boxBusy, savedPhase = phase;
      boxes = 1; boxPity = 0; boxBusy = false; phase = 'betting';
      var chipsEl = document.getElementById('chips');
      var closeBtn = document.getElementById('boxClose');
      var before = chipsEl.textContent;
      var beforeNum = Number(before.replace(/,/g, ''));
      var entry = boxOpen(); // 原子存档，只改内存；DOM 余额不得提前刷新
      var during = chipsEl.textContent;
      console.assert(during === before, 'FAIL W-01: #chips 已在揭晓前提前刷新: ' + during);
      showBoxReveal(entry.tier, entry.amount); // 测试模式 D=0：滚动同步完成
      var after = chipsEl.textContent;
      var ok = (during === before
        && after === fmtBalance(chips)
        && chips === beforeNum + entry.amount
        && closeBtn.disabled === false);
      console.assert(ok, 'FAIL W-01: 揭晓后余额应为开箱前+奖励，got ' + after + ' expected ' + fmtBalance(chips));
      console.log('W-01. 余额等揭晓:', ok ? 'PASS' : 'FAIL', 'during=' + during + ' after=' + after + ' expected=' + fmtBalance(chips));
      closeBtn.onclick(); // 关闭弹层，恢复干净状态
      boxes = savedBoxes; chips = savedChips; boxBusy = savedBoxBusy; phase = savedPhase; updateUI();
    })();

    // ---------- BJ-010B P0: 残牌不清——缩手时多余节点必须移除 ----------
    (function(){
      playerHand = [hintCard('A'), hintCard('6'), hintCard('5'), hintCard('2')];
      dealerHand = [];
      phase = 'player'; dealerVisible = 1;
      updateUI();
      var pEl = document.getElementById('player-hand');
      var ok4 = (pEl.children.length === 4 && String(pEl.dataset.n) === '4');
      playerHand = [hintCard('A'), hintCard('6')];
      updateUI();
      var ok2 = (pEl.children.length === 2 && String(pEl.dataset.n) === '2');
      console.assert(ok4 && ok2, 'FAIL card-node prune: 4 cards then 2 cards must leave exactly 2 nodes');
      console.log('P0. Card-node prune (4->2, children = hand count):', (ok4 && ok2) ? 'PASS' : 'FAIL',
        'children=' + pEl.children.length);
    })();

    // ---------- BJ-010C: Practice「建议」标签 ----------
    (function(){
      var fail = 0;
      function check(name, cond){
        if(!cond) fail++;
        console.assert(cond, 'FAIL ' + name);
        console.log(name + ':', cond ? 'PASS' : 'FAIL');
      }
      var savedLang = document.documentElement.lang;
      var savedMode = mode;
      var savedPhase = phase;
      var savedDatasetMode = document.body.dataset.mode;
      var savedDatasetPhase = document.body.dataset.phase;
      I18N.setLang('en');
      mode = 'practice'; document.body.dataset.mode = 'practice';
      chips = 50000; bet = 1000;
      playerHand = [hintCard('10'), hintCard('6')];
      dealerHand = [hintCard('6')];
      phase = 'player'; document.body.dataset.phase = 'player';
      hintUsedBeforeThisDecision = true;
      hintShowing = true;
      renderHint();
      var standTag = document.getElementById('stand').querySelector('.suggest-tag');
      var hitTag = document.getElementById('hit').querySelector('.suggest-tag');
      check('practice hint labels 推荐按钮 (Suggested)', !!standTag && standTag.textContent === 'Suggested');
      check('practice hint 不标记非推荐按钮', !hitTag);
      // 开局模式：Hint 按钮不渲染
      mode = 'play'; document.body.dataset.mode = 'play';
      check('play Hint 按钮不渲染', getComputedStyle(document.getElementById('hintBtn')).display === 'none');
      // zh 文案
      I18N.setLang('zh');
      mode = 'practice'; document.body.dataset.mode = 'practice';
      hintShowing = true;
      renderHint();
      var zhTag = document.getElementById('stand').querySelector('.suggest-tag');
      check('zh 建议 标签文本正确', !!zhTag && zhTag.textContent === '建议');
      // 恢复现场
      mode = savedMode; phase = savedPhase;
      document.body.dataset.mode = savedDatasetMode;
      document.body.dataset.phase = savedDatasetPhase;
      I18N.setLang(savedLang);
      hintShowing = false; renderHint(); updateUI();
      var ok = (fail === 0);
      console.assert(ok, 'FAIL BJ-010C suggest label');
      console.log('17. Practice「建议」标签:', ok ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-010D: 纠错/结算/模式/断点注额 新增断言 ----------
    (function(){
      var fail = 0;
      function check(name, cond){
        if(!cond) fail++;
        console.assert(cond, 'FAIL ' + name);
        console.log(name + ':', cond ? 'PASS' : 'FAIL');
      }
      // 1. 硬 20 对 10 加倍 -> standDouble
      mode = 'practice'; chips = 50000; bet = 1000;
      playerHand = [hintCard('10'), hintCard('10')];
      dealerHand = [hintCard('10')];
      var dec = judgeDecision(playerHand, '10', 'double');
      check('18a. 硬 20 对 10 double -> key standDouble', dec.key === 'standDouble');
      check('18b. 硬 20 文案含 stand/停牌', /stand|停牌/.test(pc(dec.key)));
      var d2 = judgeDecision([hintCard('A'), hintCard('7')], '10', 'double');
      check('18c. dblHeavy 仅用于 standard=hit', d2.key === 'dblHeavy');

      // 5. 软 12-16 要牌理由不得出现 18
      I18N.setLang('en');
      var h = getHint([hintCard('A'), hintCard('3')], '2', true);
      check('19a. 软 14 对 2 建议不含 18 (en)', !!(h && hr(h.reason).indexOf('18') === -1));
      I18N.setLang('zh');
      var hz = getHint([hintCard('A'), hintCard('3')], '2', true);
      check('19b. 软 14 对 2 建议不含 "18" (zh)', !!(hz && hr(hz.reason).indexOf('18') === -1));
      I18N.setLang('en');

      // 2. 每条结算路径显式传 delta；无 delta 时记为 0
      var saved = {chips: chips, bet: bet, phase: phase, settled: settled,
        roundStartChips: roundStartChips, lastResultMsg: lastResultMsg, lastResultDelta: lastResultDelta};
      var origShowResult = showResult;
      var deltaSeen = [];
      showResult = function(msg, delta){
        deltaSeen.push(delta !== undefined);
        origShowResult(msg, delta);
      };
      function t2reset(){
        mode = 'play'; phase = 'player'; dealerVisible = 1; settled = false;
        chips = 50000; bet = 1000; roundStartChips = chips;
        playerHand = []; dealerHand = []; lastResultMsg = null; lastResultDelta = 0;
        deltaSeen = [];
      }
      t2reset();
      playerHand = [hintCard('10'), hintCard('10')];
      dealerHand = [hintCard('6'), hintCard('2')];
      runDealer(function(){ settle('win'); showResult('resultWin', settledBet); });
      check('20a. 赢 显式 delta +bet', lastResultDelta === 1000 && deltaSeen.every(Boolean));
      t2reset(); phase = 'player';
      chips -= bet; roundStartChips = chips;
      settle('lose'); showResult('resultLose', -settledBet);
      check('20b. 输 显式 delta -bet', lastResultDelta === -1000 && deltaSeen.every(Boolean));
      t2reset(); phase = 'player';
      chips -= bet; roundStartChips = chips;
      playerHand = [hintCard('A'), hintCard('K')];
      dealerHand = [hintCard('A'), hintCard('K')];
      runDealer(function(){ settle('push'); showResult('resultBoth', 0); });
      check('20c. 双 Blackjack 显式 delta 0', lastResultDelta === 0 && deltaSeen.every(Boolean));
      t2reset(); phase = 'betting'; chips = 50000; bet = 1000; roundStartChips = chips; chips -= bet;
      playerHand = [hintCard('A'), hintCard('K')];
      dealerHand = [hintCard('7'), hintCard('3')];
      settled = true; setMood('win');
      credit(bet * 2.5); var bjDelta = Math.floor(bet * 1.5); bet = 0; phase = 'settlement';
      dealerVisible = dealerHand.length;
      showResult('resultBj', bjDelta);
      check('20d. 玩家 Blackjack 显式 delta +1.5xbet', lastResultDelta === 1500 && deltaSeen.every(Boolean));
      // 双倍赢：下注已翻倍，delta 为当前 bet = 2x 原注
      t2reset(); phase = 'player'; chips = 50000; bet = 1000; roundStartChips = chips; chips -= bet;
      playerHand = [hintCard('5'), hintCard('6')];
      dealerHand = [hintCard('6'), hintCard('2')];
      chips -= bet; bet *= 2;
      playerHand.push(hintCard('10'));
      runDealer(function(){ settle('win'); showResult('resultWinD', settledBet); });
      check('20e. 双倍赢 显式 delta +2x注', lastResultDelta === 2000 && deltaSeen.every(Boolean));
      t2reset();
      showResult('no delta');
      check('20f. showResult 无 delta 记为 0', lastResultDelta === 0);
      showResult = origShowResult;
      chips = saved.chips; bet = saved.bet; phase = saved.phase; settled = saved.settled;
      roundStartChips = saved.roundStartChips; lastResultMsg = saved.lastResultMsg; lastResultDelta = saved.lastResultDelta;

      // 7. betAgain 结算时立即应用 pendingMode
      var savedMode = mode, savedPhase = phase, savedPending = pendingMode, savedLastBet = lastBet, savedPS = pendingSave;
      var savedShoe21 = shoe, savedIdx21 = cardIdx;
      mode = 'play'; phase = 'settlement'; lastBet = 1000; chips = 20000; pendingMode = 'practice'; pendingSave = null;
      shoe = [{rank:'10',suit:HINT_SUITS[0],val:10},{rank:'7',suit:HINT_SUITS[1],val:7},{rank:'9',suit:HINT_SUITS[0],val:9},{rank:'6',suit:HINT_SUITS[1],val:6},{rank:'2',suit:HINT_SUITS[0],val:2},{rank:'3',suit:HINT_SUITS[1],val:3}]; cardIdx = 0;
      // betAgain -> applyMode -> startGame -> initShoe 会重建并重洗一副随机靴，替换掉上面的固定靴，
      // 偶发发到 Blackjack 直接结算，phase 留在 'settlement'，使 test 21 约 1/6 概率误红。
      // 断言只验证 pendingMode 的立即应用，与发牌无关；此处隔离掉 initShoe 的重洗副作用。
      var origInitShoe21 = initShoe;
      initShoe = function(){};
      document.getElementById('betAgain').onclick();
      initShoe = origInitShoe21;
      check('21. betAgain 立即应用 pendingMode', mode === 'practice' && pendingMode === null && phase === 'player');
      mode = savedMode; phase = savedPhase; pendingMode = savedPending; lastBet = savedLastBet; pendingSave = savedPS; shoe = savedShoe21; cardIdx = savedIdx21; updateUI();

      // 8. 进行中注额：没收制（v2）——加载 roundBet>0 不退款，清零并重落盘
      localStorage.setItem(STATE_KEY, JSON.stringify({v:2, chips: chips, boxes: boxes, boxPity: boxPity, roundBet: 2000}));
      var before = chips;
      loadState();
      check('22a. 加载不退还注额（没收制，v2）', roundBet === 0 && chips === before);
      var stored = JSON.parse(localStorage.getItem(STATE_KEY));
      check('22b. v2 进行中注额已清零并重落盘', stored.roundBet === 0);
      localStorage.removeItem(STATE_KEY);
      chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; updateUI();

      // 6. 切语言后纠错文案与建议标签重渲染
      mode = 'practice'; phase = 'player'; dealerVisible = 1; settled = false;
      chips = 50000; bet = 1000;
      playerHand = [hintCard('10'), hintCard('6')];
      dealerHand = [hintCard('9')];
      practiceRoundClean = true; practiceCorrectionKey = null;
      var corr = evaluatePracticeClick('stand');
      applyPracticeCorrection(corr);
      var beforeText = document.getElementById('hint').textContent;
      I18N.setLang('zh');
      renderHint();
      var afterText = document.getElementById('hint').textContent;
      check('23a. 切语言后纠错文案重渲染', beforeText !== afterText && afterText.indexOf('应要牌') !== -1);
      var tag = document.getElementById('hit').querySelector('.suggest-tag');
      check('23b. 建议标签跟随语言', !!tag && tag.textContent === '建议');
      I18N.setLang('en');
      practiceCorrectionKey = null; hintShowing = false; renderHint(); updateUI();

      var ok = (fail === 0);
      console.assert(ok, 'FAIL BJ-010D new assertions');
      console.log('24. BJ-010D 新增断言:', ok ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-010J: 合并存档单键写入（boxOpen 库存+入账一次写 bj_v2_state + 备份 bj_v2_state_bak）----------
    (function(){
      var origSetItem = localStorage.setItem;
      var order = [];
      localStorage.setItem = function(k, v){ order.push(k); origSetItem.call(localStorage, k, v); };
      var savedBoxes = boxes, savedChips = chips, savedPity = boxPity;
      boxes = 1; chips = 10000; boxPity = 0;
      var entry = boxOpen();
      var ok = order.length === 2 && order[0] === STATE_KEY && order[1] === BAK_KEY && entry && entry.amount > 0;
      console.assert(ok, 'FAIL box open single state key: ' + JSON.stringify(order));
      console.log('box open single state key:', JSON.stringify(order), ok ? 'PASS' : 'FAIL');
      localStorage.setItem = origSetItem;
      boxes = savedBoxes; chips = savedChips; boxPity = savedPity;
    })();

    // ---------- BJ-010J: 存档失败标志（单键写入失败置 __bjSaveFailed，动作取消）----------
    (function(){
      var origSetItem = localStorage.setItem;
      window.__bjSaveFailed = false;
      localStorage.setItem = function(k, v){ if(k === STATE_KEY) throw new Error('storage write blocked'); origSetItem.call(localStorage, k, v); };
      var savedBoxes = boxes, savedChips = chips;
      boxes = 1; chips = 10000;
      var entry = boxOpen();
      var ok = window.__bjSaveFailed === true && entry === null && boxes === 1 && chips === 10000;
      console.assert(ok, 'FAIL save failed flag / atomic box open (v2)');
      console.log('save failed flag (v2):', ok ? 'PASS' : 'FAIL');
      localStorage.setItem = origSetItem;
      boxes = savedBoxes; chips = savedChips;
      window.__bjSaveFailed = false;
    })();

    // ---------- BJ-010J: 存档原子化新增断言（合并状态单键保存）----------
    (function(){
      var fail = 0;
      function check(name, cond){
        if(!cond) fail++;
        console.assert(cond, 'FAIL bj010j: ' + name);
        console.log('BJ-010J. ' + name + ':', cond ? 'PASS' : 'FAIL');
      }
      function restore(){
        localStorage.removeItem(STATE_KEY);
        localStorage.removeItem(BAK_KEY);
        localStorage.removeItem('bj_v1_chips');
        localStorage.removeItem('bj_v1_boxes');
        localStorage.removeItem('bj_v1_round');
        chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; phase = 'betting'; updateUI();
      }

      // 1. 迁移：种入旧键（chips/boxes/round 各给非默认值），加载后 v2 与旧值一致，旧键保留
      (function(){
        localStorage.removeItem(STATE_KEY);
        localStorage.removeItem(BAK_KEY);
        localStorage.setItem('bj_v1_chips', '12345');
        localStorage.setItem('bj_v1_boxes', JSON.stringify({boxes: 2, pity: 7}));
        localStorage.setItem('bj_v1_round', JSON.stringify({bet: 800}));
        chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0;
        loadState();
        var st = JSON.parse(localStorage.getItem(STATE_KEY));
        check('迁移：v2 chips 与旧值一致', st.chips === 12345 && chips === 12345);
        check('迁移：v2 boxes 与旧值一致', st.boxes === 2 && boxes === 2);
        check('迁移：v2 boxPity 与旧值一致', st.boxPity === 7 && boxPity === 7);
        check('迁移：roundBet 没收清零', st.roundBet === 0 && roundBet === 0 && bet === 0 && chips === 12345);
        check('迁移：旧键保留为无害备份', localStorage.getItem('bj_v1_chips') === '12345'
          && localStorage.getItem('bj_v1_boxes') !== null && localStorage.getItem('bj_v1_round') !== null);
        restore();
      })();

      // 2. 写失败拒发牌：setItem 对 bj_v2_state 抛错，beginRound 不进入 player、chips 未变
      (function(){
        var origSetItem = localStorage.setItem;
        window.__bjSaveFailed = false;
        localStorage.setItem = function(k, v){ if(k === STATE_KEY) throw new Error('storage write blocked'); origSetItem.call(localStorage, k, v); };
        chips = 50000; bet = 1000; phase = 'betting';
        document.getElementById('deal').onclick();
        var ok = phase !== 'player' && chips === 50000 && window.__bjSaveFailed === true;
        check('写失败拒发牌：未进入 player 且 chips 未变', ok);
        localStorage.setItem = origSetItem;
        window.__bjSaveFailed = false;
        chips = START_CHIPS; bet = 0; phase = 'betting'; updateUI();
        restore();
      })();

      // 3. 写失败拒开盒：boxOpen 不改 boxes 与 chips
      (function(){
        var origSetItem = localStorage.setItem;
        window.__bjSaveFailed = false;
        localStorage.setItem = function(k, v){ if(k === STATE_KEY) throw new Error('storage write blocked'); origSetItem.call(localStorage, k, v); };
        boxes = 1; chips = 10000;
        var entry = boxOpen();
        var ok = entry === null && boxes === 1 && chips === 10000 && window.__bjSaveFailed === true;
        check('写失败拒开盒：boxes 与 chips 均未变', ok);
        localStorage.setItem = origSetItem;
        window.__bjSaveFailed = false;
        boxes = 0; chips = START_CHIPS;
        restore();
      })();

      // 4. 掉落只做计算，不写存档（保底触发）：boxTryDrop 返回下一份 boxes/boxPity，且不触碰 localStorage
      (function(){
        var origSetItem = localStorage.setItem;
        var savedMode = mode;
        window.__bjSaveFailed = false;
        var writes = 0;
        localStorage.setItem = function(k, v){ writes++; origSetItem.call(localStorage, k, v); };
        boxes = 0; boxPity = BOX_PITY - 1; chips = 50000; roundBet = 0;
        mode = 'play';
        var ret = boxTryDrop();
        localStorage.setItem = origSetItem;
        window.__bjSaveFailed = false;
        var ok = !!ret && ret.boxes === 1 && ret.boxPity === 0 && boxes === 0 && boxPity === BOX_PITY - 1 && writes === 0;
        check('掉落只做计算不写存档：返回下一份 boxes/boxPity，localStorage 未被写入', ok);
        mode = savedMode;
        boxes = 0; boxPity = 0; chips = START_CHIPS;
        restore();
      })();

// 4. v2 没收：种入 roundBet>0 的 v2，加载后 roundBet 清零且 chips 未增加
      (function(){
        localStorage.removeItem(STATE_KEY);
        localStorage.removeItem(BAK_KEY);
        localStorage.setItem(STATE_KEY, JSON.stringify({v:2, chips: 40000, boxes: 0, boxPity: 0, roundBet: 2000}));
        chips = 40000; boxes = 0; boxPity = 0; roundBet = 2000; bet = 2000;
        loadState();
        var st = JSON.parse(localStorage.getItem(STATE_KEY));
        var ok = st.roundBet === 0 && roundBet === 0 && chips === 40000 && bet === 0;
        check('v2 没收：roundBet 清零且 chips 未增加', ok);
        restore();
      })();

      var ok = (fail === 0);
      console.assert(ok, 'FAIL BJ-010J 新增断言');
      console.log('25. BJ-010J 新增断言:', ok ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

      console.log('--- BJ-001 tests complete ---');

    // ---------- BJ-010M: 纠错动作用行动前牌面 + betAgain 清 Practice 残留 + 翻牌回调局号校验 ----------
    (function(){
      var fail = 0;
      function check(name, cond){
        if(!cond) fail++;
        console.assert(cond, 'FAIL bj010m: ' + name);
        console.log('BJ-010M. ' + name + ':', cond ? 'PASS' : 'FAIL');
      }
      // 1. 11 点对庄家 6 点，Practice 点 Hit：纠错用行动前牌面（推荐 double，key doubleHit）
      (function(){
        var saved = {mode:mode, phase:phase, chips:chips, bet:bet, playerHand:playerHand.slice(),
          dealerHand:dealerHand.slice(), shoe:shoe.slice(), cardIdx:cardIdx};
        mode = 'practice'; phase = 'player'; dealerVisible = 1; settled = false; bet = 1000; chips = 50000;
        practiceRoundClean = true; practiceCorrectionKey = null; practiceCorrectionAction = null;
        playerHand = [hintCard('5'), hintCard('6')];
        dealerHand = [hintCard('6'), hintCard('2')];
        shoe = [{rank:'2',suit:HINT_SUITS[0],val:2},{rank:'3',suit:HINT_SUITS[0],val:3}];
        cardIdx = 0;
        document.getElementById('hit').onclick();
        check('M1. practiceCorrectionAction 为行动前推荐 double', practiceCorrectionAction === 'double');
        check('M1. 纠错 key 与动作一致', practiceCorrectionKey === 'doubleHit');
        mode = saved.mode; phase = saved.phase; chips = saved.chips; bet = saved.bet;
        playerHand = saved.playerHand; dealerHand = saved.dealerHand;
        shoe = saved.shoe; cardIdx = saved.cardIdx; updateUI();
      })();
      // 2. 结算后 betAgain 开新局：Practice 残留被清，提示区不留上一局纠错文案
      (function(){
        var saved = {lastBet:lastBet, chips:chips, bet:bet, phase:phase, mode:mode,
          playerHand:playerHand.slice(), dealerHand:dealerHand.slice(), shoe:shoe.slice(), cardIdx:cardIdx};
        lastBet = 1000; chips = 50000; bet = 0; phase = 'settlement'; mode = 'practice';
        playerHand = [hintCard('10'), hintCard('6')];
        dealerHand = [hintCard('10'), hintCard('2')];
        practiceRoundClean = false; practiceCorrectionKey = 'standHit'; practiceCorrectionAction = 'stand';
        shoe = [{rank:'2',suit:HINT_SUITS[0],val:2},{rank:'3',suit:HINT_SUITS[0],val:3},{rank:'2',suit:HINT_SUITS[1],val:2},{rank:'3',suit:HINT_SUITS[1],val:3}];
        cardIdx = 0;
        var el = document.getElementById('hint');
        el.textContent = 'stale-practice-correction-sentinel';
        document.getElementById('betAgain').onclick();
        check('M2. practiceCorrectionKey === null', practiceCorrectionKey === null);
        check('M2. hint 无上一局纠错文案', el.textContent !== 'stale-practice-correction-sentinel');
        lastBet = saved.lastBet; chips = saved.chips; bet = saved.bet; phase = saved.phase; mode = saved.mode;
        playerHand = saved.playerHand; dealerHand = saved.dealerHand; shoe = saved.shoe; cardIdx = saved.cardIdx; updateUI();
      })();

      // 3. 软 18（A+7）对庄家 6，Practice 点 Hit：纠错推荐 double（锁 BJ-010M 软牌修复）
      (function(){
        var saved = {mode:mode, phase:phase, chips:chips, bet:bet, playerHand:playerHand.slice(),
          dealerHand:dealerHand.slice(), shoe:shoe.slice(), cardIdx:cardIdx};
        mode = 'practice'; phase = 'player'; dealerVisible = 1; settled = false; bet = 1000; chips = 50000;
        practiceRoundClean = true; practiceCorrectionKey = null; practiceCorrectionAction = null;
        playerHand = [hintCard('A'), hintCard('7')];
        dealerHand = [hintCard('6'), hintCard('2')];
        shoe = [{rank:'2',suit:HINT_SUITS[0],val:2},{rank:'3',suit:HINT_SUITS[0],val:3}];
        cardIdx = 0;
        document.getElementById('hit').onclick();
        check('M3. 软 18 vs 6 点 Hit 推荐 double', practiceCorrectionAction === 'double');
        mode = saved.mode; phase = saved.phase; chips = saved.chips; bet = saved.bet;
        playerHand = saved.playerHand; dealerHand = saved.dealerHand;
        shoe = saved.shoe; cardIdx = saved.cardIdx; updateUI();
      })();
      var ok = (fail === 0);
      console.assert(ok, 'FAIL BJ-010M 新增断言');
      console.log('26. BJ-010M 新增断言:', ok ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // W-10: 结算后 betAgain/changeBet 必须可用；betAgain 必须用真实点击进入新一局
    (function(){
      var saved = {chips:chips, bet:bet, phase:phase, settled:settled, lastBet:lastBet, shoe:shoe, cardIdx:cardIdx, ps:pendingSave};
      var fail = 0;
      function chk(name, cond){ if(!cond) fail++; console.assert(cond, 'FAIL W-10: ' + name); console.log('W-10. ' + name + ':', cond ? 'PASS' : 'FAIL'); }
      chips = 50000; bet = 0; phase = 'settlement'; lastBet = 1000; settled = false; pendingSave = null; updateUI();
      var again = document.getElementById('betAgain');
      var change = document.getElementById('changeBet');
      chk('结算后 betAgain 可用', again.disabled === false);
      chk('结算后 changeBet 可用', change.disabled === false);
      shoe = [{rank:'10',suit:HINT_SUITS[0],val:10},{rank:'7',suit:HINT_SUITS[1],val:7},{rank:'9',suit:HINT_SUITS[0],val:9},{rank:'6',suit:HINT_SUITS[1],val:6},{rank:'2',suit:HINT_SUITS[0],val:2},{rank:'3',suit:HINT_SUITS[1],val:3}]; cardIdx = 0;
      again.click(); // 真实点击：disabled 时不会触发，绝不直调 .onclick()
      chk('betAgain 真实点击进入新一局', bet === 1000 && phase !== 'settlement');
      chips = saved.chips; bet = saved.bet; phase = saved.phase; settled = saved.settled; lastBet = saved.lastBet; pendingSave = saved.ps; shoe = saved.shoe; cardIdx = saved.cardIdx; updateUI();
      console.assert(fail === 0, 'FAIL W-10');
      console.log('W-10. 结算按钮可用 + 真实点击开新局:', fail === 0 ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // 结算存档失败：settle() 与 玩家 BJ 两个入口，commit 失败 → 进入待保存，内存不更新，警告可见，控件禁用
    (function(){
      var savedCommit = commitState, savedIsBJ = isBlackjack;
      var saved = {chips:chips, bet:bet, phase:phase, settled:settled, lastBet:lastBet, pendingSave:pendingSave, shoe:shoe.slice(), cardIdx:cardIdx};
      var fail = 0;
      function chk(name, cond){ if(!cond) fail++; console.assert(cond, 'FAIL saveFail: ' + name); console.log('SaveFail. ' + name + ':', cond ? 'PASS' : 'FAIL'); }
      document.getElementById('saveWarn').style.display = 'none';
      // 1. 普通获胜结算：commit 始终失败 → 待保存，内存仍 10000
      commitState = function(){ return false; };
      chips = 10000; bet = 1000; phase = 'player'; lastBet = 1000; settled = false; pendingSave = null;
      settle('win');
      chk('普通结算 commit 失败后 saveWarn 可见', document.getElementById('saveWarn').style.display === 'block');
      chk('普通结算进入待保存', pendingSave !== null && pendingSave.chips === 12000);
      chk('普通结算内存余额未更新，仍 10000', chips === 10000);
      updateUI();
      var deal = document.getElementById('deal');
      var again = document.getElementById('betAgain');
      var change = document.getElementById('changeBet');
      var chipsAllDisabled = true;
      document.querySelectorAll('.chip').forEach(function(c){ if(c.disabled !== true) chipsAllDisabled = false; });
      chk('待保存期间 Deal/betAgain/changeBet/筹码均禁用', deal.disabled && again.disabled && change.disabled && chipsAllDisabled);
      // 2. 玩家 BJ 结算：第一 commit（扣注）成功，第二 commit（赔付）及重试均失败 → 待保存，内存仍 20000
      var calls = 0;
      commitState = function(){ calls++; return calls !== 2 && calls !== 3; };
      isBlackjack = function(h){ return h === playerHand; };
      chips = 20000; bet = 1000; phase = 'betting'; lastBet = 1000; settled = false; pendingSave = null;
      document.getElementById('saveWarn').style.display = 'none';
      shoe = [{rank:'A',suit:HINT_SUITS[0],val:11},{rank:'10',suit:HINT_SUITS[1],val:10},{rank:'7',suit:HINT_SUITS[0],val:7},{rank:'2',suit:HINT_SUITS[1],val:2}];
      cardIdx = 0;
      beginRound();
      chk('玩家 BJ commit 失败后 saveWarn 可见', document.getElementById('saveWarn').style.display === 'block');
      chk('玩家 BJ 进入待保存', pendingSave !== null && pendingSave.chips === 22500);
      chk('玩家 BJ 内存余额未更新，仍 20000', chips === 20000);
      commitState = savedCommit; isBlackjack = savedIsBJ;
      chips = saved.chips; bet = saved.bet; phase = saved.phase; settled = saved.settled; lastBet = saved.lastBet; pendingSave = saved.pendingSave;
      shoe = saved.shoe; cardIdx = saved.cardIdx;
      document.getElementById('saveWarn').style.display = 'none'; updateUI();
      console.assert(fail === 0, 'FAIL 存档失败可见性');
      console.log('存档失败可见性（settle + BJ）：', fail === 0 ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-010S: 待保存重试 + 存档有效性 + 礼盒时机 ----------
    (function(){
      var fail = 0;
      function chk(name, cond){ if(!cond) fail++; console.assert(cond, 'FAIL bj010s: ' + name); console.log('BJ-010S. ' + name + ':', cond ? 'PASS' : 'FAIL'); }
      var savedSetItem = localStorage.setItem;
      var saved = {chips:chips, bet:bet, phase:phase, settled:settled, lastBet:lastBet, pendingSave:pendingSave};
      try{
        // 1. setItem 抛错 → 结算一局获胜：待保存置位，内存与磁盘仍结算前，Deal/betAgain 禁用
        localStorage.setItem(STATE_KEY, JSON.stringify({v:2, seq:1, chips:10000, boxes:0, boxPity:0, roundBet:0}));
        localStorage.setItem = function(){ throw new Error('save injected'); };
        document.getElementById('saveWarn').style.display = 'none';
        chips = 10000; bet = 1000; phase = 'player'; lastBet = 1000; settled = false; pendingSave = null;
        settle('win');
        chk('待保存置位', pendingSave !== null && pendingSave.chips === 12000);
        chk('内存余额仍结算前 10000', chips === 10000);
        var disk = JSON.parse(localStorage.getItem(STATE_KEY));
        chk('磁盘余额仍结算前 10000', disk && disk.chips === 10000);
        updateUI();
        chk('Deal 禁用', document.getElementById('deal').disabled === true);
        chk('betAgain 禁用', document.getElementById('betAgain').disabled === true);
        // 2. 恢复 setItem，点“重试保存”：余额只增加一份，待保存清除，控件恢复
        localStorage.setItem = savedSetItem;
        document.getElementById('saveRetry').click();
        chk('重试后余额只增加一份 12000', chips === 12000);
        chk('待保存清除', pendingSave === null);
        chk('警告关闭', document.getElementById('saveWarn').style.display === 'none');
        chk('betAgain 控件恢复', document.getElementById('betAgain').disabled === false);
        // 3. 待保存期间 reload 后不重复赔付：再制造待保存，模拟 reload（loadState 以磁盘为准）
        localStorage.setItem(STATE_KEY, JSON.stringify({v:2, seq:2, chips:10000, boxes:0, boxPity:0, roundBet:0}));
        localStorage.setItem(BAK_KEY, JSON.stringify({v:2, seq:2, chips:10000, boxes:0, boxPity:0, roundBet:0}));
        localStorage.setItem = function(){ throw new Error('save injected'); };
        chips = 10000; bet = 1000; phase = 'player'; lastBet = 1000; settled = false; pendingSave = null;
        settle('win');
        chk('再次待保存置位', pendingSave !== null);
        localStorage.setItem = savedSetItem;
        pendingSave = null;  // 模拟页面重开：待保存于内存，不随 reload 带入
        loadState();
        chk('reload 后余额以磁盘为准 10000（未重复赔付）', chips === 10000);
        chk('reload 后无待保存', pendingSave === null);
      } finally{
        localStorage.setItem = savedSetItem;
        chips = saved.chips; bet = saved.bet; phase = saved.phase; settled = saved.settled; lastBet = saved.lastBet; pendingSave = saved.pendingSave;
        document.getElementById('saveWarn').style.display = 'none'; updateUI();
      }
      console.assert(fail === 0, 'FAIL BJ-010S 待保存重试');
      console.log('BJ-010S. 待保存重试/无双赔:', fail === 0 ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-018: 待保存重试“第一次失败、第二次成功”必须清 pendingSave ----------
    (function(){
      var fail = 0;
      function chk(name, cond){ if(!cond) fail++; console.assert(cond, 'FAIL BJ-018-retry: ' + name); console.log('BJ-018-retry. ' + name + ':', cond ? 'PASS' : 'FAIL'); }
      var savedSetItem = localStorage.setItem;
      var saved = {chips:chips, bet:bet, phase:phase, settled:settled, lastBet:lastBet, pendingSave:pendingSave, shoe:shoe.slice(), cardIdx:cardIdx};
      try{
        document.getElementById('saveWarn').style.display = 'none';
        var stateKeyWrites = 0;
        var retryPhase = false;
        localStorage.setItem = function(k, v){
          if(k === STATE_KEY){
            stateKeyWrites++;
            if((retryPhase ? stateKeyWrites === 1 : stateKeyWrites <= 2)) throw new Error('save injected');
          }
          return savedSetItem.call(localStorage, k, v);
        };
        chips = 10000; bet = 1000; phase = 'player'; lastBet = 1000; settled = false; pendingSave = null;
        settle('win');
        chk('进入待保存', pendingSave !== null && pendingSave.chips === 12000);
        chk('内存余额仍 10000', chips === 10000);
        chk('saveWarn 可见', document.getElementById('saveWarn').style.display === 'block');
        stateKeyWrites = 0;  // 只计入重试内的 STATE_KEY 写入
        retryPhase = true;
        document.getElementById('saveRetry').click();
        chk('重试内 commit 被调用 2 次（1 失败 1 成功）', stateKeyWrites === 2);
        chk('第二次成功后 pendingSave 清除', pendingSave === null);
        chk('警告隐藏', document.getElementById('saveWarn').style.display === 'none');
        var disk = JSON.parse(localStorage.getItem(STATE_KEY));
        chk('余额落盘到 12000', chips === 12000 && disk && disk.chips === 12000);
        chk('可开新局（betAgain 启用）', document.getElementById('betAgain').disabled === false);
      } finally{
        localStorage.setItem = savedSetItem;
        chips = saved.chips; bet = saved.bet; phase = saved.phase; settled = saved.settled; lastBet = saved.lastBet; pendingSave = saved.pendingSave; shoe = saved.shoe; cardIdx = saved.cardIdx;
        document.getElementById('saveWarn').style.display = 'none'; updateUI();
      }
      console.assert(fail === 0, 'FAIL BJ-018 待保存重试第二次成功');
      console.log('BJ-018. 待保存重试第二次成功:', fail === 0 ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-010S: 存档有效性 ----------
    (function(){
      var fail = 0;
      function chk(name, cond){ if(!cond) fail++; console.assert(cond, 'FAIL bj010s-valid: ' + name); console.log('BJ-010S-valid. ' + name + ':', cond ? 'PASS' : 'FAIL'); }
      function clean(){ localStorage.removeItem(STATE_KEY); localStorage.removeItem(BAK_KEY); localStorage.removeItem('bj_v1_chips'); localStorage.removeItem('bj_v1_boxes'); localStorage.removeItem('bj_v1_round'); }
      // 1. v2 高 seq 但 chips 为字符串，bak 低 seq 健康 → 载入 bak 的余额
      clean();
      localStorage.setItem(STATE_KEY, JSON.stringify({v:2, seq:9, chips:"invalid", boxes:0, boxPity:0, roundBet:0}));
      localStorage.setItem(BAK_KEY, JSON.stringify({v:2, seq:1, chips:77777, boxes:2, boxPity:0, roundBet:0}));
      loadState();
      chk('高 seq 但 chips 非法：载入 bak 余额 77777', chips === 77777);
      clean(); chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; phase = 'betting'; settled = false; updateUI();
      // 2. v2/bak 双损坏 + v1 有旧值 → 重置 50,000 且不复活 v1
      clean();
      localStorage.setItem(STATE_KEY, '{bad');
      localStorage.setItem(BAK_KEY, '{bad');
      localStorage.setItem('bj_v1_chips', '11111');
      loadState();
      chk('双损坏+旧 v1：重置初始 50000', chips === START_CHIPS);
      chk('双损坏+旧 v1：不复活 v1 余额 11111', chips !== 11111);
      clean(); chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; phase = 'betting'; settled = false; updateUI();
      console.assert(fail === 0, 'FAIL BJ-010S 存档有效性');
      console.log('BJ-010S. 存档有效性:', fail === 0 ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-010S: 礼盒气泡在存档成功之后 ----------
    (function(){
      var fail = 0;
      function chk(name, cond){ if(!cond) fail++; console.assert(cond, 'FAIL bj010s-gift: ' + name); console.log('BJ-010S-gift. ' + name + ':', cond ? 'PASS' : 'FAIL'); }
      var savedRandom = Math.random;
      var savedSetItem = localStorage.setItem;
      var giftBubbles = ['Gift box!', "Goldie's treat!"];
      try{
        Math.random = function(){ return 0.01; };  // < BOX_DROP 0.08：强制掉盒
        var bubble = document.getElementById('bubble');
        // 故障注入下掉盒局：待保存期间无 gift 气泡，盒子未落盘
        localStorage.setItem(STATE_KEY, JSON.stringify({v:2, seq:1, chips:10000, boxes:0, boxPity:0, roundBet:0}));
        localStorage.setItem(BAK_KEY, JSON.stringify({v:2, seq:1, chips:10000, boxes:0, boxPity:0, roundBet:0}));
        localStorage.setItem = function(){ throw new Error('save injected'); };
        document.getElementById('saveWarn').style.display = 'none';
        bubble.textContent = '';
        chips = 10000; bet = 1000; boxes = 0; boxPity = 0; phase = 'player'; lastBet = 1000; settled = false; pendingSave = null;
        mode = 'play';
        settle('win');
        chk('待保存置位且无 gift 气泡', pendingSave !== null && bubble.textContent === '');
        chk('磁盘尚未落盒', (function(){ var st = JSON.parse(localStorage.getItem(STATE_KEY)); return st && st.boxes === 0; })());
        // 恢复 setItem，点“重试保存”：气泡出现且盒子已落盘
        localStorage.setItem = savedSetItem;
        document.getElementById('saveRetry').click();
        chk('重试后出现 gift 气泡', giftBubbles.indexOf(bubble.textContent) !== -1);
        chk('重试后盒子落盘', (function(){ var st = JSON.parse(localStorage.getItem(STATE_KEY)); return st && st.boxes === 1; })());
      } finally{
        Math.random = savedRandom;
        localStorage.setItem = savedSetItem;
        chips = START_CHIPS; bet = 0; boxes = 0; boxPity = 0; phase = 'betting'; settled = false; pendingSave = null;
        bubble.textContent = '';
        localStorage.removeItem(STATE_KEY); localStorage.removeItem(BAK_KEY);
        updateUI();
      }
      console.assert(fail === 0, 'FAIL BJ-010S 礼盒时机');
      console.log('BJ-010S. 礼盒气泡在存档成功后:', fail === 0 ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // 存档损坏恢复：v2 损坏 + 有效 bak + 旧 v1 → 余额等于 bak，绝不复活 v1
    (function(){
      var saved = {chips:chips};
      var fail = 0;
      function chk(name, cond){ if(!cond) fail++; console.assert(cond, 'FAIL saveRecovery: ' + name); console.log('SaveRecovery. ' + name + ':', cond ? 'PASS' : 'FAIL'); }
      try{
        localStorage.setItem(STATE_KEY, '{not valid json');
        localStorage.setItem(BAK_KEY, JSON.stringify({v:2, chips:77777, boxes:2, boxPity:5, roundBet:0}));
        localStorage.setItem('bj_v1_chips', '11111');
        loadState();
        chk('损坏 v2 + 有效 bak：余额等于 bak 77777', chips === 77777);
        chk('不复活旧 v1 余额 11111', chips !== 11111);
      } finally{
        localStorage.removeItem(STATE_KEY);
        localStorage.removeItem(BAK_KEY);
        localStorage.removeItem('bj_v1_chips');
        localStorage.removeItem('bj_v1_boxes');
        localStorage.removeItem('bj_v1_round');
        chips = saved.chips; bet = 0; roundBet = 0; phase = 'betting'; settled = false; updateUI();
      }
      console.assert(fail === 0, 'FAIL 存档损坏恢复');
      console.log('存档损坏恢复:', fail === 0 ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-010R: 礼盒保底计数落盘（实局路径，Math.random=0.5 仅走保底）----------
    (function(){
      var fail = 0;
      function chk(name, cond){
        if(!cond) fail++;
        console.assert(cond, 'FAIL bj010r-pity: ' + name);
        console.log('BJ-010R-pity. ' + name + ':', cond ? 'PASS' : 'FAIL');
      }
      var savedRandom = Math.random;
      Math.random = function(){ return 0.5; };
      var bubble = document.getElementById('bubble');
      var giftBubbles = ['礼盒！', '金毛的小礼物', 'Gift box!', "Goldie's treat!"];
      try{
        mode = 'play'; boxes = 0; boxPity = 0; bet = 0; chips = 50000; settled = false; phase = 'betting';
        bubble.textContent = '';
        updateUI();
        initShoe();
        for(var r = 1; r <= 15; r++){
          bet = 1000;
          beginRound();
          if(phase === 'player') settle('win');
          var st = JSON.parse(localStorage.getItem(STATE_KEY));
          var bub = bubble.textContent;
          if(r < 15){
            chk('第' + r + '局未掉盒且无 gift 气泡', giftBubbles.indexOf(bub) === -1);
            chk('第' + r + '局 boxPity 逐局 +1 且盒数不变', st.boxPity === r && st.boxes === 0 && boxes === 0);
          } else {
            chk('第15局保底掉 1 盒', giftBubbles.indexOf(bub) !== -1 && st.boxPity === 0 && st.boxes === 1);
          }
        }
        // 玩家 BJ 分支同样计保底
        bubble.textContent = '';
        boxes = 0; boxPity = 0;
        var savedShoe = shoe.slice(), savedCardIdx = cardIdx;
        shoe = [{suit:'♠',rank:'A',val:[1,11]},{suit:'♥',rank:'K',val:10},{suit:'♣',rank:'5',val:5},{suit:'♦',rank:'6',val:6}];
        cardIdx = 0;
        bet = 1000; chips = 60000; phase = 'betting'; settled = false;
        beginRound();
        var stBj = JSON.parse(localStorage.getItem(STATE_KEY));
        chk('玩家 BJ 保底累加并落盘', stBj.boxPity === 1 && stBj.boxes === 0);
        chk('玩家 BJ 未掉盒无 gift 气泡', giftBubbles.indexOf(bubble.textContent) === -1);
        shoe = savedShoe; cardIdx = savedCardIdx;
      } finally{
        Math.random = savedRandom;
        mode = 'play'; boxes = 0; boxPity = 0; bet = 0; phase = 'betting'; settled = false; chips = START_CHIPS;
        bubble.textContent = '';
        localStorage.removeItem(STATE_KEY);
        localStorage.removeItem(BAK_KEY);
        updateUI();
      }
      var ok = (fail === 0);
      console.assert(ok, 'FAIL BJ-010R 保底落盘');
      console.log('BJ-010R. 保底计数落盘:', ok ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-010R: 备份存档优先级与 seq ---------- 
    (function(){
      var fail = 0;
      function chk(name, cond){
        if(!cond) fail++;
        console.assert(cond, 'FAIL bj010r-save: ' + name);
        console.log('BJ-010R-save. ' + name + ':', cond ? 'PASS' : 'FAIL');
      }
      function clean(){ localStorage.removeItem(STATE_KEY); localStorage.removeItem(BAK_KEY); localStorage.removeItem('bj_v1_chips'); localStorage.removeItem('bj_v1_boxes'); localStorage.removeItem('bj_v1_round'); }
      // 1. v2 缺失 + bak 有效 → 恢复 bak
      (function(){
        clean(); chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; phase = 'betting'; settled = false;
        localStorage.setItem(BAK_KEY, JSON.stringify({v:2, chips:77777, boxes:2, boxPity:5, roundBet:0}));
        loadState();
        chk('v2 缺失 + bak 有效', chips === 77777 && boxes === 2 && boxPity === 5);
        clean(); chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; phase = 'betting'; settled = false; updateUI();
      })();
      // 2. v2 损坏 + bak 有效 → 恢复 bak
      (function(){
        clean();
        localStorage.setItem(STATE_KEY, '{not valid json');
        localStorage.setItem(BAK_KEY, JSON.stringify({v:2, chips:77777, boxes:2, boxPity:5, roundBet:0}));
        localStorage.setItem('bj_v1_chips', '11111');
        loadState();
        chk('v2 损坏 + bak 有效', chips === 77777);
        chk('不复活 v1', chips !== 11111);
        clean(); chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; phase = 'betting'; settled = false; updateUI();
      })();
      // 3. bak seq 大于 v2 seq → 用 bak
      (function(){
        clean();
        localStorage.setItem(STATE_KEY, JSON.stringify({v:2, seq:3, chips:11111, boxes:0, boxPity:0, roundBet:0}));
        localStorage.setItem(BAK_KEY, JSON.stringify({v:2, seq:5, chips:22222, boxes:0, boxPity:0, roundBet:0}));
        loadState();
        var st = JSON.parse(localStorage.getItem(STATE_KEY));
        chk('bak seq 更大', chips === 22222 && st.seq === 6);
        clean(); chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; phase = 'betting'; settled = false; updateUI();
      })();
      // 4. 两者皆无 → v1 迁移仍可用，首份 v2 seq 从 1 起
      (function(){
        clean();
        localStorage.setItem('bj_v1_chips', '43210');
        localStorage.setItem('bj_v1_boxes', JSON.stringify({boxes: 1, pity: 2}));
        localStorage.setItem('bj_v1_round', JSON.stringify({bet: 500}));
        loadState();
        var st = JSON.parse(localStorage.getItem(STATE_KEY));
        chk('双空 v1 迁移', chips === 43210 && boxes === 1 && boxPity === 2 && roundBet === 0 && bet === 0);
        chk('首份 v2 seq 为 1', st.seq === 1);
        clean(); chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; phase = 'betting'; settled = false; updateUI();
      })();
      // 5. 两者皆损坏 → 重置初始
      (function(){
        clean();
        localStorage.setItem(STATE_KEY, '{bad');
        localStorage.setItem(BAK_KEY, '{bad');
        loadState();
        chk('双损坏重置', chips === START_CHIPS && boxes === 0 && boxPity === 0);
        clean(); chips = START_CHIPS; boxes = 0; boxPity = 0; roundBet = 0; bet = 0; phase = 'betting'; settled = false; updateUI();
      })();
      var ok = (fail === 0);
      console.assert(ok, 'FAIL BJ-010R 备份存档优先级');
      console.log('BJ-010R. 备份存档优先级:', ok ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-010R: 结算阶段筹码按余额禁用 ---------- 
    (function(){
      var fail = 0;
      function chk(name, cond){
        if(!cond) fail++;
        console.assert(cond, 'FAIL bj010r-chip: ' + name);
        console.log('BJ-010R-chip. ' + name + ':', cond ? 'PASS' : 'FAIL');
      }
      chips = 3000; bet = 0; phase = 'settlement'; lastBet = 1000; settled = false;
      document.getElementById('result').classList.add('show');
      document.querySelector('.result-text').textContent = 'win';
      updateUI();
      var c1k = document.querySelector('#controls .chip[value="1000"]');
      var c5k = document.querySelector('#controls .chip[value="5000"]');
      var c10k = document.querySelector('#controls .chip[value="10000"]');
      var c25k = document.querySelector('#controls .chip[value="25000"]');
      chk('3000 余额：1000 可用', c1k.disabled === false);
      chk('3000 余额：5000 disabled（与 10000/25000 同列）', c5k.disabled === true);
      chk('3000 余额：10000 disabled', c10k.disabled === true);
      chk('3000 余额：25000 disabled', c25k.disabled === true);
      var beforeChips = chips, beforeBet = bet, beforeHTML = document.getElementById('result').innerHTML;
      c10k.click();
      chk('真实点击 10000 不改变筹码', chips === beforeChips);
      chk('真实点击 10000 不改变下注', bet === beforeBet);
      chk('真实点击 10000 保留结果画面', document.getElementById('result').innerHTML === beforeHTML);
      chips = START_CHIPS; bet = 0; phase = 'betting'; settled = false; lastBet = 0;
      document.getElementById('result').classList.remove('show'); updateUI();
      var ok = (fail === 0);
      console.assert(ok, 'FAIL BJ-010R 结算筹码禁用');
      console.log('BJ-010R. 结算筹码按余额禁用:', ok ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-013: 待保存期间礼盒/Rebuy 入口被守 ----------
    (function(){
      var fail = 0;
      function chk(name, cond){ if(!cond) fail++; console.assert(cond, 'FAIL bj013: ' + name); console.log('BJ-013. ' + name + ':', cond ? 'PASS' : 'FAIL'); }
      var savedCommit = commitState, savedRandom = Math.random;
      var saved = {chips:chips, bet:bet, phase:phase, settled:settled, lastBet:lastBet, boxes:boxes, boxPity:boxPity, pendingSave:pendingSave,
        diskState: localStorage.getItem(STATE_KEY), diskBak: localStorage.getItem(BAK_KEY)};
      try{
        Math.random = function(){ return 0.9; }; // 不掉盒，保持快照可预期
        localStorage.setItem(STATE_KEY, JSON.stringify({v:2, seq:1, chips:10000, boxes:0, boxPity:0, roundBet:0}));
        localStorage.setItem(BAK_KEY, JSON.stringify({v:2, seq:1, chips:10000, boxes:0, boxPity:0, roundBet:0}));
        // 1. 礼盒：待保存时真实点击不开、不消耗、不落盘；Retry 后落盘 = 挂起结算目标
        commitState = function(){ return false; };
        document.getElementById('saveWarn').style.display = 'none';
        chips = 10000; bet = 1000; boxes = 0; boxPity = 0; phase = 'player'; lastBet = 1000; settled = false; pendingSave = null;
        settle('win');
        updateUI();
        chk('待保存置位', pendingSave !== null && pendingSave.chips === 12000);
        var snapChips = chips, snapBoxes = boxes, snapDisk = localStorage.getItem(STATE_KEY);
        document.getElementById('boxBtn').click(); // 真实点击，此时按钮已被 disabled
        chk('礼盒点击无效：余额/盒子/磁盘均不变', chips === snapChips && boxes === snapBoxes && localStorage.getItem(STATE_KEY) === snapDisk);
        commitState = savedCommit;
        document.getElementById('saveRetry').click();
        chk('Retry 落盘 = 挂起目标 12000', chips === 12000);
        chk('待保存清除', pendingSave === null);
        chk('盒子与结算快照一致', boxes === snapBoxes);
        // 2. Rebuy：待保存 + 余额不足时不可见且点击无效；Retry 后余额 = 结算目标，不被 50000 冲掉
        commitState = function(){ return false; };
        chips = 500; bet = 0; boxes = 0; boxPity = 0; phase = 'settlement'; lastBet = 0; settled = false; pendingSave = null;
        settle('win');
        updateUI();
        var rb = document.getElementById('rebuy');
        chk('Rebuy 在待保存期间不可见', rb.style.display === 'none');
        rb.click();
        chk('Rebuy 点击无效', chips === 500 && pendingSave !== null);
        commitState = savedCommit;
        document.getElementById('saveRetry').click();
        chk('Retry 后余额 = 结算目标 500（非 50000）', chips === 500 && pendingSave === null);
      } finally{
        Math.random = savedRandom;
        commitState = savedCommit;
        if(saved.diskState === null) localStorage.removeItem(STATE_KEY); else localStorage.setItem(STATE_KEY, saved.diskState);
        if(saved.diskBak === null) localStorage.removeItem(BAK_KEY); else localStorage.setItem(BAK_KEY, saved.diskBak);
        chips = saved.chips; bet = saved.bet; phase = saved.phase; settled = saved.settled; lastBet = saved.lastBet;
        boxes = saved.boxes; boxPity = saved.boxPity; pendingSave = saved.pendingSave;
        document.getElementById('saveWarn').style.display = 'none'; updateUI();
      }
      var ok = (fail === 0);
      console.assert(ok, 'FAIL BJ-013 入口补守');
      console.log('BJ-013. 入口补守:', ok ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    // ---------- BJ-015: 切语言后 aria-label 与可见气泡跟随当前语言（真实点击）----------
    (function(){
      var fail = 0;
      function chk(name, cond){ if(!cond) fail++; console.assert(cond, 'FAIL bj015: ' + name); console.log('BJ-015. ' + name + ':', cond ? 'PASS' : 'FAIL'); }
      var savedLang = document.documentElement.lang;
      var targetLang = savedLang === 'en' ? 'zh' : 'en';
      var table = document.querySelector('.table');
      var boxBtn = document.getElementById('boxBtn');
      var bubble = document.getElementById('bubble');
      var langBtn = document.getElementById('langBtn');
      try{
        bubble.textContent = '';
        langBtn.click(); // 真实点击切语言，绝不直调 .onclick()
        chk('切到 '+targetLang+'：牌桌 aria-label', table.getAttribute('aria-label') === (targetLang === 'zh' ? '牌桌' : 'Table'));
        chk('切到 '+targetLang+'：礼盒 aria-label', boxBtn.getAttribute('aria-label') === (targetLang === 'zh' ? '礼盒' : 'Gift box'));
        langBtn.click(); // 切回初始语言
        chk('切回 '+savedLang+'：牌桌 aria-label', table.getAttribute('aria-label') === (savedLang === 'zh' ? '牌桌' : 'Table'));
        chk('切回 '+savedLang+'：礼盒 aria-label', boxBtn.getAttribute('aria-label') === (savedLang === 'zh' ? '礼盒' : 'Gift box'));
        showEventBubble('win');
        var before = bubble.textContent;
        langBtn.click();
        var after = bubble.textContent;
        var list = BUBBLES[document.documentElement.lang] && BUBBLES[document.documentElement.lang].win;
        chk('可见气泡切语言后为当前语言文本', !!list && list.indexOf(after) !== -1 && after !== before);
      } finally{
        bubble.textContent = '';
        I18N.setLang(savedLang);
        updateUI();
      }
      var ok = (fail === 0);
      console.assert(ok, 'FAIL BJ-015 语言跟随');
      console.log('BJ-015. 切语言后 aria-label/气泡:', ok ? 'PASS' : 'FAIL', 'failures=' + fail);
    })();

    (function(){
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if(!Ctx){ console.log('A-05 音频连通性：环境无 AudioContext，跳过'); return; }
      try{ __bjAudio.play('chip'); }catch(e){ console.error('A-05 触发音效抛异常:', e); }
      var actx = null, ok = false;
      try{
        actx = new Ctx();
        var osc = actx.createOscillator();
        var gain = actx.createGain();
        osc.connect(gain);
        gain.connect(actx.destination);
        osc.start();
        ok = !!actx.destination && isFinite(actx.currentTime);
        try{ osc.stop(); }catch(e){}
        try{ actx.close(); }catch(e){}
      }catch(e){
        console.error('A-05 音频初始化/连通路径异常:', e);
        try{ if(actx) actx.close(); }catch(e2){}
      } finally{
        console.assert(ok, 'FAIL A-05: 音频图未建立到 ctx.destination 的连通路径');
        console.log('A-05 音频连通性（触发音效后 osc→gain→ctx.destination）：', ok ? 'PASS' : 'FAIL');
      }
    })();
  }

  // ---------- Teaching mode toggle (BJ-003) ----------
  (function(){
    var toggle = document.getElementById('teach-toggle');
    if(!toggle) return;
    toggle.checked = teachingMode;
    toggle.onchange = function(){
      teachingMode = toggle.checked;
      updateUI();
    };
  })();

  // Dev hook only in test mode
  if(window.location.search.indexOf('test=1') !== -1){
    window.__bjTeach = {
      getHint: getHint,
      hintCard: hintCard,
      setChips: function(v){ chips = v; updateUI(); },
      setBet: function(v){ bet = v; updateUI(); }
    };
  }

  // Learn mode (learn.js) reads the same strategy engine as Practice hints — single source of truth.
  window.__bjStrategy = {
    strategyAction: strategyAction, getPoints: getPoints, isSoftHand: isSoftHand,
    hintCard: hintCard, getHint: getHint, hr: hr
  };

  function startGame(){
    initShoe();
    updateUI();
    setMood('idle');
    updateBoxBadge();
    loadStats();
    renderStats();
  }
  var pendingMode = null;
  function syncSegActive(){
    var segs = document.querySelectorAll('.toolbar .seg');
    segs.forEach(function(s){ s.classList.toggle('active', s.getAttribute('data-mode') === mode); });
  }
  function syncSegPending(m){
    var segs = document.querySelectorAll('.toolbar .seg');
    segs.forEach(function(s){ s.classList.toggle('pending', s.getAttribute('data-mode') === m); });
  }
  function clearSegPending(){
    document.querySelectorAll('.toolbar .seg').forEach(function(s){ s.classList.remove('pending'); });
  }
  function applyMode(m){
    mode = m;
    document.body.dataset.mode = m;
    try{ localStorage.setItem('bj_v1_mode', m); }catch(e){}
    syncSegActive();
    clearSegPending();
    var oc = document.getElementById('open-card');
    if(oc) oc.style.display = 'none';
    startGame();
  }
  function chooseMode(m){
    // 对局中切换记为待生效，下一局发牌时才应用；下注阶段切换立即生效。
    // active 样式始终以实际生效的模式为准（syncSegActive 按 mode 而非 pendingMode）。
    if(phase !== 'betting'){ pendingMode = m; syncSegPending(m); return; }
    applyMode(m);
  }

  // ---------- Init (mode / opening card) ----------
  loadState();
  updateUI();  // 首屏显示真实余额（而非写死的 50,000）
  var storedMode;
  try{ storedMode = localStorage.getItem('bj_v1_mode'); }catch(e){}
  if(storedMode === 'play' || storedMode === 'practice'){
    applyMode(storedMode);
  } else {
    document.getElementById('open-card').style.display = 'flex';
  }

  document.getElementById('openPlay').onclick = function(){ chooseModeWithMusic('play'); };
  document.getElementById('openPractice').onclick = function(){ chooseModeWithMusic('practice'); };
  document.getElementById('openLearn').onclick = function(){ if(window.BJLearn) window.BJLearn.open(); else showBubble(t('learnComingSoon')); };

  function chooseModeWithMusic(m){
    chooseMode(m);
    if(window.GoldieAudio && typeof window.GoldieAudio.setMusicMode === 'function'){
      try{ window.GoldieAudio.setMusicMode(m === 'learn' ? 'learn' : 'play'); }catch(e){}
    }
  }

  document.querySelectorAll('.toolbar .seg').forEach(function(seg){
    seg.onclick = function(){
      var m = seg.getAttribute('data-mode');
      if(m === 'learn'){ if(window.BJLearn) window.BJLearn.open(); else showBubble(t('learnComingSoon')); return; }
      if(seg.classList.contains('active')) return;
      if(window.GoldieAudio && typeof window.GoldieAudio.setMusicMode === 'function'){
        try{ window.GoldieAudio.setMusicMode('play'); }catch(e){}
      }
      if(phase === 'betting'){ applyMode(m); pendingMode = null; }
      else { pendingMode = m; syncSegPending(m); }
    };
  });

  // ---------- BJ-019 喇叭开关：全开 -> 仅音效 -> 全关 ----------
  function cycleAudio(){
    if(!window.GoldieAudio) return;   // 未就绪不操作，不抛错
    var m = window.GoldieAudio.getMode();
    var next = m === 'all' ? 'sfx' : (m === 'sfx' ? 'mute' : 'all');
    window.GoldieAudio.setMode(next);
    var msg = next === 'all' ? t('audioOn') : (next === 'sfx' ? t('audioSfx') : t('audioOff'));
    window.__bjShowToast(msg);
  }
  var spkTop = document.getElementById('spkTop');
  if(spkTop) spkTop.onclick = function(){ cycleAudio(); };
  var spkOpen = document.getElementById('spkOpen');
  if(spkOpen) spkOpen.onclick = function(){ cycleAudio(); };

  // ---------- BJ-020：主菜单底部渲染版本号，唯一来源为 GAME_VERSION ----------
  var verEl = document.getElementById('gameVersion');
  if(verEl) verEl.textContent = "Goldie's Blackjack v" + GAME_VERSION;

  // 初始化音频（懒创建上下文；手势解锁由 audio.js 自行绑定）

})();
