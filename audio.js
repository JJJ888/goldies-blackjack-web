/* Goldie's Blackjack — 音频合成模块 (BJ-019, route A: 全合成, 零音频文件)
 * 经典 script IIFE, 禁止 ES Modules. file:// 安全.
 * 公开接口: init / unlock / play(id, opts) / setMode / getMode / setForeground / dispose
 * 声音纯表现层: 不驱动/阻塞/等待游戏逻辑; 所有 Promise 拒绝自行 catch; 业务层经安全包装调用.
 */
(function(){
  'use strict';

  var TEST = window.location.search.indexOf('test=1') !== -1;
  var AUDIO_KEY = 'bj_v1_audio';
  var MODE_ALL = 'all', MODE_SFX = 'sfx', MODE_MUTE = 'mute';
  var BGM_LEVEL = 0.05;   // 可调：BGM 淡入与恢复目标电平
  var SFX_BOOST = 4;      // 可调：音效整体增益倍数

  var t = window.I18N && typeof window.I18N.t === 'function' ? window.I18N.t : function(k){ return k; };

  var SVG_ON = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19"/><path d="M15.5 10a5.5 5.5 0 0 1 0 8"/><path d="M20.5 12a3.5 3.5 0 0 1 0 6"/></svg>';
  var SVG_SFX = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19"/><path d="M17 12a3 3 0 0 1 0 6"/></svg>';
  var SVG_OFF = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19"/><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

  // ---------- 独立 PRNG (绝不碰游戏 Math.random 序列) ----------
  function PRNG(seed){
    var s = seed >>> 0;
    if(s === 0) s = 0x9E3779B9;
    return function(){
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s >>> 8) / 0xFFFFFF;
    };
  }
  var audioRnd = PRNG(Date.now());

  function rndRange(min, max){
    return min + audioRnd() * (max - min);
  }

  // ---------- 上下文与总线 ----------
  var Ctx = window.AudioContext || window.webkitAudioContext;
  var ctx = null, bus = null, masterGain = null;
  var started = false;        // AudioContext 已 resume 并可调度
  var unlocking = false;      // 解锁中
  var foreground = true;      // 前后台标志，默认 true
  var unlockListeners = [];   // 解锁失败保留监听，下次手势重试
  var unlockGesture = null;   // 解锁成功后移除的手势监听句柄

  function ensureCtx(){
    if(ctx) return ctx;
    if(!Ctx) return null;
    ctx = new Ctx();
    bus = ctx.createDynamicsCompressor();
    bus.threshold.value = -1;
    bus.knee.value = 30;
    bus.ratio.value = 12;
    bus.attack.value = 0.003;
    bus.release.value = 0.25;
    masterGain = ctx.createGain();
    masterGain.gain.value = (mode !== MODE_MUTE && foreground) ? 1 : 0;
    bus.connect(masterGain);
    masterGain.connect(ctx.destination);
    return ctx;
  }

  // ---------- 模式与存档 ----------
  var mode = MODE_ALL;
  function loadMode(){
    if(TEST) return MODE_ALL;
    try{ var v = localStorage.getItem(AUDIO_KEY); }catch(e){ v = null; }
    if(v === MODE_ALL || v === MODE_SFX || v === MODE_MUTE) mode = v;
  }
  function saveMode(){
    if(TEST) return;
    try{ localStorage.setItem(AUDIO_KEY, mode); }catch(e){
      // 写失败保留内存状态，不影响游戏
    }
  }
  loadMode();
  var _lbl = mode === MODE_MUTE ? t('audioOff') : (mode === MODE_SFX ? t('audioSfx') : t('audioOn'));
  var _svg = mode === MODE_MUTE ? SVG_OFF : (mode === MODE_SFX ? SVG_SFX : SVG_ON);
  document.querySelectorAll('.spk').forEach(function(s){
    s.setAttribute('aria-label', _lbl);
    s.innerHTML = _svg;
  });

  function showToast(text){
    // 约 1.2 秒短提示，复用现有 #bubble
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
  window.__bjShowToast = showToast;

  // ---------- 声音缓冲区预生成 ----------
  var buffers = {};
  var buffersReady = false; // 全生命周期只生成一次缓冲区
  var sampleRate = 44100;

  function makeBuffer(len){
    if(!ctx) return null;
    return ctx.createBuffer(1, len, sampleRate);
  }

  function fill(buf, fn){
    var ch = buf.getChannelData(0);
    for(var i = 0; i < buf.length; i++) ch[i] = fn(i / sampleRate, i);
    return buf;
  }

  function env(t, d, a, r){
    // 攻击/持续/释放包络，0-1
    if(t < a) return t / a;
    if(t > d - r) return (d - t) / r;
    return 1;
  }

  function oscFreqFromNote(n){
    return 440 * Math.pow(2, (n - 69) / 12);
  }

  function genChip(){
    var len = sampleRate * 0.22;
    return makeBuffer(len) && fill(makeBuffer(len), function(t){
      var f = rndRange(900, 1400);
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.22, 0.01, 0.06);
      v += Math.sin(2 * Math.PI * f * 2 * t) * 0.4 * env(t, 0.22, 0.01, 0.06);
      return v * 0.15;
    });
  }

  function genDeal(){
    var len = sampleRate * 0.18;
    return fill(makeBuffer(len), function(t){
      var f = rndRange(1100, 1600);
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.18, 0.005, 0.05);
      return v * 0.18;
    });
  }

  function genFlip(){
    var len = sampleRate * 0.2;
    return fill(makeBuffer(len), function(t){
      var f = 600 + 400 * t;
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.2, 0.02, 0.08);
      return v * 0.16;
    });
  }

  function genClick(){
    var len = sampleRate * 0.06;
    return fill(makeBuffer(len), function(t){
      var n = audioRnd() * 2 - 1;
      return n * env(t, 0.06, 0.005, 0.02) * 0.12;
    });
  }

  function genTone(freq, dur, gain, type){
    if(type === void 0) type = 'sine';
    var len = sampleRate * dur;
    return fill(makeBuffer(len), function(t){
      var v = 0;
      if(type === 'sine') v = Math.sin(2 * Math.PI * freq * t);
      else if(type === 'triangle'){
        var x = (freq * t) % 1;
        v = 2 * Math.abs(2 * x - 1) - 1;
      }
      return v * env(t, dur, 0.02, dur * 0.4) * gain;
    });
  }

  function genWin(){
    var len = sampleRate * 0.7;
    return fill(makeBuffer(len), function(t){
      var f1 = 523.25, f2 = 659.25, f3 = 783.99;
      var v = (Math.sin(2 * Math.PI * f1 * t) + Math.sin(2 * Math.PI * f2 * t) + Math.sin(2 * Math.PI * f3 * t)) / 3;
      return v * env(t, 0.7, 0.05, 0.3) * 0.18;
    });
  }

  function genBlackjack(){
    var len = sampleRate * 1.1;
    return fill(makeBuffer(len), function(t){
      var v = 0;
      // C5 E5 G5 C6，每音独立包络
      [72, 76, 79, 84].forEach(function(m, i){
        var nt = t - i * 0.22;
        if(nt >= 0 && nt < 0.3){
          var f = noteFreq(m);
          v += Math.sin(2 * Math.PI * f * nt) * env(nt, 0.3, 0.05, 0.18);
        }
      });
      return v * 0.15;
    });
  }

  function genLose(){
    var len = sampleRate * 0.6;
    return fill(makeBuffer(len), function(t){
      var f = 220 - 100 * t;
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.6, 0.02, 0.2);
      return v * 0.16;
    });
  }

  function genPush(){
    var len = sampleRate * 0.4;
    return fill(makeBuffer(len), function(t){
      var f = 400;
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.4, 0.02, 0.1);
      return v * 0.14;
    });
  }

  function genGiftDrop(){
    var len = sampleRate * 0.5;
    return fill(makeBuffer(len), function(t){
      var f = 800 + 400 * Math.sin(2 * Math.PI * 3 * t);
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.5, 0.05, 0.15);
      return v * 0.17;
    });
  }

  function genGiftOpen(){
    var len = sampleRate * 0.5;
    return fill(makeBuffer(len), function(t){
      var f = 1000 + 500 * t;
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.5, 0.03, 0.1);
      return v * 0.18;
    });
  }

  function genGiftRare(){
    var len = sampleRate * 0.9;
    return fill(makeBuffer(len), function(t){
      var f = 1200 + 800 * Math.sin(2 * Math.PI * 2 * t);
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.9, 0.05, 0.3);
      v += Math.sin(2 * Math.PI * f * 2 * t) * 0.4 * env(t, 0.9, 0.05, 0.3);
      return v * 0.22;
    });
  }

  function genShuffle(){
    var len = sampleRate * 0.6;
    return fill(makeBuffer(len), function(t){
      var n = audioRnd() * 2 - 1;
      var f = 200 + 600 * audioRnd();
      var v = Math.sin(2 * Math.PI * f * t) * 0.3 + n * 0.1;
      return v * env(t, 0.6, 0.02, 0.2);
    });
  }

  function genCorrect(){
    var len = sampleRate * 0.35;
    return fill(makeBuffer(len), function(t){
      var f = 800 + 200 * t;
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.35, 0.02, 0.1);
      return v * 0.16;
    });
  }

  function genIncorrect(){
    var len = sampleRate * 0.35;
    return fill(makeBuffer(len), function(t){
      var f = 300 - 100 * t;
      var v = Math.sin(2 * Math.PI * f * t) * env(t, 0.35, 0.02, 0.1);
      return v * 0.14;
    });
  }

  function genError(){
    var len = sampleRate * 0.3;
    return fill(makeBuffer(len), function(t){
      var n = audioRnd() * 2 - 1;
      return n * env(t, 0.3, 0.01, 0.1) * 0.15;
    });
  }

  function genBuffers(){
    buffers.chip = genChip();
    buffers.deal = genDeal();
    buffers.flip = genFlip();
    buffers.click = genClick();
    buffers.win = genWin();
    buffers.blackjack = genBlackjack();
    buffers.lose = genLose();
    buffers.push = genPush();
    buffers.giftDrop = genGiftDrop();
    buffers.giftOpen = genGiftOpen();
    buffers.giftRare = genGiftRare();
    buffers.shuffle = genShuffle();
    buffers.correct = genCorrect();
    buffers.incorrect = genIncorrect();
    buffers.error = genError();
  }

  // ---------- 声音管理 ----------
  var voices = [];
  var lastPlayTime = {};
  var MIN_GAP = {chip: 60, deal: 60, flip: 60, click: 50, win: 200, blackjack: 300, lose: 200, push: 200, giftDrop: 200, giftOpen: 200, giftRare: 300, shuffle: 300, correct: 200, incorrect: 200, error: 300};
  var MAX_VOICES = 6;
  var unlockPending = [];
  function soundPrio(id){
    switch(id){
      case 'win': case 'lose': case 'push': case 'blackjack': return 4;
      case 'deal': case 'flip': case 'shuffle': return 3;
      case 'chip': return 2;
      default: return 1;
    }
  }

  function stopVoice(v){
    try{ v.gain.cancelScheduledValues(0); v.gain.setValueAtTime(0, ctx.currentTime); v.node.disconnect(); }catch(e){}
  }

  function freeVoice(v){
    var i = voices.indexOf(v);
    if(i >= 0) voices.splice(i, 1);
  }

  function stopAllVoices(){
    while(voices.length){
      var v = voices.pop();
      try{ stopVoice(v); }catch(e){}
    }
  }

  function preemptLow(id){
    var p = soundPrio(id);
    var victim = null;
    for(var i = 0; i < voices.length; i++){
      var v = voices[i];
      if(soundPrio(v.id) < p){ victim = v; break; }
    }
    if(victim){
      stopVoice(victim);
      freeVoice(victim);
    }
  }

  function playBuffer(buf, opts){
    if(!ctx || !started || !buf) return;
    if(mode === MODE_MUTE) return;
    var id = opts && opts.id ? opts.id : 'fx';
    if(voices.length >= MAX_VOICES){
      if(soundPrio(id) <= 1) return;
      preemptLow(id);
      if(voices.length >= MAX_VOICES) return;
    }
    var gain = ctx.createGain();
    var node = ctx.createBufferSource();
    node.buffer = buf;
    node.connect(gain);
    gain.connect(bus);
    var g = (opts && opts.gain !== undefined) ? opts.gain : 1;
    if(mode === MODE_SFX) g *= 1;
    gain.gain.setValueAtTime(g, ctx.currentTime);
    node.start(0);
    var t = ctx.currentTime + buf.duration;
    var v = {node: node, gain: gain, buf: buf, stopTime: t, id: id};
    voices.push(v);
    node.onended = function(){ freeVoice(v); };
    setTimeout(function(){ freeVoice(v); try{ node.disconnect(); gain.disconnect(); }catch(e){} }, (t - ctx.currentTime) * 1000 + 100);
  }

  function shouldLimit(id){
    var now = Date.now();
    var last = lastPlayTime[id] || 0;
    var gap = MIN_GAP[id] || 60;
    if(now - last < gap) return true;
    lastPlayTime[id] = now;
    return false;
  }

  var sfxGain = {chip:0.15, deal:0.18, flip:0.16, click:0.12, win:0.18, blackjack:0.22, lose:0.16, push:0.14, giftDrop:0.17, giftOpen:0.18, giftRare:0.22, shuffle:0.14, correct:0.16, incorrect:0.14, error:0.15};

  function play(id, opts){
    if(!foreground) return;   // 非前台不发音
    opts = opts || {};
    if(mode === MODE_MUTE) return;
    if(TEST){
      if(!started){
        if(window.__bjAudioHook && window.__bjAudioHook.recorded){
          window.__bjAudioHook.recorded.push({id:id, time:Date.now()});
        }
        return;
      }
    }
    if(!ctx) ensureCtx();
    if(!ctx || !started){
      unlockPending.push(function(){ play(id, opts); });
      return;
    }
    if(shouldLimit(id)) return;
    var buf = buffers[id];
    if(!buf) return;
    var g = sfxGain[id] || 0.15;
    if(opts.gain !== undefined) g = opts.gain;
    var detune = (audioRnd() - 0.5) * 80;
    var vg = g * (0.96 + audioRnd() * 0.08) * SFX_BOOST;
    playBuffer(buf, {gain: vg, id: id});
  }

  // ---------- BJ-025 音乐引擎（规格：reviews/BJ-025-music-spec.md + Lux 修正案）----------
  var MUSIC = {
    active: false,
    mode: null,        // 'play' | 'learn'
    tickCount: 0,
    nextTickTime: 0,
    timer: null,
    voices: {}
  };
  var gPlay = null, gLearn = null;   // 模式子增益：声部 -> BGM 总线（≤ 1.0）
  var busGain = null;                // 总线入口增益 0.05，duck 作用于此
  var brushBuf = null;               // 1.0 s 白噪声缓冲，启动时预生成
  var brushHP = null, brushBP = null;// 复用滤波器：高通 6500 Hz，带通 3800 Hz / Q 0.8
  var brushRnd = null;               // mulberry32(0x5EED)：刷子偏移与力度抖动
  var switchTimer = null;            // setMusicMode 400 ms 防抖
  var switchHandles = [];            // confirmSwitch 延时回调句柄
  var switchPending = null;          // confirmSwitch 在途目标，重复请求同目标不取消切换
  var switchGen = 0;                 // 切换代数，迟到延时回调以此作废
  var wantMusic = 'play';            // sfx/mute 下仅记住模式，不起声部
  var playStarted = false, learnStarted = false;

  // ⑧-1 根音映射：7 级查表（Lux 修正案已计入），超出 1-7 抛错
  var ROOT_MAP = {1:48, 2:50, 3:52, 4:53, 5:55, 6:57, 7:59};
  function rootMidi(level){
    var m = ROOT_MAP[level];
    if(m === undefined) throw new Error('music: bad chord level ' + level);
    return m;
  }

  // ⑧-2 和弦声部：每档「级数 -> 3 个绝对 MIDI」，不再用 [0,+4,+7] 公式
  var CHORD_PLAY = {1:[55,59,64], 2:[57,60,65], 3:[59,62,67], 4:[57,60,64], 5:[59,62,65], 6:[55,60,64]};
  var CHORD_LEARN = {1:[55,59,64], 2:[57,60,65], 3:[55,59,62], 4:[57,60,64], 5:[53,59,62], 6:[55,60,64]};

  // 打牌档贝斯走动表：每小节 [偶数遍 t0 t2 t4 t6, 奇数遍 t0 t2 t4 t6]；
  // 根音位置已按修正案提升（V 43→55，vi 45→57），其余不动
  var BASS_PLAY = [
    [48,55,48,47, 48,52,55,47],
    [57,52,57,48, 57,48,52,48],
    [50,57,50,45, 50,53,50,45],
    [55,50,55,50, 55,47,50,53],
    [52,59,52,47, 52,55,52,47],
    [57,52,57,48, 57,48,52,48],
    [50,57,50,45, 50,53,50,45],
    [55,50,55,52, 55,47,50,52],
    [53,60,53,45, 53,57,53,45],
    [55,50,55,50, 55,47,50,53],
    [52,59,52,47, 52,55,52,47],
    [57,52,57,52, 57,48,52,55],
    [53,60,53,52, 53,57,53,52],
    [50,57,50,45, 50,53,50,45],
    [55,50,55,50, 55,47,50,53],
    [55,50,55,47, 55,47,50,47]
  ];

  // 打牌档旋律表：{tick, midi, dur(ticks)}，dur 省略即 1
  var MEL_PLAY = [
    [{t:0,m:76,d:2},{t:3,m:79},{t:4,m:76},{t:5,m:74},{t:6,m:72,d:2}],
    [{t:0,m:72,d:2},{t:3,m:76},{t:4,m:72},{t:5,m:71},{t:6,m:69,d:2}],
    [{t:0,m:74,d:2},{t:3,m:77},{t:4,m:74},{t:5,m:72},{t:6,m:69,d:2}],
    [{t:0,m:77,d:2},{t:3,m:74},{t:4,m:71},{t:5,m:69},{t:6,m:67,d:2}],
    [{t:0,m:79,d:2},{t:3,m:83},{t:4,m:79},{t:5,m:77},{t:6,m:76,d:2}],
    [{t:0,m:76},{t:1,m:79},{t:3,m:81},{t:4,m:79,d:2},{t:6,m:76,d:2}],
    [{t:0,m:77,d:2},{t:3,m:81},{t:4,m:77},{t:5,m:76},{t:6,m:74,d:2}],
    [{t:0,m:79,d:2},{t:3,m:77},{t:4,m:74},{t:5,m:71},{t:6,m:74},{t:7,m:77}],
    [{t:0,m:84,d:2},{t:3,m:81},{t:4,m:77,d:2},{t:6,m:81},{t:7,m:84}],
    [{t:0,m:83,d:2},{t:3,m:79},{t:4,m:74,d:2},{t:6,m:77},{t:7,m:79}],
    [{t:0,m:83,d:2},{t:3,m:79},{t:4,m:76,d:2},{t:6,m:79},{t:7,m:83}],
    [{t:0,m:81,d:2},{t:3,m:79},{t:4,m:76,d:2},{t:6,m:72},{t:7,m:76}],
    [{t:0,m:81},{t:2,m:84},{t:4,m:81},{t:6,m:77},{t:7,m:81}],
    [{t:0,m:81},{t:2,m:77},{t:4,m:74},{t:6,m:77},{t:7,m:81}],
    [{t:0,m:83},{t:2,m:79},{t:4,m:74,d:2},{t:6,m:77},{t:7,m:79}],
    [{t:0,m:77,d:2},{t:3,m:74},{t:4,m:71,d:2},{t:6,m:74}]
  ];
  var MEL_REST_PASS13 = {2:1,4:1,6:1,8:1};  // pass 1、3：第 2、4、6、8 小节旋律休止
  var MEL_REST_PASS3 = {1:1,2:1,3:1,4:1};   // pass 3：第 1–4 小节旋律与刷子休止
  var STAB_TICKS = [
    [0,3,6],[0,3,6],[0,3,6],[0,3,6],
    [0,3,6],[0,3,6],[0,3,6],[0,3,6],
    [0,2,5],[0,2,5],[0,2,5],[0,2,5],
    [0,3,6],[0,3,6],[0,3,6],[0,3,6]
  ];
  var STAB_ACCENT = [1.00, 0.80, 0.85];
  var BRUSH_PLAY = [
    {t:'hp',l:0.05,d:0.040},{t:'hp',l:0.10,d:0.045},{t:'bp',l:0.14,d:0.090},
    {t:'hp',l:0.10,d:0.045},{t:'hp',l:0.05,d:0.040},{t:'hp',l:0.10,d:0.045},
    {t:'bp',l:0.14,d:0.090},{t:'hp',l:0.12,d:0.050}
  ];
  function barPressure(barInCycle){
    if(barInCycle < 12) return 1.00;
    return [1.00, 1.10, 1.20, 1.30][barInCycle - 12];
  }

  // MODES 参数对象（⑧-5）：调度器只读当前模式对象
  var MODES = {
    play: {tickSec:0.25, ticksPerBar:8, barsPerCycle:16, swing:0.03, subGain:1.00, fadeFirst:1.0, fadeRe:0.8},
    learn:{tickSec:0.25, ticksPerBar:16, barsPerCycle:16, swing:0,     subGain:0.70, fadeFirst:3.0, fadeRe:2.5}
  };

  // ⑧-12 mulberry32 固定种子 PRNG
  function mulberry32(a){
    return function(){
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), (1 | a));
      t = (t + Math.imul(t ^ (t >>> 7), (61 | t))) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 教学档音池与进行（⑧-4：cycle 变化时生成一整圈再查表）
  var POOL_LEARN = {1:[72,74,76,79,83,84], 2:[72,74,76,77,81,84], 3:[74,76,79,83],
                    4:[72,76,77,79,81,84], 5:[74,77,79,81,83], 6:[72,76,79,81,83,84]};
  var PROG_LEARN_A = [1,3,4,1,6,2,4,5];  // 两小节一和弦，bars 1-2, 3-4, ...
  var PROG_LEARN_B = [1,6,4,2,1,3,4,5];
  var RHYTHMS = [[2],[0,8],[4,10],[0,6,12]];
  var RHYTHM_W = [25, 35, 25, 15];
  var learnMelodyCache = {};  // cycle -> 生成结果

  // 教学档旋律生成：返回 16 小节，每小节 [{tick, midi}]；休止小节 []
  // 规则：每小节先按权重抽节奏型，再逐音抽音高；休止小节不消耗随机数；
  // 音高权重按与上一音距离（1-2 半音 4，3-4 半音 3，5 半音 2，>=6 半音 0.5，同音 1，连续重复一次后为 0）；
  // 首音取离 G5(79) 最近的池内音。
  function genLearnCycle(cycle){
    var rnd = mulberry32(0x6F1D + cycle);
    var prog = (cycle % 2 === 0) ? PROG_LEARN_A : PROG_LEARN_B;
    var out = [];
    var prev = null, prevRepeated = 0;
    for(var bar = 1; bar <= 16; bar++){
      if(bar % 4 === 0){ out.push([]); continue; }  // 第 4、8、12、16 小节休止
      var level = prog[Math.floor((bar - 1) / 2)];
      var pool = POOL_LEARN[level];
      var r = rnd() * 100, wacc = 0, ticks = null;
      for(var i = 0; i < RHYTHMS.length; i++){
        wacc += RHYTHM_W[i];
        if(r < wacc){ ticks = RHYTHMS[i]; break; }
      }
      var notes = [];
      for(var ti = 0; ti < ticks.length; ti++){
        var pick;
        if(prev === null){
          // 首音取离 G5(79) 最近的池内音（确定性，不消耗随机数）
          pick = pool.reduce(function(best, m){
            var d = Math.abs(m - 79);
            return d < best.d ? {m: m, d: d} : best;
          }, {m: pool[0], d: Infinity}).m;
        } else {
          var total = 0, cw = [];
          for(var pi = 0; pi < pool.length; pi++){
            var d = Math.abs(pool[pi] - prev);
            var w;
            if(pool[pi] === prev){ w = prevRepeated >= 1 ? 0 : 1; }
            else if(d <= 2){ w = 4; }
            else if(d <= 4){ w = 3; }
            else if(d === 5){ w = 2; }
            else { w = 0.5; }
            total += w; cw.push(total);
          }
          var rr = rnd() * total;
          pick = null;
          for(var pi = 0; pi < pool.length; pi++){ if(rr < cw[pi]){ pick = pool[pi]; break; } }
          if(pick === null) pick = pool[pool.length - 1];
        }
        if(prev !== null && pick === prev) prevRepeated++; else prevRepeated = 0;
        prev = pick;
        notes.push({t: ticks[ti], m: pick});
      }
      out.push(notes);
    }
    return out;
  }

  function noteFreq(n){ return 440 * Math.pow(2, (n - 69) / 12); }

  // ---------- 调度器：整数 tickCount 网格，前瞻 0.6 s，每 100 ms 检查（⑧-7）----------
  function musicScheduler(){
    if(!MUSIC.active){
      return;
    }
    if(!ctx || !started){
      MUSIC.timer = setTimeout(musicScheduler, 100);
      return;
    }
    var now = ctx.currentTime;
    while(MUSIC.nextTickTime < now + 0.6){
      try{ dispatchTick(MUSIC.tickCount, MUSIC.nextTickTime); }catch(e){ console.error('music: tick error', e && e.message ? e.message : e); }
      MUSIC.nextTickTime += 0.25;
      MUSIC.tickCount++;
    }
    MUSIC.timer = setTimeout(musicScheduler, 100);
  }

  function dispatchTick(tickCount, baseTime){
    var mode = MUSIC.mode;
    var m = MODES[mode];
    var tickInBar = tickCount % m.ticksPerBar;
    var barIdx = Math.floor(tickCount / m.ticksPerBar);
    var barInCycle = barIdx % m.barsPerCycle;
    var pass = Math.floor(barIdx / m.barsPerCycle);
    var swing = (mode === 'play' && m.swing && (tickInBar % 2 === 1)) ? m.swing : 0;
    var t = baseTime + swing;
    if(mode === 'play') dispatchPlay(tickInBar, barInCycle, pass, t);
    else dispatchLearn(tickInBar, barInCycle, pass, barIdx, t);
  }

  // ---------- 声部注册表（⑧-10）：每模式记录发声中的振荡器，切换时 stop + disconnect----------
  function registerVoice(mode, osc, gainNode){
    var arr = MUSIC.voices[mode] = MUSIC.voices[mode] || [];
    var rec = {osc: osc, gain: gainNode};
    arr.push(rec);
    osc.onended = function(){
      var i = arr.indexOf(rec);
      if(i >= 0) arr.splice(i, 1);
    };
  }
  function stopModeVoices(m){
    var arr = MUSIC.voices[m] || [];
    while(arr.length){
      var rec = arr.pop();
      try{ rec.osc.stop(ctx.currentTime); rec.osc.disconnect(); }catch(e){}
      try{ rec.gain.disconnect(); }catch(e){}
    }
  }

  // ⑧-6 包络公共函数：linear attack；exp 用 setTargetAtTime 到 0.0001；lin 线性下降到 0
  function voiceStart(gainNode, t, peak, attack){
    gainNode.gain.value = 0;
    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(peak, t + attack);
  }
  function voiceExpTail(gainNode, t, attack, tau){
    gainNode.gain.setTargetAtTime(0.0001, t + attack, tau);
  }
  function voiceLinTail(gainNode, t, dur){
    gainNode.gain.linearRampToValueAtTime(0, t + dur);
  }

  function playOsc(mode, type, freq, gainNode, t, dur, peak, attack, tau){
    var osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    voiceStart(gainNode, t, peak, attack);
    if(tau) voiceExpTail(gainNode, t, attack, tau);
    osc.connect(gainNode);
    gainNode.connect((mode === 'learn') ? gLearn : gPlay);
    osc.start(t);
    osc.stop(t + dur);
    registerVoice(mode, osc, gainNode);
    setTimeout(function(){
      try{ osc.disconnect(); gainNode.disconnect(); }catch(e){}
    }, Math.max(0, (t + dur - ctx.currentTime)) * 1000 + 40);
  }

  // ---------- 打牌档分派（⑧-1～④）----------
  function dispatchPlay(tickInBar, barInCycle, pass, t){
    // 和弦刺音：1-8、13-16 小节用 tick 0·3·6，9-12 小节用 tick 0·2·5；重音 1.00/0.80/0.85
    var stabIdx = STAB_TICKS[barInCycle];
    var si = stabIdx.indexOf(tickInBar);
    if(si >= 0){
      var level = [1,6,2,5,3,6,2,5,4,5,3,6,4,2,5,5][barInCycle];
      var notes = CHORD_PLAY[level];
      var filt = ctx.createBiquadFilter();
      filt.type = 'lowpass'; filt.frequency.value = 2200; filt.Q.value = 0.7;
      filt.connect(gPlay);
      notes.forEach(function(midi, i){
        var g = ctx.createGain();
        var osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(noteFreq(midi), t);
        voiceStart(g, t, (0.167 * 0.26) * STAB_ACCENT[si], 0.008);
        voiceExpTail(g, t, 0.008, 0.09);
        osc.connect(g);
        g.connect(filt);
        osc.start(t);
        osc.stop(t + (tickInBar === 0 ? 0.30 : 0.22));
        registerVoice('play', osc, g);
        setTimeout(function(){ try{ osc.disconnect(); g.disconnect(); }catch(e){} }, Math.max(0, (t + (tickInBar === 0 ? 0.30 : 0.22) - ctx.currentTime)) * 1000 + 40);
      });
      setTimeout(function(){ try{ filt.disconnect(); }catch(e){} }, Math.max(0, (t + 0.30 - ctx.currentTime)) * 1000 + 40);
    }
    // 贝斯：tick 0、2、4、6
    var bi = [0,2,4,6].indexOf(tickInBar);
    if(bi >= 0){
      var midi = BASS_PLAY[barInCycle][(pass % 2) * 4 + bi];
      var g = ctx.createGain();
      var osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(noteFreq(midi), t);
      voiceStart(g, t, (tickInBar === 0 || tickInBar === 4 ? 0.90 : 0.75) * 0.26, 0.010);
      voiceExpTail(g, t, 0.010, 0.16);
      osc.connect(g);
      g.connect(gPlay);
      osc.start(t);
      osc.stop(t + 0.45);
      registerVoice('play', osc, g);
      setTimeout(function(){ try{ osc.disconnect(); g.disconnect(); }catch(e){} }, Math.max(0, (t + 0.45 - ctx.currentTime)) * 1000 + 40);
    }
    // 旋律：pass 1、3 的 2、4、6、8 小节休止；pass 3 的 1-4 小节休止
    var barNo = barInCycle + 1;
    var rest = (pass % 2 === 1 && MEL_REST_PASS13[barNo]) || (pass % 4 === 3 && MEL_REST_PASS3[barNo]);
    if(!rest){
      MEL_PLAY[barInCycle].forEach(function(note){
        if(note.t !== tickInBar) return;
        var dd = note.d || 1;
        var g = ctx.createGain();
        var osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(noteFreq(note.m), t);
        voiceStart(g, t, (tickInBar === 0 || tickInBar === 4 ? 1.00 : 0.85) * 0.26, 0.006);
        voiceExpTail(g, t, 0.006, dd >= 2 ? 0.22 : 0.14);
        osc.connect(g);
        g.connect(gPlay);
        osc.start(t);
        osc.stop(t + dd * 0.25 + 0.10);
        registerVoice('play', osc, g);
        setTimeout(function(){ try{ osc.disconnect(); g.disconnect(); }catch(e){} }, Math.max(0, (t + dd * 0.25 + 0.10 - ctx.currentTime)) * 1000 + 40);
      });
    }
    // 刷子：启动时预生成 1.0 s 白噪声缓冲，随机偏移播放；hp/bp 滤波器复用，每次只新建 BufferSource + Gain（⑧-8）
    var b = BRUSH_PLAY[tickInBar];
    if(b){
      var pres = barPressure(barInCycle);
      var jitter = 0.9 + (brushRnd || audioRnd)() * 0.2;
      var loud = b.l * 0.26 * pres * jitter;
      var dd = (barInCycle === 15 && tickInBar >= 6) ? 0.070 : b.d;
      var node = ctx.createBufferSource();
      node.buffer = brushBuf;
      var off = (brushRnd || audioRnd)() * Math.max(0, 1.0 - dd);
      var filt = (b.t === 'bp') ? brushBP : brushHP;
      if(b.t === 'bp'){ filt.type = 'bandpass'; filt.frequency.value = 3800; filt.Q.value = 0.8; }
      else { filt.type = 'highpass'; filt.frequency.value = 6500; }
      var g = ctx.createGain();
      voiceStart(g, t, loud, 0.002);
      voiceLinTail(g, t, dd);
      node.connect(filt);
      filt.connect(g);
      g.connect(gPlay);
      node.start(t, off, dd);
        registerVoice('play', node, g);
        setTimeout(function(){ try{ node.disconnect(); filt.disconnect(g); g.disconnect(); }catch(e){} }, Math.max(0, (t + dd - ctx.currentTime)) * 1000 + 40);
    }
  }

  // ---------- 教学档分派 -----------
  function dispatchLearn(tickInBar, barInCycle, pass, barIdx, t){
    var cycle = Math.floor(barIdx / 16);
    var prog = (pass % 2 === 0) ? PROG_LEARN_A : PROG_LEARN_B;
    var level = prog[Math.floor(barInCycle / 2)];
    // 和弦垫底：两小节一换，tick 0 起音；每音正弦+三角(+6 音分)，低通 1100，6 个振荡器共用滤波器
    if(tickInBar === 0 && barInCycle % 2 === 0){
      var notes = CHORD_LEARN[level];
      var filt = ctx.createBiquadFilter();
      filt.type = 'lowpass'; filt.frequency.value = 1100; filt.Q.value = 0.5;
      filt.connect(gLearn);
      var sinePeak = (0.40 / 6) * 0.26;
      notes.forEach(function(midi){
        var o1 = ctx.createOscillator(); o1.type = 'sine';
        o1.frequency.setValueAtTime(noteFreq(midi), t);
        var g1 = ctx.createGain();
        voiceStart(g1, t, sinePeak, 0.01);
        o1.connect(g1); g1.connect(filt);
        o1.start(t); o1.stop(t + 9.6);
        registerVoice('learn', o1, g1);
        scheduleCleanup(o1, g1, t + 9.6);
        var o2 = ctx.createOscillator(); o2.type = 'triangle';
        o2.frequency.setValueAtTime(noteFreq(midi), t); o2.detune.value = 6;
        var g2 = ctx.createGain();
        voiceStart(g2, t, sinePeak * 0.35, 0.01);
        o2.connect(g2); g2.connect(filt);
        o2.start(t); o2.stop(t + 9.6);
        registerVoice('learn', o2, g2);
        scheduleCleanup(o2, g2, t + 9.6);
      });
      setTimeout(function(){ try{ filt.disconnect(); }catch(e){} }, Math.max(0, (t + 9.6 - ctx.currentTime)) * 1000 + 40);
      // 贝斯：tick 0 一个根音，两小节同音高；低通 600，attack 0.25，τ=0.9，3.8 s 停止
      var gb = ctx.createGain();
      var ob = ctx.createOscillator(); ob.type = 'triangle';
      ob.frequency.setValueAtTime(noteFreq(rootMidi(level)), t);
      voiceStart(gb, t, 0.45 * 0.26, 0.25);
      voiceExpTail(gb, t, 0.25, 0.9);
      ob.connect(gb); gb.connect(gLearn);
      ob.start(t); ob.stop(t + 3.8);
      registerVoice('learn', ob, gb);
      setTimeout(function(){ try{ ob.disconnect(); gb.disconnect(); }catch(e){} }, Math.max(0, (t + 3.8 - ctx.currentTime)) * 1000 + 40);
    }
    // 刷子：每小节仅 tick 8（第 3 拍），带通 4500 / Q 0.7，0.30 s，attack 0.08 先渐强后渐弱
    if(tickInBar === 8){
      var node = ctx.createBufferSource();
      node.buffer = brushBuf;
      var off = (brushRnd || audioRnd)() * 0.7;
      var filt = brushBP;
      filt.type = 'bandpass'; filt.frequency.value = 4500; filt.Q.value = 0.7;
      var g = ctx.createGain();
      voiceStart(g, t, 0.04 * 0.26, 0.08);
      voiceLinTail(g, t, 0.30);
      node.connect(filt);
      filt.connect(g);
      g.connect(gLearn);
      node.start(t, off, 0.30);
        registerVoice('learn', node, g);
        setTimeout(function(){ try{ node.disconnect(); filt.disconnect(g); g.disconnect(); }catch(e){} }, Math.max(0, (t + 0.30 - ctx.currentTime)) * 1000 + 40);
    }
    // 旋律：mulberry32 生成，cycle 变化时一整圈查表；正弦 + 正弦 2f
    var mNotes = learnMelodyCache[cycle];
    if(!mNotes){
      mNotes = genLearnCycle(cycle);
      learnMelodyCache[cycle] = mNotes;
      var keys = Object.keys(learnMelodyCache);
      if(keys.length > 8) delete learnMelodyCache[keys[0]];
    }
    mNotes = mNotes[barInCycle];
    mNotes.forEach(function(note){
      if(note.t !== tickInBar) return;
      var o1 = ctx.createOscillator(); o1.type = 'sine';
      o1.frequency.setValueAtTime(noteFreq(note.m), t);
      var g1 = ctx.createGain();
      voiceStart(g1, t, 0.55 * 0.26, 0.01);
      voiceExpTail(g1, t, 0.01, 0.9);
      o1.connect(g1); g1.connect(gLearn);
      o1.start(t); o1.stop(t + 3.0);
      registerVoice('learn', o1, g1);
      scheduleCleanup(o1, g1, t + 3.0);
      var o2 = ctx.createOscillator(); o2.type = 'sine';
      o2.frequency.setValueAtTime(noteFreq(note.m + 12), t);
      var g2 = ctx.createGain();
      voiceStart(g2, t, 0.18 * 0.55 * 0.26, 0.01);
      voiceExpTail(g2, t, 0.01, 0.35);
      o2.connect(g2); g2.connect(gLearn);
      o2.start(t); o2.stop(t + 3.0);
      registerVoice('learn', o2, g2);
      scheduleCleanup(o2, g2, t + 3.0);
    });
  }
  function cleanup(osc, gainNode, stopTime){
    return function(){
      try{ osc.disconnect(); gainNode.disconnect(); }catch(e){}
    };
  }
  function scheduleCleanup(osc, gainNode, stopTime){
    setTimeout(cleanup(osc, gainNode, stopTime), Math.max(0, (stopTime - ctx.currentTime)) * 1000 + 40);
  }

  // ---------- 总线/子增益节点初始化（⑧-9：gPlay、gLearn 插在声部与 BGM 总线之间，≤ 1.0）----------
  function ensureMusicNodes(){
    if(busGain) return;
    busGain = ctx.createGain();
    busGain.gain.value = BGM_LEVEL;
    busGain.connect(bus);
    gPlay = ctx.createGain(); gPlay.gain.value = 1.0; gPlay.connect(busGain);
    gLearn = ctx.createGain(); gLearn.gain.value = 0; gLearn.connect(busGain);
    brushHP = ctx.createBiquadFilter(); brushHP.type = 'highpass'; brushHP.frequency.value = 6500;
    brushBP = ctx.createBiquadFilter(); brushBP.type = 'bandpass'; brushBP.frequency.value = 3800; brushBP.Q.value = 0.8;
    brushBuf = ctx.createBuffer(1, sampleRate, sampleRate);
    var ch = brushBuf.getChannelData(0);
    for(var i = 0; i < brushBuf.length; i++) ch[i] = audioRnd() * 2 - 1;
    brushRnd = mulberry32(0x5EED);  // ⑧-12 刷子抖动固定种子，模式开始时重置
  }

  function startMusic(m, fadeDur){
    if(!foreground) return;                 // 后台：只记录意向，不建节点、不启动调度
    if(mode !== MODE_ALL) return;           // sfx/mute：只记住模式，不起声部
    ensureCtx();
    if(!ctx || !started) return;            // 未解锁：unlock 流程再拉起
    ensureMusicNodes();
    if(switchPending === m) switchPending = null;   // 此次切换已落地，清在途守卫
    if(MUSIC.active && MUSIC.mode === m){
      stopModeVoices(m);                    // 再回到同一档：从头开始
    }
    MUSIC.active = true;
    MUSIC.mode = m;
    MUSIC.tickCount = 0;
    MUSIC.nextTickTime = ctx.currentTime;
    musicScheduler();
    busGain.gain.cancelScheduledValues(ctx.currentTime);
    busGain.gain.setValueAtTime(BGM_LEVEL, ctx.currentTime);   // stopMusic 把总线置 0，重启时必须恢复
    var g = (m === 'learn') ? gLearn : gPlay;
    var target = MODES[m].subGain;
    var now = ctx.currentTime;
    var first = (m === 'play') ? !playStarted : !learnStarted;
    if(m === 'play') playStarted = true; else learnStarted = true;
    // 首次启动：打牌档淡入 1.0 s，教学档淡入 3.0 s（渐强起点 0.0001）
    g.gain.cancelScheduledValues(now);
    g.gain.setValueAtTime(first ? 0.0001 : g.gain.value, now);
    g.gain.linearRampToValueAtTime(target, now + (first ? MODES[m].fadeFirst : fadeDur));
    if(m === 'learn' && !learnMelodyCache[0]) learnMelodyCache[0] = genLearnCycle(0);
  }

  function stopMusic(){
    switchGen++;
    MUSIC.active = false;
    if(MUSIC.timer){ clearTimeout(MUSIC.timer); MUSIC.timer = null; }
    if(switchTimer){ clearTimeout(switchTimer); switchTimer = null; }
    switchPending = null;                  // 切换任务终止，清在途守卫
    switchHandles.forEach(function(h){ clearTimeout(h); });
    switchHandles = [];
    stopModeVoices('play');
    stopModeVoices('learn');
    MUSIC.mode = null;
    if(busGain){
      try{ busGain.gain.setValueAtTime(0, ctx.currentTime); }catch(e){}
    }
  }

  // ⑧-11 setMusicMode：400 ms 防抖；sfx/mute 下只记住不发声（⑦）
  function confirmSwitch(){
    switchTimer = null;
    var to = wantMusic;
    if(switchPending && switchPending === to) return;   // 同一目标已在切换途中：不动，不清句柄、不冻增益
    switchHandles.forEach(function(h){ clearTimeout(h); });
    switchHandles = [];
    if(!ctx || !started) return;
    var from = MUSIC.mode;
    if(!to) return;
    if(from === to) return;                             // 目标档与当前档相同：不要动增益（否则把进行中的淡入冻在中途）
    var now = ctx.currentTime;
    switchGen++;
    var gen = switchGen;
    [gPlay, gLearn].forEach(function(g){
      if(!g) return;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
    });
    if(from === 'play'){
      MUSIC.active = false;                              // 停止调度新打牌档事件
      if(gPlay) gPlay.gain.linearRampToValueAtTime(0, now + 1.2); // 1.0 -> 0，1.2 s
      switchPending = to;                                // 学习档在途
      switchHandles.push(setTimeout(function(){
        if(switchGen !== gen) return;
        stopModeVoices('play');
      }, 1500));                                         // 已安排 ≤0.3 s 尾音后断开
      switchHandles.push(setTimeout(function(){
        if(switchGen !== gen) return;
        startMusic('learn', MODES.learn.fadeRe);
      }, 600));                                          // 确认后 0.6 s 开始教学档
    } else {
      MUSIC.active = false;
      if(gLearn) gLearn.gain.linearRampToValueAtTime(0, now + 2.0);
      switchPending = to;                                // 打牌档在途
      switchHandles.push(setTimeout(function(){
        if(switchGen !== gen) return;
        stopModeVoices('learn');
      }, 2100));                                         // 垫底 9.6 s 长尾不等自然结束
      switchHandles.push(setTimeout(function(){
        if(switchGen !== gen) return;
        startMusic('play', MODES.play.fadeRe);
      }, 400));                                          // 确认后 0.4 s 开始打牌档
    }
    MUSIC.mode = to;
  }

  // ---------- 背景音乐淡入/duck（作用于总线入口增益 0.05）----------
  function duckBgm(){
    if(!busGain) return;
    var cur = busGain.gain.value;
    if(cur <= 0) cur = BGM_LEVEL;
    busGain.gain.cancelScheduledValues(0);
    busGain.gain.setValueAtTime(cur, ctx.currentTime);
    busGain.gain.exponentialRampToValueAtTime(BGM_LEVEL * 0.45, ctx.currentTime + 0.2);
    busGain.gain.exponentialRampToValueAtTime(BGM_LEVEL, ctx.currentTime + 1.2); // 恢复到 BGM 电平
  }

  // ---------- 解锁 ----------
  function attemptUnlock(){
    if(unlocking || started) return; // started 后直接返回，不重复解锁、不重复生成缓冲区
    if(!ctx && !ensureCtx()) return; // 真实手势入口：先 ensureCtx 再解锁
    unlocking = true;
    var p = ctx.resume();
    function onStarted(){
      started = true;
      unlocking = false;
      if(!buffersReady){ genBuffers(); buffersReady = true; } // 只生成一次
      while(unlockListeners.length) unlockListeners.shift()();
      while(unlockPending.length) unlockPending.shift()();
      if(mode === MODE_ALL) startMusic(wantMusic, MODES.play.fadeFirst);
      // 解锁成功后移除手势监听，避免反复触发
      if(unlockGesture){
        ['click','touchend','keydown'].forEach(function(ev){
          document.removeEventListener(ev, unlockGesture);
        });
      }
    }
    if(p && p.then){
      p.then(function(){
        if(ctx.state === 'running') onStarted();
        else unlocking = false;
      }).catch(function(){
        unlocking = false;
        // 保留监听，不移除，下次手势重试
      });
    } else {
      if(ctx.state === 'running') onStarted();
      else unlocking = false;
    }
  }

  function registerUnlock(fn){
    unlockListeners.push(fn);
  }

  // ---------- 前后台 ----------
  function setForeground(fg){
    foreground = !!fg;          // 先行赋值，初始化前收到的前后台通知不再丢弃
    if(!ctx) return;
    if(fg){
      ctx.resume().catch(function(){});
      MUSIC.nextTickTime = ctx.currentTime + 0.2; // 重置调度器，不补播
      if(mode !== MODE_MUTE && masterGain){
        try{ masterGain.gain.setValueAtTime(1, ctx.currentTime); }catch(e){} // 恢复增益，不留僵尸 0
      }
      if(mode === MODE_ALL && !MUSIC.active) startMusic(wantMusic, MODES.play.fadeFirst);
    } else {
      stopMusic();                    // 后台：停音乐调度器
      stopAllVoices();              // 后台：停全部活动 voices
      if(masterGain){
        try{ masterGain.gain.setValueAtTime(0, ctx.currentTime); }catch(e){}
      }
      // 不立即 suspend，留给 visibility/pagehide 统一处理
    }
  }

  function suspend(){
    stopMusic();                // 加固：切后台时先停音乐
    if(ctx && ctx.state !== 'suspended' && ctx.state !== 'closed'){
      try{ ctx.suspend().catch(function(){}); }catch(e){}
    }
  }

  function resume(){
    if(ctx && ctx.state === 'suspended'){
      ctx.resume().catch(function(){});
    }
    if(mode === MODE_ALL && !MUSIC.active) startMusic(wantMusic, MODES.play.fadeFirst);
  }

  // ---------- 公开接口 ----------
  window.GoldieAudio = {
    init: function(){
      if(TEST) return;
      ensureCtx();
      return ctx;
    },
    unlock: function(){
      if(TEST) return;
      attemptUnlock();
    },
    play: function(id, opts){
      if(TEST) return;
      play(id, opts);
    },
    setMode: function(m){
      if(m === MODE_ALL || m === MODE_SFX || m === MODE_MUTE){
        mode = m;
        saveMode();
        var label = m === MODE_MUTE ? t('audioOff') : (m === MODE_SFX ? t('audioSfx') : t('audioOn'));
        var glyph = m === MODE_MUTE ? SVG_OFF : (m === MODE_SFX ? SVG_SFX : SVG_ON);
        var spk = document.getElementById('spkTop');
        if(spk){ spk.setAttribute('aria-label', label); spk.innerHTML = glyph; }
        var spks = document.querySelectorAll('.spk');
        spks.forEach(function(s){ s.setAttribute('aria-label', label); s.innerHTML = glyph; });
        if(m === MODE_MUTE){
          stopMusic();
          if(masterGain){ try{ masterGain.gain.setValueAtTime(0, ctx.currentTime); }catch(e){} } // 静音立即拉零
          stopAllVoices(); // 静音立即停声、清理全部活动 voices
        } else {
          if(m !== MODE_ALL){ stopMusic(); }
          if(masterGain){ try{ masterGain.gain.setValueAtTime(foreground ? 1 : 0, ctx.currentTime); }catch(e){} } // 切回：恢复增益，前台为 1 后台为 0
          if(m === MODE_ALL && started && !MUSIC.active) startMusic(wantMusic, MODES.play.fadeFirst);
        }
      }
      return mode;
    },
    getMode: function(){ return mode; },
    setMusicMode: function(m){
      if(m !== 'play' && m !== 'learn') return;
      wantMusic = m;
      if(mode !== MODE_ALL) return;           // sfx/mute：只记住，不起声部
      if(switchTimer) clearTimeout(switchTimer);
      switchTimer = setTimeout(confirmSwitch, 400);
    },
    setForeground: setForeground,
    duckBgm: duckBgm,
    dispose: function(){
      stopMusic();
      if(ctx){ try{ ctx.close().catch(function(){}); }catch(e){} }
      ctx = null; bus = null; masterGain = null; busGain = null; gPlay = null; gLearn = null; started = false; buffersReady = false;
    }
  };
  window.__bjMusic = { genLearnCycle: genLearnCycle, mulberry32: mulberry32 };

  // ---------- 手势解锁绑定（页面加载后立即绑定，保留监听） ----------
  function bindGestures(){
    unlockGesture = function(){ attemptUnlock(); };
    ['click','touchend','keydown'].forEach(function(ev){
      document.addEventListener(ev, unlockGesture, {passive: true});
    });
    registerUnlock(unlockGesture);
  }
  if(!TEST) bindGestures();

  // visibilitychange / pagehide / blur
  if(!TEST){
    document.addEventListener('visibilitychange', function(){
      setForeground(document.visibilityState === 'visible');
    });
    window.addEventListener('pagehide', function(){ suspend(); });
    window.addEventListener('blur', function(){ suspend(); });
    window.addEventListener('focus', function(){ resume(); });
  }

})();
