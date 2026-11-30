// Library registry (D3.3, round 4): Pine sources for the libraries the
// corpus scripts import.
//
// These are INDEPENDENT clean-room implementations written for this engine
// (standard, textbook formulas), not copies of TradingView's library code —
// that code is TradingView's IP and is not vendored here. A host can overlay
// or extend the registry with compile(source, { libraries: { path: src } });
// unknown paths fail compilation with a message naming the path.
//
// A library is compiled as a module namespace: "export" functions become the
// namespace members, "type" blocks become exported types, and module-level
// code runs on the importing script's timeline (same globals machinery, same
// rollback discipline). Methods declared in a library dispatch by qualified
// type name (zigzag.Pivot, ...) so two libraries can each have a Settings.

export const LIBS = Object.assign(Object.create(null), {

  // ------------------------------------------------------------------
  // TradingView/ta/* — the technical-analysis helper library.
  // ------------------------------------------------------------------
  'TradingView/ta/7': `//@version=5
library("ta")

// Relative volume of the current bar against the average volume of the
// last "length" bars. Returns [current, average, length]; the anchor
// timeframe and realtime adjustment arguments are accepted and the
// calculation runs on the chart timeframe.
export relativeVolume(int length, string anchorTimeframe, bool cumulative, bool adjustRealtime) =>
    float currentVolume = volume
    float pastVolume = ta.sma(volume, math.max(length, 1))
    [currentVolume, pastVolume, length]
`,

  'TradingView/ta/8': `//@version=5
library("ta")

// Up/down volume split (approximated on the chart timeframe: the real
// library requests lower-timeframe data, which this engine does not feed).
// Returns [upVolume, downVolume, delta] as running totals.
export requestUpAndDownVolume(string timeframe) =>
    float upVolume = ta.cum(nz(volume) * (close > open ? 1 : close == open ? 0.5 : 0))
    float downVolume = ta.cum(nz(volume) * (close < open ? 1 : close == open ? 0.5 : 0))
    [upVolume, downVolume, upVolume - downVolume]
`,

  'TradingView/ta/11': `//@version=5
library("ta")

// Aroon oscillator: 0..100 strength of the most recent highest high /
// lowest low over "length" bars. Returns [aroonUp, aroonDown].
export aroon(int length) =>
    float aroonUp = 100 * (length + ta.highestbars(high, length)) / length
    float aroonDown = 100 * (length + ta.lowestbars(low, length)) / length
    [aroonUp, aroonDown]

// Chandelier exit: highest high / lowest low minus a multiple of ATR.
// Returns [longExit, shortExit].
export chandelier(int length, int atrLength, float atrMultiplier) =>
    float longExit = ta.highest(high, length) - atrMultiplier * ta.atr(atrLength)
    float shortExit = ta.lowest(low, length) + atrMultiplier * ta.atr(atrLength)
    [longExit, shortExit]

// Kaufman adaptive moving average.
export kama(float source, int erLength, int fastLength, int slowLength) =>
    float change = math.abs(source - source[erLength])
    float volatility = ta.sma(math.abs(source - source[1]), erLength) * erLength
    float er = volatility != 0 ? change / volatility : 0.0
    float fastSC = 2.0 / (fastLength + 1)
    float slowSC = 2.0 / (slowLength + 1)
    float sc = math.pow(er * (fastSC - slowSC) + slowSC, 2)
    var float kamaValue = na
    kamaValue := na(kamaValue) ? source : kamaValue + sc * (source - kamaValue)
    kamaValue

// Price momentum oscillator: a doubly-smoothed rate of change scaled by
// 10, plus its signal line. Returns [pmo, signal].
export pmo(float source, int length1, int length2, int signalLength) =>
    float roc = 100.0 * ta.mom(source, 1) / math.abs(source[1])
    float pmo = 10.0 * ta.ema(ta.ema(roc, length1), length2)
    float signal = ta.ema(pmo, signalLength)
    [pmo, signal]

// Pring's Special K: a sum of smoothed rate-of-change cycles of increasing
// length. Returns [specialK, signal].
export specialK(float source, int length1, int length2) =>
    float roc = 100.0 * ta.mom(source, 1) / math.abs(source[1])
    float cycle1 = ta.sma(roc, length1)
    float cycle2 = ta.sma(roc, length1 * 2)
    float cycle3 = ta.sma(roc, length2 * 2)
    float cycle4 = ta.sma(roc, length2 * 3)
    float specialK = cycle1 + cycle2 + cycle3 + cycle4
    float signal = ta.sma(specialK, length2)
    [specialK, signal]

// Ulcer index: root-mean-square of the percentage drawdowns over the last
// "length" values of "source".
export ulcerIndex(float source, int length) =>
    var array<float> buf = array.new<float>()
    buf.push(source)
    if buf.size() > length
        buf.shift()
    float maxC = buf.max()
    float sumSq = 0.0
    for v in buf
        float dd = 100.0 * (v - maxC) / maxC
        sumSq := sumSq + dd * dd
    math.sqrt(sumSq / buf.size())
`,

  'TradingView/ta/12': `//@version=5
library("ta")

// Volume delta (approximated on the chart timeframe from the OHLC bar:
// volume distributed by the close position within the bar range).
// Returns [openVolume, maxVolume, minVolume, lastVolume] over a rolling
// window of 20 bars.
export requestVolumeDelta(string timeframe, string anchor) =>
    float rangeHL = high - low
    float frac = rangeHL > 0 ? (close - low) / rangeHL : 0.5
    float delta = nz(volume) * (2.0 * frac - 1.0)
    var array<float> win = array.new<float>()
    win.push(delta)
    if win.size() > 20
        win.shift()
    [win.first(), win.max(), win.min(), win.last()]
`,

  // ------------------------------------------------------------------
  // TradingView/ZigZag/* — pivot detection with a deviation threshold.
  // ------------------------------------------------------------------
  'TradingView/ZigZag/7': `//@version=5
library("ZigZag")

//@type Settings for the ZigZag calculation.
type Settings
    float devThreshold
    int depth
    color lineColor
    bool project
    bool showPrice
    bool showVol
    bool showChg
    string priceDiff
    bool lastPivot

//@type One confirmed pivot: the leg from the previous pivot to this one.
type Pivot
    chart.point start
    chart.point end

//@type The running ZigZag state.
type ZigZag
    Settings settings
    array<Pivot> pivots
    int dir
    chart.point prevPoint
    chart.point extPoint
    float extPrice
    int barsSinceExt

//@function Create a ZigZag instance from settings.
export newInstance(Settings settings) =>
    ZigZag.new(settings, array.new<Pivot>(), 1, chart.point.new(na, na, na), chart.point.new(na, na, na), na, 0)

//@function The most recent pivot, or na when none is confirmed yet.
export method lastPivot(ZigZag this) =>
    this.pivots.size() > 0 ? this.pivots.last() : na

//@function Advance the state by one bar. Returns true when a pivot was
// confirmed on this bar. A pivot is confirmed when price deviates from the
// running extreme by at least the devThreshold percent, or when "depth"
// bars passed without a new extreme.
method update(ZigZag this) =>
    bool added = false
    if na(this.extPrice)
        this.extPrice := close
        this.extPoint := chart.point.from_time(time, close)
        this.prevPoint := chart.point.from_time(time, close)
    float threshold = this.settings.devThreshold
    if this.dir == 1
        if high > this.extPrice
            this.extPrice := high
            this.extPoint := chart.point.from_time(time, high)
            this.barsSinceExt := 0
        else
            this.barsSinceExt += 1
            float drawdown = 100.0 * (this.extPrice - close) / this.extPrice
            if drawdown >= threshold or this.barsSinceExt >= this.settings.depth
                this.pivots.push(Pivot.new(this.prevPoint, this.extPoint))
                added := true
                this.prevPoint := this.extPoint
                this.dir := -1
                this.extPrice := low
                this.extPoint := chart.point.from_time(time, low)
                this.barsSinceExt := 0
    else
        if low < this.extPrice
            this.extPrice := low
            this.extPoint := chart.point.from_time(time, low)
            this.barsSinceExt := 0
        else
            this.barsSinceExt += 1
            float rally = 100.0 * (close - this.extPrice) / this.extPrice
            if rally >= threshold or this.barsSinceExt >= this.settings.depth
                this.pivots.push(Pivot.new(this.prevPoint, this.extPoint))
                added := true
                this.prevPoint := this.extPoint
                this.dir := 1
                this.extPrice := high
                this.extPoint := chart.point.from_time(time, high)
                this.barsSinceExt := 0
    if this.pivots.size() > 500
        this.pivots.shift()
    added
`,

  'TradingView/ZigZag/9': `//@version=5
library("ZigZag")

//@type Settings for the ZigZag calculation.
type Settings
    float devThreshold
    int depth
    color lineColor
    bool project
    bool showPrice
    bool showVol
    bool showChg
    string priceDiff
    bool lastPivot

//@type One confirmed pivot: the leg from the previous pivot to this one.
type Pivot
    chart.point start
    chart.point end

//@type The running ZigZag state.
type ZigZag
    Settings settings
    array<Pivot> pivots
    int dir
    chart.point prevPoint
    chart.point extPoint
    float extPrice
    int barsSinceExt

//@function Create a ZigZag instance from settings.
export newInstance(Settings settings) =>
    ZigZag.new(settings, array.new<Pivot>(), 1, chart.point.new(na, na, na), chart.point.new(na, na, na), na, 0)

//@function The most recent pivot, or na when none is confirmed yet.
export method lastPivot(ZigZag this) =>
    this.pivots.size() > 0 ? this.pivots.last() : na

//@function Advance the state by one bar, drawing the zigzag legs and
// price labels as pivots confirm. Returns true when a pivot was confirmed.
method update(ZigZag this) =>
    bool added = false
    if na(this.extPrice)
        this.extPrice := close
        this.extPoint := chart.point.from_time(time, close)
        this.prevPoint := chart.point.from_time(time, close)
    float threshold = this.settings.devThreshold
    if this.dir == 1
        if high > this.extPrice
            this.extPrice := high
            this.extPoint := chart.point.from_time(time, high)
            this.barsSinceExt := 0
        else
            this.barsSinceExt += 1
            float drawdown = 100.0 * (this.extPrice - close) / this.extPrice
            if drawdown >= threshold or this.barsSinceExt >= this.settings.depth
                this.pivots.push(Pivot.new(this.prevPoint, this.extPoint))
                line.new(this.prevPoint.time, this.prevPoint.price, this.extPoint.time, this.extPoint.price, xloc = xloc.bar_time, color = this.settings.lineColor, width = 2)
                if this.settings.showPrice
                    label.new(this.extPoint.time, this.extPoint.price, str.tostring(this.extPoint.price, format.mintick), xloc = xloc.bar_time, style = this.dir == 1 ? label.style_label_down : label.style_label_up, textcolor = this.settings.lineColor, color = color(na))
                added := true
                this.prevPoint := this.extPoint
                this.dir := -1
                this.extPrice := low
                this.extPoint := chart.point.from_time(time, low)
                this.barsSinceExt := 0
    else
        if low < this.extPrice
            this.extPrice := low
            this.extPoint := chart.point.from_time(time, low)
            this.barsSinceExt := 0
        else
            this.barsSinceExt += 1
            float rally = 100.0 * (close - this.extPrice) / this.extPrice
            if rally >= threshold or this.barsSinceExt >= this.settings.depth
                this.pivots.push(Pivot.new(this.prevPoint, this.extPoint))
                line.new(this.prevPoint.time, this.prevPoint.price, this.extPoint.time, this.extPoint.price, xloc = xloc.bar_time, color = this.settings.lineColor, width = 2)
                if this.settings.showPrice
                    label.new(this.extPoint.time, this.extPoint.price, str.tostring(this.extPoint.price, format.mintick), xloc = xloc.bar_time, style = this.dir == 1 ? label.style_label_down : label.style_label_up, textcolor = this.settings.lineColor, color = color(na))
                added := true
                this.prevPoint := this.extPoint
                this.dir := 1
                this.extPrice := high
                this.extPoint := chart.point.from_time(time, high)
                this.barsSinceExt := 0
    if this.pivots.size() > 500
        this.pivots.shift()
    added
`,

  // ------------------------------------------------------------------
  // TradingView/TechnicalRating/3 — aggregate trend/momentum ratings.
  // ------------------------------------------------------------------
  'TradingView/TechnicalRating/3': `//@version=5
library("TechnicalRating")

//@function Map a rating value in [-1, 1] to its status string.
export ratingStatus(float rating) =>
    string status = na(rating) ? "-" : rating >= 0.5 ? "Strong\\nBuy" : rating >= 0.1 ? "Buy" : rating <= -0.5 ? "Strong\\nSell" : rating <= -0.1 ? "Sell" : "Neutral"
    status

//@function Count of consecutive bars (ending on this one) where "src" > 0.
export countRising(float src) =>
    var int count = 0
    count := src > 0 ? count + 1 : 0
    count

//@function Aggregate ratings across moving averages and oscillators.
// Returns [ratingTotal, ratingOsc, ratingMA], each in [-1, 1].
export calcRatingAll() =>
    float maSum = 0.0
    maSum += math.sign(close - ta.sma(close, 10))
    maSum += math.sign(close - ta.sma(close, 20))
    maSum += math.sign(close - ta.sma(close, 30))
    maSum += math.sign(close - ta.sma(close, 50))
    maSum += math.sign(close - ta.sma(close, 100))
    maSum += math.sign(close - ta.sma(close, 200))
    maSum += math.sign(ta.ema(close, 5) - ta.ema(close, 35))
    float ratingMA = maSum / 7.0

    float oscSum = 0.0
    oscSum += (ta.rsi(close, 14) - 50.0) / 50.0
    oscSum += math.sign(ta.macd(close, 12, 26, 9)[0])
    oscSum += (ta.stoch(close, high, low, 14) - 50.0) / 50.0
    oscSum += ta.cci(close, 20) / 150.0
    oscSum += ta.wpr(14) / 50.0 + 1.0
    float ratingOsc = oscSum / 5.0

    float ratingTotal = (ratingMA + ratingOsc) / 2.0
    [ratingTotal, ratingOsc, ratingMA]
`,

  // ------------------------------------------------------------------
  // PineCoders/getSeries/1 — rolling window helpers.
  // ------------------------------------------------------------------
  'PineCoders/getSeries/1': `//@version=5
library("getSeries")

//@function The values of "source" whose bar times fall within the last
// "msWindow" milliseconds (a rolling time window, evaluated per bar).
export rollOnTimeWhen(float source, int msWindow) =>
    var array<float> vals = array.new<float>()
    var array<int> times = array.new<int>()
    vals.push(nz(source))
    times.push(time)
    int windowSec = msWindow / 1000
    while times.size() > 0 and time - times.first() >= windowSec
        times.shift()
        vals.shift()
    vals

//@function The last "length" values of "source" (oldest first).
export get(float source, int length) =>
    var array<float> vals = array.new<float>()
    vals.push(nz(source))
    if vals.size() > length
        vals.shift()
    vals
`,
});
