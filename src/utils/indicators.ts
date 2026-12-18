export function calculateEMA(prices: number[], period: number): number[] {
  if (prices.length < period) return [];
  const k = 2 / (period + 1);
  const ema = [prices[0]];
  for (let i = 1; i < prices.length; i++) {
    ema.push(prices[i] * k + ema[i - 1] * (1 - k));
  }
  return ema;
}

export function calculateRSI(prices: number[], period = 14): number[] {
  if (prices.length <= period) return [];
  let gains = 0;
  let losses = 0;
  
  for (let i = 1; i <= period; i++) {
    const diff = prices[i] - prices[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  
  let avgGain = gains / period;
  let avgLoss = losses / period;
  
  const rsi = new Array(period).fill(0);
  if (avgLoss === 0) {
    rsi.push(100);
  } else {
    const rs = avgGain / avgLoss;
    rsi.push(100 - (100 / (1 + rs)));
  }

  for (let i = period + 1; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1];
    const currentGain = diff > 0 ? diff : 0;
    const currentLoss = diff < 0 ? -diff : 0;
    
    avgGain = (avgGain * (period - 1) + currentGain) / period;
    avgLoss = (avgLoss * (period - 1) + currentLoss) / period;
    
    if (avgLoss === 0) {
      rsi.push(100);
    } else {
      const rs = avgGain / avgLoss;
      rsi.push(100 - (100 / (1 + rs)));
    }
  }
  return rsi;
}

export function calculateTR(high: number[], low: number[], close: number[]): number[] {
  const tr = [high[0] - low[0]];
  for (let i = 1; i < high.length; i++) {
    const hl = high[i] - low[i];
    const hc = Math.abs(high[i] - close[i - 1]);
    const lc = Math.abs(low[i] - close[i - 1]);
    tr.push(Math.max(hl, hc, lc));
  }
  return tr;
}

// ADX & ATR (Simplified Wilderness smoothed TR and DM)
export function calculateADX(high: number[], low: number[], close: number[], period = 14): { adx: number[], diPlus: number[], diMinus: number[] } {
  if (high.length <= period) return { adx: [], diPlus: [], diMinus: [] };
  
  const tr = calculateTR(high, low, close);
  
  let smoothedTR = 0;
  let smoothedPlusDM = 0;
  let smoothedMinusDM = 0;
  
  for (let i = 1; i <= period; i++) {
    smoothedTR += tr[i];
    const upMove = high[i] - high[i - 1];
    const downMove = low[i - 1] - low[i];
    
    if (upMove > downMove && upMove > 0) smoothedPlusDM += upMove;
    if (downMove > upMove && downMove > 0) smoothedMinusDM += downMove;
  }
  
  const diPlusArr = new Array(period).fill(0);
  const diMinusArr = new Array(period).fill(0);
  const dxArr = new Array(period).fill(0);
  const adxArr = new Array(period).fill(0);
  
  let currentDiPlus = (smoothedPlusDM / smoothedTR) * 100;
  let currentDiMinus = (smoothedMinusDM / smoothedTR) * 100;
  let currentDx = Math.abs(currentDiPlus - currentDiMinus) / (currentDiPlus + currentDiMinus) * 100;
  
  diPlusArr.push(currentDiPlus);
  diMinusArr.push(currentDiMinus);
  dxArr.push(currentDx);
  
  for (let i = period + 1; i < high.length; i++) {
    const upMove = high[i] - high[i - 1];
    const downMove = low[i - 1] - low[i];
    
    let plusDM = 0;
    let minusDM = 0;
    
    if (upMove > downMove && upMove > 0) plusDM = upMove;
    if (downMove > upMove && downMove > 0) minusDM = downMove;
    
    smoothedTR = smoothedTR - (smoothedTR / period) + tr[i];
    smoothedPlusDM = smoothedPlusDM - (smoothedPlusDM / period) + plusDM;
    smoothedMinusDM = smoothedMinusDM - (smoothedMinusDM / period) + minusDM;
    
    currentDiPlus = (smoothedPlusDM / smoothedTR) * 100;
    currentDiMinus = (smoothedMinusDM / smoothedTR) * 100;
    currentDx = Math.abs(currentDiPlus - currentDiMinus) / (currentDiPlus + currentDiMinus) * 100;
    
    diPlusArr.push(currentDiPlus);
    diMinusArr.push(currentDiMinus);
    dxArr.push(currentDx);
  }
  
  // Calculate ADX
  let adxSum = 0;
  for (let i = period; i < period * 2 && i < dxArr.length; i++) {
    adxSum += dxArr[i];
  }
  
  let currentAdx = adxSum / period;
  for (let i = 0; i < period * 2 - 1; i++) {
    adxArr.push(0); // padding
  }
  adxArr.push(currentAdx);
  
  for (let i = period * 2; i < dxArr.length; i++) {
    currentAdx = (currentAdx * (period - 1) + dxArr[i]) / period;
    adxArr.push(currentAdx);
  }
  
  return { adx: adxArr, diPlus: diPlusArr, diMinus: diMinusArr };
}

export function calculateSupertrend(high: number[], low: number[], close: number[], period = 10, multiplier = 3): { trend: number[], upper: number[], lower: number[] } {
  const tr = calculateTR(high, low, close);
  
  let atr = new Array(period).fill(0);
  let trSum = 0;
  for (let i = 1; i <= period; i++) trSum += tr[i];
  let currentAtr = trSum / period;
  atr.push(currentAtr);
  
  for (let i = period + 1; i < high.length; i++) {
    currentAtr = (currentAtr * (period - 1) + tr[i]) / period;
    atr.push(currentAtr);
  }
  
  const upper = new Array(high.length).fill(0);
  const lower = new Array(high.length).fill(0);
  const trend = new Array(high.length).fill(1);
  
  for (let i = period; i < high.length; i++) {
    const hl2 = (high[i] + low[i]) / 2;
    const basicUpper = hl2 + multiplier * atr[i - period + 1];
    const basicLower = hl2 - multiplier * atr[i - period + 1];
    
    if (basicUpper < upper[i - 1] || close[i - 1] > upper[i - 1]) {
      upper[i] = basicUpper;
    } else {
      upper[i] = upper[i - 1];
    }
    
    if (basicLower > lower[i - 1] || close[i - 1] < lower[i - 1]) {
      lower[i] = basicLower;
    } else {
      lower[i] = lower[i - 1];
    }
    
    if (trend[i - 1] === 1 && close[i] < lower[i]) {
      trend[i] = -1;
    } else if (trend[i - 1] === -1 && close[i] > upper[i]) {
      trend[i] = 1;
    } else {
      trend[i] = trend[i - 1];
    }
  }
  
  return { trend, upper, lower };
}
