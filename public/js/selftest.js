export function generateSampleStrip(kind) {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const context = canvas.getContext("2d");
  context.fillStyle = "#F0F0F0";
  context.fillRect(0, 0, canvas.width, canvas.height);

  const lines = [
    "PARACETAMOL TABLETS IP",
    "500 mg",
    kind === "expired" ? "MFG.JAN.2023" : "MFG.APR.2026",
    kind === "expired" ? "EXP.FEB.2024" : "EXP.MAR.2029"
  ];
  const sizes = lines.map((line) => {
    context.font = "bold 200px sans-serif";
    return Math.min(200, 200 * canvas.width * 0.9 / context.measureText(line).width);
  });
  let stackHeight = sizes.reduce((total, size) => total + size * 1.15, 0);
  if (stackHeight > 700) {
    const scale = 700 / stackHeight;
    for (let index = 0; index < sizes.length; index += 1) {
      sizes[index] *= scale;
    }
    stackHeight = sizes.reduce((total, size) => total + size * 1.15, 0);
  }

  context.fillStyle = "#000000";
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  let top = (canvas.height - stackHeight) / 2;
  for (let index = 0; index < lines.length; index += 1) {
    context.font = `bold ${sizes[index]}px sans-serif`;
    context.fillText(lines[index], canvas.width / 2, top + sizes[index]);
    top += sizes[index] * 1.15;
  }

  return canvas;
}
