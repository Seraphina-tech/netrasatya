import { CONFIG } from "./config.js";

function lumaCopy(canvas, width, height) {
  const copy = document.createElement("canvas");
  copy.width = width;
  copy.height = height;
  const context = copy.getContext("2d", { willReadFrequently: true });
  context.drawImage(canvas, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const luma = new Float64Array(width * height);

  for (let pixel = 0; pixel < luma.length; pixel += 1) {
    const offset = pixel * 4;
    luma[pixel] = 0.299 * pixels[offset]
      + 0.587 * pixels[offset + 1]
      + 0.114 * pixels[offset + 2];
  }
  return luma;
}

export function analyseFrame(canvas) {
  if (canvas.width === 0 || canvas.height === 0) {
    throw new Error();
  }
  const width = CONFIG.analysisWidth;
  const height = Math.round(canvas.height * width / canvas.width);
  if (height < 3) {
    throw new Error();
  }
  const luma = lumaCopy(canvas, width, height);
  let sum = 0;
  let glareCount = 0;

  for (const value of luma) {
    sum += value;
    if (value >= CONFIG.glareLuma) glareCount += 1;
  }

  const meanLuma = sum / luma.length;
  let squaredDifferenceSum = 0;
  for (const value of luma) {
    squaredDifferenceSum += (value - meanLuma) ** 2;
  }
  const stdDev = Math.sqrt(squaredDifferenceSum / luma.length);

  let lapSum = 0;
  let lapSquaredSum = 0;
  let edgeCount = 0;
  let interiorCount = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const laplacian = luma[index - width] + luma[index - 1]
        - 4 * luma[index] + luma[index + 1] + luma[index + width];
      lapSum += laplacian;
      lapSquaredSum += laplacian ** 2;

      const dx = luma[index + 1] - luma[index - 1];
      const dy = luma[index + width] - luma[index - width];
      if (Math.abs(dx) + Math.abs(dy) >= CONFIG.edgeMag) edgeCount += 1;
      interiorCount += 1;
    }
  }

  const lapMean = lapSum / interiorCount;
  return {
    meanLuma,
    stdDev,
    lapVar: lapSquaredSum / interiorCount - lapMean ** 2,
    glarePct: glareCount / luma.length,
    edgePct: edgeCount / interiorCount
  };
}

export function checkGates(readings, mode) {
  if (readings.meanLuma < CONFIG.coveredLuma && readings.stdDev < CONFIG.coveredStdDev) {
    return { pass: false, key: "gate_covered" };
  }
  if (readings.meanLuma < CONFIG.darkLuma) {
    return { pass: false, key: mode === "floor" ? "gate_dark_floor" : "gate_dark_strip" };
  }
  if (readings.lapVar < CONFIG.blurLapVar) {
    return { pass: false, key: "gate_blur" };
  }
  if (mode === "strip" && readings.glarePct > CONFIG.glarePct) {
    return { pass: false, key: "gate_glare" };
  }
  if (mode === "strip" && readings.edgePct < CONFIG.edgePct) {
    return { pass: false, key: "gate_far" };
  }
  return { pass: true, key: null };
}

export function floorHeuristic(canvas) {
  const width = CONFIG.floorW;
  const height = CONFIG.floorH;
  const luma = lumaCopy(canvas, width, height);
  let rowsWithEdge = 0;
  const firstRow = Math.floor(height / 2);

  for (let y = firstRow; y < height; y += 1) {
    let gradientsOverThreshold = 0;
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (Math.abs(luma[index] - luma[index - width]) > CONFIG.floorGradMin) {
        gradientsOverThreshold += 1;
      }
    }
    if (gradientsOverThreshold / width > CONFIG.floorRowPct) rowsWithEdge += 1;
  }

  return rowsWithEdge >= CONFIG.floorRowsMin ? "edge" : "unsure";
}

export function evaluateFrames(frames, mode) {
  if (frames.length === 0) {
    throw new Error();
  }

  let firstFailure;
  let lastReadings;
  for (let index = 0; index < frames.length; index += 1) {
    const readings = analyseFrame(frames[index]);
    lastReadings = readings;
    const result = checkGates(readings, mode);
    if (!result.pass && !firstFailure) {
      firstFailure = { ...result, frameIndex: index, readings };
    }
  }

  const result = firstFailure || {
    pass: true,
    key: null,
    frameIndex: frames.length - 1,
    readings: lastReadings
  };
  return {
    pass: result.pass,
    key: result.key,
    frameIndex: result.frameIndex,
    readings: result.readings,
    floor: result.pass && mode === "floor"
      ? floorHeuristic(frames[frames.length - 1])
      : null
  };
}
