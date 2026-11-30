async (context) => {
const __ValueAtTime_Data = Type({ times: 'array<int>', values: 'array<float>' });

function calcLimit(timeOffset) {
  return math.ceil(timeOffset / (timeframe.in_seconds() * 1000));
}

function getTFMult(period) {
  return nz(int(str.tonumber(str.substring(period, 0, str.length(period) - 1))), 1);
}

function checkCall() {
  var count = 0;
  "__pineTypedVar:count=int";
  count += 1;
  if (count > bar_index + 1) {
    return runtime.error('This function call can execute up to once per bar. It cannot execute repeatedly inside a loop.');
  }
}

function __ValueAtTime_getArrayFromString(str_$1) {
  let result = str.split(str_$1, ',');
  "__pineTypedVar:result=array<string>";
  for (const [index, item] of result) {
    let trimmedItem = str.trim(item);
    "__pineTypedVar:trimmedItem=string";
    if (trimmedItem == '') {
      result.remove(index);
      continue;
    }
    result.set(index, trimmedItem);
  }  return result;
}

function __ValueAtTime_periodToTimestamp(period, referenceTime) {
  let refYear = year(referenceTime);
  "__pineTypedVar:refYear=int";
  let refMonth = month(referenceTime);
  "__pineTypedVar:refMonth=int";
  let refDay = dayofmonth(referenceTime);
  "__pineTypedVar:refDay=int";
  let refHour = hour(referenceTime);
  "__pineTypedVar:refHour=int";
  let refMin = minute(referenceTime);
  "__pineTypedVar:refMin=int";
  let result = (() => {
    if (period == 'YTD') {
      return timestamp(refYear, 1, 1, 0, 0);
    } else if (str.endswith(period, 'Y')) {
      return timestamp(refYear - getTFMult(period), refMonth, refDay, refHour, refMin);
    } else if (str.endswith(period, 'M')) {
            let totalMonths = refYear * 12 + refMonth - getTFMult(period);
      "__pineTypedVar:totalMonths=int";
            let pastYear = int(totalMonths / 12);
      "__pineTypedVar:pastYear=int";
            let pastMonth = totalMonths % 12;
      "__pineTypedVar:pastMonth=int";
            if (pastMonth == 0) {
        pastYear -= 1;
        pastMonth = 12;
      }
      return timestamp(pastYear, pastMonth, refDay, refHour, refMin);
    } else if (str.endswith(period, 'W') || str.endswith(period, 'D') && !str.contains(period, 'YTD')) {
      return referenceTime - timeframe.in_seconds(period) * 1000;
    } else {
            runtime.error(str.format('Invalid period: {1}{0}{1}.\nThe period must use one of the following units: {1}Y{1}, {1}M{1}, {1}W{1}, {1}D{1}, {1}YTD{1}.\nAll options except for {1}YTD{1} can include a multiplier prefix (e.g., {1}3D{1}).', period, '\''));
      na;
      return null;
    }
  })();
  "__pineTypedVar:result=int";
  return result;
}

function __ValueAtTime_collectData(source, timeOffsetLimit = na, timeframeLimit = na) {
  checkCall();
  var sizeLimit = (na(timeOffsetLimit) && na(timeframeLimit) ? na : math.max(nz(calcLimit(timeOffsetLimit)), calcLimit(timeframe.in_seconds(timeframeLimit) * 1000)));
  "__pineTypedVar:sizeLimit=int";
  var data = __ValueAtTime_Data.new(array.new_int(sizeLimit), array.new_float(sizeLimit));
  "__pineUdtVar:data=__ValueAtTime_Data";
  data.times.push(time);
  data.values.push(source);
  while (data.times.size() > sizeLimit) {
    data.times.shift();
    data.values.shift();
  }  return data;
}

function $M_valueAtTimeOffset(data, timeOffset, referenceTime = time) {
  let index = data.times.binary_search_leftmost(referenceTime - timeOffset);
  "__pineTypedVar:index=int";
  return [data.values.get(index), data.times.get(index)];
}
$M_valueAtTimeOffset.__pineMethod__ = true;
$M_valueAtTimeOffset.__pineReceiverType__ = "__ValueAtTime_Data";
$M_valueAtTimeOffset.__pineParamTypes__ = {"data": "__ValueAtTime_Data"};

function __ValueAtTime_valueAtTimeOffset(source, timeOffset, referenceTime = time, timeOffsetLimit = na, timeframeLimit = na) {
  let data = __ValueAtTime_collectData(source, timeOffsetLimit, timeframeLimit);
  "__pineUdtVar:data=__ValueAtTime_Data";
  let [value, timestamp] = data.valueAtTimeOffset(timeOffset, referenceTime);
  return [value, timestamp, source];
}

function $M_valueAtPeriodOffset(data, period, referenceTime = time) {
  let targetTime = __ValueAtTime_periodToTimestamp(period, referenceTime);
  "__pineTypedVar:targetTime=int";
  let index = data.times.binary_search_leftmost(targetTime);
  "__pineTypedVar:index=int";
  let foundTime = data.times.get(index);
  "__pineTypedVar:foundTime=int";
  let foundValue = data.values.get(index);
  "__pineTypedVar:foundValue=float";
  return [foundValue, foundTime];
}
$M_valueAtPeriodOffset.__pineMethod__ = true;
$M_valueAtPeriodOffset.__pineReceiverType__ = "__ValueAtTime_Data";
$M_valueAtPeriodOffset.__pineParamTypes__ = {"data": "__ValueAtTime_Data"};

function __ValueAtTime_valueAtPeriodOffset(source, period, referenceTime = time, timeOffsetLimit = na, timeframeLimit = na) {
  let data = __ValueAtTime_collectData(source, timeOffsetLimit, timeframeLimit);
  "__pineUdtVar:data=__ValueAtTime_Data";
  let [foundValue, foundTime] = data.valueAtPeriodOffset(period, referenceTime);
  return [foundValue, foundTime, source];
}

function __ValueAtTime_getDataAtPeriodOffsets(periods, source, referenceTime, timeOffsetLimit = na, timeframeLimit = na) {
  let data = __ValueAtTime_collectData(source, timeOffsetLimit, timeframeLimit);
  "__pineUdtVar:data=__ValueAtTime_Data";
  let values = array.new_float();
  "__pineTypedVar:values=array<float>";
  let times = array.new_int();
  "__pineTypedVar:times=array<int>";
  for (const period of periods) {
    let [foundValue, foundTime] = __ValueAtTime_valueAtPeriodOffset(data, period, referenceTime);
    values.push(foundValue);
    times.push(foundTime);
  }  return [values, times, source, syminfo.description];
}
let symbolInput = input.symbol('', 'Symbol', {__inputId: 'in_0', __varId: 'symbolInput'});
"__pineTypedVar:symbolInput=string";
let tfListInput = input.text_area('1W, 1M, 3M, 6M, 12M, YTD, 5Y', 'Period list', {__inputId: 'in_1', __varId: 'tfListInput'});
"__pineTypedVar:tfListInput=string";
var periods = __ValueAtTime_getArrayFromString(tfListInput);
"__pineTypedVar:periods=array<string>";
var numPeriods = periods.size();
"__pineTypedVar:numPeriods=int";
let [values, anchors, currClose, description] = request.security((symbolInput == '' ? syminfo.tickerid : ticker.inherit(syminfo.tickerid, symbolInput)), '1D', __ValueAtTime_getDataAtPeriodOffsets(periods, close, last_bar_time), undefined, barmerge.lookahead_on);
if (barstate.islast) {
  var changesTable = table.new(position.middle_center, numPeriods + 1, 2, {border_width: 3});
  "__pineTypedVar:changesTable=table";
  let cellWidth = 100 / (numPeriods + 1);
  "__pineTypedVar:cellWidth=float";
  let cellHeight = 25.0;
  "__pineTypedVar:cellHeight=float";
  changesTable.cell(0, 1, description, {bgcolor: color.new(color.gray, 80), text_color: chart.fg_color, width: cellWidth, height: cellHeight});
  for (const [index, period] of periods) {
    changesTable.cell(index + 1, 0, period, {bgcolor: color.new(color.gray, 80), text_color: chart.fg_color, width: cellWidth, height: cellHeight});
  }  for (const [index, value] of values) {
    let changePercent = (currClose - value) / value * 100;
    "__pineTypedVar:changePercent=float";
    let cellColorBase = (changePercent >= 0 ? '#089981' : '#F23745');
    "__pineTypedVar:cellColorBase=color";
    let cellColor = color.from_gradient(changePercent, 0, 10, color.new(cellColorBase, 90), color.new(cellColorBase, 70));
    "__pineTypedVar:cellColor=color";
    let cellText = str.tostring(changePercent, format.percent);
    "__pineTypedVar:cellText=string";
    let cellTooltip = str.format_time(anchors.get(index), '\'Since\' dd MMM yyyy');
    "__pineTypedVar:cellTooltip=string";
    if (na(changePercent)) {
      cellColorBase = chart.fg_color;
      cellColor = color.new(color.gray, 90);
      cellText = 'No data';
      cellTooltip = "";
    }
    changesTable.cell(index + 1, 1, cellText, {tooltip: cellTooltip, bgcolor: cellColor, text_color: cellColorBase, width: cellWidth, height: cellHeight});
  }}
indicator('Performance');
let TT_SL = 'A list of symbols or ticker IDs, separated by commas and optional spaces.';
"__pineTypedVar:TT_SL=string";
let TT_LT = 'A list of timeframe strings, separated by commas and optional spaces. A valid timeframe string contains' + ' a number followed by \'D\', \'W\', \'M\', or \'Y\'. Additionally, \'YTD\' is supported.';
"__pineTypedVar:TT_LT=string";
let TT_PC = 'The base color for table cells that show positive values.';
"__pineTypedVar:TT_PC=string";
let TT_NC = 'The base color for table cells that show negative values.';
"__pineTypedVar:TT_NC=string";
let TT_CP = 'The change percentage cutoff for maximum color intensity. Absolute percentages at or above this level' + ' correspond to the same color intensity.';
"__pineTypedVar:TT_CP=string";
let TT_WT = 'The table width, expressed as a percentage. If the value is 0, the width automatically adapts to the' + ' table\'s contents. Note that using a large list of timeframe strings can cause the table\'s width to exceed the' + ' width of the chart pane.';
"__pineTypedVar:TT_WT=string";
let TT_HG = 'The table height, expressed as a percentage. If the value is 0, the height automatically adapts to the' + ' table\'s contents. Note that using a large list of symbols or ticker IDs can cause the table\'s height to exceed the' + ' height of the chart pane.';
"__pineTypedVar:TT_HG=string";
let includeCurrentSymbolInput = input.bool(true, 'Include chart symbol', {__inputId: 'in_2', __varId: 'includeCurrentSymbolInput'});
"__pineTypedVar:includeCurrentSymbolInput=bool";
let symbolListInput = input.text_area('AAPL, NASDAQ:AMZN, EURUSD, ES1!, BTCUSD', 'Symbol list', TT_SL, {__inputId: 'in_3', __varId: 'symbolListInput'});
"__pineTypedVar:symbolListInput=string";
let tfListInput = input.text_area('1W, 1M, 3M, 6M, 12M, YTD, 5Y', 'Timeframe list', TT_LT, {__inputId: 'in_4', __varId: 'tfListInput'});
"__pineTypedVar:tfListInput=string";
let COLOR_GRP = 'Color settings';
"__pineTypedVar:COLOR_GRP=string";
let HEAVY_TRANSP = 70;
"__pineTypedVar:HEAVY_TRANSP=int";
let LOW_TRANSP = 90;
"__pineTypedVar:LOW_TRANSP=int";
let neutralColor = color.new(color.gray, 80);
"__pineTypedVar:neutralColor=color";
let posColorInput = color.new(input.color('#089981', 'Positive Color', TT_PC, {group: COLOR_GRP}, {__inputId: 'in_5', __varId: 'posColorInput'}), 0);
"__pineTypedVar:posColorInput=color";
let negColorInput = color.new(input.color('#F23745', 'Negative Color', TT_NC, {group: COLOR_GRP}, {__inputId: 'in_6', __varId: 'negColorInput'}), 0);
"__pineTypedVar:negColorInput=color";
let cutoffPercentInput = input.int(10, 'Color intensity cutoff (%)', {tooltip: TT_CP, group: COLOR_GRP, display: display.none}, {__inputId: 'in_7', __varId: 'cutoffPercentInput'});
"__pineTypedVar:cutoffPercentInput=int";
let TABLE_GRP = 'Table settings';
"__pineTypedVar:TABLE_GRP=string";
let tableXPositionInput = input.string('center', 'Table position', ['left', 'center', 'right'], {inline: '31', group: TABLE_GRP, display: display.none}, {__inputId: 'in_8', __varId: 'tableXPositionInput'});
"__pineTypedVar:tableXPositionInput=string";
let tableYPositionInput = input.string('middle', '', ['top', 'middle', 'bottom'], {inline: '31', group: TABLE_GRP, display: display.none}, {__inputId: 'in_9', __varId: 'tableYPositionInput'});
"__pineTypedVar:tableYPositionInput=string";
let tableWidthInput = input.float(100, 'Table width (%)', 0, 100, 1, TT_WT, {group: TABLE_GRP, display: display.none}, {__inputId: 'in_10', __varId: 'tableWidthInput'});
"__pineTypedVar:tableWidthInput=float";
let tableHeightInput = input.float(95, 'Table height (%)', 0, 100, 1, TT_HG, {group: TABLE_GRP, display: display.none}, {__inputId: 'in_11', __varId: 'tableHeightInput'});
"__pineTypedVar:tableHeightInput=float";
function getTickers() {
  let symbols = __ValueAtTime_getArrayFromString(str.upper(symbolListInput));
  for (const [i, sym] of symbols) {
    symbols.set(i, ticker.inherit(syminfo.tickerid, sym));
  }  if (includeCurrentSymbolInput && !symbols.includes(syminfo.ticker)) {
    symbols.insert(0, syminfo.tickerid);
  }
  return symbols;
}
var timeframesArray = __ValueAtTime_getArrayFromString(str.upper(tfListInput));
"__pineTypedVar:timeframesArray=array<string>";
var symbolsArray = getTickers();
"__pineTypedVar:symbolsArray=array<string>";
var changesTable = table.new(str.format('{0}_{1}', tableYPositionInput, tableXPositionInput), timeframesArray.size() + 1, symbolsArray.size() + 1, {border_width: 3});
"__pineTypedVar:changesTable=table";
if (barstate.islast) {
  let cellWidth = tableWidthInput / (timeframesArray.size() + 1);
  "__pineTypedVar:cellWidth=float";
  let cellHeight = tableHeightInput / (symbolsArray.size() + 1);
  "__pineTypedVar:cellHeight=float";
  for (const [i, timeframe_$0] of timeframesArray) {
    changesTable.cell(i + 1, 0, timeframe_$0, {bgcolor: neutralColor, text_color: chart.fg_color, width: cellWidth, height: cellHeight, text_size: size.auto});
  }  for (const [i, symbol] of symbolsArray) {
    let [historicalClosesArray, timestampsArray, currClose, description] = request.security(symbol, '1D', __ValueAtTime_getDataAtPeriodOffsets(timeframesArray, close, last_bar_time), undefined, barmerge.lookahead_on);
    changesTable.cell(0, i + 1, description, {tooltip: description, bgcolor: neutralColor, text_color: chart.fg_color, width: cellWidth, height: cellHeight, text_size: size.auto});
    for (const [j, value] of historicalClosesArray) {
      let changePercent = (currClose - value) / value * 100;
      "__pineTypedVar:changePercent=float";
      let cellColorBase = (changePercent >= 0 ? posColorInput : negColorInput);
      "__pineTypedVar:cellColorBase=color";
      let cellColor = color.from_gradient(math.abs(changePercent), 0, cutoffPercentInput, color.new(cellColorBase, LOW_TRANSP), color.new(cellColorBase, HEAVY_TRANSP));
      "__pineTypedVar:cellColor=color";
      let cellText = str.tostring(changePercent, format.percent);
      "__pineTypedVar:cellText=string";
      let cellTooltip = str.format_time(timestampsArray.get(j), 'dd MMM yyyy');
      "__pineTypedVar:cellTooltip=string";
      if (na(changePercent)) {
        cellColorBase = chart.fg_color;
        cellColor = color.new(neutralColor, LOW_TRANSP);
        cellText = 'No data';
        cellTooltip = "";
      }
      changesTable.cell(j + 1, i + 1, cellText, {tooltip: cellTooltip, bgcolor: cellColor, text_color: cellColorBase, width: cellWidth, height: cellHeight, text_size: size.auto});
    }  }}
}