(function(){
  var STORAGE_KEY = 'bj_v1_lang';
  var I18N = {
    en: {
      brand: "Goldie's Blackjack",
      chips: "Chips",
      dealer: "Dealer",
      player: "Player",
      bet: "Bet",
      deal: "Deal",
      hit: "Hit",
      stand: "Stand",
      double: "Double",
      clear: "Clear",
      chip1000: "1000",
      chip5000: "5000",
      chip10000: "10K",
      chip25000: "25K",
      rebuy: "Rebuy 50,000",
      modePlay: "Play",
      modePractice: "Practice",
      langEn: "EN",
      langZh: "中",
      hintBetting: "Place your bet, then Deal",
      rebuyHint: "Out of chips — tap Rebuy 50,000 to keep playing",
      hintPlayer: "Hit, Stand or Double",
      hintDealer: "Dealer playing…",
      hintSettlement: "New round — place your bet",
      resultBj: "Blackjack! Pays 3:2",
      resultWin: "You win!",
      resultWinD: "You win double!",
      resultLose: "Dealer wins",
      resultBust: "Bust!",
      resultDealerBust: "Dealer bust!",
      resultDealerBj: "Dealer Blackjack!",
      resultPush: "Push",
      resultBoth: "Both Blackjack — Push!",
      resultInsuff: "Insufficient chips",
      resultReshuffle: "Reshuffling shoe…",
      resultSaveFail: "Save failed — your result is kept. Tap Retry save.",
      resultBustLose: "Bust! You lose",
      resultLoseD: "Dealer wins (double)",
      bubbleGoodLuck: "Good luck!",
      bubbleWin: "Nice hand!",
      bubbleLose: "Next round",
      bubblePush: "Push",
      felt: "4 decks • Dealer stands on all 17s • Blackjack pays 3:2 • No split / insurance / surrender",
      slogan: "A good dog. A fair game.",
      sloganCn: "",
      audioOn: "Sound on",
      audioSfx: "SFX only",
      audioOff: "Sound off",
      sub: "Pick a mode: Play = real deal; Practice = teaching hints on every decision; Learn = lessons and quizzes.",
      openPlay: "Play",
      openPractice: "Practice",
      modeLearn: "Learn",
      learnComingSoon: "Learning module coming soon",
      hintBtn: "Hint",
      hintPrefix: "Hint:",
      suggestLabel: "Suggested",
      statAccuracy: "Decision accuracy",
      statHint: "Hint-assisted",
      boxBtn: "Gift box",
      tableLabel: "Table",
      boxClose: "OK",
      boxTierCommon: "Common",
      boxTierRare: "Rare",
      boxTierEpic: "Epic",
      boxTierLegendary: "Legendary",
      hitSub: "Take another card",
      standSub: "Stand pat",
      doubleSub: "Double your bet",
      betAgain: "Play again · Same bet",
      changeBet: "Change bet",
      boxLeft: "Boxes left",
      betForfeited: "Unfinished round — bet forfeited",
      saveRetry: "Retry save",
      saveUnsaved: "Unsaved",
      saveRecovered: "Save recovered from backup",
      saveReset: "Save reset to defaults",
      dogLabel: "Goldie the dealer dog",
      dogNoBoxes: "No gift boxes left"
    },
    zh: {
      brand: "金毛 21 点",
      chips: "筹码",
      dealer: "庄家",
      player: "玩家",
      bet: "下注",
      deal: "发牌",
      hit: "要牌",
      stand: "停牌",
      double: "双倍",
      clear: "清除",
      chip1000: "1000",
      chip5000: "5000",
      chip10000: "10K",
      chip25000: "25K",
      rebuy: "重新买入 50,000",
      modePlay: "开局",
      modePractice: "练习局",
      modeLearn: "学习",
      learnComingSoon: "学习模块即将推出",
      langEn: "EN",
      langZh: "中",
      hintBetting: "下注后点发牌",
      rebuyHint: "筹码不够了 — 点 Rebuy 50,000 补充筹码继续玩",
      hintPlayer: "要牌、停牌或双倍",
      hintDealer: "庄家出牌中…",
      hintSettlement: "新一轮，下注后发牌",
      resultBj: "Blackjack 3:2",
      resultWin: "你赢了",
      resultWinD: "你赢了双倍",
      resultLose: "庄家赢了",
      resultBust: "爆牌了",
      resultDealerBust: "庄家爆牌",
      resultDealerBj: "庄家 Blackjack",
      resultPush: "平局",
      resultBoth: "双双 Blackjack，平局",
      resultInsuff: "筹码不足",
      resultReshuffle: "正在重洗牌…",
      resultSaveFail: "存档失败——结果已保留，点『重试保存』",
      resultBustLose: "爆牌了，你输了",
      resultLoseD: "庄家赢了（双倍）",
      bubbleGoodLuck: "祝好运",
      bubbleWin: "好牌",
      bubbleLose: "下一局",
      bubblePush: "平局",
      felt: "4 副牌 • 庄家停于所有 17 点 • Blackjack 赔 3:2 • 无分牌 / 保险 / 投降",
      slogan: "A good dog. A fair game.",
      sloganCn: "好狗狗，公平牌局。",
      audioOn: "声音开",
      audioSfx: "仅音效",
      audioOff: "声音关",
      sub: "选择模式：开局 = 正常对局；练习局 = 每步给出教学建议；学习 = 课程与选择题。",
      openPlay: "实战",
      openPractice: "练习",
      hintBtn: "提示",
      hintPrefix: "建议：",
      suggestLabel: "建议",
      statAccuracy: "决策正确率",
      statHint: "提示辅助",
      boxBtn: "礼盒",
      tableLabel: "牌桌",
      boxClose: "确定",
      boxTierCommon: "普通",
      boxTierRare: "稀有",
      boxTierEpic: "史诗",
      boxTierLegendary: "传说",
      hitSub: "再要一张",
      standSub: "停牌不再要",
      doubleSub: "双倍下注",
      betAgain: "再来一局 · 沿用上一注",
      changeBet: "改注",
      boxLeft: "剩余盒子",
      betForfeited: "上一局未完成，注额已没收",
      saveRetry: "重试保存",
      saveUnsaved: "未保存",
      saveRecovered: "存档已从备份恢复",
      saveReset: "存档已重置为初始值",
      dogLabel: "庄家狗金毛",
      dogNoBoxes: "没有礼盒了"
    }
  };
  var current = 'en';
  function t(key){
    var entry = I18N[current] && I18N[current][key];
    return entry === undefined ? key : entry;
  }
  function loadLang(){
    try{
      var stored = localStorage.getItem(STORAGE_KEY);
      if(stored === 'en' || stored === 'zh') current = stored;
    }catch(e){}
  }
  function setLang(lang){
    if(lang !== 'en' && lang !== 'zh') return;
    current = lang;
    document.documentElement.lang = lang;
    document.body.dataset.lang = lang;
    try{ localStorage.setItem(STORAGE_KEY, lang); }catch(e){}
    refresh();
  }
  function refresh(){
    document.querySelectorAll('[data-i18n]:not([data-i18n-attr])').forEach(function(el){
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-attr]').forEach(function(el){
      var key = el.getAttribute('data-i18n');
      if(!key) return;
      el.setAttribute(el.getAttribute('data-i18n-attr'), t(key));
    });
    var lb = document.getElementById('langBtn');
    if(lb) lb.textContent = current === 'en' ? '中' : 'EN';
  }
  loadLang();
  setLang(current);
  window.I18N = { t: t, setLang: setLang, refresh: refresh };
})();
