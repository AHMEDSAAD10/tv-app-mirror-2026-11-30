import PineTS from './PineTS.class';
import { Context } from './Context.class';
import { Provider } from './marketData/Provider.class';
import { Indicator } from './Indicator';
import { PineRuntimeError } from './errors/PineRuntimeError';

export { BaseProvider } from './marketData/BaseProvider';
export { BinanceProvider } from './marketData/Binance/BinanceProvider.class';
export { FMPProvider } from './marketData/FMP/FMPProvider.class';
export { AlpacaProvider } from './marketData/Alpaca/AlpacaProvider.class';
export { hasFootprintData } from './marketData/IProvider';
export {
    computeNextPeriodStart,
    localTimeToUTC,
    computeSessionClose,
    TIMEFRAME_SECONDS,
    TIMEFRAME_PERIOD_INFO,
} from './marketData/types';
export { aggregateCandles, selectSubTimeframe, getAggregationRatio } from './marketData/aggregation';
export {
    splitTickerModifier,
    stripTickerModifier,
    withTickerModifier,
    decodeTickerId,
    encodeTickerId,
} from './tickerModifier';

export { PineTS, Context, Provider, Indicator, PineRuntimeError };
export { INDICATOR_PROPS, STRATEGY_PROPS, propsForDeclaration } from './Indicator';
export {
    ImportResolver,
    BaseImportResolver,
    MapImportResolver,
    FileImportResolver,
    UrlImportResolver,
    GitHubImportResolver,
    ChainImportResolver,
    FunctionImportResolver,
    resolveImports,
} from './imports';