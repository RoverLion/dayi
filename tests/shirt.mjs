import { encode } from 'fast-png'

// 构造样例库以外的短袖和平面胸章，检查换装后图案只出现在衣身正面。
export function shirt() {
  const width = 300,
    height = 300
  const data = new Uint8Array(width * height * 4).fill(255)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = Math.abs(x - 150)
      if (
        y < 26 ||
        y > 272 ||
        y < 26 + u * 0.28 ||
        u > 128 ||
        (y > 128 - u * 0.24 && u > 70 + 0.1 * Math.abs(y - 190)) ||
        (x - 150) ** 2 + (y - 21) ** 2 < 24 ** 2
      )
        continue
      const insignia = (x - 150) ** 2 + (y - 134) ** 2 < 33 ** 2
      data.set(insignia ? [255, 186, 18] : [20, 108, 146], (y * width + x) * 4)
    }
  }
  return {
    name: 'shirt.png',
    mimeType: 'image/png',
    buffer: Buffer.from(encode({ width, height, data, channels: 4 })),
  }
}
