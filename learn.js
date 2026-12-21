/* Goldie's Blackjack — Learn mode (lessons, quiz drills, strategy chart, mistake book).
 * Full-screen layer on top of the table; never touches game state, chips or the Practice stats.
 * Strategy answers come from the game's own engine (window.__bjStrategy), so Learn, Practice hints and
 * the chart can never disagree. Progress is stored under its own key: bj_v1_learn. */
(function(){
  var G = window.__bjStrategy;
  var root = document.getElementById('learn');
  if(!G || !root) return;

  // ---------- Constants ----------
  var STORE_KEY = 'bj_v1_learn';
  var DAILY_GOAL = 10, SET_SIZE = 10, MASTER_STREAK = 2;
  var UPS = ['2','3','4','5','6','7','8','9','10','A'];
  var ROW_KEYS = ['h8','h9','h10','h11','h12','h13','h14','h15','h16','h17','s13','s14','s15','s16','s17','s18','s19'];
  var ALL_IDS = [];
  ROW_KEYS.forEach(function(k){ UPS.forEach(function(u){ ALL_IDS.push(k + '|' + u); }); });
  var SUIT = {s:'♠︎', h:'♥︎', d:'♦︎', c:'♣︎'};
  var TEN_FACES = ['10','J','Q','K'];
  var DEALER_BUST = {'2':35,'3':37,'4':40,'5':43,'6':42,'7':26,'8':24,'9':23,'10':21,'A':12}; // S17, multi-deck, %
  var DOG = {idle:'assets/dealer/dealer-idle.webp', tease:'assets/dealer/dealer-tease.webp', win:'assets/dealer/dealer-win.webp', bust:'assets/dealer/dealer-bust.webp'};

  // ---------- UI strings ----------
  var T = {
    zh: {
      title:'学习', play:'实战', practice:'练习', learn:'学习', lang:'EN', langLabel:'Switch to English',
      goalLeft:function(n){ return '今天的目标：10 道题，还差 ' + n + ' 道。先上一课，再做题，记得最牢。'; },
      goalDone:'今天的目标完成了！想继续的话，再来一组也行。',
      mastery:'基本策略掌握度', masteredOf:function(a,b){ return '已掌握 ' + a + ' / ' + b + ' 个决策点'; },
      tToday:'今日题数', tStreak:'连对', tAcc:'决策正确率', tWrong:'错题本',
      lessons:'课程', done:'已完成', doing:'进行中', locked:'完成上一课后解锁', minutes:function(n){ return '约 ' + n + ' 分钟'; },
      stepOf:function(a,b){ return '第 ' + a + ' / ' + b + ' 步'; },
      lessonN:function(n){ return '第 ' + n + ' 课'; },
      chart:'速查表', startDrill:'开始选择题', reviewWrong:function(n){ return '复习错题（' + n + '）'; },
      back:'返回', exit:'退出', prev:'上一步', next:'下一步', finish:'完成课程',
      dealerUp:'庄家明牌', yourHand:'你的手牌', dealerHand:'庄家的牌', weak:'弱牌', strong:'强牌',
      hard:'硬', soft:'软', reco:'建议',
      qOf:function(a,b){ return '第 ' + a + ' / ' + b + ' 题'; },
      streak:'连对', whatDo:'你会怎么做？', showHint:'看提示', hintNote:'已用提示：本题不计入掌握度',
      hit:'要牌', stand:'停牌', double:'双倍', hitSub:'再发 1 张', standSub:'轮到庄家', doubleSub:'×2 · 仅 1 张',
      right:'答对了！', wrongT:'差一点', youPicked:'你选了：', correctIs:'正确：',
      logged:'已记入错题本', cleared:'已从错题本移除', nextQ:'下一题', seeResult:'查看结果',
      stdPlay:function(d){ return d + ' 的标准打法（对庄家明牌）'; }, legend:'H 要牌 · S 停牌 · D 双倍',
      dealerBustCtx:function(u,p){ return '庄家明牌 ' + u + '，约 ' + p + '% 会自己爆牌。'; },
      yourBustCtx:function(t,p){ return '你有硬 ' + t + '，再要一张约 ' + p + '% 会爆牌。'; },
      chartTitle:'策略速查表', chartSub:'4 副牌 · 庄家 17 点停牌 · 无分牌', chartCorner:'手牌 \\ 庄家',
      secHard:'硬牌', secSoft:'软牌（带 A）',
      rowH8:'8 以下', rowH13:'13–16', rowH17:'17+', rowS23:'A,2 A,3', rowS45:'A,4 A,5', rowS6:'A,6', rowS7:'A,7', rowS8:'A,8+',
      sumTitle:'这一组做完了', sumScore:function(a,b){ return a + ' / ' + b + ' 题答对'; },
      sumBest:'本组最长连对', sumWrong:'新记入错题本', sumAgain:'再来一组', sumHome:'回学习首页',
      sumGood:'很稳！', sumOk:'不错，错题本里的再看看。', sumLow:'没关系，先看看速查表和课程。',
      locked2:'未解锁',
      saveFail:'进度没存上，可稍后再试'
    },
    en: {
      title:'Learn', play:'Play', practice:'Practice', learn:'Learn', lang:'中', langLabel:'切换到中文',
      goalLeft:function(n){ return 'Today’s goal: 10 questions — ' + n + ' to go. Lesson first, then quiz: it sticks best.'; },
      goalDone:'Today’s goal is done! Another set is always welcome.',
      mastery:'Basic strategy mastery', masteredOf:function(a,b){ return a + ' of ' + b + ' decision spots mastered'; },
      tToday:'Today', tStreak:'Streak', tAcc:'Accuracy', tWrong:'Mistakes',
      lessons:'Lessons', done:'Done', doing:'In progress', locked:'Finish the previous lesson to unlock', minutes:function(n){ return '~' + n + ' min'; },
      stepOf:function(a,b){ return 'Step ' + a + ' / ' + b; },
      lessonN:function(n){ return 'Lesson ' + n; },
      chart:'Cheat sheet', startDrill:'Start quiz', reviewWrong:function(n){ return 'Review mistakes (' + n + ')'; },
      back:'Back', exit:'Exit', prev:'Back', next:'Next', finish:'Finish lesson',
      dealerUp:'Dealer upcard', yourHand:'Your hand', dealerHand:'Dealer’s cards', weak:'weak', strong:'strong',
      hard:'Hard', soft:'Soft', reco:'Best',
      qOf:function(a,b){ return 'Question ' + a + ' / ' + b; },
      streak:'Streak', whatDo:'What would you do?', showHint:'Hint', hintNote:'Hint used: this one won’t count toward mastery',
      hit:'Hit', stand:'Stand', double:'Double', hitSub:'Take 1 card', standSub:'Dealer plays', doubleSub:'×2 · 1 card only',
      right:'Correct!', wrongT:'Close one', youPicked:'You chose: ', correctIs:'Best: ',
      logged:'Added to mistakes', cleared:'Removed from mistakes', nextQ:'Next', seeResult:'See results',
      stdPlay:function(d){ return 'Standard play for ' + d + ' (by dealer upcard)'; }, legend:'H hit · S stand · D double',
      dealerBustCtx:function(u,p){ return 'Dealer showing ' + u + ' busts about ' + p + '% of the time.'; },
      yourBustCtx:function(t,p){ return 'With hard ' + t + ', one more card busts you about ' + p + '% of the time.'; },
      chartTitle:'Strategy cheat sheet', chartSub:'4 decks · Dealer stands on 17 · No split', chartCorner:'Hand \\ Dealer',
      secHard:'Hard hands', secSoft:'Soft hands (with an Ace)',
      rowH8:'8 or less', rowH13:'13–16', rowH17:'17+', rowS23:'A,2 A,3', rowS45:'A,4 A,5', rowS6:'A,6', rowS7:'A,7', rowS8:'A,8+',
      sumTitle:'Set complete', sumScore:function(a,b){ return a + ' / ' + b + ' correct'; },
      sumBest:'Longest streak this set', sumWrong:'New mistakes logged', sumAgain:'Another set', sumHome:'Back to Learn',
      sumGood:'Rock solid!', sumOk:'Nice — give the mistakes another look.', sumLow:'No worries — check the cheat sheet and lessons.',
      locked2:'Locked',
      saveFail:'Progress not saved, try again later'
    }
  };

  // ---------- Lessons (bilingual). `expect` = what the game's strategy engine must say for that example. ----------
  // Cards are "<rank><suit>" with suit s/h/d/c.
  var LESSONS = [
    { id:'points', min:3,
      title:{zh:'点数与软牌', en:'Counting and soft hands'},
      sub:{zh:'A 为什么既是 1 又是 11', en:'Why an Ace is both 1 and 11'},
      steps:[
        { title:{zh:'J、Q、K 都算 10 点', en:'J, Q and K all count as 10'},
          bubble:{zh:'数牌按面值，人头牌都是 10。', en:'Number cards count face value; face cards are 10.'},
          body:{zh:'2 到 10 按牌面算，J、Q、K 都是 10 点，所以 10 点牌（10/J/Q/K）占了整副牌的 4/13。庄家和你都按这个数。', en:'2–10 count face value and J, Q, K are all 10, so ten-value cards (10/J/Q/K) are 4 of every 13 cards.'},
          facts:[{b:'2–10',s:{zh:'按牌面',en:'face value'}},{b:'J Q K',s:{zh:'都是 10',en:'all 10'}},{b:'A',s:{zh:'1 或 11',en:'1 or 11'}}],
          dealer:['9c'], hand:['Kh','7s'], expect:'stand' },
        { title:{zh:'软牌：A 当 11 也不爆', en:'Soft hand: the Ace can be 11 safely'},
          bubble:{zh:'A+6 是软 17，放心再拿一张。', en:'Ace + 6 is soft 17 — take a card safely.'},
          body:{zh:'A 算 11 而不爆牌，这手牌就叫“软牌”。A+6 是软 17：再拿任何一张牌都不会爆，因为 A 可以退回 1 点。所以软 17 可以放心改进。', en:'When an Ace can count as 11 without busting, the hand is “soft”. Ace + 6 is soft 17: any one extra card is safe, because the Ace can drop back to 1.'},
          dealer:['10c'], hand:['Ah','6s'], expect:'hit' },
        { title:{zh:'软牌会变硬', en:'Soft hands turn hard'},
          bubble:{zh:'A 变成 1 点后，就没有兜底了。', en:'Once the Ace counts as 1, the safety net is gone.'},
          body:{zh:'A+6 再拿一张 9：如果 A 算 11 就是 26，爆了，所以 A 自动变成 1，总共硬 16。从这一刻起它是硬牌，再要牌就可能爆。', en:'Ace + 6 + 9: counting the Ace as 11 gives 26, so it drops to 1 and the hand is hard 16. From here a hit can bust.'},
          dealer:['10c'], hand:['Ah','6s','9d'], expect:'hit' },
        { title:{zh:'Blackjack 赔 3:2', en:'Blackjack pays 3:2'},
          bubble:{zh:'A 加 10 点牌，开局就拿下！', en:'Ace plus a ten — a perfect start!'},
          body:{zh:'头两张牌是 A 加 10 点牌就是 Blackjack，赔 3:2：下注 10,000 赢 15,000。庄家也是 Blackjack 则平局。', en:'An Ace plus a ten-value card on your first two cards is Blackjack and pays 3:2: bet 10,000, win 15,000. If the dealer also has Blackjack it is a push.'},
          facts:[{b:'3:2',s:{zh:'10,000 → +15,000',en:'10,000 → +15,000'}},{b:'=',s:{zh:'双方 BJ 平局',en:'both BJ = push'}}],
          dealer:['6d'], hand:['As','Kh'], noReco:true, caption:{zh:'Blackjack！', en:'Blackjack!'} }
      ] },
    { id:'dealer', min:3,
      title:{zh:'庄家的强牌与弱牌', en:'Dealer strong and weak upcards'},
      sub:{zh:'看明牌，判断庄家会不会爆', en:'Read the upcard to judge a dealer bust'},
      steps:[
        { title:{zh:'庄家没得选', en:'The dealer has no choices'},
          bubble:{zh:'我只按规则走。', en:'I just follow the rules.'},
          body:{zh:'庄家 16 点及以下必须要牌，17 点及以上必须停牌，软 17 也停牌。所以庄家的结果只取决于他的明牌和运气。', en:'The dealer must hit 16 or less and must stand on 17 or more — soft 17 included. So the outcome depends only on the upcard and luck.'},
          dealer:['Ah','6c'], noPlayer:true, caption:{zh:'软 17：庄家停牌', en:'Soft 17: dealer stands'} },
        { title:{zh:'2–6 是弱牌', en:'2–6 are weak upcards'},
          bubble:{zh:'我的 6 很容易爆哦。', en:'My 6 busts a lot.'},
          body:{zh:'庄家明牌是 2 到 6 时，他经常要牌要到爆：明牌 6 约 42% 爆牌。你手里硬 12 时，只对 4–6 停牌，对 2、3 要牌。', en:'With a 2–6 upcard the dealer often hits himself into a bust — a 6 busts about 42% of the time. With hard 12, stand only against 4–6; hit against 2 and 3.'},
          facts:[{b:'2–6',s:{zh:'爆牌率约 35–43%',en:'busts ~35–43%'}}],
          dealer:['6d'], hand:['Kh','2s'], expect:'stand' },
        { title:{zh:'7–A 是强牌', en:'7–A are strong upcards'},
          bubble:{zh:'我多半能做到 17 以上。', en:'I usually reach 17 or more.'},
          body:{zh:'明牌 7 到 A 时庄家大多能做成 17–21，只有约 12–26% 会爆。这时你的 12–16 停牌基本打不过他，长期来看要牌更好。', en:'With 7 through Ace the dealer usually makes 17–21 and busts only about 12–26% of the time. Standing on 12–16 rarely beats that, so hitting is the better long-run play.'},
          facts:[{b:'7–9',s:{zh:'爆牌率约 23–26%',en:'busts ~23–26%'}},{b:'10',s:{zh:'约 21%',en:'~21%'}},{b:'A',s:{zh:'约 12%',en:'~12%'}},{b:'口径',s:{zh:'以上为公开统计的无条件爆牌率；本对局在玩家行动前已查庄家黑杰克，实战条件概率不同',en:'Unconditional public bust statistics above; this game checks dealer Blackjack before the player acts, so in-hand conditional odds differ.'}}],
          dealer:['10c'], hand:['Kh','6s'], expect:'hit' },
        { title:{zh:'一句话记住', en:'The one-line rule'},
          bubble:{zh:'看我的明牌再决定！', en:'Check my upcard first!'},
          body:{zh:'庄家弱（2–6）：你有 13–16 就停牌，等他爆。庄家强（7–A）：你有 13–16 就要牌，别指望他爆。', en:'Dealer weak (2–6): with 13–16, stand and wait for the bust. Dealer strong (7–A): with 13–16, hit — don’t count on a bust.'},
          dealer:['5h'], hand:['Kd','3s'], expect:'stand' }
      ] },
    { id:'double', min:4,
      title:{zh:'什么时候双倍', en:'When to double'},
      sub:{zh:'把好牌的注翻倍', en:'Press your advantage'},
      steps:[
        { title:{zh:'双倍的规则', en:'How doubling works'},
          bubble:{zh:'只在前两张牌时可以双倍。', en:'Doubling is for your first two cards only.'},
          body:{zh:'拿到头两张牌后，可以双倍下注，但只再拿 1 张牌就必须停下。需要余额够再押一份原注。', en:'After your first two cards you may double your bet — but you receive exactly one more card. You need enough chips to match the bet.'},
          facts:[{b:{zh:'前 2 张',en:'First 2'},s:{zh:'才能双倍',en:'cards only'}},{b:'×2',s:{zh:'加注等于原注',en:'bet matches original'}},{b:{zh:'1 张',en:'1 card'},s:{zh:'双倍后只再发 1 张',en:'then you stand'}}],
          dealer:['6d'], hand:['5h','6s'], expect:'double' },
        { title:{zh:'11 点，双倍的黄金点位', en:'11: the golden doubling spot'},
          bubble:{zh:'11 点，放心双倍！', en:'11 — double without fear!'},
          body:{zh:'再拿一张 10 点牌（约 31%）就是 21，而且这一张牌不可能让你爆牌。硬 11 对庄家明牌 2–10 都双倍；对 A 稍微保守，本游戏教练建议先要牌。', en:'Any ten-value card (about 31%) makes 21, and no single card can bust you. Double hard 11 against 2–10; against an Ace the in-game coach is a little more careful and says hit.'},
          dealer:['9c'], hand:['5h','6s'], expect:'double' },
        { title:{zh:'10 点：对 2–9 双倍', en:'10: double against 2–9'},
          bubble:{zh:'庄家不是 10 或 A，就可以双倍。', en:'Unless I show a 10 or Ace, double.'},
          body:{zh:'硬 10 很容易变成 20。庄家明牌 2–9 时双倍；庄家是 10 或 A（强牌，他的 21 也多）时只要牌。', en:'Hard 10 easily becomes 20. Double against 2–9; against a 10 or Ace the dealer is too strong, so just hit.'},
          dealer:['5d'], hand:['4h','6s'], expect:'double' },
        { title:{zh:'9 点：只对 3–6 双倍', en:'9: double only against 3–6'},
          bubble:{zh:'9 点要等庄家够弱才双倍。', en:'With 9, wait for a really weak dealer.'},
          body:{zh:'硬 9 只有在庄家明牌 3 到 6（最弱的几张）时双倍；对 2 或 7 以上，普通要牌就好。', en:'Double hard 9 only when the dealer shows 3–6, the weakest cards. Against a 2 or 7+, a plain hit is enough.'},
          dealer:['6h'], hand:['4h','5c'], expect:'double' }
      ] },
    { id:'hard', min:4,
      title:{zh:'硬 12–16 的取舍', en:'Hard 12–16'},
      sub:{zh:'最难受的一档牌', en:'The most uncomfortable hands'},
      steps:[
        { title:{zh:'硬 12：只对 4–6 停牌', en:'Hard 12: stand only against 4–6'},
          bubble:{zh:'12 点只有 10 点牌会爆你。', en:'Only a ten-value card busts a 12.'},
          body:{zh:'硬 12 再要一张，只有 10 点牌（约 31%）会爆。庄家明牌 4–6 最弱，停牌；对 2、3 和 7 以上，要牌。', en:'Hitting hard 12 busts only on a ten-value card (about 31%). Stand against the weakest 4–6; hit against 2, 3 and 7+.'},
          dealer:['6d'], hand:['Kh','2s'], expect:'stand' },
        { title:{zh:'13–16 对弱牌：停牌', en:'13–16 vs weak: stand'},
          bubble:{zh:'让他先爆。', en:'Let me bust first.'},
          body:{zh:'硬 15 再要一张约 54% 爆牌，而庄家明牌 2–6 经常自己爆。停牌，赌他爆。', en:'Hard 15 busts about 54% of the time on a hit, while a 2–6 dealer often busts himself. Stand and let him.'},
          facts:[{b:'13',s:{zh:'要牌爆 38%',en:'hit busts 38%'}},{b:'14',s:{zh:'46%',en:'46%'}},{b:'15',s:{zh:'54%',en:'54%'}},{b:'16',s:{zh:'62%',en:'62%'}}],
          dealer:['4h'], hand:['Kd','5s'], expect:'stand' },
        { title:{zh:'13–16 对强牌：要牌', en:'13–16 vs strong: hit'},
          bubble:{zh:'这很难受，但要牌长期更好。', en:'It hurts, but hitting is better long run.'},
          body:{zh:'庄家明牌 7–A 时，停在 15 多半输。要牌虽然可能爆，但长期结果比停牌好。', en:'Against 7–A, sitting on 15 mostly loses. Hitting can bust, but it does better than standing in the long run.'},
          dealer:['10d'], hand:['9h','6c'], expect:'hit' },
        { title:{zh:'17 以上：永远停牌', en:'17 or more: always stand'},
          bubble:{zh:'17 点够好了。', en:'17 is good enough.'},
          body:{zh:'硬 17 再要一张约 69% 爆牌，所以硬 17–20 一律停牌。', en:'Hard 17 busts about 69% of the time on a hit, so hard 17–20 always stands.'},
          dealer:['Ad'], hand:['Kh','7s'], expect:'stand' }
      ] },
    { id:'soft', min:4,
      title:{zh:'软牌怎么打', en:'Playing soft hands'},
      sub:{zh:'带 A 的牌不会爆，放心改进', en:'Hands with an Ace can’t bust — improve them'},
      steps:[
        { title:{zh:'软 13–16：弱牌时双倍', en:'Soft 13–16: double vs weak'},
          bubble:{zh:'不会爆，还能双倍。', en:'Can’t bust, and you can double.'},
          body:{zh:'A,2 到 A,5 打不过强牌，但不会爆。庄家明牌弱时双倍（A,2/A,3 对 5–6；A,4/A,5 对 4–6），否则要牌。', en:'A,2 through A,5 are weak but can’t bust. Double against a weak dealer (A,2/A,3 vs 5–6; A,4/A,5 vs 4–6), otherwise hit.'},
          dealer:['5d'], hand:['Ah','4s'], expect:'double' },
        { title:{zh:'软 17：对 3–6 双倍', en:'Soft 17: double vs 3–6'},
          bubble:{zh:'软 17 其实很弱。', en:'Soft 17 is weaker than it looks.'},
          body:{zh:'17 听起来不错，但软 17 离“能赢”还差一点。对庄家 3–6 双倍，其他情况要牌，绝不停牌。', en:'17 sounds fine, but soft 17 isn’t really a winner. Double against 3–6, hit against everything else — never stand.'},
          dealer:['4d'], hand:['Ah','6s'], expect:'double' },
        { title:{zh:'软 18：对 9、10、A 要牌', en:'Soft 18: hit vs 9, 10, A'},
          bubble:{zh:'18 对强牌其实不够。', en:'18 isn’t enough against strong cards.'},
          body:{zh:'软 18 对庄家 2、7、8 停牌；对 3–6 双倍；对 9、10、A 要牌——因为反正不会爆，值得去改进它。', en:'Soft 18: stand against 2, 7, 8; double against 3–6; hit against 9, 10, A — it can’t bust, so it’s worth improving.'},
          dealer:['9c'], hand:['Ah','7s'], expect:'hit' },
        { title:{zh:'软 19 以上：停牌', en:'Soft 19+: stand'},
          bubble:{zh:'19 点已经很强了。', en:'19 is already strong.'},
          body:{zh:'A,8 和 A,9 是很强的牌，直接停牌。', en:'A,8 and A,9 are strong hands — just stand.'},
          dealer:['6d'], hand:['Ah','8s'], expect:'stand' }
      ] },
    { id:'rules', min:3,
      title:{zh:'本游戏的特别规则', en:'This game’s house rules'},
      sub:{zh:'没有分牌、保险和投降', en:'No split, insurance or surrender'},
      steps:[
        { title:{zh:'没有分牌：对子按点数打', en:'No splitting: pairs play by total'},
          bubble:{zh:'一对 8 就是硬 16。', en:'A pair of 8s is just hard 16.'},
          body:{zh:'本游戏不能分牌，所以一对 8 当硬 16 来打，一对 A 当软 12，没有特别规则。速查表就是全部。', en:'You can’t split here, so a pair of 8s plays as hard 16 and a pair of Aces as soft 12. The cheat sheet is all you need.'},
          dealer:['6d'], hand:['8h','8s'], expect:'stand' },
        { title:{zh:'4 副牌，庄家 17 点全停', en:'4 decks, dealer stands on all 17'},
          bubble:{zh:'软 17 我也停。', en:'I stand on soft 17 too.'},
          body:{zh:'牌靴是 4 副牌，打到约 75% 就重洗。庄家在所有 17 点（包括软 17）停牌——这正是速查表假设的规则。', en:'The shoe is 4 decks, reshuffled at about 75%. The dealer stands on every 17, soft included — exactly what the cheat sheet assumes.'},
          dealer:['Ah','6c'], noPlayer:true, caption:{zh:'软 17：庄家停牌', en:'Soft 17: dealer stands'} },
        { title:{zh:'练习与实战', en:'Practice and Play'},
          bubble:{zh:'学会了就去牌桌试试！', en:'Learned it? Try it at the table!'},
          body:{zh:'“练习局”会在每一步给出建议并统计决策正确率；“实战”不给提示。选择题和速查表随时可以回来看。', en:'Practice mode gives a suggestion at every step and tracks decision accuracy; Play mode gives no hints. Come back to the quiz and cheat sheet any time.'},
          dealer:['7d'], hand:['10h','4s'], expect:'hit' }
      ] },
    { id:'insurance', min:4,
      title:{zh:'保险：为什么高手不买', en:'Insurance: why pros never take it'},
      sub:{zh:'2:1 听起来诱人，长期却是必亏的买卖', en:'Looks like 2:1, but it loses in the long run'},
      steps:[
        { title:{zh:'什么是保险', en:'What insurance is'},
          bubble:{zh:'庄家明牌是 A，你可以买保险。', en:'When the dealer shows an Ace, you can buy insurance.'},
          body:{zh:'保险是一笔等于原注一半的边注，赌庄家底牌是 10 点牌：命中赔 2:1，没中就输保险费。关键是：本游戏不设保险，这一课只讲为什么不该买。', en:'Insurance is a side bet of half your original stake, wagering that the dealer’s hole card is a ten — pays 2:1 if yes, loses the fee if not. Key point: this game has no insurance; this lesson only explains why you should never take it.'},
          dealer:['Ad'], noPlayer:true, caption:{zh:'庄家明牌 A：传统规则会推销保险', en:'Dealer shows A: traditional tables pitch insurance'} },
        { title:{zh:'庄家底牌是 10 点牌的概率约 30.9%', en:'Hole card is a ten only about 30.9%'},
          bubble:{zh:'4 副牌里 16 × 4 = 64 张 10 点牌。', en:'4 decks × 16 ten-value cards = 64 tens.'},
          body:{zh:'已知庄家明牌是 A，剩余约 207 张牌里 64 张是 10 点牌，命中率约 64/207 ≈ 30.9%。换句话说，近 7 成时庄家没有 10 点，你的保险费直接打水漂。', en:'Given an Ace upcard, about 64 of the remaining 207 cards are ten-value — 64/207 ≈ 30.9%. So nearly 70% of the time your insurance fee is simply gone.'},
          facts:[{b:'30.9%',s:{zh:'保险命中率（4 副牌）',en:'insurance hit rate, 4 decks'}},{b:'69.1%',s:{zh:'保险未中的概率',en:'insurance misses'}}],
          dealer:['Ad'], noPlayer:true, caption:{zh:'底牌有 10 点牌的概率约 30.9%', en:'Hole card is a ten ~30.9%'} },
        { title:{zh:'长期期望约 −7.2%：必亏的买卖', en:'Long-run expectation ≈ −7.2%: a losing bet'},
          bubble:{zh:'买 10,000 保险，长期每次期望亏约 725。', en:'Insure 10,000 and expect to lose about 725 every time.'},
          body:{zh:'期望 = 64/207 × 赢 20,000 − 143/207 × 输 10,000 ≈ −725，即每下注 10,000 保险期望亏约 7.2%。亏损买卖，长期必亏。', en:'Expectation = 64/207 × win 20,000 − 143/207 × lose 10,000 ≈ −725 — about −7.2% of the insurance stake. A losing proposition in the long run.'},
          dealer:['Ad'], noPlayer:true, caption:{zh:'期望 ≈ −7.2%，必亏的买卖', en:'Expectation ≈ −7.2%: a losing bet'} },
        { title:{zh:'「保本」也是买保险', en:'“Even money” is insurance too'},
          bubble:{zh:'拿 Blackjack 时按 1:1 收「保本」——就是买保险。', en:'Taking even money on Blackjack is the same bet.'},
          body:{zh:'你拿 Blackjack、庄家明牌 A 时，有些规则让你立即按 1:1 收「保本」——本质上就是买了保险，同样期望为负，长期不划算。本游戏不设保险，也没有保本选项。', en:'With Blackjack vs an Ace upcard, some rules offer to pay 1:1 immediately (“even money”) — that is insurance in disguise, same negative expectation, not worth it long term. This game offers neither insurance nor even money.'},
          dealer:['Ad'], hand:['As','Kh'], noReco:true, caption:{zh:'Blackjack 遇庄家 A：本游戏只按正常赔付', en:'Blackjack vs Ace: this game pays normally only'} },
      ] },
    { id:'bankroll', min:4,
      title:{zh:'筹码管理：先控制风险，才能玩得久', en:'Bankroll management: survive the losing streaks'},
      sub:{zh:'控注比例，让连输也撑得过去', en:'Size your bets so losing streaks survive'},
      steps:[
        { title:{zh:'单注占本金的 2% 已经够用', en:'2% of bankroll per hand is plenty'},
          bubble:{zh:'起手 50,000，最小注 1,000。', en:'Start with 50,000; the minimum bet is 1,000.'},
          body:{zh:'本游戏最小注 1,000，正好是 50,000 本金的 2%。单注比例越小，连输时撑得越久；比例越大，几把就可能见底。', en:'The minimum bet is 1,000 — exactly 2% of a 50,000 bankroll. The smaller each bet, the longer you survive a losing streak; the bigger, the sooner you bottom out.'},
          dealer:['6d'], hand:['10h','4s'], expect:'stand' },
        { title:{zh:'连输 5 局、8 局都会发生', en:'Losing 5 or 8 hands in a row is normal'},
          bubble:{zh:'输了几把不代表霉运。', en:'A few losses in a row are not bad luck.'},
          body:{zh:'二十一点里输赢每一局基本独立，连输 5 局、8 局都会自然发生，与上一局的结果无关。以为「该赢了」而加注，就是赌徒谬误。', en:'Blackjack hands are roughly independent — losing 5 or 8 in a row happens naturally, with no link to previous hands. Thinking you are “due” and raising your bet is the gambler’s fallacy.'},
          dealer:['10c'], hand:['Kh','6s'], expect:'hit' },
        { title:{zh:'定下收手规则', en:'Set a stop rule'},
          bubble:{zh:'输到哪就停，写在纸上。', en:'Decide where to stop, and write it down.'},
          body:{zh:'示例：本金输到一半（25,000）就收手，当天不再玩。这是建议，不是保证赢——没有哪种管理办法能改变庄家优势，只能帮你控制亏损节奏、玩得更久。', en:'Example: stop for the day if you lose half the bankroll (down to 25,000). It is a suggestion, not a guarantee of winning — no money management can erase the house edge; it only keeps you in the game longer.'},
          dealer:['5h'], hand:['Kd','3s'], expect:'stand' },
      ] },
    { id:'pairs', min:5,
      title:{zh:'对子怎么打（本游戏不分牌）', en:'Pairs: play by total, no splitting'},
      sub:{zh:'两张一样？按总点数走现有硬/软牌口径', en:'A pair? Play its total by the hard/soft rules'},
      steps:[
        { title:{zh:'A,A = 软 12：按软牌口径处理', en:'A,A = soft 12: play as a soft hand'},
          bubble:{zh:'两个 A 不能分，当软 12 打。', en:'No splitting — two Aces play as soft 12.'},
          body:{zh:'本游戏不分牌，所以 A,A 是软 12，不是 2 或 12 的二选一。按软牌口径处理：本游戏引擎对软 12 对任何明牌都建议要牌，直到不再是软 12 为止。', en:'No splitting here, so A,A plays as soft 12 — not 2 or 12. Follow soft-hand logic: this game’s engine says hit against any upcard until the hand is no longer soft 12.'},
          facts:[{b:'A,A',s:{zh:'软 12，一律要牌',en:'soft 12 — hit vs any upcard'}}],
          dealer:['6d'], hand:['Ah','As'], expect:'hit' },
        { title:{zh:'8,8 = 硬 16：弱牌停、强牌要', en:'8,8 = hard 16: stand vs weak, hit vs strong'},
          bubble:{zh:'一对 8 就是硬 16，照硬 16 规则打。', en:'A pair of 8s is hard 16 — play it by the hard-16 rule.'},
          body:{zh:'不分牌后 8,8 就是硬 16：庄家明牌 2–6 停牌等他爆，7–A 要牌。与「硬 12–16」一课的表完全一致。', en:'After the no-split rule, 8,8 is hard 16: stand against 2–6 and wait for the bust, hit against 7–A. Identical to the “Hard 12–16” lesson.'},
          dealer:['6d'], hand:['8h','8s'], expect:'stand' },
        { title:{zh:'8,8 对 7 以上：要牌', en:'8,8 vs 7+: hit'},
          bubble:{zh:'16 停着多半输，要牌长期更好。', en:'Standing on 16 mostly loses — hit is better long run.'},
          body:{zh:'庄家明牌 7–A 时，硬 16 停牌基本赢不过他，要牌虽然有爆牌风险，长期结果更好。', en:'Against 7–A, standing on hard 16 mostly loses. Hitting can bust, but it does better in the long run.'},
          dealer:['10d'], hand:['8h','8s'], expect:'hit' },
        { title:{zh:'5,5 = 硬 10：对 2–9 双倍', en:'5,5 = hard 10: double vs 2–9'},
          bubble:{zh:'两个 5 不能分，就是硬 10。', en:'No split — two 5s are hard 10.'},
          body:{zh:'5,5 是硬 10，对庄家明牌 2–9 双倍，对 10 和 A 只要牌。与「什么时候双倍」一课完全一致。', en:'5,5 plays as hard 10: double against 2–9, just hit against 10 and Ace. Same as “When to double”.'},
          dealer:['5d'], hand:['5h','5s'], expect:'double' },
        { title:{zh:'10,10 = 20：永远停牌', en:'10,10 = 20: always stand'},
          bubble:{zh:'20 点已经够好了。', en:'20 is good enough.'},
          body:{zh:'10,10 是硬 20，对任何庄家明牌都停牌，绝不拆开单打。', en:'10,10 is hard 20 — stand against any dealer upcard, never split to play two hands.'},
          dealer:['Ad'], hand:['10h','10s'], expect:'stand' },
      ] },
    { id:'mistakes', min:5,
      title:{zh:'新手最常见的 5 个错误', en:'5 mistakes beginners make'},
      sub:{zh:'每条都有一个正确做法，并指向对应课程', en:'Each comes with the right play and a linked lesson'},
      steps:[
        { title:{zh:'错误 1：软 17 不动', en:'Mistake 1: standing on soft 17'},
          bubble:{zh:'软 17 停牌？反正爆不了。', en:'Standing on soft 17? It can’t bust.'},
          body:{zh:'错了：软 17 对庄家 3–6 应双倍，其他情况要牌，绝不停牌——详见「软牌怎么打」。', en:'Wrong: soft 17 should be doubled against 3–6 and hit otherwise — never stand. See “Playing soft hands”.'},
          dealer:['4d'], hand:['Ah','6s'], expect:'double' },
        { title:{zh:'错误 2：硬 12 对庄家 2、3 停牌', en:'Mistake 2: standing hard 12 vs 2,3'},
          bubble:{zh:'12 点怕爆，对 2、3 停了事？', en:'Afraid of busting 12, so stand vs 2 and 3?'},
          body:{zh:'错了：硬 12 对 2、3 要牌，只对 4–6 停牌——详见「硬 12–16 的取舍」。', en:'Wrong: hit hard 12 against 2 and 3; stand only against 4–6. See “Hard 12–16”.'},
          dealer:['2h'], hand:['Kh','2s'], expect:'hit' },
        { title:{zh:'错误 3：10 点对庄家 10 双倍', en:'Mistake 3: doubling 10 vs 10'},
          bubble:{zh:'10 点什么都能双倍？', en:'Double 10 against anything?'},
          body:{zh:'错了：硬 10 只对庄家 2–9 双倍，对 10 或 A 要牌——详见「什么时候双倍」。', en:'Wrong: double hard 10 only against 2–9; hit against 10 and Ace. See “When to double”.'},
          dealer:['10c'], hand:['4h','6s'], expect:'hit' },
        { title:{zh:'错误 4：指望庄家「下一张必爆」', en:'Mistake 4: counting on the dealer to bust'},
          bubble:{zh:'庄家明牌 6，我停着等他爆。', en:'Dealer shows 6 — I stand and wait for the bust.'},
          body:{zh:'庄家明牌弱时 13–16 可以停牌等爆，但「下一张必爆」不存在：庄家 6 约 42% 爆牌，近 6 成不会爆。赌爆率不是策略——详见「庄家的强牌与弱牌」。', en:'Standing 13–16 vs a weak dealer is fine, but “the next card must bust” doesn’t exist: a 6 upcard busts about 42% of the time, so it won’t bust most of the time. Betting on a bust is not a strategy — see “Dealer strong and weak upcards”.'},
          dealer:['6d'], hand:['Kd','5s'], expect:'stand' },
        { title:{zh:'错误 5：输了加倍追（马丁格尔）', en:'Mistake 5: doubling after losses (Martingale)'},
          bubble:{zh:'输了一把，下把加倍翻本。', en:'Lost a hand — double next to recover.'},
          body:{zh:'危险：每局独立，输了不意味「该赢」；加倍追连输会撑不过几把，且不能改变庄家优势。遇连输就按本金比例控注，必要时收手——详见「筹码管理」。', en:'Dangerous: hands are independent, losing does not mean you are “due”. Chasing losses with bigger bets burns the bankroll in a few hands and can’t beat the house edge. Bet by bankroll percentage and stop when needed — see “Bankroll management”.'},
          dealer:['5h'], hand:['Kd','3s'], expect:'stand' },
      ] }
  ];

  // ---------- Helpers ----------
  function lang(){ return document.documentElement.lang === 'en' ? 'en' : 'zh'; }
  function ui(k){ var v = T[lang()][k]; return v === undefined ? T.zh[k] : v; }
  function tr(o){ return o == null ? '' : (typeof o === 'string' ? o : (o[lang()] !== undefined ? o[lang()] : o.zh)); }
  function esc(s){ return String(s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function rnd(a, b){ return a + Math.floor(Math.random() * (b - a + 1)); }
  function pick(arr){ return arr[Math.floor(Math.random() * arr.length)]; }
  function suitKey(){ return pick(['s','h','d','c']); }
  function card(rank, suit){ var c = G.hintCard(rank); c.suit = SUIT[suit] || suit; c.sk = suit; return c; }
  function parseCard(str){ return card(str.slice(0, -1), str.slice(-1)); }
  function valCard(v){ return card(v === 10 ? pick(TEN_FACES) : String(v), suitKey()); }
  function upLabel(rank){ return TEN_FACES.indexOf(rank) >= 0 ? '10' : rank; }
  function total(hand){ return G.getPoints(hand).hard; }
  function actionLetter(a){ return a === 'hit' ? 'H' : (a === 'stand' ? 'S' : 'D'); }
  function actionName(a){ return ui(a); }
  function today(){ var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function describe(hand){ return (G.isSoftHand(hand) ? ui('soft') + ' ' : ui('hard') + ' ') + total(hand); }

  // ---------- Hands for a decision spot ----------
  function buildHand(key){
    var kind = key.charAt(0), n = Number(key.slice(1)), t;
    if(kind === 's'){
      var v = n === 19 ? rnd(8, 9) : n - 11;
      return [card('A', suitKey()), valCard(v)];
    }
    t = n === 8 ? rnd(5, 8) : (n === 17 ? rnd(17, 20) : n);
    var lo = Math.max(2, t - 10), hi = Math.min(10, t - 2), a = rnd(lo, hi);
    return [valCard(a), valCard(t - a)];
  }
  function buildUp(label){ return label === '10' ? card(pick(TEN_FACES), suitKey()) : card(label, suitKey()); }
  function scenario(id){
    var p = id.split('|');
    return {id:id, hand:buildHand(p[0]), up:buildUp(p[1])};
  }
  function standard(hand, upRank){ return G.strategyAction(hand, upRank); }

  // ---------- Persistence ----------
  var D = null;
  var saveFailPending = false;
  function fresh(){ return {v:1, lessons:{}, pts:{}, wrong:[], today:{d:today(), n:0, ok:0}, streak:0, best:0, tot:{n:0, ok:0}}; }
  function load(){
    var d = fresh(), raw = null;
    try{ raw = JSON.parse(localStorage.getItem(STORE_KEY)); }catch(e){ raw = null; }
    if(raw && typeof raw === 'object' && raw.v === 1){
      if(raw.lessons && typeof raw.lessons === 'object') d.lessons = raw.lessons;
      if(raw.pts && typeof raw.pts === 'object') d.pts = raw.pts;
      if(Array.isArray(raw.wrong)) d.wrong = raw.wrong.filter(function(id){ return ALL_IDS.indexOf(id) >= 0; });
      if(raw.today && raw.today.d === today() && typeof raw.today.n === 'number') d.today = {d:raw.today.d, n:raw.today.n, ok:raw.today.ok || 0};
      ['streak','best'].forEach(function(k){ if(typeof raw[k] === 'number' && raw[k] >= 0) d[k] = raw[k]; });
      if(raw.tot && typeof raw.tot.n === 'number' && typeof raw.tot.ok === 'number') d.tot = {n:raw.tot.n, ok:raw.tot.ok};
    }
    D = d;
  }
  function save(){ try{ localStorage.setItem(STORE_KEY, JSON.stringify(D)); return true; }catch(e){ console.warn('bj learn save failed'); saveFailPending = true; return false; } }
  function rollDay(){ if(D.today.d !== today()) D.today = {d:today(), n:0, ok:0}; }
  function masteredCount(){
    var c = 0;
    ALL_IDS.forEach(function(id){ var p = D.pts[id]; if(p && p.s >= MASTER_STREAK) c++; });
    return c;
  }
  function lessonDone(id){ return !!D.lessons[id]; }
  function lessonUnlocked(i){ return i === 0 || lessonDone(LESSONS[i - 1].id); }
  function currentLessonIdx(){
    for(var i = 0; i < LESSONS.length; i++){ if(!lessonDone(LESSONS[i].id)) return i; }
    return -1;
  }

  // ---------- Question selection ----------
  function weightOf(id){
    var p = D.pts[id];
    if(D.wrong.indexOf(id) >= 0) return 6;
    if(!p || p.s < MASTER_STREAK) return 3;
    return 1;
  }
  function pickIds(n, wrongFirst){
    var out = [], pool = ALL_IDS.slice();
    if(wrongFirst){
      D.wrong.slice().sort(function(){ return Math.random() - .5; }).slice(0, n).forEach(function(id){
        out.push(id); pool.splice(pool.indexOf(id), 1);
      });
    }
    while(out.length < n && pool.length){
      var tot = 0, i;
      for(i = 0; i < pool.length; i++) tot += weightOf(pool[i]);
      var r = Math.random() * tot;
      for(i = 0; i < pool.length; i++){ r -= weightOf(pool[i]); if(r <= 0) break; }
      if(i >= pool.length) i = pool.length - 1;
      out.push(pool[i]); pool.splice(i, 1);
    }
    return out.sort(function(){ return Math.random() - .5; });
  }

  // ---------- UI state ----------
  var S = {view:'home', lesson:null, step:0, drill:null, chartFrom:'home'};

  // ---------- Rendering ----------
  function cardHtml(c, extra){
    var red = c.sk === 'h' || c.sk === 'd';
    return '<span class="lc ' + (red ? 'red' : 'blk') + (extra ? ' ' + extra : '') + '" aria-label="' + esc(c.rank + c.suit) + '">' +
      '<i class="r">' + esc(c.rank) + '</i><i class="s">' + c.suit + '</i><i class="b">' + c.suit + '</i></span>';
  }
  function handHtml(cards){ return '<div class="lhand">' + cards.map(function(c){ return cardHtml(c); }).join('') + '</div>'; }
  function cap(html){ return '<div class="lcap">' + html + '</div>'; }
  function iconBtn(act, label, glyph){ return '<button type="button" class="licon" data-act="' + act + '" aria-label="' + esc(label) + '">' + glyph + '</button>'; }
  function langBtn(){ return '<button type="button" class="licon lang" data-act="lang" aria-label="' + esc(ui('langLabel')) + '">' + esc(ui('lang')) + '</button>'; }
  function dog(kind, alt){ return '<span class="ldog"><img src="' + DOG[kind] + '" alt="' + esc(alt || '') + '" width="64" height="64"></span>'; }
  function progressBar(done, totalN, label){
    return '<div class="lbar" role="img" aria-label="' + esc(label) + '"><div style="width:' + Math.round(100 * done / totalN) + '%"></div></div>';
  }
  function segHtml(){
    return '<div class="lseg" role="tablist">' +
      '<button type="button" data-act="tab:play" role="tab">' + esc(ui('play')) + '</button>' +
      '<button type="button" data-act="tab:practice" role="tab">' + esc(ui('practice')) + '</button>' +
      '<button type="button" class="on" role="tab" aria-selected="true">' + esc(ui('learn')) + '</button></div>';
  }

  function viewHome(){
    rollDay();
    var ms = masteredCount(), pct = Math.round(100 * ms / ALL_IDS.length), left = Math.max(0, DAILY_GOAL - D.today.n);
    var acc = D.tot.n ? Math.round(100 * D.tot.ok / D.tot.n) + '%' : '—';
    var cur = currentLessonIdx();
    var h = '<header class="ltop"><h1 class="ltitle" tabindex="-1">' + esc(ui('title')) + '</h1>' + langBtn() +
      '<button type="button" class="spk spk-open" data-act="spk" aria-label="' + spkLabel() + '">' + spkGlyph() + '</button></header>' + segHtml();
    h += '<section class="lpanel tutor">' + dog('idle', '') + '<p>' + esc(left > 0 ? ui('goalLeft')(left) : ui('goalDone')) + '</p></section>';
    h += '<section class="lpanel"><div class="lrow"><span>' + esc(ui('mastery')) + '</span><b class="ldisp">' + pct + '%</b></div>' +
      progressBar(ms, ALL_IDS.length, ui('mastery') + ' ' + pct + '%') +
      '<div class="lsmall">' + esc(ui('masteredOf')(ms, ALL_IDS.length)) + '</div>' +
      '<div class="ltiles">' +
        tile(ui('tToday'), Math.min(D.today.n, 99) + '/' + DAILY_GOAL) + tile(ui('tStreak'), D.streak) + tile(ui('tAcc'), acc) +
      '</div></section>';
    h += '<div class="lsec">' + esc(ui('lessons')) + '</div><div class="llist">';
    LESSONS.forEach(function(L, i){
      var done = lessonDone(L.id), open = lessonUnlocked(i), isNow = i === cur;
      var status = done ? '✓ ' + ui('done') : (open ? (isNow ? ui('doing') : '') : ui('locked2'));
      var sub = open ? tr(L.sub) + ' · ' + ui('minutes')(L.min) : ui('locked');
      var inner = '<span class="lnum">' + (open ? (i + 1) : '🔒︎') + '</span><span class="ltxt"><b>' + esc(tr(L.title)) + '</b><small>' + esc(sub) + '</small></span><span class="lstat">' + esc(status) + '</span>';
      h += open ? '<button type="button" class="llesson' + (isNow ? ' now' : '') + (done ? ' done' : '') + '" data-act="lesson:' + i + '">' + inner + '</button>'
                : '<div class="llesson lock" aria-disabled="true">' + inner + '</div>';
    });
    h += '</div><div class="lbtns">' +
      '<button type="button" class="lbtn ghost" data-act="chart">' + esc(ui('chart')) + '</button>' +
      '<button type="button" class="lbtn gold" data-act="drill:start">' + esc(ui('startDrill')) + '</button></div>';
    if(D.wrong.length) h += '<div class="lbtns"><button type="button" class="lbtn ghost wide" data-act="drill:review">' + esc(ui('reviewWrong')(D.wrong.length)) + '</button></div>';
    return h;
  }
  function tile(label, val){ return '<div class="ltile"><small>' + esc(label) + '</small><b>' + esc(val) + '</b></div>'; }

  function stepScene(L, st){
    var dealer = st.dealer.map(parseCard), hand = st.hand ? st.hand.map(parseCard) : null;
    var dealerCap = '', playerCap = '';
    var upv = dealer.length === 1 ? dealer[0].rank : null;
    if(upv){ var uv = upLabel(upv); var weak = ['2','3','4','5','6'].indexOf(uv) >= 0; dealerCap = ui('dealerUp') + ' <b>' + esc(upv) + '</b> · ' + ui(weak ? 'weak' : 'strong'); }
    else dealerCap = esc(st.caption ? tr(st.caption) : ui('dealerHand'));
    if(hand){
      if(st.noReco) playerCap = esc(tr(st.caption));
      else if(st.expect) playerCap = esc(describe(hand)) + ' → ' + ui('reco') + ' <b>' + esc(actionName(st.expect)) + '</b>';
    }
    var h = '<section class="lfelt" aria-label="' + esc(ui('yourHand')) + '">' +
      '<div class="lline">' + dog('idle', '') + '<div class="lbubble">' + esc(tr(st.bubble)) + '</div></div>' +
      '<div class="lcol">' + handHtml(dealer) + cap(dealerCap) + '</div>';
    if(hand) h += '<div class="lrule"><i></i><span>' + esc(ui('yourHand')) + '</span><i></i></div><div class="lcol">' + handHtml(hand) + cap(playerCap) + '</div>';
    return h + '</section>';
  }
  function viewLesson(){
    var L = LESSONS[S.lesson], n = L.steps.length, st = L.steps[S.step], last = S.step === n - 1;
    var h = '<header class="ltop">' + iconBtn('home', ui('back'), '←') +
      '<div class="lhead"><small>' + esc(ui('lessonN')(S.lesson + 1) + ' · ' + ui('stepOf')(S.step + 1, n)) + '</small><h1 class="ltitle sm" tabindex="-1">' + esc(tr(L.title)) + '</h1></div></header>';
    h += '<div class="ldots" role="img" aria-label="' + esc(ui('stepOf')(S.step + 1, n)) + '">';
    for(var i = 0; i < n; i++) h += '<i class="' + (i <= S.step ? 'on' : '') + '"></i>';
    h += '</div>' + stepScene(L, st);
    h += '<section class="lpanel"><h2 class="ldisp">' + esc(tr(st.title)) + '</h2><p>' + esc(tr(st.body)) + '</p></section>';
    if(st.facts) h += '<div class="lfacts">' + st.facts.map(function(f){ return '<div class="lfact"><b>' + esc(tr(f.b)) + '</b><span>' + esc(tr(f.s)) + '</span></div>'; }).join('') + '</div>';
    h += '<div class="lbtns">' +
      (S.step > 0 ? '<button type="button" class="lbtn ghost" data-act="lessonPrev">' + esc(ui('prev')) + '</button>' : '') +
      '<button type="button" class="lbtn gold" data-act="' + (last ? 'lessonDone' : 'lessonNext') + '">' + esc(last ? ui('finish') : ui('next')) + '</button></div>';
    return h;
  }

  function drillTop(d){
    return '<header class="ltop">' + iconBtn('home', ui('exit'), '✕') +
      '<div class="lq">' + esc(ui('qOf')(Math.min(d.i + 1, d.list.length), d.list.length)) + '</div>' +
      '<div class="lcap streak">🔥︎ ' + esc(ui('streak')) + ' <b>' + D.streak + '</b></div>' +
      '<button type="button" class="spk spk-open" data-act="spk" aria-label="' + spkLabel() + '">' + spkGlyph() + '</button></header>' +
      progressBar(d.i + (d.answered ? 1 : 0), d.list.length, ui('qOf')(d.i + 1, d.list.length));
  }
  function viewDrill(){
    var d = S.drill, sc = d.list[d.i];
    var h = drillTop(d) +
      '<section class="lfelt" aria-label="' + esc(ui('whatDo')) + '">' +
      '<div class="lcol">' + handHtml([sc.up]) + cap(ui('dealerUp') + ' <b>' + esc(sc.up.rank) + '</b>') + '</div>' +
      '<div class="lrule"><i></i><span>' + esc(ui('yourHand')) + '</span><i></i></div>' +
      '<div class="lcol">' + handHtml(sc.hand) + cap('<b>' + esc(describe(sc.hand)) + '</b>') + '</div></section>';
    h += '<h2 class="ldisp ask" tabindex="-1">' + esc(ui('whatDo')) + '</h2><div class="lacts">' +
      act('hit', 'ivory') + act('stand', 'gold') + act('double', 'ghost') + '</div>';
    if(d.hintShown){
      var hint = G.getHint(sc.hand, sc.up.rank, true);
      h += '<div class="ltip"><b>' + esc(ui('reco')) + '：' + esc(actionName(hint.action)) + '</b> — ' + esc(G.hr(hint.reason)) + '<small>' + esc(ui('hintNote')) + '</small></div>';
    }
    h += '<div class="lbtns"><button type="button" class="lbtn ghost" data-act="hint"' + (d.hintShown ? ' disabled' : '') + '>💡︎ ' + esc(ui('showHint')) + '</button>' +
      '<button type="button" class="lbtn ghost" data-act="chart">' + esc(ui('chart')) + '</button></div>';
    return h;
    function act(a, cls){ return '<button type="button" class="lact ' + cls + '" data-act="pick:' + a + '">' + esc(ui(a)) + '<small>' + esc(ui(a + 'Sub')) + '</small></button>'; }
  }
  function miniRow(hand, upRank){
    var h = '<div class="lmini"><div class="lmini-t"><span>' + esc(ui('stdPlay')(describe(hand))) + '</span><span>' + esc(ui('legend')) + '</span></div><div class="lmini-g">';
    UPS.forEach(function(u){ h += '<span class="hd' + (u === upLabel(upRank) ? ' me' : '') + '">' + u + '</span>'; });
    UPS.forEach(function(u){
      var a = standard(hand, u);
      h += '<span class="cell ' + actionLetter(a) + (u === upLabel(upRank) ? ' me' : '') + '">' + actionLetter(a) + '</span>';
    });
    return h + '</div></div>';
  }
  function viewFeedback(){
    var d = S.drill, sc = d.list[d.i], a = d.answered, std = standard(sc.hand, sc.up.rank), hint = G.getHint(sc.hand, sc.up.rank, true);
    var t = total(sc.hand), soft = G.isSoftHand(sc.hand), last = d.i === d.list.length - 1;
    var ctx = ui('dealerBustCtx')(upLabel(sc.up.rank), DEALER_BUST[upLabel(sc.up.rank)]);
    if(!soft && t >= 12 && t <= 20 && std !== 'double') ctx += ' ' + ui('yourBustCtx')(t, Math.round(100 * (t - 8) / 13));
    var h = drillTop(d) +
      '<section class="lfelt compact" aria-label="' + esc(describe(sc.hand)) + '">' +
      '<div class="lcol">' + handHtml([sc.up]) + cap(ui('dealerUp') + ' <b>' + esc(sc.up.rank) + '</b>') + '</div>' +
      '<div class="lcol">' + handHtml(sc.hand) + cap('<b>' + esc(describe(sc.hand)) + '</b>') + '</div></section>';
    h += '<section class="lpanel fb ' + (a.correct ? 'good' : 'bad') + '"><div class="lline">' + dog(a.correct ? 'win' : 'tease', '') +
      '<div><h2 class="ldisp" tabindex="-1">' + esc(a.correct ? ui('right') : ui('wrongT')) + '</h2><div class="lpicks">' +
      (a.correct ? '' : '<span class="pick bad">✗ ' + esc(ui('youPicked') + actionName(a.pick)) + '</span>') +
      '<span class="pick good">✓ ' + esc((a.correct ? '' : ui('correctIs')) + actionName(std)) + '</span></div></div></div>' +
      '<p>' + esc(G.hr(hint.reason)) + ' ' + esc(ctx) + '</p>' + miniRow(sc.hand, sc.up.rank) +
      (a.logged ? '<div class="lnote">' + esc(ui('logged')) + '</div>' : (a.cleared ? '<div class="lnote ok">' + esc(ui('cleared')) + '</div>' : '')) +
      '</section>';
    h += '<div class="lbtns"><button type="button" class="lbtn gold wide" data-act="next">' + esc(last ? ui('seeResult') : ui('nextQ')) + '</button></div>';
    return h;
  }
  function viewSummary(){
    var d = S.drill, n = d.list.length, msg = d.ok >= n * .8 ? ui('sumGood') : (d.ok >= n * .5 ? ui('sumOk') : ui('sumLow'));
    return '<header class="ltop"><h1 class="ltitle" tabindex="-1">' + esc(ui('sumTitle')) + '</h1></header>' +
      '<section class="lpanel tutor">' + dog(d.ok >= n * .5 ? 'win' : 'tease', '') + '<p>' + esc(msg) + '</p></section>' +
      '<section class="lpanel"><div class="lbig">' + d.ok + '<small> / ' + n + '</small></div><div class="lsmall center">' + esc(ui('sumScore')(d.ok, n)) + '</div>' +
      '<div class="ltiles two">' + tile(ui('sumBest'), d.bestRun) + tile(ui('sumWrong'), d.newWrong) + '</div></section>' +
      '<div class="lbtns"><button type="button" class="lbtn ghost" data-act="home">' + esc(ui('sumHome')) + '</button>' +
      '<button type="button" class="lbtn gold" data-act="drill:start">' + esc(ui('sumAgain')) + '</button></div>';
  }

  var CHART_ROWS = [
    {sec:'secHard', rows:[['rowH8','h8'],['9','h9'],['10','h10'],['11','h11'],['12','h12'],['rowH13','h14'],['rowH17','h17']]},
    {sec:'secSoft', rows:[['rowS23','s13'],['rowS45','s15'],['rowS6','s17'],['rowS7','s18'],['rowS8','s19']]}
  ];
  function chartHand(key){
    var n = Number(key.slice(1));
    if(key.charAt(0) === 's') return [card('A', 's'), card(String(n - 11), 'h')];
    if(n === 8) return [card('5', 's'), card('3', 'h')];
    if(n === 17) return [card('10', 's'), card('7', 'h')];
    var a = Math.max(2, n - 10);
    return [card(String(a), 's'), valCard(n - a)];
  }
  function chartAction(key, up){ return standard(chartHand(key), up === '10' ? '10' : up); }
  function viewChart(){
    var h = '<header class="ltop">' + iconBtn('chartBack', ui('back'), '←') +
      '<div class="lhead"><h1 class="ltitle sm" tabindex="-1">' + esc(ui('chartTitle')) + '</h1><small>' + esc(ui('chartSub')) + '</small></div></header>';
    h += '<section class="lpanel chart"><div class="lmini-t legend"><span>' + esc(ui('legend')) + '</span></div><div class="cgrid"><span class="rl">' + esc(ui('chartCorner')) + '</span>';
    UPS.forEach(function(u){ h += '<span class="hd">' + u + '</span>'; });
    CHART_ROWS.forEach(function(sec){
      h += '<div class="sect">' + esc(ui(sec.sec)) + '</div>';
      sec.rows.forEach(function(r){
        h += '<span class="rl">' + esc(T[lang()][r[0]] !== undefined ? ui(r[0]) : r[0]) + '</span>';
        UPS.forEach(function(u){ var l = actionLetter(chartAction(r[1], u)); h += '<span class="cell ' + l + '">' + l + '</span>'; });
      });
    });
    return h + '</div></section>';
  }

  // ---------- Controller ----------
  function render(){
    var v = S.view, html;
    if(v === 'home') html = viewHome();
    else if(v === 'lesson') html = viewLesson();
    else if(v === 'drill') html = S.drill && S.drill.answered ? viewFeedback() : viewDrill();
    else if(v === 'summary') html = viewSummary();
    else html = viewChart();
    root.innerHTML = '<div class="learn-inner" data-view="' + v + '">' + html + '</div>';
    if(saveFailPending){
      saveFailPending = false;
      var inner = root.querySelector('.learn-inner');
      var el = document.createElement('div');
      el.className = 'lpanel lsavefail';
      el.setAttribute('role', 'alert');
      el.textContent = ui('saveFail');
      inner.insertBefore(el, inner.firstChild);
    }
  }
  function go(view, focus){
    S.view = view; render(); root.scrollTop = 0;
    if(focus !== false){ var f = root.querySelector('.ltitle, h2[tabindex]'); if(f) try{ f.focus({preventScroll:true}); }catch(e){} }
  }
  function open(){
    if(saveFailPending && !save()){
      // 存储仍不可写：保留内存进度 D，不让 load() 用旧磁盘数据覆盖；
      // render() 会出存档失败警告，下次打开时再自动重试
    } else {
      saveFailPending = false;
      load();
    }
    rollDay(); S = {view:'home', lesson:null, step:0, drill:null, chartFrom:'home'};
    root.hidden = false; document.body.classList.add('learn-open'); render(); root.scrollTop = 0;
    if(window.GoldieAudio && typeof window.GoldieAudio.setMusicMode === 'function'){
      try{ window.GoldieAudio.setMusicMode('learn'); }catch(e){}
    }
  }
  function close(){ root.hidden = true; document.body.classList.remove('learn-open'); root.innerHTML = '';
    if(window.GoldieAudio && typeof window.GoldieAudio.setMusicMode === 'function'){
      try{ window.GoldieAudio.setMusicMode('play'); }catch(e){}
    }
  }
  function toTab(mode){
    close();
    var oc = document.getElementById('open-card');
    if(oc && oc.style.display !== 'none' && getComputedStyle(oc).display !== 'none'){
      var b = document.getElementById(mode === 'play' ? 'openPlay' : 'openPractice'); if(b) b.click();
    } else {
      var seg = document.querySelector('.toolbar .seg[data-mode="' + mode + '"]'); if(seg) seg.click();
    }
  }
  function startDrill(review){
    rollDay();
    var ids = pickIds(SET_SIZE, review);
    S.drill = {list:ids.map(scenario), i:0, ok:0, run:0, bestRun:0, newWrong:0, answered:null, hintShown:false};
    go('drill');
  }
  function answer(pickAct){
    var d = S.drill; if(!d || d.answered) return;
    var sc = d.list[d.i], std = standard(sc.hand, sc.up.rank), ok = pickAct === std, hinted = d.hintShown;
    rollDay();
    var rec = D.pts[sc.id] || (D.pts[sc.id] = {s:0, n:0, ok:0}), inWrong = D.wrong.indexOf(sc.id);
    var res = {pick:pickAct, correct:ok, hinted:hinted, logged:false, cleared:false};
    D.today.n++; D.tot.n++; rec.n++;
    if(ok){ D.today.ok++; D.tot.ok++; rec.ok++; }
    if(ok){
      if(!hinted){
        rec.s++; D.streak++; d.run++; if(d.run > d.bestRun) d.bestRun = d.run; if(D.streak > D.best) D.best = D.streak;
        if(inWrong >= 0){ D.wrong.splice(inWrong, 1); res.cleared = true; }
      }
    } else { rec.s = 0; D.streak = 0; d.run = 0; }
    if(!ok){
      if(D.wrong.indexOf(sc.id) < 0){ D.wrong.push(sc.id); d.newWrong++; }
      res.logged = true;
    }
    if(ok) d.ok++;
    d.answered = res; save(); go('drill');
    // BJ-019 学习音效（安全包装，不裸调）
    try{
      if(window.GoldieAudio && typeof window.GoldieAudio.play === 'function'){
        window.GoldieAudio.play(ok ? 'correct' : 'incorrect');
      }
    }catch(e){}
  }
  function nextQuestion(){
    var d = S.drill;
    if(d.i >= d.list.length - 1){ go('summary'); return; }
    d.i++; d.answered = null; d.hintShown = false; go('drill');
  }

  root.addEventListener('click', function(e){
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if(!el) return;
    if(el.classList.contains('spk')){
      cycleAudioLearn(); return;
    }
    if(el.disabled) return;
    var a = el.getAttribute('data-act');
    if(a.indexOf('tab:') === 0){ toTab(a.slice(4)); return; }
    if(a.indexOf('lesson:') === 0){ S.lesson = Number(a.slice(7)); S.step = 0; go('lesson'); return; }
    if(a.indexOf('pick:') === 0){ answer(a.slice(5)); return; }
    switch(a){
      case 'lang':
        var lb = document.getElementById('langBtn'); if(lb) lb.click(); render(); break;
      case 'home': S.drill = S.view === 'drill' ? null : S.drill; go('home'); break;
      case 'lessonPrev': S.step = Math.max(0, S.step - 1); go('lesson', false); root.scrollTop = 0; break;
      case 'lessonNext': S.step++; go('lesson', false); root.scrollTop = 0; break;
      case 'lessonDone': D.lessons[LESSONS[S.lesson].id] = true; save(); go('home'); break;
      case 'drill:start': startDrill(false); break;
      case 'drill:review': startDrill(true); break;
      case 'hint': if(S.drill){ S.drill.hintShown = true; render(); } break;
      case 'chart': S.chartFrom = S.view; S.chartReturnDrill = S.view === 'drill'; go('chart'); break;
      case 'chartBack': go(S.chartFrom === 'drill' && S.drill ? 'drill' : 'home', false); break;
      case 'next': nextQuestion(); break;
    }
  });
  document.addEventListener('keydown', function(e){
    if(root.hidden || e.key !== 'Escape') return;
    if(S.view === 'home') close(); else if(S.view === 'chart') root.querySelector('[data-act="chartBack"]').click(); else go('home');
  });

  window.BJLearn = {open:open, close:close};
  if(/[?&](test|learndbg)=1/.test(window.location.search)){
    window.BJLearn._ = {LESSONS:LESSONS, ALL_IDS:ALL_IDS, UPS:UPS, buildHand:buildHand, scenario:scenario, standard:standard, chartAction:chartAction, CHART_ROWS:CHART_ROWS,
      parseCard:parseCard, state:function(){ return D; }, S:function(){ return S; }, pickIds:pickIds, masteredCount:masteredCount};
  }
  function spkGlyph(){
    if(!window.GoldieAudio) return '';
    var m = window.GoldieAudio.getMode();
    return m === 'mute' ? '🔇' : (m === 'sfx' ? '♪' : '🎵');
  }
  function spkLabel(){
    if(!window.GoldieAudio) return '全开';
    var m = window.GoldieAudio.getMode();
    return m === 'mute' ? '声音已关' : (m === 'sfx' ? '仅音效' : '全开');
  }
  function cycleAudioLearn(){
    if(window.GoldieAudio){
      var m = window.GoldieAudio.getMode();
      var next = m === 'all' ? 'sfx' : (m === 'sfx' ? 'mute' : 'all');
      window.GoldieAudio.setMode(next);
      var msg = next === 'all' ? '音乐已开，音效保留' : (next === 'sfx' ? '音乐已关，音效保留' : '已静音，全部关闭');
      showToast(msg);
    }
  }
  function showToast(text){
    var el = document.getElementById('bubble');
    if(!el) return;
    el.textContent = text;
    el.style.opacity = '1';
    el.setAttribute('aria-hidden', 'false');
    clearTimeout(window.__bjAudioToast);
    window.__bjAudioToast = setTimeout(function(){
      el.style.opacity = '0';
      el.setAttribute('aria-hidden', 'true');
    }, 1200);
  }
})();
