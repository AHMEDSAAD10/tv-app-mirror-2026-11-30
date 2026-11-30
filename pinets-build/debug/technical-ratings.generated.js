(async $ => {
  const __maxLoops = $.__maxLoops || 500000;
  const {high, low, close, hl2} = $.data;
  const {ta, math, request, array, input, color, plot, hline, indicator, alertcondition, na, nz, str, table, runtime, timeframe, barstate, display, text, barmerge} = $.pine;
  const p0 = $.param('Technical ratings', undefined, 'p0');
  const p1 = $.param('Technicals', undefined, 'p1');
  const p2 = $.param({
    precision: 2
  }, undefined, 'p2');
  indicator(p0, p1, p2);
  function TradingView$ta$9$ao(source = hl2, shortLength = 5, longLength = 34) {
    const $$ = $.peekCtx();
    const p3 = ta.param(source, undefined, $$.id + 'p3');
    const p4 = ta.param(shortLength, undefined, $$.id + 'p4');
    const temp_14 = ta.sma(p3, p4, $$.id + "_ta0");
    const p5 = ta.param(source, undefined, $$.id + 'p5');
    const p6 = ta.param(longLength, undefined, $$.id + 'p6');
    const temp_15 = ta.sma(p5, p6, $$.id + "_ta1");
    $$.let.fn1_result = $.init($$.let.fn1_result, temp_14 - temp_15);
    "__pineTypedVar:result=float";
    return $.precision($.get($$.let.fn1_result, 0));
  }
  TradingView$ta$9$ao.__pineParamTypes__ = {
    "source": "series float",
    "shortLength": "simple int",
    "longLength": "simple int"
  };
  function TradingView$ta$9$midpoint(length) {
    const $$ = $.peekCtx();
    const p7 = ta.param(length, undefined, $$.id + 'p7');
    const temp_16 = ta.highest(p7, $$.id + "_ta2");
    const p8 = math.param(temp_16, undefined, $$.id + 'p8');
    const p9 = ta.param(length, undefined, $$.id + 'p9');
    const temp_17 = ta.lowest(p9, $$.id + "_ta3");
    const p10 = math.param(temp_17, undefined, $$.id + 'p10');
    const temp_18 = math.avg(p8, p10);
    $$.let.fn2_result = $.init($$.let.fn2_result, temp_18);
    "__pineTypedVar:result=float";
    return $.precision($.get($$.let.fn2_result, 0));
  }
  TradingView$ta$9$midpoint.__pineParamTypes__ = {
    "length": "series int"
  };
  function TradingView$ta$9$ichimoku(conLength = 9, baseLength = 26, senkouLength = 52) {
    const $$ = $.peekCtx();
    const p11 = $.param(conLength, undefined, $$.id + 'p11');
    $$.let.fn3_tenkan = $.init($$.let.fn3_tenkan, $.call(TradingView$ta$9$midpoint, "_fn0", p11));
    "__pineTypedVar:tenkan=float";
    const p12 = $.param(baseLength, undefined, $$.id + 'p12');
    $$.let.fn3_kijun = $.init($$.let.fn3_kijun, $.call(TradingView$ta$9$midpoint, "_fn1", p12));
    "__pineTypedVar:kijun=float";
    const p13 = math.param($$.let.fn3_tenkan, undefined, $$.id + 'p13');
    const p14 = math.param($$.let.fn3_kijun, undefined, $$.id + 'p14');
    const temp_19 = math.avg(p13, p14);
    $$.let.fn3_senkouSpan1 = $.init($$.let.fn3_senkouSpan1, temp_19);
    "__pineTypedVar:senkouSpan1=float";
    const p15 = $.param(senkouLength, undefined, $$.id + 'p15');
    $$.let.fn3_senkouSpan2 = $.init($$.let.fn3_senkouSpan2, $.call(TradingView$ta$9$midpoint, "_fn2", p15));
    "__pineTypedVar:senkouSpan2=float";
    $$.let.fn3_chikou = $.init($$.let.fn3_chikou, close);
    "__pineTypedVar:chikou=float";
    return $.precision([[$.get($$.let.fn3_tenkan, 0), $.get($$.let.fn3_kijun, 0), $.get($$.let.fn3_senkouSpan1, 0), $.get($$.let.fn3_senkouSpan2, 0), $.get($$.let.fn3_chikou, 0)]]);
  }
  TradingView$ta$9$ichimoku.__pineParamTypes__ = {
    "conLength": "series int",
    "baseLength": "series int",
    "senkouLength": "series int"
  };
  function TradingView$ta$9$stochFull(periodK, smoothK, periodD) {
    const $$ = $.peekCtx();
    const p16 = ta.param(close, undefined, $$.id + 'p16');
    const p17 = ta.param(high, undefined, $$.id + 'p17');
    const p18 = ta.param(low, undefined, $$.id + 'p18');
    const p19 = ta.param(periodK, undefined, $$.id + 'p19');
    const temp_20 = ta.stoch(p16, p17, p18, p19, $$.id + "_ta4");
    const p20 = ta.param(temp_20, undefined, $$.id + 'p20');
    const p21 = ta.param(smoothK, undefined, $$.id + 'p21');
    const temp_21 = ta.sma(p20, p21, $$.id + "_ta5");
    $$.let.fn4_k = $.init($$.let.fn4_k, temp_21);
    "__pineTypedVar:k=float";
    const p22 = ta.param($$.let.fn4_k, undefined, $$.id + 'p22');
    const p23 = ta.param(periodD, undefined, $$.id + 'p23');
    const temp_22 = ta.sma(p22, p23, $$.id + "_ta6");
    $$.let.fn4_d = $.init($$.let.fn4_d, temp_22);
    "__pineTypedVar:d=float";
    return $.precision([[$.get($$.let.fn4_k, 0), $.get($$.let.fn4_d, 0)]]);
  }
  TradingView$ta$9$stochFull.__pineParamTypes__ = {
    "periodK": "simple int",
    "smoothK": "simple int",
    "periodD": "simple int"
  };
  function TradingView$ta$9$stochRsi(lengthRsi, periodK, smoothK, periodD, source = close) {
    const $$ = $.peekCtx();
    const p24 = ta.param(source, undefined, $$.id + 'p24');
    const p25 = ta.param(lengthRsi, undefined, $$.id + 'p25');
    const temp_23 = ta.rsi(p24, p25, $$.id + "_ta7");
    $$.let.fn5_rsi = $.init($$.let.fn5_rsi, temp_23);
    "__pineTypedVar:rsi=float";
    const p26 = ta.param($$.let.fn5_rsi, undefined, $$.id + 'p26');
    const p27 = ta.param($$.let.fn5_rsi, undefined, $$.id + 'p27');
    const p28 = ta.param($$.let.fn5_rsi, undefined, $$.id + 'p28');
    const p29 = ta.param(periodK, undefined, $$.id + 'p29');
    const temp_24 = ta.stoch(p26, p27, p28, p29, $$.id + "_ta8");
    const p30 = ta.param(temp_24, undefined, $$.id + 'p30');
    const p31 = ta.param(smoothK, undefined, $$.id + 'p31');
    const temp_25 = ta.sma(p30, p31, $$.id + "_ta9");
    $$.let.fn5_k = $.init($$.let.fn5_k, temp_25);
    "__pineTypedVar:k=float";
    const p32 = ta.param($$.let.fn5_k, undefined, $$.id + 'p32');
    const p33 = ta.param(periodD, undefined, $$.id + 'p33');
    const temp_26 = ta.sma(p32, p33, $$.id + "_ta10");
    $$.let.fn5_d = $.init($$.let.fn5_d, temp_26);
    "__pineTypedVar:d=float";
    return $.precision([[$.get($$.let.fn5_k, 0), $.get($$.let.fn5_d, 0)]]);
  }
  TradingView$ta$9$stochRsi.__pineParamTypes__ = {
    "lengthRsi": "simple int",
    "periodK": "simple int",
    "smoothK": "simple int",
    "periodD": "simple int",
    "source": "series float"
  };
  function TradingView$ta$9$uoAverage(bp, trange, length) {
    const $$ = $.peekCtx();
    const p34 = math.param(bp, undefined, $$.id + 'p34');
    const p35 = math.param(length, undefined, $$.id + 'p35');
    const temp_27 = math.sum(p34, p35, $$.id + "_ta11");
    const p36 = math.param(trange, undefined, $$.id + 'p36');
    const p37 = math.param(length, undefined, $$.id + 'p37');
    const temp_28 = math.sum(p36, p37, $$.id + "_ta12");
    $$.let.fn6_result = $.init($$.let.fn6_result, temp_27 / temp_28);
    "__pineTypedVar:result=float";
    return $.precision($.get($$.let.fn6_result, 0));
  }
  TradingView$ta$9$uoAverage.__pineParamTypes__ = {
    "bp": "series float",
    "trange": "series float",
    "length": "simple int"
  };
  function TradingView$ta$9$uo(fastLen, midLen, slowLen) {
    const $$ = $.peekCtx();
    const p38 = math.param(high, undefined, $$.id + 'p38');
    const p39 = math.param(close, 1, $$.id + 'p39');
    const temp_29 = math.max(p38, p39);
    $$.let.fn7_tMax = $.init($$.let.fn7_tMax, temp_29);
    "__pineTypedVar:tMax=float";
    const p40 = math.param(low, undefined, $$.id + 'p40');
    const p41 = math.param(close, 1, $$.id + 'p41');
    const temp_30 = math.min(p40, p41);
    $$.let.fn7_tMin = $.init($$.let.fn7_tMin, temp_30);
    "__pineTypedVar:tMin=float";
    $$.let.fn7_tr = $.init($$.let.fn7_tr, $.get($$.let.fn7_tMax, 0) - $.get($$.let.fn7_tMin, 0));
    "__pineTypedVar:tr=float";
    $$.let.fn7_bp = $.init($$.let.fn7_bp, $.get(close, 0) - $.get($$.let.fn7_tMin, 0));
    "__pineTypedVar:bp=float";
    const p42 = $.param($$.let.fn7_bp, undefined, $$.id + 'p42');
    const p43 = $.param($$.let.fn7_tr, undefined, $$.id + 'p43');
    const p44 = $.param(fastLen, undefined, $$.id + 'p44');
    $$.let.fn7_avg1 = $.init($$.let.fn7_avg1, $.call(TradingView$ta$9$uoAverage, "_fn3", p42, p43, p44));
    "__pineTypedVar:avg1=float";
    const p45 = $.param($$.let.fn7_bp, undefined, $$.id + 'p45');
    const p46 = $.param($$.let.fn7_tr, undefined, $$.id + 'p46');
    const p47 = $.param(midLen, undefined, $$.id + 'p47');
    $$.let.fn7_avg2 = $.init($$.let.fn7_avg2, $.call(TradingView$ta$9$uoAverage, "_fn4", p45, p46, p47));
    "__pineTypedVar:avg2=float";
    const p48 = $.param($$.let.fn7_bp, undefined, $$.id + 'p48');
    const p49 = $.param($$.let.fn7_tr, undefined, $$.id + 'p49');
    const p50 = $.param(slowLen, undefined, $$.id + 'p50');
    $$.let.fn7_avg3 = $.init($$.let.fn7_avg3, $.call(TradingView$ta$9$uoAverage, "_fn5", p48, p49, p50));
    "__pineTypedVar:avg3=float";
    $$.let.fn7_result = $.init($$.let.fn7_result, 100 * (4 * $.get($$.let.fn7_avg1, 0) + 2 * $.get($$.let.fn7_avg2, 0) + $.get($$.let.fn7_avg3, 0)) / 7);
    "__pineTypedVar:result=float";
    return $.precision($.get($$.let.fn7_result, 0));
  }
  TradingView$ta$9$uo.__pineParamTypes__ = {
    "fastLen": "simple int",
    "midLen": "simple int",
    "slowLen": "simple int"
  };
  function TradingView$TechnicalRating$3$calcRatingMA(ma, src) {
    const $$ = $.peekCtx();
    const p51 = math.param($.get(src, 0) - $.get(ma, 0), undefined, $$.id + 'p51');
    const temp_31 = math.sign(p51);
    $$.let.fn8_result = $.init($$.let.fn8_result, temp_31);
    "__pineTypedVar:result=float";
    return $.precision($.get($$.let.fn8_result, 0));
  }
  TradingView$TechnicalRating$3$calcRatingMA.__pineParamTypes__ = {
    "ma": "series float",
    "src": "series float"
  };
  function TradingView$TechnicalRating$3$calcRating(src, bullCond, bearCond) {
    const $$ = $.peekCtx();
    const p52 = na.param(src, undefined, $$.id + 'p52');
    const temp_32 = na.any(p52);
    $$.let.fn9_result = $.init($$.let.fn9_result, temp_32 ? $.get(na.__value, 0) : $.get(bullCond, 0) ? 1 : $.get(bearCond, 0) ? -1 : 0);
    "__pineTypedVar:result=int";
    return $.precision($.get($$.let.fn9_result, 0));
  }
  TradingView$TechnicalRating$3$calcRating.__pineParamTypes__ = {
    "bullCond": "series bool",
    "bearCond": "series bool"
  };
  function TradingView$TechnicalRating$3$calcRatingAll() {
    const $$ = $.peekCtx();
    {
      $$.let.fn10_temp_1 = $.init($$.let.fn10_temp_1, $.toTuple($.call(TradingView$ta$9$ichimoku, "_fn6"), 5));
      $$.let.fn10_con = $.init($$.let.fn10_con, $.get($$.let.fn10_temp_1, 0)[0]);
      $$.let.fn10_base = $.init($$.let.fn10_base, $.get($$.let.fn10_temp_1, 0)[1]);
      $$.let.fn10_lead1 = $.init($$.let.fn10_lead1, $.get($$.let.fn10_temp_1, 0)[2]);
      $$.let.fn10_lead2 = $.init($$.let.fn10_lead2, $.get($$.let.fn10_temp_1, 0)[3]);
      $$.let.fn10__$2 = $.init($$.let.fn10__$2, $.get($$.let.fn10_temp_1, 0)[4]);
    }
    {
      const p53 = $.param(14, undefined, $$.id + 'p53');
      const p54 = $.param(3, undefined, $$.id + 'p54');
      const p55 = $.param(3, undefined, $$.id + 'p55');
      $$.let.fn10_temp_2 = $.init($$.let.fn10_temp_2, $.toTuple($.call(TradingView$ta$9$stochFull, "_fn7", p53, p54, p55), 2));
      $$.let.fn10_kStoch = $.init($$.let.fn10_kStoch, $.get($$.let.fn10_temp_2, 0)[0]);
      $$.let.fn10_dStoch = $.init($$.let.fn10_dStoch, $.get($$.let.fn10_temp_2, 0)[1]);
    }
    {
      const p56 = $.param(14, undefined, $$.id + 'p56');
      const p57 = $.param(14, undefined, $$.id + 'p57');
      const p58 = $.param(3, undefined, $$.id + 'p58');
      const p59 = $.param(3, undefined, $$.id + 'p59');
      $$.let.fn10_temp_3 = $.init($$.let.fn10_temp_3, $.toTuple($.call(TradingView$ta$9$stochRsi, "_fn8", p56, p57, p58, p59), 2));
      $$.let.fn10_kStochRsi = $.init($$.let.fn10_kStochRsi, $.get($$.let.fn10_temp_3, 0)[0]);
      $$.let.fn10_dStochRsi = $.init($$.let.fn10_dStochRsi, $.get($$.let.fn10_temp_3, 0)[1]);
    }
    {
      const p60 = ta.param(14, undefined, $$.id + 'p60');
      const p61 = ta.param(14, undefined, $$.id + 'p61');
      const temp_33 = ta.dmi(p60, p61, $$.id + "_ta13");
      $$.let.fn10_temp_4 = $.init($$.let.fn10_temp_4, $.toTuple(temp_33, 3));
      $$.let.fn10_diP = $.init($$.let.fn10_diP, $.get($$.let.fn10_temp_4, 0)[0]);
      $$.let.fn10_diN = $.init($$.let.fn10_diN, $.get($$.let.fn10_temp_4, 0)[1]);
      $$.let.fn10_adx = $.init($$.let.fn10_adx, $.get($$.let.fn10_temp_4, 0)[2]);
    }
    {
      const p62 = ta.param(close, undefined, $$.id + 'p62');
      const p63 = ta.param(12, undefined, $$.id + 'p63');
      const p64 = ta.param(26, undefined, $$.id + 'p64');
      const p65 = ta.param(9, undefined, $$.id + 'p65');
      const temp_34 = ta.macd(p62, p63, p64, p65, $$.id + "_ta14");
      $$.let.fn10_temp_5 = $.init($$.let.fn10_temp_5, $.toTuple(temp_34, 3));
      $$.let.fn10_macd = $.init($$.let.fn10_macd, $.get($$.let.fn10_temp_5, 0)[0]);
      $$.let.fn10_signal = $.init($$.let.fn10_signal, $.get($$.let.fn10_temp_5, 0)[1]);
      $$.let.fn10__$3 = $.init($$.let.fn10__$3, $.get($$.let.fn10_temp_5, 0)[2]);
    }
    const p66 = ta.param(close, undefined, $$.id + 'p66');
    const p67 = ta.param(13, undefined, $$.id + 'p67');
    const temp_35 = ta.ema(p66, p67, $$.id + "_ta15");
    $$.let.fn10_bullPower = $.init($$.let.fn10_bullPower, $.get(high, 0) - temp_35);
    "__pineTypedVar:bullPower=float";
    const p68 = ta.param(close, undefined, $$.id + 'p68');
    const p69 = ta.param(13, undefined, $$.id + 'p69');
    const temp_36 = ta.ema(p68, p69, $$.id + "_ta16");
    $$.let.fn10_bearPower = $.init($$.let.fn10_bearPower, $.get(low, 0) - temp_36);
    "__pineTypedVar:bearPower=float";
    const p70 = ta.param(close, undefined, $$.id + 'p70');
    const p71 = ta.param(14, undefined, $$.id + 'p71');
    const temp_37 = ta.rsi(p70, p71, $$.id + "_ta17");
    $$.let.fn10_rsi = $.init($$.let.fn10_rsi, temp_37);
    "__pineTypedVar:rsi=float";
    const p72 = ta.param(close, undefined, $$.id + 'p72');
    const p73 = ta.param(20, undefined, $$.id + 'p73');
    const temp_38 = ta.cci(p72, p73, $$.id + "_ta18");
    $$.let.fn10_cci = $.init($$.let.fn10_cci, temp_38);
    "__pineTypedVar:cci=float";
    const p74 = ta.param(close, undefined, $$.id + 'p74');
    const p75 = ta.param(10, undefined, $$.id + 'p75');
    const temp_39 = ta.mom(p74, p75, $$.id + "_ta19");
    $$.let.fn10_mom = $.init($$.let.fn10_mom, temp_39);
    "__pineTypedVar:mom=float";
    const p76 = ta.param(close, undefined, $$.id + 'p76');
    const p77 = ta.param(50, undefined, $$.id + 'p77');
    const temp_40 = ta.ema(p76, p77, $$.id + "_ta20");
    $$.let.fn10_priceAvg = $.init($$.let.fn10_priceAvg, temp_40);
    "__pineTypedVar:priceAvg=float";
    $$.let.fn10_downTrend = $.init($$.let.fn10_downTrend, $.pine.math.__lt($.get(close, 0), $.get($$.let.fn10_priceAvg, 0)));
    "__pineTypedVar:downTrend=bool";
    $$.let.fn10_upTrend = $.init($$.let.fn10_upTrend, $.pine.math.__gt($.get(close, 0), $.get($$.let.fn10_priceAvg, 0)));
    "__pineTypedVar:upTrend=bool";
    const p78 = $.param(7, undefined, $$.id + 'p78');
    const p79 = $.param(14, undefined, $$.id + 'p79');
    const p80 = $.param(28, undefined, $$.id + 'p80');
    $$.let.fn10_uo = $.init($$.let.fn10_uo, $.call(TradingView$ta$9$uo, "_fn9", p78, p79, p80));
    "__pineTypedVar:uo=float";
    const p81 = ta.param(14, undefined, $$.id + 'p81');
    const temp_41 = ta.wpr(p81, $$.id + "_ta21");
    $$.let.fn10_wr = $.init($$.let.fn10_wr, temp_41);
    "__pineTypedVar:wr=float";
    $$.let.fn10_ao = $.init($$.let.fn10_ao, $.call(TradingView$ta$9$ao, "_fn10"));
    "__pineTypedVar:ao=float";
    const temp_42 = array.new_float();
    $$.var.fn10_indRatings = $.initVar($$.var.fn10_indRatings, temp_42);
    "__pineTypedVar:indRatings=array<float>";
    const p82 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p82');
    const temp_43 = array.clear(p82);
    temp_43;
    const p83 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p83');
    const p84 = ta.param(close, undefined, $$.id + 'p84');
    const p85 = ta.param(10, undefined, $$.id + 'p85');
    const temp_44 = ta.sma(p84, p85, $$.id + "_ta22");
    const p86 = $.param(temp_44, undefined, $$.id + 'p86');
    const p87 = $.param(close, undefined, $$.id + 'p87');
    const p88 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn11", p86, p87), undefined, $$.id + 'p88');
    const temp_45 = array.push(p83, p88);
    temp_45;
    const p89 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p89');
    const p90 = ta.param(close, undefined, $$.id + 'p90');
    const p91 = ta.param(20, undefined, $$.id + 'p91');
    const temp_46 = ta.sma(p90, p91, $$.id + "_ta23");
    const p92 = $.param(temp_46, undefined, $$.id + 'p92');
    const p93 = $.param(close, undefined, $$.id + 'p93');
    const p94 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn12", p92, p93), undefined, $$.id + 'p94');
    const temp_47 = array.push(p89, p94);
    temp_47;
    const p95 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p95');
    const p96 = ta.param(close, undefined, $$.id + 'p96');
    const p97 = ta.param(30, undefined, $$.id + 'p97');
    const temp_48 = ta.sma(p96, p97, $$.id + "_ta24");
    const p98 = $.param(temp_48, undefined, $$.id + 'p98');
    const p99 = $.param(close, undefined, $$.id + 'p99');
    const p100 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn13", p98, p99), undefined, $$.id + 'p100');
    const temp_49 = array.push(p95, p100);
    temp_49;
    const p101 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p101');
    const p102 = ta.param(close, undefined, $$.id + 'p102');
    const p103 = ta.param(50, undefined, $$.id + 'p103');
    const temp_50 = ta.sma(p102, p103, $$.id + "_ta25");
    const p104 = $.param(temp_50, undefined, $$.id + 'p104');
    const p105 = $.param(close, undefined, $$.id + 'p105');
    const p106 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn14", p104, p105), undefined, $$.id + 'p106');
    const temp_51 = array.push(p101, p106);
    temp_51;
    const p107 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p107');
    const p108 = ta.param(close, undefined, $$.id + 'p108');
    const p109 = ta.param(100, undefined, $$.id + 'p109');
    const temp_52 = ta.sma(p108, p109, $$.id + "_ta26");
    const p110 = $.param(temp_52, undefined, $$.id + 'p110');
    const p111 = $.param(close, undefined, $$.id + 'p111');
    const p112 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn15", p110, p111), undefined, $$.id + 'p112');
    const temp_53 = array.push(p107, p112);
    temp_53;
    const p113 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p113');
    const p114 = ta.param(close, undefined, $$.id + 'p114');
    const p115 = ta.param(200, undefined, $$.id + 'p115');
    const temp_54 = ta.sma(p114, p115, $$.id + "_ta27");
    const p116 = $.param(temp_54, undefined, $$.id + 'p116');
    const p117 = $.param(close, undefined, $$.id + 'p117');
    const p118 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn16", p116, p117), undefined, $$.id + 'p118');
    const temp_55 = array.push(p113, p118);
    temp_55;
    const p119 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p119');
    const p120 = ta.param(close, undefined, $$.id + 'p120');
    const p121 = ta.param(10, undefined, $$.id + 'p121');
    const temp_56 = ta.ema(p120, p121, $$.id + "_ta28");
    const p122 = $.param(temp_56, undefined, $$.id + 'p122');
    const p123 = $.param(close, undefined, $$.id + 'p123');
    const p124 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn17", p122, p123), undefined, $$.id + 'p124');
    const temp_57 = array.push(p119, p124);
    temp_57;
    const p125 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p125');
    const p126 = ta.param(close, undefined, $$.id + 'p126');
    const p127 = ta.param(20, undefined, $$.id + 'p127');
    const temp_58 = ta.ema(p126, p127, $$.id + "_ta29");
    const p128 = $.param(temp_58, undefined, $$.id + 'p128');
    const p129 = $.param(close, undefined, $$.id + 'p129');
    const p130 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn18", p128, p129), undefined, $$.id + 'p130');
    const temp_59 = array.push(p125, p130);
    temp_59;
    const p131 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p131');
    const p132 = ta.param(close, undefined, $$.id + 'p132');
    const p133 = ta.param(30, undefined, $$.id + 'p133');
    const temp_60 = ta.ema(p132, p133, $$.id + "_ta30");
    const p134 = $.param(temp_60, undefined, $$.id + 'p134');
    const p135 = $.param(close, undefined, $$.id + 'p135');
    const p136 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn19", p134, p135), undefined, $$.id + 'p136');
    const temp_61 = array.push(p131, p136);
    temp_61;
    const p137 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p137');
    const p138 = ta.param(close, undefined, $$.id + 'p138');
    const p139 = ta.param(50, undefined, $$.id + 'p139');
    const temp_62 = ta.ema(p138, p139, $$.id + "_ta31");
    const p140 = $.param(temp_62, undefined, $$.id + 'p140');
    const p141 = $.param(close, undefined, $$.id + 'p141');
    const p142 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn20", p140, p141), undefined, $$.id + 'p142');
    const temp_63 = array.push(p137, p142);
    temp_63;
    const p143 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p143');
    const p144 = ta.param(close, undefined, $$.id + 'p144');
    const p145 = ta.param(100, undefined, $$.id + 'p145');
    const temp_64 = ta.ema(p144, p145, $$.id + "_ta32");
    const p146 = $.param(temp_64, undefined, $$.id + 'p146');
    const p147 = $.param(close, undefined, $$.id + 'p147');
    const p148 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn21", p146, p147), undefined, $$.id + 'p148');
    const temp_65 = array.push(p143, p148);
    temp_65;
    const p149 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p149');
    const p150 = ta.param(close, undefined, $$.id + 'p150');
    const p151 = ta.param(200, undefined, $$.id + 'p151');
    const temp_66 = ta.ema(p150, p151, $$.id + "_ta33");
    const p152 = $.param(temp_66, undefined, $$.id + 'p152');
    const p153 = $.param(close, undefined, $$.id + 'p153');
    const p154 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn22", p152, p153), undefined, $$.id + 'p154');
    const temp_67 = array.push(p149, p154);
    temp_67;
    const p155 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p155');
    const p156 = ta.param(close, undefined, $$.id + 'p156');
    const p157 = ta.param(9, undefined, $$.id + 'p157');
    const temp_68 = ta.hma(p156, p157, $$.id + "_ta34");
    const p158 = $.param(temp_68, undefined, $$.id + 'p158');
    const p159 = $.param(close, undefined, $$.id + 'p159');
    const p160 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn23", p158, p159), undefined, $$.id + 'p160');
    const temp_69 = array.push(p155, p160);
    temp_69;
    const p161 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p161');
    const p162 = ta.param(close, undefined, $$.id + 'p162');
    const p163 = ta.param(20, undefined, $$.id + 'p163');
    const temp_70 = ta.vwma(p162, p163, $$.id + "_ta35");
    const p164 = $.param(temp_70, undefined, $$.id + 'p164');
    const p165 = $.param(close, undefined, $$.id + 'p165');
    const p166 = array.param($.call(TradingView$TechnicalRating$3$calcRatingMA, "_fn24", p164, p165), undefined, $$.id + 'p166');
    const temp_71 = array.push(p161, p166);
    temp_71;
    const p167 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p167');
    const p168 = $.param($$.let.fn10_lead2, undefined, $$.id + 'p168');
    const p169 = $.param($.pine.math.__gt($.get($$.let.fn10_lead1, 26), $.get($$.let.fn10_lead2, 26)) && $.pine.math.__gt($.get($$.let.fn10_base, 0), $.get($$.let.fn10_lead1, 26)) && $.pine.math.__gt($.get($$.let.fn10_con, 0), $.get($$.let.fn10_base, 0)) && $.pine.math.__gt($.get(close, 0), $.get($$.let.fn10_con, 0)), undefined, $$.id + 'p169');
    const p170 = $.param($.pine.math.__lt($.get($$.let.fn10_lead1, 26), $.get($$.let.fn10_lead2, 26)) && $.pine.math.__lt($.get($$.let.fn10_base, 0), $.get($$.let.fn10_lead1, 26)) && $.pine.math.__lt($.get($$.let.fn10_con, 0), $.get($$.let.fn10_base, 0)) && $.pine.math.__lt($.get(close, 0), $.get($$.let.fn10_con, 0)), undefined, $$.id + 'p170');
    const p171 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn25", p168, p169, p170), undefined, $$.id + 'p171');
    const temp_72 = array.push(p167, p171);
    temp_72;
    const p172 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p172');
    const temp_73 = array.avg(p172);
    $$.let.fn10_ratingMA = $.init($$.let.fn10_ratingMA, temp_73);
    "__pineTypedVar:ratingMA=float";
    const p173 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p173');
    const temp_74 = array.clear(p173);
    temp_74;
    const p174 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p174');
    const p175 = $.param($$.let.fn10_rsi, 1, $$.id + 'p175');
    const p176 = $.param($.pine.math.__lt($.get($$.let.fn10_rsi, 0), 30) && $$.let.fn10_rsi[1], undefined, $$.id + 'p176');
    const p177 = $.param(70 && $.pine.math.__gt($.get($$.let.fn10_rsi, 1), $.get($$.let.fn10_rsi, 0)), undefined, $$.id + 'p177');
    const p178 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn26", p175, p176, p177), undefined, $$.id + 'p178');
    const temp_75 = array.push(p174, p178);
    temp_75;
    const p179 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p179');
    const p180 = $.param($$.let.fn10_dStoch, 1, $$.id + 'p180');
    const p181 = $.param($.pine.math.__lt($.get($$.let.fn10_kStoch, 0), 20) && $.pine.math.__lt($.get($$.let.fn10_dStoch, 0), 20) && $.pine.math.__gt($.get($$.let.fn10_kStoch, 0), $.get($$.let.fn10_dStoch, 0)), undefined, $$.id + 'p181');
    const p182 = $.param($.pine.math.__gt($.get($$.let.fn10_kStoch, 0), 80) && $.pine.math.__gt($.get($$.let.fn10_dStoch, 0), 80) && $.pine.math.__lt($.get($$.let.fn10_kStoch, 0), $.get($$.let.fn10_dStoch, 0)), undefined, $$.id + 'p182');
    const p183 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn27", p180, p181, p182), undefined, $$.id + 'p183');
    const temp_76 = array.push(p179, p183);
    temp_76;
    const p184 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p184');
    const p185 = $.param($$.let.fn10_cci, 1, $$.id + 'p185');
    const p186 = $.param($.pine.math.__lt($.get($$.let.fn10_cci, 0), -100) && $.pine.math.__gt($.get($$.let.fn10_cci, 0), $.get($$.let.fn10_cci, 1)), undefined, $$.id + 'p186');
    const p187 = $.param($.pine.math.__gt($.get($$.let.fn10_cci, 0), 100) && $.pine.math.__lt($.get($$.let.fn10_cci, 0), $.get($$.let.fn10_cci, 1)), undefined, $$.id + 'p187');
    const p188 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn28", p185, p186, p187), undefined, $$.id + 'p188');
    const temp_77 = array.push(p184, p188);
    temp_77;
    const p189 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p189');
    const p190 = $.param($$.let.fn10_adx, undefined, $$.id + 'p190');
    const p191 = $.param($.pine.math.__gt($.get($$.let.fn10_adx, 0), 20) && $.pine.math.__gt($.get($$.let.fn10_adx, 0), $.get($$.let.fn10_adx, 1)) && $.pine.math.__gt($.get($$.let.fn10_diP, 0), $.get($$.let.fn10_diN, 0)), undefined, $$.id + 'p191');
    const p192 = $.param($.pine.math.__gt($.get($$.let.fn10_adx, 0), 20) && $.pine.math.__gt($.get($$.let.fn10_adx, 0), $.get($$.let.fn10_adx, 1)) && $.pine.math.__lt($.get($$.let.fn10_diP, 0), $.get($$.let.fn10_diN, 0)), undefined, $$.id + 'p192');
    const p193 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn29", p190, p191, p192), undefined, $$.id + 'p193');
    const temp_78 = array.push(p189, p193);
    temp_78;
    const p194 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p194');
    const p195 = $.param($$.let.fn10_ao, 1, $$.id + 'p195');
    const p196 = ta.param($$.let.fn10_ao, undefined, $$.id + 'p196');
    const p197 = ta.param(0, undefined, $$.id + 'p197');
    const temp_79 = ta.crossover(p196, p197, $$.id + "_ta36");
    const p198 = $.param(temp_79 || $.pine.math.__gt($.get($$.let.fn10_ao, 0), 0) && $.pine.math.__gt($.get($$.let.fn10_ao, 1), 0) && $.pine.math.__gt($.get($$.let.fn10_ao, 0), $.get($$.let.fn10_ao, 1)) && $.pine.math.__gt($.get($$.let.fn10_ao, 2), $.get($$.let.fn10_ao, 1)), undefined, $$.id + 'p198');
    const p199 = ta.param($$.let.fn10_ao, undefined, $$.id + 'p199');
    const p200 = ta.param(0, undefined, $$.id + 'p200');
    const temp_80 = ta.crossunder(p199, p200, $$.id + "_ta37");
    const p201 = $.param(temp_80 || $.pine.math.__lt($.get($$.let.fn10_ao, 0), 0) && $.pine.math.__lt($.get($$.let.fn10_ao, 1), 0) && $.pine.math.__lt($.get($$.let.fn10_ao, 0), $.get($$.let.fn10_ao, 1)) && $.pine.math.__lt($.get($$.let.fn10_ao, 2), $.get($$.let.fn10_ao, 1)), undefined, $$.id + 'p201');
    const p202 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn30", p195, p198, p201), undefined, $$.id + 'p202');
    const temp_81 = array.push(p194, p202);
    temp_81;
    const p203 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p203');
    const p204 = $.param($$.let.fn10_mom, 1, $$.id + 'p204');
    const p205 = $.param($.pine.math.__gt($.get($$.let.fn10_mom, 0), $.get($$.let.fn10_mom, 1)), undefined, $$.id + 'p205');
    const p206 = $.param($.pine.math.__lt($.get($$.let.fn10_mom, 0), $.get($$.let.fn10_mom, 1)), undefined, $$.id + 'p206');
    const p207 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn31", p204, p205, p206), undefined, $$.id + 'p207');
    const temp_82 = array.push(p203, p207);
    temp_82;
    const p208 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p208');
    const p209 = $.param($$.let.fn10_signal, undefined, $$.id + 'p209');
    const p210 = $.param($.pine.math.__gt($.get($$.let.fn10_macd, 0), $.get($$.let.fn10_signal, 0)), undefined, $$.id + 'p210');
    const p211 = $.param($.pine.math.__lt($.get($$.let.fn10_macd, 0), $.get($$.let.fn10_signal, 0)), undefined, $$.id + 'p211');
    const p212 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn32", p209, p210, p211), undefined, $$.id + 'p212');
    const temp_83 = array.push(p208, p212);
    temp_83;
    const p213 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p213');
    const p214 = $.param($$.let.fn10_priceAvg, undefined, $$.id + 'p214');
    const p215 = $.param($.get($$.let.fn10_downTrend, 0) && $.pine.math.__lt($.get($$.let.fn10_kStochRsi, 0), 20) && $.pine.math.__lt($.get($$.let.fn10_dStochRsi, 0), 20) && $.pine.math.__gt($.get($$.let.fn10_kStochRsi, 0), $.get($$.let.fn10_dStochRsi, 0)), undefined, $$.id + 'p215');
    const p216 = $.param($.get($$.let.fn10_upTrend, 0) && $.pine.math.__gt($.get($$.let.fn10_kStochRsi, 0), 80) && $.pine.math.__gt($.get($$.let.fn10_dStochRsi, 0), 80) && $.pine.math.__lt($.get($$.let.fn10_kStochRsi, 0), $.get($$.let.fn10_dStochRsi, 0)), undefined, $$.id + 'p216');
    const p217 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn33", p214, p215, p216), undefined, $$.id + 'p217');
    const temp_84 = array.push(p213, p217);
    temp_84;
    const p218 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p218');
    const p219 = $.param($$.let.fn10_wr, 1, $$.id + 'p219');
    const p220 = $.param($.pine.math.__lt($.get($$.let.fn10_wr, 0), -80) && $.pine.math.__gt($.get($$.let.fn10_wr, 0), $.get($$.let.fn10_wr, 1)), undefined, $$.id + 'p220');
    const p221 = $.param($.pine.math.__gt($.get($$.let.fn10_wr, 0), -20) && $.pine.math.__lt($.get($$.let.fn10_wr, 0), $.get($$.let.fn10_wr, 1)), undefined, $$.id + 'p221');
    const p222 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn34", p219, p220, p221), undefined, $$.id + 'p222');
    const temp_85 = array.push(p218, p222);
    temp_85;
    const p223 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p223');
    const p224 = $.param($$.let.fn10_priceAvg, undefined, $$.id + 'p224');
    const p225 = $.param($.get($$.let.fn10_upTrend, 0) && $.pine.math.__lt($.get($$.let.fn10_bearPower, 0), 0) && $.pine.math.__gt($.get($$.let.fn10_bearPower, 0), $.get($$.let.fn10_bearPower, 1)), undefined, $$.id + 'p225');
    const p226 = $.param($.get($$.let.fn10_downTrend, 0) && $.pine.math.__gt($.get($$.let.fn10_bullPower, 0), 0) && $.pine.math.__lt($.get($$.let.fn10_bullPower, 0), $.get($$.let.fn10_bullPower, 1)), undefined, $$.id + 'p226');
    const p227 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn35", p224, p225, p226), undefined, $$.id + 'p227');
    const temp_86 = array.push(p223, p227);
    temp_86;
    const p228 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p228');
    const p229 = $.param($$.let.fn10_uo, undefined, $$.id + 'p229');
    const p230 = $.param($.pine.math.__gt($.get($$.let.fn10_uo, 0), 70), undefined, $$.id + 'p230');
    const p231 = $.param($.pine.math.__lt($.get($$.let.fn10_uo, 0), 30), undefined, $$.id + 'p231');
    const p232 = array.param($.call(TradingView$TechnicalRating$3$calcRating, "_fn36", p229, p230, p231), undefined, $$.id + 'p232');
    const temp_87 = array.push(p228, p232);
    temp_87;
    const p233 = array.param($$.var.fn10_indRatings, undefined, $$.id + 'p233');
    const temp_88 = array.avg(p233);
    $$.let.fn10_ratingOther = $.init($$.let.fn10_ratingOther, temp_88);
    "__pineTypedVar:ratingOther=float";
    const p234 = $.param($$.let.fn10_ratingMA, undefined, $$.id + 'p234');
    const p235 = $.param(0, undefined, $$.id + 'p235');
    const p236 = $.param($$.let.fn10_ratingOther, undefined, $$.id + 'p236');
    const p237 = $.param(0, undefined, $$.id + 'p237');
    $$.let.fn10_total = $.init($$.let.fn10_total, nz(p234, p235) + nz(p236, p237));
    "__pineTypedVar:total=float";
    $$.let.fn10_ratingTotal = $.init($$.let.fn10_ratingTotal, (() => {
      const p238 = na.param($$.let.fn10_ratingMA, undefined, $$.id + 'p238');
      const temp_89 = na.any(p238);
      const p240 = na.param($$.let.fn10_ratingMA, undefined, $$.id + 'p240');
      const temp_90 = na.any(p240);
      if (!temp_89 && !na.any(na.param($$.let.fn10_ratingOther, undefined, $$.id + 'p239'))) {
        return $.get($$.let.fn10_total, 0) / 2;
      } else if (!temp_90 || !na.any(na.param($$.let.fn10_ratingOther, undefined, $$.id + 'p241'))) {
        return $.get($$.let.fn10_total, 0);
      } else {
        return $.get(na.__value, 0);
      }
    })());
    "__pineTypedVar:ratingTotal=float";
    return $.precision([[$.get($$.let.fn10_ratingTotal, 0), $.get($$.let.fn10_ratingOther, 0), $.get($$.let.fn10_ratingMA, 0)]]);
  }
  function TradingView$TechnicalRating$3$countRising(plot_$4) {
    const $$ = $.peekCtx();
    const p242 = math.param(plot_$4, undefined, $$.id + 'p242');
    const temp_91 = math.abs(p242);
    $$.let.fn11_vPlot = $.init($$.let.fn11_vPlot, temp_91);
    "__pineTypedVar:vPlot=float";
    $$.var.fn11_result = $.initVar($$.var.fn11_result, 0);
    "__pineTypedVar:result=int";
    $.set($$.var.fn11_result, (() => {
      if ($.pine.math.__eq($.get($$.let.fn11_vPlot, 0), 0)) {
        return 0;
      } else if ($.pine.math.__ge($.get($$.let.fn11_vPlot, 0), $.get($$.let.fn11_vPlot, 1))) {
        const p243 = math.param(5, undefined, $$.id + 'p243');
        const p244 = math.param($.get($$.var.fn11_result, 0) + 1, undefined, $$.id + 'p244');
        const temp_92 = math.min(p243, p244);
        return temp_92;
      } else if ($.pine.math.__lt($.get($$.let.fn11_vPlot, 0), $.get($$.let.fn11_vPlot, 1))) {
        const p245 = math.param(1, undefined, $$.id + 'p245');
        const p246 = math.param($.get($$.var.fn11_result, 0) - 1, undefined, $$.id + 'p246');
        const temp_93 = math.max(p245, p246);
        return temp_93;
      }
      return $.get(na.__value, 0);
    })());
    return $.precision($.get($$.var.fn11_result, 0));
  }
  TradingView$TechnicalRating$3$countRising.__pineParamTypes__ = {
    "plot_$4": "series float"
  };
  function TradingView$TechnicalRating$3$ratingStatus(ratingValue, strongBound = 0.5, weakBound = 0.1) {
    const $$ = $.peekCtx();
    $$.let.fn12_result = $.init($$.let.fn12_result, (() => {
      const p247 = na.param(ratingValue, undefined, $$.id + 'p247');
      const temp_94 = na.any(p247);
      if (temp_94) {
        return '-';
      } else if ($.pine.math.__lt($.get(ratingValue, 0), -$.get(strongBound, 0))) {
        return 'Strong\nSell';
      } else if ($.pine.math.__lt($.get(ratingValue, 0), -$.get(weakBound, 0))) {
        return 'Sell';
      } else if ($.pine.math.__gt($.get(ratingValue, 0), $.get(strongBound, 0))) {
        return 'Strong\nBuy ';
      } else if ($.pine.math.__gt($.get(ratingValue, 0), $.get(weakBound, 0))) {
        return 'Buy';
      } else {
        return 'Neutral';
      }
    })());
    "__pineTypedVar:result=string";
    return $.precision($.get($$.let.fn12_result, 0));
  }
  TradingView$TechnicalRating$3$ratingStatus.__pineParamTypes__ = {
    "ratingValue": "series float",
    "strongBound": "series float",
    "weakBound": "series float"
  };
  $.let.glb1_LEVEL_STRONG = $.init($.let.glb1_LEVEL_STRONG, 0.5);
  "__pineTypedVar:LEVEL_STRONG=float";
  $.let.glb1_LEVEL_WEAK = $.init($.let.glb1_LEVEL_WEAK, 0.1);
  "__pineTypedVar:LEVEL_WEAK=float";
  $.let.glb1_PC_TT = $.init($.let.glb1_PC_TT, 'If enabled and the indicator\'s timeframe is higher than the chart\'s, the plotted rating and alert' + ' conditions update only after a bar on that timeframe is confirmed. Otherwise, they also update during open bars on' + ' the timeframe. Does not affect the table display.');
  "__pineTypedVar:PC_TT=string";
  const p248 = input.param('', undefined, 'p248');
  const p249 = input.param('Indicator Timeframe', undefined, 'p249');
  const p250 = input.param({
    __inputId: 'in_0',
    __varId: 'timeframe'
  }, undefined, 'p250');
  const temp_95 = input.timeframe(p248, p249, p250, {
    __varId: "timeframe_$0"
  });
  $.let.glb1_timeframe_$0 = $.init($.let.glb1_timeframe_$0, temp_95);
  "__pineTypedVar:timeframe_$0=string";
  const p251 = input.param('All', undefined, 'p251');
  const p252 = input.param('Rating is based on', undefined, 'p252');
  const p253 = input.param(['MAs', 'Oscillators', 'All'], undefined, 'p253');
  const p254 = input.param({
    options: p253
  }, undefined, 'p254');
  const p255 = input.param({
    __inputId: 'in_1',
    __varId: 'ratingSignal'
  }, undefined, 'p255');
  const temp_96 = input.string(p251, p252, p254, p255, {
    __varId: "ratingSignal"
  });
  $.let.glb1_ratingSignal = $.init($.let.glb1_ratingSignal, temp_96);
  "__pineTypedVar:ratingSignal=string";
  const p256 = input.param(false, undefined, 'p256');
  const p257 = input.param('Plot confirmed ratings only', undefined, 'p257');
  const p258 = input.param({
    tooltip: $.let.glb1_PC_TT
  }, undefined, 'p258');
  const p259 = input.param({
    __inputId: 'in_2',
    __varId: 'plotConfirmed'
  }, undefined, 'p259');
  const temp_97 = input.bool(p256, p257, p258, p259, {
    __varId: "plotConfirmed"
  });
  $.let.glb1_plotConfirmed = $.init($.let.glb1_plotConfirmed, temp_97);
  "__pineTypedVar:plotConfirmed=bool";
  $.let.glb1_GRP1 = $.init($.let.glb1_GRP1, 'Show MTF');
  "__pineTypedVar:GRP1=string";
  const p260 = input.param(false, undefined, 'p260');
  const p261 = input.param('MTF 1', undefined, 'p261');
  const p262 = input.param({
    inline: 'mtf1',
    group: $.let.glb1_GRP1
  }, undefined, 'p262');
  const p263 = input.param({
    __inputId: 'in_3',
    __varId: 'useMtf1'
  }, undefined, 'p263');
  const temp_98 = input.any(p260, p261, p262, p263, {
    __varId: "useMtf1"
  });
  $.let.glb1_useMtf1 = $.init($.let.glb1_useMtf1, temp_98);
  "__pineTypedVar:useMtf1=bool";
  const p264 = input.param('60', undefined, 'p264');
  const p265 = input.param('', undefined, 'p265');
  const p266 = input.param({
    inline: 'mtf1',
    group: $.let.glb1_GRP1,
    active: $.let.glb1_useMtf1
  }, undefined, 'p266');
  const p267 = input.param({
    __inputId: 'in_4',
    __varId: 'mtf1'
  }, undefined, 'p267');
  const temp_99 = input.timeframe(p264, p265, p266, p267, {
    __varId: "mtf1"
  });
  $.let.glb1_mtf1 = $.init($.let.glb1_mtf1, temp_99);
  "__pineTypedVar:mtf1=string";
  const p268 = input.param(false, undefined, 'p268');
  const p269 = input.param('MTF 2', undefined, 'p269');
  const p270 = input.param({
    inline: 'mtf2',
    group: $.let.glb1_GRP1
  }, undefined, 'p270');
  const p271 = input.param({
    __inputId: 'in_5',
    __varId: 'useMtf2'
  }, undefined, 'p271');
  const temp_100 = input.any(p268, p269, p270, p271, {
    __varId: "useMtf2"
  });
  $.let.glb1_useMtf2 = $.init($.let.glb1_useMtf2, temp_100);
  "__pineTypedVar:useMtf2=bool";
  const p272 = input.param('240', undefined, 'p272');
  const p273 = input.param('', undefined, 'p273');
  const p274 = input.param({
    inline: 'mtf2',
    group: $.let.glb1_GRP1,
    active: $.let.glb1_useMtf2
  }, undefined, 'p274');
  const p275 = input.param({
    __inputId: 'in_6',
    __varId: 'mtf2'
  }, undefined, 'p275');
  const temp_101 = input.timeframe(p272, p273, p274, p275, {
    __varId: "mtf2"
  });
  $.let.glb1_mtf2 = $.init($.let.glb1_mtf2, temp_101);
  "__pineTypedVar:mtf2=string";
  const p276 = input.param(true, undefined, 'p276');
  const p277 = input.param('MTF 3', undefined, 'p277');
  const p278 = input.param({
    inline: 'mtf3',
    group: $.let.glb1_GRP1
  }, undefined, 'p278');
  const p279 = input.param({
    __inputId: 'in_7',
    __varId: 'useMtf3'
  }, undefined, 'p279');
  const temp_102 = input.any(p276, p277, p278, p279, {
    __varId: "useMtf3"
  });
  $.let.glb1_useMtf3 = $.init($.let.glb1_useMtf3, temp_102);
  "__pineTypedVar:useMtf3=bool";
  const p280 = input.param('1D', undefined, 'p280');
  const p281 = input.param('', undefined, 'p281');
  const p282 = input.param({
    inline: 'mtf3',
    group: $.let.glb1_GRP1,
    active: $.let.glb1_useMtf3
  }, undefined, 'p282');
  const p283 = input.param({
    __inputId: 'in_8',
    __varId: 'mtf3'
  }, undefined, 'p283');
  const temp_103 = input.timeframe(p280, p281, p282, p283, {
    __varId: "mtf3"
  });
  $.let.glb1_mtf3 = $.init($.let.glb1_mtf3, temp_103);
  "__pineTypedVar:mtf3=string";
  const p284 = input.param(true, undefined, 'p284');
  const p285 = input.param('MTF 4', undefined, 'p285');
  const p286 = input.param({
    inline: 'mtf4',
    group: $.let.glb1_GRP1
  }, undefined, 'p286');
  const p287 = input.param({
    __inputId: 'in_9',
    __varId: 'useMtf4'
  }, undefined, 'p287');
  const temp_104 = input.any(p284, p285, p286, p287, {
    __varId: "useMtf4"
  });
  $.let.glb1_useMtf4 = $.init($.let.glb1_useMtf4, temp_104);
  "__pineTypedVar:useMtf4=bool";
  const p288 = input.param('1W', undefined, 'p288');
  const p289 = input.param('', undefined, 'p289');
  const p290 = input.param({
    inline: 'mtf4',
    group: $.let.glb1_GRP1,
    active: $.let.glb1_useMtf4
  }, undefined, 'p290');
  const p291 = input.param({
    __inputId: 'in_10',
    __varId: 'mtf4'
  }, undefined, 'p291');
  const temp_105 = input.timeframe(p288, p289, p290, p291, {
    __varId: "mtf4"
  });
  $.let.glb1_mtf4 = $.init($.let.glb1_mtf4, temp_105);
  "__pineTypedVar:mtf4=string";
  const p292 = input.param(true, undefined, 'p292');
  const p293 = input.param('MTF 5', undefined, 'p293');
  const p294 = input.param({
    inline: 'mtf5',
    group: $.let.glb1_GRP1
  }, undefined, 'p294');
  const p295 = input.param({
    __inputId: 'in_11',
    __varId: 'useMtf5'
  }, undefined, 'p295');
  const temp_106 = input.any(p292, p293, p294, p295, {
    __varId: "useMtf5"
  });
  $.let.glb1_useMtf5 = $.init($.let.glb1_useMtf5, temp_106);
  "__pineTypedVar:useMtf5=bool";
  const p296 = input.param('1M', undefined, 'p296');
  const p297 = input.param('', undefined, 'p297');
  const p298 = input.param({
    inline: 'mtf5',
    group: $.let.glb1_GRP1,
    active: $.let.glb1_useMtf5
  }, undefined, 'p298');
  const p299 = input.param({
    __inputId: 'in_12',
    __varId: 'mtf5'
  }, undefined, 'p299');
  const temp_107 = input.timeframe(p296, p297, p298, p299, {
    __varId: "mtf5"
  });
  $.let.glb1_mtf5 = $.init($.let.glb1_mtf5, temp_107);
  "__pineTypedVar:mtf5=string";
  $.let.glb1_GRP2 = $.init($.let.glb1_GRP2, 'Table Settings');
  "__pineTypedVar:GRP2=string";
  const p300 = input.param('small', undefined, 'p300');
  const p301 = input.param('Size', undefined, 'p301');
  const p302 = input.param(['tiny', 'small', 'normal', 'large', 'huge', 'auto'], undefined, 'p302');
  const p303 = input.param({
    inline: 'Table Size',
    group: $.let.glb1_GRP2,
    options: p302
  }, undefined, 'p303');
  const p304 = input.param({
    __inputId: 'in_13',
    __varId: 'tableSizeInput'
  }, undefined, 'p304');
  const temp_108 = input.string(p300, p301, p303, p304, {
    __varId: "tableSizeInput"
  });
  $.let.glb1_tableSizeInput = $.init($.let.glb1_tableSizeInput, temp_108);
  "__pineTypedVar:tableSizeInput=string";
  const p305 = input.param('middle', undefined, 'p305');
  const p306 = input.param('Position', undefined, 'p306');
  const p307 = input.param(['top', 'middle', 'bottom'], undefined, 'p307');
  const p308 = input.param({
    inline: 'Table Pos',
    group: $.let.glb1_GRP2,
    options: p307
  }, undefined, 'p308');
  const p309 = input.param({
    __inputId: 'in_14',
    __varId: 'tableYPosInput'
  }, undefined, 'p309');
  const temp_109 = input.string(p305, p306, p308, p309, {
    __varId: "tableYPosInput"
  });
  $.let.glb1_tableYPosInput = $.init($.let.glb1_tableYPosInput, temp_109);
  "__pineTypedVar:tableYPosInput=string";
  const p310 = input.param('right', undefined, 'p310');
  const p311 = input.param('', undefined, 'p311');
  const p312 = input.param(['left', 'center', 'right'], undefined, 'p312');
  const p313 = input.param({
    inline: 'Table Pos',
    group: $.let.glb1_GRP2,
    options: p312
  }, undefined, 'p313');
  const p314 = input.param({
    __inputId: 'in_15',
    __varId: 'tableXPosInput'
  }, undefined, 'p314');
  const temp_110 = input.string(p310, p311, p313, p314, {
    __varId: "tableXPosInput"
  });
  $.let.glb1_tableXPosInput = $.init($.let.glb1_tableXPosInput, temp_110);
  "__pineTypedVar:tableXPosInput=string";
  const p315 = input.param('#ffffff', undefined, 'p315');
  const p316 = input.param('Text', undefined, 'p316');
  const p317 = input.param({
    inline: 'Text Color',
    group: $.let.glb1_GRP2
  }, undefined, 'p317');
  const p318 = input.param({
    __inputId: 'in_16',
    __varId: 'colText'
  }, undefined, 'p318');
  const temp_111 = input.any(p315, p316, p317, p318, {
    __varId: "colText"
  });
  $.let.glb1_colText = $.init($.let.glb1_colText, temp_111);
  "__pineTypedVar:colText=color";
  const p319 = input.param('#5b9cf6', undefined, 'p319');
  const p320 = input.param('Buy', undefined, 'p320');
  const p321 = input.param({
    inline: 'Buy Colors',
    group: $.let.glb1_GRP2
  }, undefined, 'p321');
  const p322 = input.param({
    __inputId: 'in_17',
    __varId: 'colBuy'
  }, undefined, 'p322');
  const temp_112 = input.any(p319, p320, p321, p322, {
    __varId: "colBuy"
  });
  $.let.glb1_colBuy = $.init($.let.glb1_colBuy, temp_112);
  "__pineTypedVar:colBuy=color";
  const p323 = input.param('#2962ff', undefined, 'p323');
  const p324 = input.param('', undefined, 'p324');
  const p325 = input.param({
    inline: 'Buy Colors',
    group: $.let.glb1_GRP2
  }, undefined, 'p325');
  const p326 = input.param({
    __inputId: 'in_18',
    __varId: 'colStrongBuy'
  }, undefined, 'p326');
  const temp_113 = input.any(p323, p324, p325, p326, {
    __varId: "colStrongBuy"
  });
  $.let.glb1_colStrongBuy = $.init($.let.glb1_colStrongBuy, temp_113);
  "__pineTypedVar:colStrongBuy=color";
  const p327 = input.param('#a8adbc', undefined, 'p327');
  const p328 = input.param('Neutral', undefined, 'p328');
  const p329 = input.param({
    inline: 'Neutral',
    group: $.let.glb1_GRP2
  }, undefined, 'p329');
  const p330 = input.param({
    __inputId: 'in_19',
    __varId: 'colNeutral'
  }, undefined, 'p330');
  const temp_114 = input.any(p327, p328, p329, p330, {
    __varId: "colNeutral"
  });
  $.let.glb1_colNeutral = $.init($.let.glb1_colNeutral, temp_114);
  "__pineTypedVar:colNeutral=color";
  const p331 = input.param('#ef9a9a', undefined, 'p331');
  const p332 = input.param('Sell', undefined, 'p332');
  const p333 = input.param({
    inline: 'Sell Colors',
    group: $.let.glb1_GRP2
  }, undefined, 'p333');
  const p334 = input.param({
    __inputId: 'in_20',
    __varId: 'colSell'
  }, undefined, 'p334');
  const temp_115 = input.any(p331, p332, p333, p334, {
    __varId: "colSell"
  });
  $.let.glb1_colSell = $.init($.let.glb1_colSell, temp_115);
  "__pineTypedVar:colSell=color";
  const p335 = input.param('#f44336', undefined, 'p335');
  const p336 = input.param('', undefined, 'p336');
  const p337 = input.param({
    inline: 'Sell Colors',
    group: $.let.glb1_GRP2
  }, undefined, 'p337');
  const p338 = input.param({
    __inputId: 'in_21',
    __varId: 'colStrongSell'
  }, undefined, 'p338');
  const temp_116 = input.any(p335, p336, p337, p338, {
    __varId: "colStrongSell"
  });
  $.let.glb1_colStrongSell = $.init($.let.glb1_colStrongSell, temp_116);
  "__pineTypedVar:colStrongSell=color";
  const p339 = input.param('#295b79', undefined, 'p339');
  const p340 = input.param('Headers', undefined, 'p340');
  const p341 = input.param({
    inline: 'Headers',
    group: $.let.glb1_GRP2
  }, undefined, 'p341');
  const p342 = input.param({
    __inputId: 'in_22',
    __varId: 'tableTitleColor'
  }, undefined, 'p342');
  const temp_117 = input.any(p339, p340, p341, p342, {
    __varId: "tableTitleColor"
  });
  $.let.glb1_tableTitleColor = $.init($.let.glb1_tableTitleColor, temp_117);
  "__pineTypedVar:tableTitleColor=color";
  async function reqRatingStatus(tf, enable, ratingTotal, ratingOsc, ratingMA) {
    const $$ = $.peekCtx();
    if ($.get(enable, 0)) {
      const p343 = request.param('', undefined, $$.id + 'p343');
      const p344 = request.param(tf, undefined, $$.id + 'p344');
      const p345 = $.param(ratingTotal, undefined, $$.id + 'p345');
      const p346 = $.param(ratingOsc, undefined, $$.id + 'p346');
      const p347 = $.param(ratingMA, undefined, $$.id + 'p347');
      const p348 = request.param([$.call(TradingView$TechnicalRating$3$ratingStatus, "_fn37", p345), $.call(TradingView$TechnicalRating$3$ratingStatus, "_fn38", p346), $.call(TradingView$TechnicalRating$3$ratingStatus, "_fn39", p347)], undefined, $$.id + 'p348');
      const temp_118 = await request.security(p343, p344, p348);
      return $.get(temp_118, 0);
    }
  }
  reqRatingStatus.__pineParamTypes__ = {
    "tf": "string",
    "enable": "bool",
    "ratingTotal": "float",
    "ratingOsc": "float",
    "ratingMA": "float"
  };
  function cellBgColor(status) {
    const $$ = $.peekCtx();
    $$.let.fn14_cellColor = $.init($$.let.fn14_cellColor, (() => {
      switch ($.get(status, 0)) {
        case 'Sell':
          {
            return $.get($.let.glb1_colSell, 0);
          }
        case 'Strong\nSell':
          {
            return $.get($.let.glb1_colStrongSell, 0);
          }
        case 'Buy':
          {
            return $.get($.let.glb1_colBuy, 0);
          }
        case 'Strong\nBuy ':
          {
            return $.get($.let.glb1_colStrongBuy, 0);
          }
        case 'Neutral':
          {
            return $.get($.let.glb1_colNeutral, 0);
          }
        case '-':
          {
            return $.get($.let.glb1_colNeutral, 0);
          }
        default:
          {
            return $.get($.let.glb1_tableTitleColor, 0);
          }
      }
    })());
    "__pineTypedVar:cellColor=color";
    return $.precision($.get($$.let.fn14_cellColor, 0));
  }
  cellBgColor.__pineParamTypes__ = {
    "status": "string"
  };
  function cellAlign(cellText) {
    const $$ = $.peekCtx();
    return $.precision((() => {
      if ($.pine.math.__eq($.get(cellText, 0), 'MAs') || $.pine.math.__eq($.get(cellText, 0), 'Osc') || $.pine.math.__eq($.get(cellText, 0), 'All') || $.pine.math.__eq($.get(cellText, 0), '-')) {
        return text.align_center;
      } else {
        return text.align_left;
      }
    })());
  }
  cellAlign.__pineParamTypes__ = {
    "cellText": "string"
  };
  function $M_addCell(t, column, row, cellText, textColor, textSize) {
    const $$ = $.peekCtx();
    const p349 = $.param(cellText, undefined, $$.id + 'p349');
    const p350 = $.param(cellText, undefined, $$.id + 'p350');
    return $.precision($.get(t, 0)?.cell?.($.get($.get(column, 0), 0), $.get($.get(row, 0), 0), $.get($.get(cellText, 0), 0), {
      text_color: $.get($.get(textColor, 0), 0),
      text_halign: $.call($.get(cellAlign, 0), "_fn40", $.get(p349, 0)),
      bgcolor: $.call($.get(cellBgColor, 0), "_fn41", $.get(p350, 0)),
      text_size: $.get($.get(textSize, 0), 0)
    }));
  }
  $M_addCell.__pineMethod__ = true;
  $M_addCell.__pineReceiverType__ = "table";
  $M_addCell.__pineParamTypes__ = {
    "t": "table",
    "column": "int",
    "row": "int",
    "cellText": "string",
    "textColor": "color",
    "textSize": "string"
  };
  $.let.glb1_currentTf = $.init($.let.glb1_currentTf, $.pine.math.__eq($.get($.let.glb1_timeframe_$0, 0), '') ? timeframe.period : $.get($.let.glb1_timeframe_$0, 0));
  "__pineTypedVar:currentTf=string";
  const p351 = array.param('TF', undefined, 'p351');
  const p352 = array.param($.let.glb1_currentTf, undefined, 'p352');
  const p353 = array.param($.let.glb1_mtf1, undefined, 'p353');
  const p354 = array.param($.let.glb1_mtf2, undefined, 'p354');
  const p355 = array.param($.let.glb1_mtf3, undefined, 'p355');
  const p356 = array.param($.let.glb1_mtf4, undefined, 'p356');
  const p357 = array.param($.let.glb1_mtf5, undefined, 'p357');
  const temp_119 = array.from(p351, p352, p353, p354, p355, p356, p357);
  $.var.glb1_timeframes = $.initVar($.var.glb1_timeframes, temp_119);
  "__pineTypedVar:timeframes=array<string>";
  const p358 = array.param(true, undefined, 'p358');
  const p359 = array.param(true, undefined, 'p359');
  const p360 = array.param($.let.glb1_useMtf1, undefined, 'p360');
  const p361 = array.param($.let.glb1_useMtf2, undefined, 'p361');
  const p362 = array.param($.let.glb1_useMtf3, undefined, 'p362');
  const p363 = array.param($.let.glb1_useMtf4, undefined, 'p363');
  const p364 = array.param($.let.glb1_useMtf5, undefined, 'p364');
  const temp_120 = array.from(p358, p359, p360, p361, p362, p363, p364);
  $.var.glb1_enabled = $.initVar($.var.glb1_enabled, temp_120);
  "__pineTypedVar:enabled=array<bool>";
  if (barstate.isfirst) {
    let __lg0 = 0;
    for (const [i, enable] of $.entries($.get($.var.glb1_enabled, 0))) {
      if (++__lg0 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg0)");
      if (!$.get(enable, 0) || $.pine.math.__eq($.get(i, 0), 0)) {
        continue;
      }
      let __lg1 = 0;
      for (let j = 0, __for_up0 = j <= i - 1; __for_up0 ? j <= i - 1 : j >= i - 1; __for_up0 ? j++ : j--) {
        if (++__lg1 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg1)");
        if (!$.get($.var.glb1_enabled, 0)?.get?.(j)) {
          continue;
        }
        if ($.pine.math.__eq($.get($.var.glb1_timeframes, 0)?.get?.(j), $.get($.var.glb1_timeframes, 0)?.get?.(i))) {
          $.get($.var.glb1_enabled, 0)?.set?.(i, false);
          break;
        }
      }
    }
  }
  {
    $.let.glb1_temp_6 = $.init($.let.glb1_temp_6, $.toTuple($.call(TradingView$TechnicalRating$3$calcRatingAll, "_fn42"), 3));
    $.let.glb1_rt = $.init($.let.glb1_rt, $.get($.let.glb1_temp_6, 0)[0]);
    $.let.glb1_ro = $.init($.let.glb1_ro, $.get($.let.glb1_temp_6, 0)[1]);
    $.let.glb1_rma = $.init($.let.glb1_rma, $.get($.let.glb1_temp_6, 0)[2]);
  }
  {
    const p365 = $.param($.get($.var.glb1_timeframes, 0)?.get?.(1), undefined, 'p365');
    const p366 = $.param($.get($.var.glb1_enabled, 0)?.get?.(1), undefined, 'p366');
    const p367 = $.param($.let.glb1_rt, undefined, 'p367');
    const p368 = $.param($.let.glb1_ro, undefined, 'p368');
    const p369 = $.param($.let.glb1_rma, undefined, 'p369');
    $.let.glb1_temp_7 = $.init($.let.glb1_temp_7, $.toTuple(await $.call(reqRatingStatus, "_fn43", p365, p366, p367, p368, p369), 3));
    $.let.glb1_sTotal0 = $.init($.let.glb1_sTotal0, $.get($.let.glb1_temp_7, 0)[0]);
    $.let.glb1_sOsc0 = $.init($.let.glb1_sOsc0, $.get($.let.glb1_temp_7, 0)[1]);
    $.let.glb1_sMA0 = $.init($.let.glb1_sMA0, $.get($.let.glb1_temp_7, 0)[2]);
  }
  {
    const p370 = $.param($.get($.var.glb1_timeframes, 0)?.get?.(2), undefined, 'p370');
    const p371 = $.param($.get($.var.glb1_enabled, 0)?.get?.(2), undefined, 'p371');
    const p372 = $.param($.let.glb1_rt, undefined, 'p372');
    const p373 = $.param($.let.glb1_ro, undefined, 'p373');
    const p374 = $.param($.let.glb1_rma, undefined, 'p374');
    $.let.glb1_temp_8 = $.init($.let.glb1_temp_8, $.toTuple(await $.call(reqRatingStatus, "_fn44", p370, p371, p372, p373, p374), 3));
    $.let.glb1_sTotal1 = $.init($.let.glb1_sTotal1, $.get($.let.glb1_temp_8, 0)[0]);
    $.let.glb1_sOsc1 = $.init($.let.glb1_sOsc1, $.get($.let.glb1_temp_8, 0)[1]);
    $.let.glb1_sMA1 = $.init($.let.glb1_sMA1, $.get($.let.glb1_temp_8, 0)[2]);
  }
  {
    const p375 = $.param($.get($.var.glb1_timeframes, 0)?.get?.(3), undefined, 'p375');
    const p376 = $.param($.get($.var.glb1_enabled, 0)?.get?.(3), undefined, 'p376');
    const p377 = $.param($.let.glb1_rt, undefined, 'p377');
    const p378 = $.param($.let.glb1_ro, undefined, 'p378');
    const p379 = $.param($.let.glb1_rma, undefined, 'p379');
    $.let.glb1_temp_9 = $.init($.let.glb1_temp_9, $.toTuple(await $.call(reqRatingStatus, "_fn45", p375, p376, p377, p378, p379), 3));
    $.let.glb1_sTotal2 = $.init($.let.glb1_sTotal2, $.get($.let.glb1_temp_9, 0)[0]);
    $.let.glb1_sOsc2 = $.init($.let.glb1_sOsc2, $.get($.let.glb1_temp_9, 0)[1]);
    $.let.glb1_sMA2 = $.init($.let.glb1_sMA2, $.get($.let.glb1_temp_9, 0)[2]);
  }
  {
    const p380 = $.param($.get($.var.glb1_timeframes, 0)?.get?.(4), undefined, 'p380');
    const p381 = $.param($.get($.var.glb1_enabled, 0)?.get?.(4), undefined, 'p381');
    const p382 = $.param($.let.glb1_rt, undefined, 'p382');
    const p383 = $.param($.let.glb1_ro, undefined, 'p383');
    const p384 = $.param($.let.glb1_rma, undefined, 'p384');
    $.let.glb1_temp_10 = $.init($.let.glb1_temp_10, $.toTuple(await $.call(reqRatingStatus, "_fn46", p380, p381, p382, p383, p384), 3));
    $.let.glb1_sTotal3 = $.init($.let.glb1_sTotal3, $.get($.let.glb1_temp_10, 0)[0]);
    $.let.glb1_sOsc3 = $.init($.let.glb1_sOsc3, $.get($.let.glb1_temp_10, 0)[1]);
    $.let.glb1_sMA3 = $.init($.let.glb1_sMA3, $.get($.let.glb1_temp_10, 0)[2]);
  }
  {
    const p385 = $.param($.get($.var.glb1_timeframes, 0)?.get?.(5), undefined, 'p385');
    const p386 = $.param($.get($.var.glb1_enabled, 0)?.get?.(5), undefined, 'p386');
    const p387 = $.param($.let.glb1_rt, undefined, 'p387');
    const p388 = $.param($.let.glb1_ro, undefined, 'p388');
    const p389 = $.param($.let.glb1_rma, undefined, 'p389');
    $.let.glb1_temp_11 = $.init($.let.glb1_temp_11, $.toTuple(await $.call(reqRatingStatus, "_fn47", p385, p386, p387, p388, p389), 3));
    $.let.glb1_sTotal4 = $.init($.let.glb1_sTotal4, $.get($.let.glb1_temp_11, 0)[0]);
    $.let.glb1_sOsc4 = $.init($.let.glb1_sOsc4, $.get($.let.glb1_temp_11, 0)[1]);
    $.let.glb1_sMA4 = $.init($.let.glb1_sMA4, $.get($.let.glb1_temp_11, 0)[2]);
  }
  {
    const p390 = $.param($.get($.var.glb1_timeframes, 0)?.get?.(6), undefined, 'p390');
    const p391 = $.param($.get($.var.glb1_enabled, 0)?.get?.(6), undefined, 'p391');
    const p392 = $.param($.let.glb1_rt, undefined, 'p392');
    const p393 = $.param($.let.glb1_ro, undefined, 'p393');
    const p394 = $.param($.let.glb1_rma, undefined, 'p394');
    $.let.glb1_temp_12 = $.init($.let.glb1_temp_12, $.toTuple(await $.call(reqRatingStatus, "_fn48", p390, p391, p392, p393, p394), 3));
    $.let.glb1_sTotal5 = $.init($.let.glb1_sTotal5, $.get($.let.glb1_temp_12, 0)[0]);
    $.let.glb1_sOsc5 = $.init($.let.glb1_sOsc5, $.get($.let.glb1_temp_12, 0)[1]);
    $.let.glb1_sMA5 = $.init($.let.glb1_sMA5, $.get($.let.glb1_temp_12, 0)[2]);
  }
  const p395 = array.param('All', undefined, 'p395');
  const p396 = array.param($.let.glb1_sTotal0, undefined, 'p396');
  const p397 = array.param($.let.glb1_sTotal1, undefined, 'p397');
  const p398 = array.param($.let.glb1_sTotal2, undefined, 'p398');
  const p399 = array.param($.let.glb1_sTotal3, undefined, 'p399');
  const p400 = array.param($.let.glb1_sTotal4, undefined, 'p400');
  const p401 = array.param($.let.glb1_sTotal5, undefined, 'p401');
  const temp_121 = array.from(p395, p396, p397, p398, p399, p400, p401);
  $.let.glb1_allRatings = $.init($.let.glb1_allRatings, temp_121);
  "__pineTypedVar:allRatings=array<string>";
  const p402 = array.param('Osc', undefined, 'p402');
  const p403 = array.param($.let.glb1_sOsc0, undefined, 'p403');
  const p404 = array.param($.let.glb1_sOsc1, undefined, 'p404');
  const p405 = array.param($.let.glb1_sOsc2, undefined, 'p405');
  const p406 = array.param($.let.glb1_sOsc3, undefined, 'p406');
  const p407 = array.param($.let.glb1_sOsc4, undefined, 'p407');
  const p408 = array.param($.let.glb1_sOsc5, undefined, 'p408');
  const temp_122 = array.from(p402, p403, p404, p405, p406, p407, p408);
  $.let.glb1_oscRatings = $.init($.let.glb1_oscRatings, temp_122);
  "__pineTypedVar:oscRatings=array<string>";
  const p409 = array.param('MAs', undefined, 'p409');
  const p410 = array.param($.let.glb1_sMA0, undefined, 'p410');
  const p411 = array.param($.let.glb1_sMA1, undefined, 'p411');
  const p412 = array.param($.let.glb1_sMA2, undefined, 'p412');
  const p413 = array.param($.let.glb1_sMA3, undefined, 'p413');
  const p414 = array.param($.let.glb1_sMA4, undefined, 'p414');
  const p415 = array.param($.let.glb1_sMA5, undefined, 'p415');
  const temp_123 = array.from(p409, p410, p411, p412, p413, p414, p415);
  $.let.glb1_maRatings = $.init($.let.glb1_maRatings, temp_123);
  "__pineTypedVar:maRatings=array<string>";
  const p416 = table.param($.get($.let.glb1_tableYPosInput, 0) + '_' + $.get($.let.glb1_tableXPosInput, 0), undefined, 'p416');
  const p417 = table.param(4, undefined, 'p417');
  const p418 = table.param(7, undefined, 'p418');
  const temp_124 = color.white();
  const temp_125 = color.white();
  const p419 = table.param({
    frame_color: temp_124,
    frame_width: 2,
    border_width: 1,
    border_color: temp_125
  }, undefined, 'p419');
  const temp_126 = () => table.new(p416, p417, p418, p419);
  $.var.glb1_display_$1 = $.initVar($.var.glb1_display_$1, temp_126);
  "__pineTypedVar:display_$1=table";
  if (barstate.islast) {
    $.let.if12_row = $.init($.let.if12_row, 0);
    "__pineTypedVar:row=int";
    let __lg2 = 0;
    for (const [i, enable] of $.entries($.get($.var.glb1_enabled, 0))) {
      if (++__lg2 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg2)");
      if (!$.get(enable, 0)) {
        continue;
      }
      const p420 = display.param(0, undefined, 'p420');
      const p421 = display.param($.let.if12_row, undefined, 'p421');
      const p422 = display.param($.get($.var.glb1_timeframes, 0)?.get?.(i), undefined, 'p422');
      const p423 = display.param($.let.glb1_colText, undefined, 'p423');
      const p424 = display.param($.let.glb1_tableSizeInput, undefined, 'p424');
      const temp_127 = display.addCell(p420, p421, p422, p423, p424);
      temp_127;
      (() => {
        switch ($.get($.let.glb1_ratingSignal, 0)) {
          case 'All':
            {
              const p425 = display.param(1, undefined, 'p425');
              const p426 = display.param($.let.if12_row, undefined, 'p426');
              const p427 = display.param($.get($.let.glb1_maRatings, 0)?.get?.(i), undefined, 'p427');
              const p428 = display.param($.let.glb1_colText, undefined, 'p428');
              const p429 = display.param($.let.glb1_tableSizeInput, undefined, 'p429');
              const temp_128 = display.addCell(p425, p426, p427, p428, p429);
              temp_128;
              const p430 = display.param(2, undefined, 'p430');
              const p431 = display.param($.let.if12_row, undefined, 'p431');
              const p432 = display.param($.get($.let.glb1_oscRatings, 0)?.get?.(i), undefined, 'p432');
              const p433 = display.param($.let.glb1_colText, undefined, 'p433');
              const p434 = display.param($.let.glb1_tableSizeInput, undefined, 'p434');
              const temp_129 = display.addCell(p430, p431, p432, p433, p434);
              temp_129;
              const p435 = display.param(3, undefined, 'p435');
              const p436 = display.param($.let.if12_row, undefined, 'p436');
              const p437 = display.param($.get($.let.glb1_allRatings, 0)?.get?.(i), undefined, 'p437');
              const p438 = display.param($.let.glb1_colText, undefined, 'p438');
              const p439 = display.param($.let.glb1_tableSizeInput, undefined, 'p439');
              const temp_130 = display.addCell(p435, p436, p437, p438, p439);
              return $.get(temp_130, 0);
            }
          case 'Oscillators':
            {
              const p440 = display.param(1, undefined, 'p440');
              const p441 = display.param($.let.if12_row, undefined, 'p441');
              const p442 = display.param($.get($.let.glb1_oscRatings, 0)?.get?.(i), undefined, 'p442');
              const p443 = display.param($.let.glb1_colText, undefined, 'p443');
              const p444 = display.param($.let.glb1_tableSizeInput, undefined, 'p444');
              const temp_131 = display.addCell(p440, p441, p442, p443, p444);
              return $.get(temp_131, 0);
            }
          case 'MAs':
            {
              const p445 = display.param(1, undefined, 'p445');
              const p446 = display.param($.let.if12_row, undefined, 'p446');
              const p447 = display.param($.get($.let.glb1_maRatings, 0)?.get?.(i), undefined, 'p447');
              const p448 = display.param($.let.glb1_colText, undefined, 'p448');
              const p449 = display.param($.let.glb1_tableSizeInput, undefined, 'p449');
              const temp_132 = display.addCell(p445, p446, p447, p448, p449);
              return $.get(temp_132, 0);
            }
        }
        return $.get(na.__value, 0);
      })();
      $.set($.let.if12_row, $.get($.let.if12_row, 0) + 1);
    }
  }
  {
    $.let.glb1_temp_13 = $.init($.let.glb1_temp_13, $.toTuple(await (async () => {
      if ($.get($.let.glb1_plotConfirmed, 0) && $.pine.math.__gt(timeframe.in_seconds(timeframe.param($.let.glb1_currentTf, undefined, 'p450')), timeframe.in_seconds())) {
        const p451 = request.param('', undefined, 'p451');
        const p452 = request.param($.let.glb1_currentTf, undefined, 'p452');
        const p453 = request.param([$.get($.let.glb1_rt, 1), $.get($.let.glb1_ro, 1), $.get($.let.glb1_rma, 1)], undefined, 'p453');
        const p454 = request.param(barmerge.lookahead_on, undefined, 'p454');
        const temp_133 = await request.security(p451, p452, p453, undefined, p454);
        return temp_133;
      } else {
        const p455 = request.param('', undefined, 'p455');
        const p456 = request.param($.let.glb1_currentTf, undefined, 'p456');
        const p457 = request.param([$.get($.let.glb1_rt, 0), $.get($.let.glb1_ro, 0), $.get($.let.glb1_rma, 0)], undefined, 'p457');
        const temp_134 = await request.security(p455, p456, p457);
        return temp_134;
      }
    })(), 3));
    $.let.glb1_plotTotal = $.init($.let.glb1_plotTotal, $.get($.let.glb1_temp_13, 0)[0]);
    $.let.glb1_plotOsc = $.init($.let.glb1_plotOsc, $.get($.let.glb1_temp_13, 0)[1]);
    $.let.glb1_plotMA = $.init($.let.glb1_plotMA, $.get($.let.glb1_temp_13, 0)[2]);
  }
  $.let.glb1_userRating = $.init($.let.glb1_userRating, (() => {
    switch ($.get($.let.glb1_ratingSignal, 0)) {
      case 'MAs':
        {
          return $.get($.let.glb1_plotMA, 0);
        }
      case 'Oscillators':
        {
          return $.get($.let.glb1_plotOsc, 0);
        }
      default:
        {
          return $.get($.let.glb1_plotTotal, 0);
        }
    }
  })());
  "__pineTypedVar:userRating=float";
  $.let.glb1_condBuy = $.init($.let.glb1_condBuy, $.pine.math.__gt($.get($.let.glb1_userRating, 0), $.get($.let.glb1_LEVEL_WEAK, 0)));
  "__pineTypedVar:condBuy=bool";
  $.let.glb1_condSell = $.init($.let.glb1_condSell, $.pine.math.__lt($.get($.let.glb1_userRating, 0), -$.get($.let.glb1_LEVEL_WEAK, 0)));
  "__pineTypedVar:condSell=bool";
  $.let.glb1_valsBuy = $.init($.let.glb1_valsBuy, $.get($.let.glb1_condBuy, 0) ? $.get($.let.glb1_userRating, 0) : 0);
  "__pineTypedVar:valsBuy=float";
  $.let.glb1_valsSell = $.init($.let.glb1_valsSell, $.get($.let.glb1_condSell, 0) ? $.get($.let.glb1_userRating, 0) : 0);
  "__pineTypedVar:valsSell=float";
  const p458 = $.param($.let.glb1_valsBuy, undefined, 'p458');
  $.let.glb1_risingBuys = $.init($.let.glb1_risingBuys, $.call(TradingView$TechnicalRating$3$countRising, "_fn49", p458));
  "__pineTypedVar:risingBuys=int";
  const p459 = $.param($.let.glb1_valsSell, undefined, 'p459');
  $.let.glb1_fallingSells = $.init($.let.glb1_fallingSells, $.call(TradingView$TechnicalRating$3$countRising, "_fn50", p459));
  "__pineTypedVar:fallingSells=int";
  $.let.glb1_gradientLvl = $.init($.let.glb1_gradientLvl, $.get($.let.glb1_condBuy, 0) ? $.get($.let.glb1_risingBuys, 0) : $.get($.let.glb1_condSell, 0) ? $.get($.let.glb1_fallingSells, 0) : 0);
  "__pineTypedVar:gradientLvl=int";
  const p460 = color.param($.let.glb1_userRating, undefined, 'p460');
  const p461 = color.param(0.0, undefined, 'p461');
  const p462 = color.param(0.2, undefined, 'p462');
  const p463 = color.param($.let.glb1_colNeutral, undefined, 'p463');
  const p464 = color.param($.let.glb1_colStrongBuy, undefined, 'p464');
  const temp_135 = color.from_gradient(p460, p461, p462, p463, p464);
  $.let.glb1_buyColor = $.init($.let.glb1_buyColor, temp_135);
  "__pineTypedVar:buyColor=color";
  const p465 = color.param($.let.glb1_userRating, undefined, 'p465');
  const p466 = color.param(-0.2, undefined, 'p466');
  const p467 = color.param(0.0, undefined, 'p467');
  const p468 = color.param($.let.glb1_colStrongSell, undefined, 'p468');
  const p469 = color.param($.let.glb1_colNeutral, undefined, 'p469');
  const temp_136 = color.from_gradient(p465, p466, p467, p468, p469);
  $.let.glb1_sellColor = $.init($.let.glb1_sellColor, temp_136);
  "__pineTypedVar:sellColor=color";
  const p470 = color.param($.let.glb1_userRating, undefined, 'p470');
  const p471 = color.param(-0.2, undefined, 'p471');
  const p472 = color.param(0.2, undefined, 'p472');
  const p473 = color.param($.let.glb1_sellColor, undefined, 'p473');
  const p474 = color.param($.let.glb1_buyColor, undefined, 'p474');
  const temp_137 = color.from_gradient(p470, p471, p472, p473, p474);
  $.let.glb1_gradColor = $.init($.let.glb1_gradColor, temp_137);
  "__pineTypedVar:gradColor=color";
  const p475 = plot.param($.let.glb1_userRating, undefined, 'p475');
  const p476 = plot.param('Rating (indicator timeframe)', undefined, 'p476');
  const p477 = color.param($.let.glb1_gradColor, undefined, 'p477');
  const p478 = color.param(50 - $.get($.let.glb1_gradientLvl, 0) * 10, undefined, 'p478');
  const temp_138 = color.new(p477, p478);
  const p479 = plot.param(temp_138, undefined, 'p479');
  const p480 = plot.param(1, undefined, 'p480');
  const p481 = plot.param(plot.style_columns, undefined, 'p481');
  const temp_139 = plot.any(p475, p476, p479, p480, p481, {
    __callsiteId: "#0"
  });
  temp_139;
  const p482 = hline.param(1, undefined, 'p482');
  const p483 = color.param($.let.glb1_colBuy, undefined, 'p483');
  const p484 = color.param(50, undefined, 'p484');
  const temp_140 = color.new(p483, p484);
  const p485 = hline.param(temp_140, undefined, 'p485');
  const p486 = hline.param(hline.style_solid, undefined, 'p486');
  const p487 = hline.param({
    color: p485,
    linestyle: p486
  }, undefined, 'p487');
  const temp_141 = hline.any(p482, p487, {
    __callsiteId: "#1"
  });
  temp_141;
  const p488 = hline.param(0.5, undefined, 'p488');
  const p489 = color.param($.let.glb1_colBuy, undefined, 'p489');
  const p490 = color.param(50, undefined, 'p490');
  const temp_142 = color.new(p489, p490);
  const p491 = hline.param(temp_142, undefined, 'p491');
  const p492 = hline.param(hline.style_dashed, undefined, 'p492');
  const p493 = hline.param({
    color: p491,
    linestyle: p492
  }, undefined, 'p493');
  const temp_143 = hline.any(p488, p493, {
    __callsiteId: "#2"
  });
  temp_143;
  const p494 = hline.param(-1, undefined, 'p494');
  const p495 = color.param($.let.glb1_colSell, undefined, 'p495');
  const p496 = color.param(50, undefined, 'p496');
  const temp_144 = color.new(p495, p496);
  const p497 = hline.param(temp_144, undefined, 'p497');
  const p498 = hline.param(hline.style_solid, undefined, 'p498');
  const p499 = hline.param({
    color: p497,
    linestyle: p498
  }, undefined, 'p499');
  const temp_145 = hline.any(p494, p499, {
    __callsiteId: "#3"
  });
  temp_145;
  const p500 = hline.param(-0.5, undefined, 'p500');
  const p501 = color.param($.let.glb1_colSell, undefined, 'p501');
  const p502 = color.param(50, undefined, 'p502');
  const temp_146 = color.new(p501, p502);
  const p503 = hline.param(temp_146, undefined, 'p503');
  const p504 = hline.param(hline.style_dashed, undefined, 'p504');
  const p505 = hline.param({
    color: p503,
    linestyle: p504
  }, undefined, 'p505');
  const temp_147 = hline.any(p500, p505, {
    __callsiteId: "#4"
  });
  temp_147;
  const p506 = ta.param($.let.glb1_userRating, undefined, 'p506');
  const p507 = ta.param(-$.get($.let.glb1_LEVEL_WEAK, 0), undefined, 'p507');
  const temp_148 = ta.crossunder(p506, p507, "_ta38");
  const p508 = $.param(temp_148, undefined, 'p508');
  const p509 = $.param('Sell', undefined, 'p509');
  const p510 = $.param('Ratings changed to "Sell"', undefined, 'p510');
  alertcondition(p508, p509, p510);
  const p511 = ta.param($.let.glb1_userRating, undefined, 'p511');
  const p512 = ta.param($.let.glb1_LEVEL_WEAK, undefined, 'p512');
  const temp_149 = ta.crossover(p511, p512, "_ta39");
  const p513 = $.param(temp_149, undefined, 'p513');
  const p514 = $.param('Buy', undefined, 'p514');
  const p515 = $.param('Ratings changed to "Buy"', undefined, 'p515');
  alertcondition(p513, p514, p515);
  const p516 = ta.param($.let.glb1_userRating, undefined, 'p516');
  const p517 = ta.param(-$.get($.let.glb1_LEVEL_STRONG, 0), undefined, 'p517');
  const temp_150 = ta.crossunder(p516, p517, "_ta40");
  const p518 = $.param(temp_150, undefined, 'p518');
  const p519 = $.param('Strong Sell', undefined, 'p519');
  const p520 = $.param('Ratings changed to "Strong Sell"', undefined, 'p520');
  alertcondition(p518, p519, p520);
  const p521 = ta.param($.let.glb1_userRating, undefined, 'p521');
  const p522 = ta.param($.let.glb1_LEVEL_STRONG, undefined, 'p522');
  const temp_151 = ta.crossover(p521, p522, "_ta41");
  const p523 = $.param(temp_151, undefined, 'p523');
  const p524 = $.param('Strong Buy', undefined, 'p524');
  const p525 = $.param('Ratings changed to "Strong Buy"', undefined, 'p525');
  alertcondition(p523, p524, p525);
  const p526 = timeframe.param($.let.glb1_currentTf, undefined, 'p526');
  const temp_152 = timeframe.in_seconds(p526);
  const temp_153 = timeframe.in_seconds();
  if ($.pine.math.__lt(temp_152, temp_153)) {
    const p527 = str.param('Cannot plot ratings for all bars from the \'\'{0}\'\' timeframe on the current chart. Select a higher timeframe.', undefined, 'p527');
    const p528 = str.param($.let.glb1_currentTf, undefined, 'p528');
    const temp_154 = str.format(p527, p528);
    const p529 = runtime.param(temp_154, undefined, 'p529');
    const temp_155 = runtime.error(p529);
    temp_155;
  }
});
