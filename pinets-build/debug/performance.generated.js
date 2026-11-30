(async $ => {
  const __maxLoops = $.__maxLoops || 500000;
  const {close} = $.data;
  const {math, request, array, input, color, ticker, indicator, na, nz, timestamp, str, table, chart, runtime, Type, int, timeframe, syminfo, barstate, bar_index, last_bar_time, time, dayofmonth, hour, minute, month, year, display, size, format, barmerge} = $.pine;
  const p0 = $.param('Performance', undefined, 'p0');
  indicator(p0);
  const p1 = $.param({
    times: 'array<int>',
    values: 'array<float>'
  }, undefined, 'p1');
  $.const.glb1_TradingView$ValueAtTime$2$Data = $.init($.const.glb1_TradingView$ValueAtTime$2$Data, Type(p1, "TradingView$ValueAtTime$2$Data"));
  function TradingView$ValueAtTime$2$calcLimit(timeOffset) {
    const $$ = $.peekCtx();
    const temp_3 = timeframe.in_seconds();
    const p2 = math.param($.get(timeOffset, 0) / (temp_3 * 1000), undefined, $$.id + 'p2');
    const temp_4 = math.ceil(p2);
    return $.precision(temp_4);
  }
  TradingView$ValueAtTime$2$calcLimit.__pineParamTypes__ = {
    "timeOffset": "series int"
  };
  function TradingView$ValueAtTime$2$getTFMult(period) {
    const $$ = $.peekCtx();
    const p3 = str.param(period, undefined, $$.id + 'p3');
    const p4 = str.param(0, undefined, $$.id + 'p4');
    const p5 = str.param(period, undefined, $$.id + 'p5');
    const temp_5 = str.length(p5);
    const p6 = str.param(temp_5 - 1, undefined, $$.id + 'p6');
    const temp_6 = str.substring(p3, p4, p6);
    const p7 = str.param(temp_6, undefined, $$.id + 'p7');
    const temp_7 = str.tonumber(p7);
    const p8 = $.param(temp_7, undefined, $$.id + 'p8');
    const p9 = $.param(int(p8), undefined, $$.id + 'p9');
    const p10 = $.param(1, undefined, $$.id + 'p10');
    return $.precision(nz($.get(p9, 0), $.get(p10, 0)));
  }
  TradingView$ValueAtTime$2$getTFMult.__pineParamTypes__ = {
    "period": "series string"
  };
  function TradingView$ValueAtTime$2$checkCall() {
    const $$ = $.peekCtx();
    $$.var.fn3_count = $.initVar($$.var.fn3_count, 0);
    "__pineTypedVar:count=int";
    $.set($$.var.fn3_count, $.get($$.var.fn3_count, 0) + 1);
    if ($.pine.math.__gt($.get($$.var.fn3_count, 0), $.get(bar_index, 0) + 1)) {
      const p11 = runtime.param('This function call can execute up to once per bar. It cannot execute repeatedly inside a loop.', undefined, $$.id + 'p11');
      const temp_8 = runtime.error(p11);
      return $.get(temp_8, 0);
    }
  }
  function TradingView$ValueAtTime$2$getArrayFromString(str_$1) {
    const $$ = $.peekCtx();
    const p12 = str.param(str_$1, undefined, $$.id + 'p12');
    const p13 = str.param(',', undefined, $$.id + 'p13');
    const temp_9 = str.split(p12, p13);
    $$.let.fn4_result = $.init($$.let.fn4_result, temp_9);
    "__pineTypedVar:result=array<string>";
    let __lg0 = 0;
    for (const [index, item] of $.entries($.get($$.let.fn4_result, 0))) {
      if (++__lg0 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg0)");
      const p14 = str.param(item, undefined, $$.id + 'p14');
      const temp_10 = str.trim(p14);
      $$.let.fn4_trimmedItem = $.init($$.let.fn4_trimmedItem, temp_10);
      "__pineTypedVar:trimmedItem=string";
      if ($.pine.math.__eq($.get($$.let.fn4_trimmedItem, 0), '')) {
        $.get($$.let.fn4_result, 0)?.remove?.(index);
        continue;
      }
      $.get($$.let.fn4_result, 0)?.set?.(index, $.get($$.let.fn4_trimmedItem, 0));
    }
    return $.precision($.get($$.let.fn4_result, 0));
  }
  TradingView$ValueAtTime$2$getArrayFromString.__pineParamTypes__ = {
    "str_$1": "series string"
  };
  function TradingView$ValueAtTime$2$periodToTimestamp(period, referenceTime) {
    const $$ = $.peekCtx();
    const p15 = year.param(referenceTime, undefined, $$.id + 'p15');
    const temp_11 = year.any(p15);
    $$.let.fn5_refYear = $.init($$.let.fn5_refYear, temp_11);
    "__pineTypedVar:refYear=int";
    const p16 = month.param(referenceTime, undefined, $$.id + 'p16');
    const temp_12 = month.any(p16);
    $$.let.fn5_refMonth = $.init($$.let.fn5_refMonth, temp_12);
    "__pineTypedVar:refMonth=int";
    const p17 = dayofmonth.param(referenceTime, undefined, $$.id + 'p17');
    const temp_13 = dayofmonth.any(p17);
    $$.let.fn5_refDay = $.init($$.let.fn5_refDay, temp_13);
    "__pineTypedVar:refDay=int";
    const p18 = hour.param(referenceTime, undefined, $$.id + 'p18');
    const temp_14 = hour.any(p18);
    $$.let.fn5_refHour = $.init($$.let.fn5_refHour, temp_14);
    "__pineTypedVar:refHour=int";
    const p19 = minute.param(referenceTime, undefined, $$.id + 'p19');
    const temp_15 = minute.any(p19);
    $$.let.fn5_refMin = $.init($$.let.fn5_refMin, temp_15);
    "__pineTypedVar:refMin=int";
    $$.let.fn5_result = $.init($$.let.fn5_result, (() => {
      const p25 = str.param(period, undefined, $$.id + 'p25');
      const p26 = str.param('Y', undefined, $$.id + 'p26');
      const temp_16 = str.endswith(p25, p26);
      const p33 = str.param(period, undefined, $$.id + 'p33');
      const p34 = str.param('M', undefined, $$.id + 'p34');
      const temp_17 = str.endswith(p33, p34);
      const p42 = str.param(period, undefined, $$.id + 'p42');
      const p43 = str.param('W', undefined, $$.id + 'p43');
      const temp_18 = str.endswith(p42, p43);
      if ($.pine.math.__eq($.get(period, 0), 'YTD')) {
        const p20 = $.param($$.let.fn5_refYear, undefined, $$.id + 'p20');
        const p21 = $.param(1, undefined, $$.id + 'p21');
        const p22 = $.param(1, undefined, $$.id + 'p22');
        const p23 = $.param(0, undefined, $$.id + 'p23');
        const p24 = $.param(0, undefined, $$.id + 'p24');
        return timestamp(p20, p21, p22, p23, p24);
      } else if (temp_16) {
        const p27 = $.param(period, undefined, $$.id + 'p27');
        const p28 = $.param($.get($$.let.fn5_refYear, 0) - $.call(TradingView$ValueAtTime$2$getTFMult, "_fn0", p27), undefined, $$.id + 'p28');
        const p29 = $.param($$.let.fn5_refMonth, undefined, $$.id + 'p29');
        const p30 = $.param($$.let.fn5_refDay, undefined, $$.id + 'p30');
        const p31 = $.param($$.let.fn5_refHour, undefined, $$.id + 'p31');
        const p32 = $.param($$.let.fn5_refMin, undefined, $$.id + 'p32');
        return timestamp(p28, p29, p30, p31, p32);
      } else if (temp_17) {
        const p35 = $.param(period, undefined, $$.id + 'p35');
        let totalMonths = $.get($$.let.fn5_refYear, 0) * 12 + $.get($$.let.fn5_refMonth, 0) - $.call(TradingView$ValueAtTime$2$getTFMult, "_fn1", p35);
        "__pineTypedVar:totalMonths=int";
        const p36 = $.param($.get(totalMonths, 0) / 12, undefined, $$.id + 'p36');
        let pastYear = int(p36);
        "__pineTypedVar:pastYear=int";
        let pastMonth = $.get(totalMonths, 0) % 12;
        "__pineTypedVar:pastMonth=int";
        if ($.pine.math.__eq($.get(pastMonth, 0), 0)) {
          pastYear -= 1;
          pastMonth = 12;
        }
        const p37 = $.param(pastYear, undefined, $$.id + 'p37');
        const p38 = $.param(pastMonth, undefined, $$.id + 'p38');
        const p39 = $.param($$.let.fn5_refDay, undefined, $$.id + 'p39');
        const p40 = $.param($$.let.fn5_refHour, undefined, $$.id + 'p40');
        const p41 = $.param($$.let.fn5_refMin, undefined, $$.id + 'p41');
        return timestamp(p37, p38, p39, p40, p41);
      } else if (temp_18 || str.endswith(str.param(period, undefined, $$.id + 'p44'), str.param('D', undefined, $$.id + 'p45')) && !str.contains(str.param(period, undefined, $$.id + 'p46'), str.param('YTD', undefined, $$.id + 'p47'))) {
        const p48 = timeframe.param(period, undefined, $$.id + 'p48');
        const temp_19 = timeframe.in_seconds(p48);
        return $.get(referenceTime, 0) - temp_19 * 1000;
      } else {
        const p49 = str.param('Invalid period: {1}{0}{1}.\r\n                     The period must use one of the following units: {1}Y{1}, {1}M{1}, {1}W{1}, {1}D{1}, {1}YTD{1}.\r\n                     All options except for {1}YTD{1} can include a multiplier prefix (e.g., {1}3D{1}).', undefined, $$.id + 'p49');
        const p50 = str.param(period, undefined, $$.id + 'p50');
        const p51 = str.param('\'', undefined, $$.id + 'p51');
        const temp_20 = str.format(p49, p50, p51);
        const p52 = runtime.param(temp_20, undefined, $$.id + 'p52');
        const temp_21 = runtime.error(p52);
        temp_21;
        $.get(na.__value, 0);
        return null;
      }
    })());
    "__pineTypedVar:result=int";
    return $.precision($.get($$.let.fn5_result, 0));
  }
  TradingView$ValueAtTime$2$periodToTimestamp.__pineParamTypes__ = {
    "period": "series string",
    "referenceTime": "series int"
  };
  function TradingView$ValueAtTime$2$collectData(source, timeOffsetLimit = na, timeframeLimit = "") {
    const $$ = $.peekCtx();
    $.call(TradingView$ValueAtTime$2$checkCall, "_fn2");
    const p53 = na.param(timeOffsetLimit, undefined, $$.id + 'p53');
    const temp_22 = na.any(p53);
    $$.var.fn6_sizeLimit = $.initVar($$.var.fn6_sizeLimit, temp_22 && na.any(na.param(timeframeLimit, undefined, $$.id + 'p54')) ? $.get(na.__value, 0) : math.max(math.param(nz($.param($.call(TradingView$ValueAtTime$2$calcLimit, "_fn3", $.param(timeOffsetLimit, undefined, $$.id + 'p55')), undefined, $$.id + 'p56')), undefined, $$.id + 'p57'), math.param($.call(TradingView$ValueAtTime$2$calcLimit, "_fn4", $.param(timeframe.in_seconds(timeframe.param(timeframeLimit, undefined, $$.id + 'p58')) * 1000, undefined, $$.id + 'p59')), undefined, $$.id + 'p60')));
    "__pineTypedVar:sizeLimit=int";
    const p61 = array.param($$.var.fn6_sizeLimit, undefined, $$.id + 'p61');
    const temp_23 = array.new_int(p61);
    const p62 = array.param($$.var.fn6_sizeLimit, undefined, $$.id + 'p62');
    const temp_24 = array.new_float(p62);
    $$.var.fn6_data = $.initVar($$.var.fn6_data, $.get($.const.glb1_TradingView$ValueAtTime$2$Data, 0)?.new?.(temp_23, temp_24));
    "__pineUdtVar:data=TradingView$ValueAtTime$2$Data";
    $.get($$.var.fn6_data, 0).times?.push?.($.get(time.__value, 0));
    $.get($$.var.fn6_data, 0).values?.push?.($.get(source, 0));
    let __lg1 = 0;
    while ($.get($$.var.fn6_data, 0).times?.size?.() > $.get($$.var.fn6_sizeLimit, 0)) {
      if (++__lg1 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg1)");
      $.get($$.var.fn6_data, 0).times?.shift?.();
      $.get($$.var.fn6_data, 0).values?.shift?.();
    }
    return $.precision($.get($$.var.fn6_data, 0));
  }
  TradingView$ValueAtTime$2$collectData.__pineParamTypes__ = {
    "source": "series float",
    "timeOffsetLimit": "simple int",
    "timeframeLimit": "simple string"
  };
  function $M_valueAtPeriodOffset(data, period, referenceTime = time) {
    const $$ = $.peekCtx();
    const p63 = $.param(period, undefined, $$.id + 'p63');
    const p64 = $.param(referenceTime, undefined, $$.id + 'p64');
    $$.let.fn7_targetTime = $.init($$.let.fn7_targetTime, $.call(TradingView$ValueAtTime$2$periodToTimestamp, "_fn5", p63, p64));
    "__pineTypedVar:targetTime=int";
    $$.let.fn7_index = $.init($$.let.fn7_index, $.get(data, 0).times?.binary_search_leftmost?.($.get($$.let.fn7_targetTime, 0)));
    "__pineTypedVar:index=int";
    $$.let.fn7_foundTime = $.init($$.let.fn7_foundTime, $.get(data, 0).times?.get?.($.get($$.let.fn7_index, 0)));
    "__pineTypedVar:foundTime=int";
    $$.let.fn7_foundValue = $.init($$.let.fn7_foundValue, $.get(data, 0).values?.get?.($.get($$.let.fn7_index, 0)));
    "__pineTypedVar:foundValue=float";
    return $.precision([[$.get($$.let.fn7_foundValue, 0), $.get($$.let.fn7_foundTime, 0)]]);
  }
  $M_valueAtPeriodOffset.__pineMethod__ = true;
  $M_valueAtPeriodOffset.__pineReceiverType__ = "series TradingView$ValueAtTime$2$Data";
  $M_valueAtPeriodOffset.__pineParamTypes__ = {
    "data": "series TradingView$ValueAtTime$2$Data",
    "period": "series string",
    "referenceTime": "series int"
  };
  function TradingView$ValueAtTime$2$getDataAtPeriodOffsets(periods, source, referenceTime, timeOffsetLimit = na, timeframeLimit = "") {
    const $$ = $.peekCtx();
    const p65 = $.param(source, undefined, $$.id + 'p65');
    const p66 = $.param(timeOffsetLimit, undefined, $$.id + 'p66');
    const p67 = $.param(timeframeLimit, undefined, $$.id + 'p67');
    $$.let.fn8_data = $.init($$.let.fn8_data, $.call(TradingView$ValueAtTime$2$collectData, "_fn6", p65, p66, p67));
    "__pineUdtVar:data=TradingView$ValueAtTime$2$Data";
    const temp_25 = array.new_float();
    $$.let.fn8_values = $.init($$.let.fn8_values, temp_25);
    "__pineTypedVar:values=array<float>";
    const temp_26 = array.new_int();
    $$.let.fn8_times = $.init($$.let.fn8_times, temp_26);
    "__pineTypedVar:times=array<int>";
    let __lg2 = 0;
    for (const period of $.iter($.get(periods, 0))) {
      if (++__lg2 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg2)");
      {
        const p68 = $.param($$.let.fn8_data, undefined, $$.id + 'p68');
        const p69 = $.param(period, undefined, $$.id + 'p69');
        const p70 = $.param(referenceTime, undefined, $$.id + 'p70');
        $$.let.fn8_temp_1 = $.init($$.let.fn8_temp_1, $.toTuple($.call($M_valueAtPeriodOffset, "_fn7", p68, p69, p70), 2));
        $$.let.fn8_foundValue = $.init($$.let.fn8_foundValue, $.get($$.let.fn8_temp_1, 0)[0]);
        $$.let.fn8_foundTime = $.init($$.let.fn8_foundTime, $.get($$.let.fn8_temp_1, 0)[1]);
      }
      $.get($$.let.fn8_values, 0)?.push?.($.get($$.let.fn8_foundValue, 0));
      $.get($$.let.fn8_times, 0)?.push?.($.get($$.let.fn8_foundTime, 0));
    }
    return $.precision([[$.get($$.let.fn8_values, 0), $.get($$.let.fn8_times, 0), $.get(source, 0), syminfo.description]]);
  }
  TradingView$ValueAtTime$2$getDataAtPeriodOffsets.__pineParamTypes__ = {
    "periods": "array<string>",
    "source": "series float",
    "referenceTime": "series int",
    "timeOffsetLimit": "simple int",
    "timeframeLimit": "simple string"
  };
  $.let.glb1_TT_SL = $.init($.let.glb1_TT_SL, 'A list of symbols or ticker IDs, separated by commas and optional spaces.');
  "__pineTypedVar:TT_SL=string";
  $.let.glb1_TT_LT = $.init($.let.glb1_TT_LT, 'A list of timeframe strings, separated by commas and optional spaces. A valid timeframe string contains' + ' a number followed by \'D\', \'W\', \'M\', or \'Y\'. Additionally, \'YTD\' is supported.');
  "__pineTypedVar:TT_LT=string";
  $.let.glb1_TT_PC = $.init($.let.glb1_TT_PC, 'The base color for table cells that show positive values.');
  "__pineTypedVar:TT_PC=string";
  $.let.glb1_TT_NC = $.init($.let.glb1_TT_NC, 'The base color for table cells that show negative values.');
  "__pineTypedVar:TT_NC=string";
  $.let.glb1_TT_CP = $.init($.let.glb1_TT_CP, 'The change percentage cutoff for maximum color intensity. Absolute percentages at or above this level' + ' correspond to the same color intensity.');
  "__pineTypedVar:TT_CP=string";
  $.let.glb1_TT_WT = $.init($.let.glb1_TT_WT, 'The table width, expressed as a percentage. If the value is 0, the width automatically adapts to the' + ' table\'s contents. Note that using a large list of timeframe strings can cause the table\'s width to exceed the' + ' width of the chart pane.');
  "__pineTypedVar:TT_WT=string";
  $.let.glb1_TT_HG = $.init($.let.glb1_TT_HG, 'The table height, expressed as a percentage. If the value is 0, the height automatically adapts to the' + ' table\'s contents. Note that using a large list of symbols or ticker IDs can cause the table\'s height to exceed the' + ' height of the chart pane.');
  "__pineTypedVar:TT_HG=string";
  const p71 = input.param(true, undefined, 'p71');
  const p72 = input.param('Include chart symbol', undefined, 'p72');
  const p73 = input.param({
    __inputId: 'in_0',
    __varId: 'includeCurrentSymbolInput'
  }, undefined, 'p73');
  const temp_27 = input.bool(p71, p72, p73, {
    __varId: "includeCurrentSymbolInput"
  });
  $.let.glb1_includeCurrentSymbolInput = $.init($.let.glb1_includeCurrentSymbolInput, temp_27);
  "__pineTypedVar:includeCurrentSymbolInput=bool";
  const p74 = input.param('AAPL, NASDAQ:AMZN, EURUSD, ES1!, BTCUSD', undefined, 'p74');
  const p75 = input.param('Symbol list', undefined, 'p75');
  const p76 = input.param($.let.glb1_TT_SL, undefined, 'p76');
  const p77 = input.param({
    __inputId: 'in_1',
    __varId: 'symbolListInput'
  }, undefined, 'p77');
  const temp_28 = input.text_area(p74, p75, p76, p77, {
    __varId: "symbolListInput"
  });
  $.let.glb1_symbolListInput = $.init($.let.glb1_symbolListInput, temp_28);
  "__pineTypedVar:symbolListInput=string";
  const p78 = input.param('1W, 1M, 3M, 6M, 12M, YTD, 5Y', undefined, 'p78');
  const p79 = input.param('Timeframe list', undefined, 'p79');
  const p80 = input.param($.let.glb1_TT_LT, undefined, 'p80');
  const p81 = input.param({
    __inputId: 'in_2',
    __varId: 'tfListInput'
  }, undefined, 'p81');
  const temp_29 = input.text_area(p78, p79, p80, p81, {
    __varId: "tfListInput"
  });
  $.let.glb1_tfListInput = $.init($.let.glb1_tfListInput, temp_29);
  "__pineTypedVar:tfListInput=string";
  $.let.glb1_COLOR_GRP = $.init($.let.glb1_COLOR_GRP, 'Color settings');
  "__pineTypedVar:COLOR_GRP=string";
  $.let.glb1_HEAVY_TRANSP = $.init($.let.glb1_HEAVY_TRANSP, 70);
  "__pineTypedVar:HEAVY_TRANSP=int";
  $.let.glb1_LOW_TRANSP = $.init($.let.glb1_LOW_TRANSP, 90);
  "__pineTypedVar:LOW_TRANSP=int";
  const temp_30 = color.gray();
  const p82 = color.param(80, undefined, 'p82');
  const temp_31 = color.new(temp_30, p82);
  $.let.glb1_neutralColor = $.init($.let.glb1_neutralColor, temp_31);
  "__pineTypedVar:neutralColor=color";
  const p83 = input.param('#089981', undefined, 'p83');
  const p84 = input.param('Positive Color', undefined, 'p84');
  const p85 = input.param($.let.glb1_TT_PC, undefined, 'p85');
  const p86 = input.param({
    group: $.let.glb1_COLOR_GRP
  }, undefined, 'p86');
  const p87 = input.param({
    __inputId: 'in_3',
    __varId: 'posColorInput'
  }, undefined, 'p87');
  const temp_32 = input.color(p83, p84, p85, p86, p87);
  const p88 = color.param(temp_32, undefined, 'p88');
  const p89 = color.param(0, undefined, 'p89');
  const temp_33 = color.new(p88, p89);
  $.let.glb1_posColorInput = $.init($.let.glb1_posColorInput, temp_33);
  "__pineTypedVar:posColorInput=color";
  const p90 = input.param('#F23745', undefined, 'p90');
  const p91 = input.param('Negative Color', undefined, 'p91');
  const p92 = input.param($.let.glb1_TT_NC, undefined, 'p92');
  const p93 = input.param({
    group: $.let.glb1_COLOR_GRP
  }, undefined, 'p93');
  const p94 = input.param({
    __inputId: 'in_4',
    __varId: 'negColorInput'
  }, undefined, 'p94');
  const temp_34 = input.color(p90, p91, p92, p93, p94);
  const p95 = color.param(temp_34, undefined, 'p95');
  const p96 = color.param(0, undefined, 'p96');
  const temp_35 = color.new(p95, p96);
  $.let.glb1_negColorInput = $.init($.let.glb1_negColorInput, temp_35);
  "__pineTypedVar:negColorInput=color";
  const p97 = input.param(10, undefined, 'p97');
  const p98 = input.param('Color intensity cutoff (%)', undefined, 'p98');
  const p99 = input.param(display.none, undefined, 'p99');
  const p100 = input.param({
    tooltip: $.let.glb1_TT_CP,
    group: $.let.glb1_COLOR_GRP,
    display: p99
  }, undefined, 'p100');
  const p101 = input.param({
    __inputId: 'in_5',
    __varId: 'cutoffPercentInput'
  }, undefined, 'p101');
  const temp_36 = input.int(p97, p98, p100, p101, {
    __varId: "cutoffPercentInput"
  });
  $.let.glb1_cutoffPercentInput = $.init($.let.glb1_cutoffPercentInput, temp_36);
  "__pineTypedVar:cutoffPercentInput=int";
  $.let.glb1_TABLE_GRP = $.init($.let.glb1_TABLE_GRP, 'Table settings');
  "__pineTypedVar:TABLE_GRP=string";
  const p102 = input.param('center', undefined, 'p102');
  const p103 = input.param('Table position', undefined, 'p103');
  const p104 = input.param(['left', 'center', 'right'], undefined, 'p104');
  const p105 = input.param(display.none, undefined, 'p105');
  const p106 = input.param({
    inline: '31',
    group: $.let.glb1_TABLE_GRP,
    display: p105
  }, undefined, 'p106');
  const p107 = input.param({
    __inputId: 'in_6',
    __varId: 'tableXPositionInput'
  }, undefined, 'p107');
  const temp_37 = input.string(p102, p103, p104, p106, p107, {
    __varId: "tableXPositionInput"
  });
  $.let.glb1_tableXPositionInput = $.init($.let.glb1_tableXPositionInput, temp_37);
  "__pineTypedVar:tableXPositionInput=string";
  const p108 = input.param('middle', undefined, 'p108');
  const p109 = input.param('', undefined, 'p109');
  const p110 = input.param(['top', 'middle', 'bottom'], undefined, 'p110');
  const p111 = input.param(display.none, undefined, 'p111');
  const p112 = input.param({
    inline: '31',
    group: $.let.glb1_TABLE_GRP,
    display: p111
  }, undefined, 'p112');
  const p113 = input.param({
    __inputId: 'in_7',
    __varId: 'tableYPositionInput'
  }, undefined, 'p113');
  const temp_38 = input.string(p108, p109, p110, p112, p113, {
    __varId: "tableYPositionInput"
  });
  $.let.glb1_tableYPositionInput = $.init($.let.glb1_tableYPositionInput, temp_38);
  "__pineTypedVar:tableYPositionInput=string";
  const p114 = input.param(100, undefined, 'p114');
  const p115 = input.param('Table width (%)', undefined, 'p115');
  const p116 = input.param(0, undefined, 'p116');
  const p117 = input.param(100, undefined, 'p117');
  const p118 = input.param(1, undefined, 'p118');
  const p119 = input.param($.let.glb1_TT_WT, undefined, 'p119');
  const p120 = input.param(display.none, undefined, 'p120');
  const p121 = input.param({
    group: $.let.glb1_TABLE_GRP,
    display: p120
  }, undefined, 'p121');
  const p122 = input.param({
    __inputId: 'in_8',
    __varId: 'tableWidthInput'
  }, undefined, 'p122');
  const temp_39 = input.float(p114, p115, p116, p117, p118, p119, p121, p122, {
    __varId: "tableWidthInput"
  });
  $.let.glb1_tableWidthInput = $.init($.let.glb1_tableWidthInput, temp_39);
  "__pineTypedVar:tableWidthInput=float";
  const p123 = input.param(95, undefined, 'p123');
  const p124 = input.param('Table height (%)', undefined, 'p124');
  const p125 = input.param(0, undefined, 'p125');
  const p126 = input.param(100, undefined, 'p126');
  const p127 = input.param(1, undefined, 'p127');
  const p128 = input.param($.let.glb1_TT_HG, undefined, 'p128');
  const p129 = input.param(display.none, undefined, 'p129');
  const p130 = input.param({
    group: $.let.glb1_TABLE_GRP,
    display: p129
  }, undefined, 'p130');
  const p131 = input.param({
    __inputId: 'in_9',
    __varId: 'tableHeightInput'
  }, undefined, 'p131');
  const temp_40 = input.float(p123, p124, p125, p126, p127, p128, p130, p131, {
    __varId: "tableHeightInput"
  });
  $.let.glb1_tableHeightInput = $.init($.let.glb1_tableHeightInput, temp_40);
  "__pineTypedVar:tableHeightInput=float";
  function getTickers() {
    const $$ = $.peekCtx();
    const p132 = str.param($.let.glb1_symbolListInput, undefined, $$.id + 'p132');
    const temp_41 = str.upper(p132);
    const p133 = $.param(temp_41, undefined, $$.id + 'p133');
    $$.let.fn9_symbols = $.init($$.let.fn9_symbols, $.call(TradingView$ValueAtTime$2$getArrayFromString, "_fn8", p133));
    let __lg3 = 0;
    for (const [i, sym] of $.entries($.get($$.let.fn9_symbols, 0))) {
      if (++__lg3 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg3)");
      const p134 = ticker.param(syminfo.tickerid, undefined, $$.id + 'p134');
      const p135 = ticker.param(sym, undefined, $$.id + 'p135');
      const temp_42 = ticker.inherit(p134, p135);
      $.get($$.let.fn9_symbols, 0)?.set?.(i, temp_42);
    }
    if ($.get($.let.glb1_includeCurrentSymbolInput, 0) && !$.get($$.let.fn9_symbols, 0)?.includes?.(syminfo.ticker)) {
      $.get($$.let.fn9_symbols, 0)?.insert?.(0, syminfo.tickerid);
    }
    return $.precision($.get($$.let.fn9_symbols, 0));
  }
  const p136 = str.param($.let.glb1_tfListInput, undefined, 'p136');
  const temp_43 = str.upper(p136);
  const p137 = $.param(temp_43, undefined, 'p137');
  $.var.glb1_timeframesArray = $.initVar($.var.glb1_timeframesArray, $.call(TradingView$ValueAtTime$2$getArrayFromString, "_fn9", p137));
  "__pineTypedVar:timeframesArray=array<string>";
  $.var.glb1_symbolsArray = $.initVar($.var.glb1_symbolsArray, $.call(getTickers, "_fn10"));
  "__pineTypedVar:symbolsArray=array<string>";
  const p138 = str.param('{0}_{1}', undefined, 'p138');
  const p139 = str.param($.let.glb1_tableYPositionInput, undefined, 'p139');
  const p140 = str.param($.let.glb1_tableXPositionInput, undefined, 'p140');
  const temp_44 = str.format(p138, p139, p140);
  const p141 = table.param(temp_44, undefined, 'p141');
  const p142 = table.param($.get($.var.glb1_timeframesArray, 0)?.size?.() + 1, undefined, 'p142');
  const p143 = table.param($.get($.var.glb1_symbolsArray, 0)?.size?.() + 1, undefined, 'p143');
  const p144 = table.param({
    border_width: 3
  }, undefined, 'p144');
  const temp_45 = () => table.new(p141, p142, p143, p144);
  $.var.glb1_changesTable = $.initVar($.var.glb1_changesTable, temp_45);
  "__pineTypedVar:changesTable=table";
  if (barstate.islast) {
    $.let.if8_cellWidth = $.init($.let.if8_cellWidth, $.get($.let.glb1_tableWidthInput, 0) / ($.get($.var.glb1_timeframesArray, 0)?.size?.() + 1));
    "__pineTypedVar:cellWidth=float";
    $.let.if8_cellHeight = $.init($.let.if8_cellHeight, $.get($.let.glb1_tableHeightInput, 0) / ($.get($.var.glb1_symbolsArray, 0)?.size?.() + 1));
    "__pineTypedVar:cellHeight=float";
    let __lg4 = 0;
    for (const [i, timeframe_$0] of $.entries($.get($.var.glb1_timeframesArray, 0))) {
      if (++__lg4 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg4)");
      $.get($.var.glb1_changesTable, 0)?.cell?.($.get(i, 0) + 1, 0, timeframe_$0, {
        bgcolor: $.get($.let.glb1_neutralColor, 0),
        text_color: chart.fg_color,
        width: $.get($.let.if8_cellWidth, 0),
        height: $.get($.let.if8_cellHeight, 0),
        text_size: size.auto
      });
    }
    let __lg5 = 0;
    for (const [i, symbol] of $.entries($.get($.var.glb1_symbolsArray, 0))) {
      if (++__lg5 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg5)");
      {
        const p145 = request.param(symbol, undefined, 'p145');
        const p146 = request.param('1D', undefined, 'p146');
        const p147 = $.param($.var.glb1_timeframesArray, undefined, 'p147');
        const p148 = $.param(close, undefined, 'p148');
        const p149 = $.param(last_bar_time, undefined, 'p149');
        const p150 = request.param($.call(TradingView$ValueAtTime$2$getDataAtPeriodOffsets, "_fn11", p147, p148, p149), undefined, 'p150');
        const p151 = request.param(barmerge.lookahead_on, undefined, 'p151');
        const temp_46 = await request.security(p145, p146, p150, undefined, p151);
        $.let.if8_temp_2 = $.init($.let.if8_temp_2, $.toTuple(temp_46, 4));
        $.let.if8_historicalClosesArray = $.init($.let.if8_historicalClosesArray, $.get($.let.if8_temp_2, 0)[0]);
        $.let.if8_timestampsArray = $.init($.let.if8_timestampsArray, $.get($.let.if8_temp_2, 0)[1]);
        $.let.if8_currClose = $.init($.let.if8_currClose, $.get($.let.if8_temp_2, 0)[2]);
        $.let.if8_description = $.init($.let.if8_description, $.get($.let.if8_temp_2, 0)[3]);
      }
      $.get($.var.glb1_changesTable, 0)?.cell?.(0, $.get(i, 0) + 1, $.get($.let.if8_description, 0), {
        tooltip: $.get($.let.if8_description, 0),
        bgcolor: $.get($.let.glb1_neutralColor, 0),
        text_color: chart.fg_color,
        width: $.get($.let.if8_cellWidth, 0),
        height: $.get($.let.if8_cellHeight, 0),
        text_size: size.auto
      });
      let __lg6 = 0;
      for (const [j, value] of $.entries($.get($.let.if8_historicalClosesArray, 0))) {
        if (++__lg6 > __maxLoops) $.loopError("Loop exceeded maximum iterations (__lg6)");
        $.let.if8_changePercent = $.init($.let.if8_changePercent, ($.get($.let.if8_currClose, 0) - $.get(value, 0)) / $.get(value, 0) * 100);
        "__pineTypedVar:changePercent=float";
        $.let.if8_cellColorBase = $.init($.let.if8_cellColorBase, $.pine.math.__ge($.get($.let.if8_changePercent, 0), 0) ? $.get($.let.glb1_posColorInput, 0) : $.get($.let.glb1_negColorInput, 0));
        "__pineTypedVar:cellColorBase=color";
        const p152 = math.param($.let.if8_changePercent, undefined, 'p152');
        const temp_47 = math.abs(p152);
        const p153 = color.param(temp_47, undefined, 'p153');
        const p154 = color.param(0, undefined, 'p154');
        const p155 = color.param($.let.glb1_cutoffPercentInput, undefined, 'p155');
        const p156 = color.param($.let.if8_cellColorBase, undefined, 'p156');
        const p157 = color.param($.let.glb1_LOW_TRANSP, undefined, 'p157');
        const temp_48 = color.new(p156, p157);
        const p158 = color.param(temp_48, undefined, 'p158');
        const p159 = color.param($.let.if8_cellColorBase, undefined, 'p159');
        const p160 = color.param($.let.glb1_HEAVY_TRANSP, undefined, 'p160');
        const temp_49 = color.new(p159, p160);
        const p161 = color.param(temp_49, undefined, 'p161');
        const temp_50 = color.from_gradient(p153, p154, p155, p158, p161);
        $.let.if8_cellColor = $.init($.let.if8_cellColor, temp_50);
        "__pineTypedVar:cellColor=color";
        const p162 = str.param($.let.if8_changePercent, undefined, 'p162');
        const p163 = str.param(format.percent, undefined, 'p163');
        const temp_51 = str.tostring(p162, p163);
        $.let.if8_cellText = $.init($.let.if8_cellText, temp_51);
        "__pineTypedVar:cellText=string";
        const p164 = str.param($.get($.let.if8_timestampsArray, 0)?.get?.(j), undefined, 'p164');
        const p165 = str.param('dd MMM yyyy', undefined, 'p165');
        const temp_52 = str.format_time(p164, p165);
        $.let.if8_cellTooltip = $.init($.let.if8_cellTooltip, temp_52);
        "__pineTypedVar:cellTooltip=string";
        const p166 = na.param($.let.if8_changePercent, undefined, 'p166');
        const temp_53 = na.any(p166);
        if (temp_53) {
          $.set($.let.if8_cellColorBase, chart.fg_color);
          const p167 = color.param($.let.glb1_neutralColor, undefined, 'p167');
          const p168 = color.param($.let.glb1_LOW_TRANSP, undefined, 'p168');
          const temp_54 = color.new(p167, p168);
          $.set($.let.if8_cellColor, temp_54);
          $.set($.let.if8_cellText, 'No data');
          $.set($.let.if8_cellTooltip, "");
        }
        $.get($.var.glb1_changesTable, 0)?.cell?.($.get(j, 0) + 1, $.get(i, 0) + 1, $.get($.let.if8_cellText, 0), {
          tooltip: $.get($.let.if8_cellTooltip, 0),
          bgcolor: $.get($.let.if8_cellColor, 0),
          text_color: $.get($.let.if8_cellColorBase, 0),
          width: $.get($.let.if8_cellWidth, 0),
          height: $.get($.let.if8_cellHeight, 0),
          text_size: size.auto
        });
      }
    }
  }
});
