(async $ => {
  const __maxLoops = $.__maxLoops || 500000;
  const {open, high, low, close} = $.data;
  const {math, request, input, color, ticker, indicator, na, box, Type, timeframe, syminfo, barstate, session, bar_index, barmerge} = $.pine;
  const p0 = $.param('Multi-time period charts', undefined, 'p0');
  const p1 = $.param({
    shorttitle: 'MTPC',
    overlay: true,
    max_boxes_count: 500
  }, undefined, 'p1');
  indicator(p0, p1);
  $.let.glb1_TT_AT = $.init($.let.glb1_TT_AT, 'If selected, the indicator automatically chooses the timeframe of the displayed bars. The chosen higher' + ' timeframe is:\n\n' + ' • \'2 hours\' if the chart timeframe is a seconds-based timeframe.\n' + ' • \'1 day\' if the chart timeframe is lower than one day and not a seconds-based timeframe.\n' + ' • \'1 week\' if the chart timeframe is higher than one day and lower than one week.\n' + ' • \'1 month\' if the chart timeframe is higher than one week and lower than one month.\n' + ' • \'3 months\' if the chart timeframe is higher than one month and lower than three months.\n' + ' • \'12 months\' if the chart timeframe is higher than three months.' + ' \n\nIf not selected, it uses the timeframe specified in the \'Timeframe\' input.');
  "__pineTypedVar:TT_AT=string";
  $.let.glb1_TT_UC = $.init($.let.glb1_TT_UC, 'When this option is unchecked, MTPC will use intraday data while calculating on intraday charts.' + ' If Extended Hours are displayed on the chart, they will be taken into account during the calculation.' + ' If intraday OHLC values are different from daily-based values (normal for stocks), the MTPC will also differ.');
  "__pineTypedVar:TT_UC=string";
  $.let.glb1_UP_COLOR = $.init($.let.glb1_UP_COLOR, '#009688');
  "__pineTypedVar:UP_COLOR=color";
  $.let.glb1_DN_COLOR = $.init($.let.glb1_DN_COLOR, '#F44336');
  "__pineTypedVar:DN_COLOR=color";
  const p2 = color.param($.let.glb1_UP_COLOR, undefined, 'p2');
  const p3 = color.param(70, undefined, 'p3');
  const temp_3 = color.new(p2, p3);
  $.let.glb1_UPBD_COLOR = $.init($.let.glb1_UPBD_COLOR, temp_3);
  "__pineTypedVar:UPBD_COLOR=color";
  const p4 = color.param($.let.glb1_DN_COLOR, undefined, 'p4');
  const p5 = color.param(70, undefined, 'p5');
  const temp_4 = color.new(p4, p5);
  $.let.glb1_DNBD_COLOR = $.init($.let.glb1_DNBD_COLOR, temp_4);
  "__pineTypedVar:DNBD_COLOR=color";
  $.let.glb1_CalcType = $.init($.let.glb1_CalcType, {
    hl: 'High/Low Range',
    oc: 'Open/Close Range',
    ohlc: 'OHLC',
    tr: 'True Range'
  });
  const p6 = input.param(true, undefined, 'p6');
  const p7 = input.param('Auto-timeframe', undefined, 'p7');
  const p8 = input.param({
    tooltip: $.let.glb1_TT_AT
  }, undefined, 'p8');
  const p9 = input.param({
    __inputId: 'in_0',
    __varId: 'autoTFInput'
  }, undefined, 'p9');
  const temp_5 = input.any(p6, p7, p8, p9, {
    __varId: "autoTFInput"
  });
  $.let.glb1_autoTFInput = $.init($.let.glb1_autoTFInput, temp_5);
  "__pineTypedVar:autoTFInput=bool";
  const p10 = input.param('1M', undefined, 'p10');
  const p11 = input.param('Timeframe', undefined, 'p11');
  const p12 = input.param(!$.get($.let.glb1_autoTFInput, 0), undefined, 'p12');
  const p13 = input.param({
    active: p12
  }, undefined, 'p13');
  const p14 = input.param({
    __inputId: 'in_1',
    __varId: 'tfInput'
  }, undefined, 'p14');
  const temp_6 = input.timeframe(p10, p11, p13, p14, {
    __varId: "tfInput"
  });
  $.let.glb1_tfInput = $.init($.let.glb1_tfInput, temp_6);
  "__pineTypedVar:tfInput=string";
  const p15 = input.param($.get($.let.glb1_CalcType, 0).hl, undefined, 'p15');
  const p16 = input.param('Calculation', undefined, 'p16');
  const p17 = input.param({
    __inputId: 'in_2',
    __varId: 'calcTypeInput'
  }, undefined, 'p17');
  const temp_7 = input.enum(p15, p16, p17, {
    __varId: "calcTypeInput"
  });
  $.let.glb1_calcTypeInput = $.init($.let.glb1_calcTypeInput, temp_7);
  "__pineUdtVar:calcTypeInput=CalcType";
  const p18 = input.param(false, undefined, 'p18');
  const p19 = input.param('Display Heikin Ashi values', undefined, 'p19');
  const p20 = input.param({
    __inputId: 'in_3',
    __varId: 'useHaInput'
  }, undefined, 'p20');
  const temp_8 = input.bool(p18, p19, p20, {
    __varId: "useHaInput"
  });
  $.let.glb1_useHaInput = $.init($.let.glb1_useHaInput, temp_8);
  "__pineTypedVar:useHaInput=bool";
  const p21 = input.param(false, undefined, 'p21');
  const p22 = input.param('Use daily-based values', undefined, 'p22');
  const p23 = input.param({
    tooltip: $.let.glb1_TT_UC
  }, undefined, 'p23');
  const p24 = input.param({
    __inputId: 'in_4',
    __varId: 'useDailyInput'
  }, undefined, 'p24');
  const temp_9 = input.bool(p21, p22, p23, p24, {
    __varId: "useDailyInput"
  });
  $.let.glb1_useDailyInput = $.init($.let.glb1_useDailyInput, temp_9);
  "__pineTypedVar:useDailyInput=bool";
  $.let.glb1_GRP01 = $.init($.let.glb1_GRP01, 'Border and fill colors');
  "__pineTypedVar:GRP01=string";
  const p25 = input.param($.let.glb1_UP_COLOR, undefined, 'p25');
  const p26 = input.param('Up bars', undefined, 'p26');
  const p27 = input.param({
    inline: '10',
    group: $.let.glb1_GRP01
  }, undefined, 'p27');
  const p28 = input.param({
    __inputId: 'in_5',
    __varId: 'upBorderColorInput'
  }, undefined, 'p28');
  const temp_10 = input.any(p25, p26, p27, p28, {
    __varId: "upBorderColorInput"
  });
  $.let.glb1_upBorderColorInput = $.init($.let.glb1_upBorderColorInput, temp_10);
  "__pineTypedVar:upBorderColorInput=color";
  const p29 = input.param($.let.glb1_UPBD_COLOR, undefined, 'p29');
  const p30 = input.param('', undefined, 'p30');
  const p31 = input.param({
    inline: '10',
    group: $.let.glb1_GRP01
  }, undefined, 'p31');
  const p32 = input.param({
    __inputId: 'in_6',
    __varId: 'upBodyColorInput'
  }, undefined, 'p32');
  const temp_11 = input.any(p29, p30, p31, p32, {
    __varId: "upBodyColorInput"
  });
  $.let.glb1_upBodyColorInput = $.init($.let.glb1_upBodyColorInput, temp_11);
  "__pineTypedVar:upBodyColorInput=color";
  const p33 = input.param($.let.glb1_DN_COLOR, undefined, 'p33');
  const p34 = input.param('Down bars', undefined, 'p34');
  const p35 = input.param({
    inline: '11',
    group: $.let.glb1_GRP01
  }, undefined, 'p35');
  const p36 = input.param({
    __inputId: 'in_7',
    __varId: 'dnBorderColorInput'
  }, undefined, 'p36');
  const temp_12 = input.any(p33, p34, p35, p36, {
    __varId: "dnBorderColorInput"
  });
  $.let.glb1_dnBorderColorInput = $.init($.let.glb1_dnBorderColorInput, temp_12);
  "__pineTypedVar:dnBorderColorInput=color";
  const p37 = input.param($.let.glb1_DNBD_COLOR, undefined, 'p37');
  const p38 = input.param('', undefined, 'p38');
  const p39 = input.param({
    inline: '11',
    group: $.let.glb1_GRP01
  }, undefined, 'p39');
  const p40 = input.param({
    __inputId: 'in_8',
    __varId: 'dnBodyColorInput'
  }, undefined, 'p40');
  const temp_13 = input.any(p37, p38, p39, p40, {
    __varId: "dnBodyColorInput"
  });
  $.let.glb1_dnBodyColorInput = $.init($.let.glb1_dnBodyColorInput, temp_13);
  "__pineTypedVar:dnBodyColorInput=color";
  const p41 = $.param({
    o: 'float',
    h: 'float',
    l: 'float',
    c: 'float',
    prevC: 'float'
  }, undefined, 'p41');
  $.const.glb1_OHLC = $.init($.const.glb1_OHLC, Type(p41));
  function $M_setBox(bx, cond, left, right, top, bottom, diff, upBodyColor, dnBodyColor, upBorderColor, dnBorderColor) {
    const $$ = $.peekCtx();
    $$.let.fn1_bodyColor = $.init($$.let.fn1_bodyColor, $.pine.math.__lt($.get(diff, 0), 0) ? $.get(dnBodyColor, 0) : $.get(upBodyColor, 0));
    "__pineTypedVar:bodyColor=color";
    $$.let.fn1_borderColor = $.init($$.let.fn1_borderColor, $.pine.math.__lt($.get(diff, 0), 0) ? $.get(dnBorderColor, 0) : $.get(upBorderColor, 0));
    "__pineTypedVar:borderColor=color";
    return $.precision((() => {
      if ($.get(cond, 0)) {
        $.drawingOrNa($.get(bx, 0))?.set_bgcolor?.($.get(na.__value, 0));
        $.drawingOrNa($.get(bx, 0))?.set_border_color?.($.get(na.__value, 0));
        return null;
      } else {
        $.drawingOrNa($.get(bx, 0))?.set_left?.($.get($.get(left, 0), 0));
        $.drawingOrNa($.get(bx, 0))?.set_right?.($.get($.get(right, 0), 0));
        $.drawingOrNa($.get(bx, 0))?.set_top?.($.get($.get(top, 0), 0));
        $.drawingOrNa($.get(bx, 0))?.set_bottom?.($.get($.get(bottom, 0), 0));
        $.drawingOrNa($.get(bx, 0))?.set_bgcolor?.($.get($$.let.fn1_bodyColor, 0));
        $.drawingOrNa($.get(bx, 0))?.set_border_color?.($.get($$.let.fn1_borderColor, 0));
        return null;
      }
    })());
  }
  $M_setBox.__pineMethod__ = true;
  $M_setBox.__pineReceiverType__ = "box";
  $M_setBox.__pineParamTypes__ = {
    "bx": "box"
  };
  function selectAutoTimeframe() {
    const $$ = $.peekCtx();
    const temp_14 = timeframe.in_seconds();
    $$.let.fn2_secondsInTF = $.init($$.let.fn2_secondsInTF, temp_14);
    "__pineTypedVar:secondsInTF=int";
    $$.let.fn2_result = $.init($$.let.fn2_result, (() => {
      if (timeframe.isseconds) {
        return '120';
      } else if ($.pine.math.__lt($.get($$.let.fn2_secondsInTF, 0), 86400)) {
        return '1440';
      } else if ($.pine.math.__lt($.get($$.let.fn2_secondsInTF, 0), 604800)) {
        return '1W';
      } else if ($.pine.math.__lt($.get($$.let.fn2_secondsInTF, 0), 2628003)) {
        return '1M';
      } else if ($.pine.math.__lt($.get($$.let.fn2_secondsInTF, 0), 7884009)) {
        return '3M';
      } else {
        return '12M';
      }
    })());
    "__pineTypedVar:result=string";
    return $.precision($.get($$.let.fn2_result, 0));
  }
  function selectTimeframeFromInput(tf) {
    const $$ = $.peekCtx();
    return $.precision($.pine.math.__eq(syminfo.session, session.extended) && $.pine.math.__eq($.get(tf, 0), '1D') ? '1440' : $.get(tf, 0));
  }
  function makeOHLC(offset = 0) {
    const $$ = $.peekCtx();
    return $.precision($.get($.const.glb1_OHLC, 0)?.new?.($.get($.get(open, 0), $.get($.get(offset, 0), 0)), $.get($.get(high, 0), $.get($.get(offset, 0), 0)), $.get($.get(low, 0), $.get($.get(offset, 0), 0)), $.get($.get(close, 0), $.get($.get(offset, 0), 0)), $.get($.get(close, 0), $.get($.get(offset, 0), 0) + 1)));
  }
  function haFrom(o, h, l, c, prevHO, prevHC) {
    const $$ = $.peekCtx();
    $$.let.fn5_haC = $.init($$.let.fn5_haC, ($.get(o, 0) + $.get(h, 0) + $.get(l, 0) + $.get(c, 0)) / 4);
    "__pineTypedVar:haC=float";
    const p42 = na.param(prevHO, undefined, $$.id + 'p42');
    const temp_15 = na.any(p42);
    $$.let.fn5_haO = $.init($$.let.fn5_haO, temp_15 || na.any(na.param(prevHC, undefined, $$.id + 'p43')) ? ($.get(o, 0) + $.get(c, 0)) / 2 : ($.get(prevHO, 0) + $.get(prevHC, 0)) / 2);
    "__pineTypedVar:haO=float";
    const p44 = math.param(h, undefined, $$.id + 'p44');
    const p45 = math.param($$.let.fn5_haO, undefined, $$.id + 'p45');
    const p46 = math.param($$.let.fn5_haC, undefined, $$.id + 'p46');
    const temp_16 = math.max(p44, p45, p46);
    $$.let.fn5_haH = $.init($$.let.fn5_haH, temp_16);
    "__pineTypedVar:haH=float";
    const p47 = math.param(l, undefined, $$.id + 'p47');
    const p48 = math.param($$.let.fn5_haO, undefined, $$.id + 'p48');
    const p49 = math.param($$.let.fn5_haC, undefined, $$.id + 'p49');
    const temp_17 = math.min(p47, p48, p49);
    $$.let.fn5_haL = $.init($$.let.fn5_haL, temp_17);
    "__pineTypedVar:haL=float";
    return $.precision([[$.get($$.let.fn5_haO, 0), $.get($$.let.fn5_haH, 0), $.get($$.let.fn5_haL, 0), $.get($$.let.fn5_haC, 0)]]);
  }
  function chartOHLC(tf, useHA) {
    const $$ = $.peekCtx();
    $$.var.fn6_htfOpen = $.initVar($$.var.fn6_htfOpen, na.__value);
    "__pineTypedVar:htfOpen=float";
    $$.var.fn6_htfHigh = $.initVar($$.var.fn6_htfHigh, na.__value);
    "__pineTypedVar:htfHigh=float";
    $$.var.fn6_htfLow = $.initVar($$.var.fn6_htfLow, na.__value);
    "__pineTypedVar:htfLow=float";
    $$.var.fn6_prevClose = $.initVar($$.var.fn6_prevClose, na.__value);
    "__pineTypedVar:prevClose=float";
    $$.var.fn6_haClose = $.initVar($$.var.fn6_haClose, na.__value);
    "__pineTypedVar:haClose=float";
    $$.var.fn6_haOpen = $.initVar($$.var.fn6_haOpen, na.__value);
    "__pineTypedVar:haOpen=float";
    $$.var.fn6_prevHaC = $.initVar($$.var.fn6_prevHaC, na.__value);
    "__pineTypedVar:prevHaC=float";
    $$.var.fn6_prevHaO = $.initVar($$.var.fn6_prevHaO, na.__value);
    "__pineTypedVar:prevHaO=float";
    const p50 = timeframe.param(tf, undefined, $$.id + 'p50');
    const temp_18 = timeframe.change(p50);
    if (temp_18) {
      $.set($$.var.fn6_htfOpen, $.get(open, 0));
      $.set($$.var.fn6_htfHigh, $.get(high, 0));
      $.set($$.var.fn6_htfLow, $.get(low, 0));
      $.set($$.var.fn6_prevClose, $.get(close, 1));
      $.set($$.var.fn6_prevHaO, $.get($$.var.fn6_haOpen, 0));
      $.set($$.var.fn6_prevHaC, $.get($$.var.fn6_haClose, 0));
    }
    const p51 = math.param(high, undefined, $$.id + 'p51');
    const p52 = math.param($$.var.fn6_htfHigh, undefined, $$.id + 'p52');
    const temp_19 = math.max(p51, p52);
    $.set($$.var.fn6_htfHigh, temp_19);
    const p53 = math.param(low, undefined, $$.id + 'p53');
    const p54 = math.param($$.var.fn6_htfLow, undefined, $$.id + 'p54');
    const temp_20 = math.min(p53, p54);
    $.set($$.var.fn6_htfLow, temp_20);
    return $.precision((() => {
      if ($.get(useHA, 0)) {
        const p55 = $.param($.toTuple(haFrom(htfOpen, htfHigh, htfLow, close, prevHaO, prevHaC), 4), undefined, $$.id + 'p55');
        let [haO, haH, haL, haC] = $.get(p55, 0);
        $.set($$.var.fn6_haOpen, haO);
        $.set($$.var.fn6_haClose, haC);
        return $.get($.const.glb1_OHLC, 0)?.new?.($.let.haO, $.let.haH, $.let.haL, $.let.haC, $.get($$.var.fn6_prevHaC, 0));
      } else {
        return $.get($.const.glb1_OHLC, 0)?.new?.($.get($$.var.fn6_htfOpen, 0), $.get($$.var.fn6_htfHigh, 0), $.get($$.var.fn6_htfLow, 0), $.get($.get(close, 0), 0), $.get($$.var.fn6_prevClose, 0));
      }
    })());
  }
  $.var.glb1_prevBarIndex = $.initVar($.var.glb1_prevBarIndex, bar_index);
  "__pineTypedVar:prevBarIndex=int";
  $.var.glb1_timeframe_$0 = $.initVar($.var.glb1_timeframe_$0, $.get($.let.glb1_autoTFInput, 0) ? $.call(selectAutoTimeframe, "_fn0") : $.call(selectTimeframeFromInput, "_fn1", $.param($.let.glb1_tfInput, undefined, 'p56')));
  "__pineTypedVar:timeframe_$0=string";
  $.var.glb1_ticker_$1 = $.initVar($.var.glb1_ticker_$1, $.get($.let.glb1_useHaInput, 0) ? ticker.heikinashi(ticker.param(syminfo.tickerid, undefined, 'p57')) : syminfo.tickerid);
  "__pineTypedVar:ticker_$1=string";
  {
    $.let.glb1_temp_1 = $.init($.let.glb1_temp_1, $.toTuple(await (async () => {
      if (!$.get($.let.glb1_useDailyInput, 0)) {
        const p58 = $.param($.var.glb1_timeframe_$0, undefined, 'p58');
        const p59 = $.param($.let.glb1_useHaInput, undefined, 'p59');
        const p60 = $.param($.var.glb1_timeframe_$0, undefined, 'p60');
        const p61 = $.param($.let.glb1_useHaInput, undefined, 'p61');
        const p62 = $.param($.call(chartOHLC, "_fn3", p60, p61), undefined, 'p62');
        return [$.call(chartOHLC, "_fn2", p58, p59), $.get(p62, 1)];
      } else {
        const p63 = request.param($.var.glb1_ticker_$1, undefined, 'p63');
        const p64 = request.param($.var.glb1_timeframe_$0, undefined, 'p64');
        const p65 = $.param(0, undefined, 'p65');
        const p66 = $.param(1, undefined, 'p66');
        const p67 = request.param([$.call(makeOHLC, "_fn4", p65), $.call(makeOHLC, "_fn5", p66)], undefined, 'p67');
        const p68 = request.param(barmerge.lookahead_on, undefined, 'p68');
        const temp_21 = await request.security(p63, p64, p67, undefined, p68);
        return temp_21;
      }
    })(), 2));
    $.let.glb1_bar0 = $.init($.let.glb1_bar0, $.get($.let.glb1_temp_1, 0)[0]);
    $.let.glb1_bar1 = $.init($.let.glb1_bar1, $.get($.let.glb1_temp_1, 0)[1]);
  }
  const p69 = timeframe.param($.var.glb1_timeframe_$0, undefined, 'p69');
  const temp_22 = timeframe.change(p69);
  $.let.glb1_isNewPeriod = $.init($.let.glb1_isNewPeriod, temp_22);
  "__pineTypedVar:isNewPeriod=bool";
  $.let.glb1_drawCurrent = $.init($.let.glb1_drawCurrent, barstate.islast && !$.get($.let.glb1_isNewPeriod, 0));
  "__pineTypedVar:drawCurrent=bool";
  $.let.glb1_bar = $.init($.let.glb1_bar, $.get($.let.glb1_drawCurrent, 0) ? $.get($.let.glb1_bar0, 0) : $.get($.let.glb1_bar1, 0));
  "__pineUdtVar:bar=OHLC";
  const p70 = na.param($.let.glb1_bar, undefined, 'p70');
  const temp_23 = na.any(p70);
  $.set($.let.glb1_bar, temp_23 ? $.get($.const.glb1_OHLC, 0)?.new?.() : $.get($.let.glb1_bar, 0));
  $.let.glb1_diff = $.init($.let.glb1_diff, $.get($.let.glb1_bar, 0).c - $.get($.let.glb1_bar, 0).o);
  "__pineTypedVar:diff=float";
  $.let.glb1_left = $.init($.let.glb1_left, $.get($.var.glb1_prevBarIndex, 0));
  "__pineTypedVar:left=int";
  $.let.glb1_right = $.init($.let.glb1_right, $.get($.let.glb1_drawCurrent, 0) ? $.get(bar_index, 0) : $.get(bar_index, 0) - 1);
  "__pineTypedVar:right=int";
  {
    $.let.glb1_temp_2 = $.init($.let.glb1_temp_2, $.toTuple((() => {
      switch ($.get($.let.glb1_calcTypeInput, 0)) {
        case $.get($.let.glb1_CalcType, 0).oc:
          {
            return [$.get($.let.glb1_bar, 0).c, $.get($.let.glb1_bar, 0).o];
          }
        case $.get($.let.glb1_CalcType, 0).tr:
          {
            const p71 = math.param($.get($.let.glb1_bar, 0).h, undefined, 'p71');
            const p72 = math.param($.get($.let.glb1_bar, 0).prevC, undefined, 'p72');
            const temp_24 = math.max(p71, p72);
            const p73 = math.param($.get($.let.glb1_bar, 0).l, undefined, 'p73');
            const p74 = math.param($.get($.let.glb1_bar, 0).prevC, undefined, 'p74');
            const temp_25 = math.min(p73, p74);
            return [temp_24, temp_25];
          }
        default:
          {
            return [$.get($.let.glb1_bar, 0).h, $.get($.let.glb1_bar, 0).l];
          }
      }
    })(), 2));
    $.let.glb1_top = $.init($.let.glb1_top, $.get($.let.glb1_temp_2, 0)[0]);
    $.let.glb1_bottom = $.init($.let.glb1_bottom, $.get($.let.glb1_temp_2, 0)[1]);
  }
  if ($.get($.let.glb1_isNewPeriod, 0)) {
    $.set($.var.glb1_prevBarIndex, $.get(bar_index, 0));
    const p75 = box.param(na.__value, undefined, 'p75');
    const p76 = box.param(na.__value, undefined, 'p76');
    const p77 = box.param(na.__value, undefined, 'p77');
    const p78 = box.param(na.__value, undefined, 'p78');
    const temp_26 = box.new(p75, p76, p77, p78);
    $.let.if4_htBar = $.init($.let.if4_htBar, temp_26);
    "__pineTypedVar:htBar=box";
    const p79 = $.param(false, undefined, 'p79');
    const p80 = $.param($.let.glb1_left, undefined, 'p80');
    const p81 = $.param($.let.glb1_right, undefined, 'p81');
    const p82 = $.param($.let.glb1_top, undefined, 'p82');
    const p83 = $.param($.let.glb1_bottom, undefined, 'p83');
    const p84 = $.param($.let.glb1_diff, undefined, 'p84');
    const p85 = $.param($.let.glb1_upBodyColorInput, undefined, 'p85');
    const p86 = $.param($.let.glb1_dnBodyColorInput, undefined, 'p86');
    const p87 = $.param($.let.glb1_upBorderColorInput, undefined, 'p87');
    const p88 = $.param($.let.glb1_dnBorderColorInput, undefined, 'p88');
    const p89 = $.param($.get($.let.if4_htBar, 0), undefined, 'p89');
    $.call($M_setBox, "_fn6", p89, p79, p80, p81, p82, p83, p84, p85, p86, p87, p88);
    if ($.pine.math.__eq($.get($.let.glb1_calcTypeInput, 0), $.get($.let.glb1_CalcType, 0).ohlc)) {
      const p90 = box.param(na.__value, undefined, 'p90');
      const p91 = box.param(na.__value, undefined, 'p91');
      const p92 = box.param(na.__value, undefined, 'p92');
      const p93 = box.param(na.__value, undefined, 'p93');
      const temp_27 = box.new(p90, p91, p92, p93);
      $.let.if6_htBody = $.init($.let.if6_htBody, temp_27);
      "__pineTypedVar:htBody=box";
      const p94 = $.param(false, undefined, 'p94');
      const p95 = $.param($.let.glb1_left, undefined, 'p95');
      const p96 = $.param($.let.glb1_right, undefined, 'p96');
      const p97 = $.param($.get($.let.glb1_bar, 0).o, undefined, 'p97');
      const p98 = $.param($.get($.let.glb1_bar, 0).c, undefined, 'p98');
      const p99 = $.param($.let.glb1_diff, undefined, 'p99');
      const p100 = $.param($.let.glb1_upBodyColorInput, undefined, 'p100');
      const p101 = $.param($.let.glb1_dnBodyColorInput, undefined, 'p101');
      const p102 = $.param($.let.glb1_upBorderColorInput, undefined, 'p102');
      const p103 = $.param($.let.glb1_dnBorderColorInput, undefined, 'p103');
      const p104 = $.param($.get($.let.if6_htBody, 0), undefined, 'p104');
      $.call($M_setBox, "_fn7", p104, p94, p95, p96, p97, p98, p99, p100, p101, p102, p103);
    }
  }
  if (barstate.islast) {
    const p105 = box.param(na.__value, undefined, 'p105');
    const p106 = box.param(na.__value, undefined, 'p106');
    const p107 = box.param(na.__value, undefined, 'p107');
    const p108 = box.param(na.__value, undefined, 'p108');
    const temp_28 = () => box.new(p105, p106, p107, p108);
    $.var.if8_rtBox = $.initVar($.var.if8_rtBox, temp_28);
    "__pineTypedVar:rtBox=box";
    const p109 = $.param($.let.glb1_isNewPeriod, undefined, 'p109');
    const p110 = $.param($.let.glb1_left, undefined, 'p110');
    const p111 = $.param($.let.glb1_right, undefined, 'p111');
    const p112 = $.param($.let.glb1_top, undefined, 'p112');
    const p113 = $.param($.let.glb1_bottom, undefined, 'p113');
    const p114 = $.param($.let.glb1_diff, undefined, 'p114');
    const p115 = $.param($.let.glb1_upBodyColorInput, undefined, 'p115');
    const p116 = $.param($.let.glb1_dnBodyColorInput, undefined, 'p116');
    const p117 = $.param($.let.glb1_upBorderColorInput, undefined, 'p117');
    const p118 = $.param($.let.glb1_dnBorderColorInput, undefined, 'p118');
    const p119 = $.param($.get($.var.if8_rtBox, 0), undefined, 'p119');
    $.call($M_setBox, "_fn8", p119, p109, p110, p111, p112, p113, p114, p115, p116, p117, p118);
    if ($.pine.math.__eq($.get($.let.glb1_calcTypeInput, 0), $.get($.let.glb1_CalcType, 0).ohlc)) {
      const p120 = box.param(na.__value, undefined, 'p120');
      const p121 = box.param(na.__value, undefined, 'p121');
      const p122 = box.param(na.__value, undefined, 'p122');
      const p123 = box.param(na.__value, undefined, 'p123');
      const temp_29 = () => box.new(p120, p121, p122, p123);
      $.var.if10_rtBody = $.initVar($.var.if10_rtBody, temp_29);
      "__pineTypedVar:rtBody=box";
      const p124 = $.param($.let.glb1_isNewPeriod, undefined, 'p124');
      const p125 = $.param($.let.glb1_left, undefined, 'p125');
      const p126 = $.param($.let.glb1_right, undefined, 'p126');
      const p127 = $.param($.get($.let.glb1_bar, 0).o, undefined, 'p127');
      const p128 = $.param($.get($.let.glb1_bar, 0).c, undefined, 'p128');
      const p129 = $.param($.let.glb1_diff, undefined, 'p129');
      const p130 = $.param($.let.glb1_upBodyColorInput, undefined, 'p130');
      const p131 = $.param($.let.glb1_dnBodyColorInput, undefined, 'p131');
      const p132 = $.param($.let.glb1_upBorderColorInput, undefined, 'p132');
      const p133 = $.param($.let.glb1_dnBorderColorInput, undefined, 'p133');
      const p134 = $.param($.get($.var.if10_rtBody, 0), undefined, 'p134');
      $.call($M_setBox, "_fn9", p134, p124, p125, p126, p127, p128, p129, p130, p131, p132, p133);
    }
  }
});
