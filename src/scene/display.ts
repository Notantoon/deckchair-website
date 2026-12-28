import { CanvasTexture, SRGBColorSpace } from 'three';

/** What is playing on the screen: a still from a film that does not exist. */
export function filmStill() {
  const c = document.createElement('canvas');
  c.width = 1280;
  c.height = 720;
  const g = c.getContext('2d')!;
  const fill = (stops: [number, string][], y0: number, y1: number) => {
    const grad = g.createLinearGradient(0, y0, 0, y1);
    stops.forEach(([o, col]) => grad.addColorStop(o, col));
    g.fillStyle = grad;
    g.fillRect(0, y0, 1280, y1 - y0);
  };
  fill([[0, '#17335c'], [0.55, '#c8685a'], [1, '#ffc37a']], 0, 430);
  g.fillStyle = '#fff0c4';
  g.beginPath();
  g.arc(830, 372, 62, 0, 7);
  g.fill();
  const hill = (color: string, y: number, amp: number, f: number, ph: number) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, 432);
    for (let x = 0; x <= 1280; x += 8) g.lineTo(x, y - amp * (Math.sin(x * f + ph) + 0.5 * Math.sin(x * f * 2.3 + ph)));
    g.lineTo(1280, 432);
    g.fill();
  };
  hill('#8c4a58', 408, 26, 0.0052, 0.4);
  hill('#4e3350', 428, 34, 0.0036, 2.6);
  fill([[0, '#e08a5e'], [0.25, '#7a4a62'], [1, '#101f3c']], 430, 720);
  g.fillStyle = '#ffdf9d';
  for (let i = 0; i < 26; i++) {
    const y = 438 + i * i * 0.36, w = (120 - i * 3) * (0.5 + 0.5 * Math.abs(Math.sin(i * 2.4)));
    g.globalAlpha = 0.75 - i * 0.026;
    g.fillRect(830 - w / 2 + Math.sin(i * 1.7) * 10, y, w, 2 + i * 0.14);
  }
  g.globalAlpha = 1;
  // A small boat, heading home.
  g.fillStyle = '#1a1626';
  g.beginPath();
  g.moveTo(360, 520); g.lineTo(520, 520); g.lineTo(494, 548); g.lineTo(386, 548); g.fill();
  g.beginPath();
  g.moveTo(436, 508); g.lineTo(436, 372); g.lineTo(512, 508); g.fill();
  g.beginPath();
  g.moveTo(428, 508); g.lineTo(428, 396); g.lineTo(378, 508); g.fill();
  // Letterbox and playback bar.
  g.fillStyle = '#000';
  g.fillRect(0, 0, 1280, 52);
  g.fillRect(0, 668, 1280, 52);
  g.fillStyle = 'rgb(255 255 255 / .28)';
  g.fillRect(64, 630, 1152, 5);
  g.fillStyle = '#fff';
  g.fillRect(64, 630, 520, 5);
  g.beginPath();
  g.arc(584, 632.5, 10, 0, 7);
  g.fill();
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.flipY = false; // glTF texture coordinates
  tex.anisotropy = 8;
  return tex;
}
