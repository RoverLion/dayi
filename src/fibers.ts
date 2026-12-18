import { bobEnd, shapeHair, tiedHair, type HairStyle } from './hairStyle.ts'
import type { Cloud } from './splats'
type P = [number, number, number]

// 以身高千分之一为单位。外层发束顺着后脑垂下，内层绕过颈侧再落到肩后。
// 发网和高斯发丝共用这条曲线，避免从侧面看在颈根处骤然收成一束。
export function drapeHair(x: number, y: number, z: number) {
  if (y > 922 || y < 765 || z > 0) return z
  const ramp = (t: number) => {
    const k = Math.min(1, Math.max(0, t))
    return k * k * (3 - 2 * k)
  }
  const side = ramp((Math.abs(x) - 20) / 22)
  const sweep = ramp((871 - y) / 38) * ramp((y - 765) / 64)
  const outer = ramp((-z - 46) / 23)
  const shape = ramp((922 - y) / 65) * ramp((y - 784) / 70)
  const rise = ramp((-z - 3) / 41)
  const offset = 26 + 3.5 * Math.cos(x * 0.19) + 0.036 * x
  return z + offset * sweep * side * rise * (1 - outer) - 7.1 * outer * shape
}

// 在头部局部坐标中用发束引导线生成细毛。每个高斯的长轴是发丝切线，短轴随发尾收细。
// 只生成一次，转动时只改变观察方向，避免随机亮点闪动。
export function hairCloud(male: boolean, style: HairStyle = '原发型'): Cloud {
  const values: number[] = []
  let seed = 7563
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5
  const sample = (points: P[], u: number): P => {
    const x = u * (points.length - 1),
      i = Math.min(points.length - 2, Math.floor(x)),
      t = x - i
    return [0, 1, 2].map((k) => {
      const a = points[Math.max(i - 1, 0)][k],
        b = points[i][k],
        c = points[i + 1][k],
        d = points[Math.min(i + 2, points.length - 1)][k]
      return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * b - 3 * c + d - a)))
    }) as P
  }
  function segment(
    q: P,
    prev: P,
    width: number,
    tone: number,
    phase: number,
    u: number,
    opacity: number,
    glint: number,
  ) {
    // 发束经过颈后急弯时缩短长轴，保持切线方向，避免高斯尾部穿过发网轮廓。
    const z = (q[2] + prev[2]) * 0.5
    const y = (q[1] + prev[1]) * 0.5
    const excess =
      !male && y > 796 && y < 875 && z < -32
        ? Math.min(1, Math.max(0.55, (83 + z) / (1.4 * Math.max(1, Math.abs(q[2] - prev[2])))))
        : 1
    const extent = 0.000668 * excess
    const a = (q[0] - prev[0]) * extent,
      b = (q[1] - prev[1]) * extent,
      c = (q[2] - prev[2]) * extent
    const r = (width * 0.001) ** 2
    // 由发丝方向和柔光箱方向计算亮带，贴近侧光的发丝更亮，尾端逐渐透出底层。
    const polar = (0.25 * a - 0.41 * b - 0.84 * c) / Math.max(1e-8, Math.hypot(a, b, c))
    const highlight = Math.exp(-24 * (polar - 0.16 + glint) ** 2)
    const h = tone + 0.029 * Math.cos(u * 15 + phase * 0.54) + (0.046 + glint) * highlight
    values.push(
      0.0005 * (q[0] + prev[0]),
      0.0005 * (q[1] + prev[1]) - 0.5,
      0.0005 * (q[2] + prev[2]),
      h,
      h * 0.79 + highlight * 0.012,
      h * 0.675 + highlight * 0.017,
      opacity * (1 - 0.91 * Math.min(1, u) ** 4),
      a * a + r,
      a * b,
      a * c,
      b * b + r,
      b * c,
      c * c + r,
    )
  }
  function lock(points: P[], count: number, spread: number, soft = false, density = 4, crown = false) {
    const steps = (points.length - 1) * density
    for (let i = 0; i < count; i++) {
      const delta = next() * spread,
        side = next() * spread,
        phase = 6.28 * next()
      const tip = !male && points.at(-1)![1] < 690
      const tone = (male ? 0.127 : tip ? 0.137 : 0.158) + (soft ? 0.161 : 0.119) * next()
      const width = soft
        ? 0.223 + 0.112 * next()
        : (male ? 0.398 : tip ? 0.554 : 0.463) + next() * 0.48
      const glint = Math.cos(phase) * 0.036
      const slip = next() * 0.15
      const turn = next() * 0.24
      // 将密发束中重叠的细丝预算留给额发，保留随机序列以免改变其余发束。
      if (count >= 8 && (soft ? male && i % 5 === 3 : i % 4 === 2)) continue
      let prev: P = points[0]
      for (let j = 0; j <= steps; j++) {
        const u = (j / steps) * (1 - Math.max(0, slip))
        const q = sample(points, u)
        const envelope = 0.35 + 0.55 * Math.sin(Math.PI * u) + 0.52 * u
        q[0] += (delta + 1.38 * Math.sin(11 * u + phase) + turn * 8 * u * u) * envelope
        q[1] += side * 0.47 + u * u * delta * (tip ? 1.95 : 1.17)
        q[2] += (side + 1.54 * Math.cos(9 * u + phase)) * envelope
        // 发束必须与发网共用颅顶曲率。以平滑最小值约束切线，防止分层的发根从侧面翘成尖角。
        if (q[1] > 941) {
          const depth = Math.min(1, Math.max(0, (q[1] - 941) / 32))
          q[2] += depth * (2.2 * Math.cos(phase) + 1.5 * Math.sin(5 * u + phase))
          const arc =
            (male ? 1001.6 : 997.1) + (crown ? 1.2 : 0) -
            0.0102 * q[0] ** 2 -
            0.0072 * q[2] ** 2 +
            0.67 * Math.sin(phase + 5 * u)
          const margin = Math.max(0, 5 - Math.abs(q[1] - arc))
          q[1] -= depth * (Math.max(0, q[1] - arc) + (margin * margin) / 20)
        }
        // 后脑收进耳后时让发尾跟随后颈半径，侧面不悬空。
        if (male && q[1] < 919 && q[2] < -11) {
          const taper = Math.min(1, (919 - q[1]) / 33)
          const depth = -57 + 21 * taper + 0.016 * q[0] ** 2
          q[2] += Math.max(0, depth - q[2]) * taper
          q[0] *= 1 - 0.126 * taper
        }
        if (!male && q[1] > 835 && q[1] < 997) {
          const behindEar = Math.exp(
            -(((q[1] - 918) / (q[1] > 918 ? 18 : 26)) ** 2 + (q[2] / 16) ** 2),
          )
          q[0] -= Math.sign(q[0]) * 15.5 * behindEar
        }
        if (!male) {
          // 长段高斯的投影会越过发网，限制相邻切线突变造成的外挑。
          const bend = drapeHair(q[0], q[1], q[2]) - q[2]
          q[2] += Math.min(bend, 8)
        }
        if (style === '短寸' && q[1] < 935 && q[2] > 9) break
        if (style === '齐肩短发' && q[1] < bobEnd(q[0], q[2]) - 4) break
        if (style !== '原发型') {
          const warped = shapeHair(style, ...q)
          q[0] = warped[0]
          q[1] = warped[1]
          q[2] = warped[2]
        }
        if (j) {
          segment(q, prev, width * (1 - 0.67 * u * u), tone, phase, u, soft ? 0.39 : 0.785, glint)
        }
        prev = q
      }
    }
  }
  // 束发沿同一张曲面抽样。改变发型时连同切线、柔光亮带和透明发梢一起重建。
  const tied = tiedHair(style)
  if (tied) {
    for (const at of [tied.head, tied.knot]) {
      const head = at === tied.head
      const count = head ? 207 : 158
      const steps = head ? 26 : 23
      for (let i = 0; i < count; i++) {
        const angle = Math.PI * ((2 * (i + 0.5 + next() * 0.82)) / count - 1)
        const tone = 0.181 + next() * 0.147
        const phase = next() * Math.PI * 2
        const lift = (head ? 0.22 : 1.1) + next() * 0.74
        const loose = !head && tied.pony && i % 5 === 0
        const flyaway = i % 16 === 0
        const end = head ? 1.004 + 0.02 * next() : tied.pony ? 1 + 0.08 * next() : 0.992
        let prev = at(angle, 0.05)
        for (let j = 1; j <= steps; j++) {
          const t = 0.05 + ((end - 0.05) * j) / steps
          const wave = Math.sin(11 * t + phase)
          const q = at(
            angle + (0.003 + (flyaway ? 0.013 : 0)) * wave,
            t,
            lift +
              0.23 * wave +
              (flyaway ? 1.4 * Math.sin(Math.PI * t) : 0) +
              (loose ? 2.55 * Math.sin(Math.PI * t) : 0),
          )
          const width = (flyaway ? 0.21 : 0.36) * (1 - 0.58 * t * t)
          segment(
            q,
            prev,
            width,
            tone,
            phase,
            t,
            flyaway ? 0.22 : head ? 0.36 : 0.62,
            0.02 * Math.cos(phase),
          )
          prev = q
        }
      }
    }
    // 两鬓的碎发向耳后收，保留额角和耳廓的轮廓。
    for (const side of [-1, 1]) {
      // 细碎胎发斜向分到两侧，打破整齐的额缘。
      lock(
        [
          [-3, 970, 46],
          [side * 12, 965, 46],
          [side * 25, 960, 43],
          [side * 36, 949, 31],
          [side * 42, 936, 20],
        ],
        8,
        5,
        true,
        3,
      )
      lock(
        [
          [side * 27, 966, 42],
          [side * 39, 946, 29],
          [side * 42, 931, 21],
          [side * 43, 919, 17],
          [side * 42, 905, 15],
          [side * 41, 901, 16],
        ],
        12,
        4,
        true,
      )
    }
    return { pts: Float32Array.from(values), count: values.length / 13 }
  }
  if (!male) {
    // 鬓角由较密的耳后发束支撑，几缕短发沿颌骨向后弯，避免悬在衣领前方。
    lock(
      [
        [-3, 980, 32],
        [-19, 974, 46],
        [-33, 951, 45],
        [-39, 928, 38],
        [-40, 904, 32],
        [-44, 884, 23],
        [-44, 869, 18],
        [-42, 853, 22],
      ],
      9,
      6,
      true,
    )
    lock(
      [
        [-14, 973, 24],
        [-40, 950, 32],
        [-48, 918, 15],
        [-46, 882, 7],
        [-43, 865, -8],
        [-43, 847, -25],
        [-46, 826, -51],
        [-49, 806, -62],
      ],
      10,
      12,
    )
    lock(
      [
        [-22, 979, 24],
        [-38, 943, 33],
        [-44, 903, 20],
        [-50, 876, 7],
        [-55, 847, -17],
        [-56, 821, -46],
        [-51, 787, -66],
      ],
      7,
      10,
      true,
    )
    lock(
      [
        [5, 977, 29],
        [21, 971, 47],
        [32, 948, 47],
        [38, 918, 31],
        [42, 885, 16],
        [43, 864, -2],
        [43, 847, -22],
        [44, 821, -55],
      ],
      15,
      10,
    )
    lock(
      [
        [4, 979, 30],
        [-19, 971, 46],
        [-32, 959, 55],
        [-38, 942, 48],
        [-36, 922, 44],
        [-38, 898, 39],
        [-48, 878, 41],
      ],
      8,
      7,
      true,
    )
    lock(
      [
        [4, 973, 29],
        [15, 971, 51],
        [28, 953, 56],
        [34, 936, 49],
        [37, 918, 45],
        [41, 899, 39],
      ],
      8,
      6,
      true,
    )
    for (const k of [-1, 1]) {
      // 沿颅顶从偏分点梳向鬓角。不同层依照发网截面的曲率采样，外层透出少量细软绒毛。
      lock(
        [
          [-5, 995, 16],
          [8 * k - 3, 998, 14],
          [24 * k - 2, 992, 11],
          [38 * k, 981, 7],
          [48 * k, 964, 1],
          [52 * k, 940, -2],
          [51 * k, 908, -8],
        ],
        11,
        5,
        false,
        3,
      )
      lock(
        [
          [-4, 984, 41],
          [9 * k - 3, 989, 37],
          [22 * k, 986, 35],
          [34 * k, 977, 32],
          [44 * k, 964, 24],
          [49 * k, 945, 15],
          [48 * k, 910, 10],
        ],
        13,
        7,
        false,
        3,
      )
      lock(
        [
          [-4, 975, 53],
          [9 * k - 4, 978, 54],
          [20 * k, 975 + k, 52],
          [31 * k, 966, 48],
          [39 * k, 954, 41],
          [44 * k, 934, 31],
          [44 * k, 907, 28],
        ],
        19,
        8,
        false,
        3,
      )
      lock(
        [
          [-3, 968, 51],
          [6 * k - 3, 969, 55],
          [18 * k, 966, 55],
          [28 * k, 957, 51],
          [37 * k, 936, 43],
        ],
        16,
        6,
        false,
        3,
      )
      // 发际线细发由额头渐收至两鬓，偏分处两侧弧长不同。
      lock(
        [
          [-3, 978, 48],
          [5 * k - 2, 966, 53],
          [14 * k - 2, 963 - k, 54],
          [24 * k, 956, 50],
          [30 * k, 944, 44],
          [34 * k, 923, 39],
        ],
        12,
        5,
        true,
      )
      lock(
        [
          [-3, 982, 40],
          [5 * k - 1, 974, 53],
          [17 * k, 970, 54],
          [29 * k, 960, 50],
          [37 * k, 941, 41],
          [38 * k, 912, 36],
          [37 * k, 893, 32],
        ],
        12,
        6,
        false,
        3,
      )
      // 从发缝向额角收拢，交错覆盖发网靠近额头的硬边。
      lock(
        [
          [-2, 978, 48],
          [6 * k, 971, 54],
          [14 * k, 965, 54],
          [23 * k, 957, 51],
          [29 * k, 947, 51],
          [32 * k, 933, 48],
        ],
        15,
        7,
        true,
      )
      lock(
        [
          [1, 981, 28],
          [36 * k, 963, 17],
          [41 * k, 923, 8],
          [42 * k, 881, 3],
          [42 * k, 847, -21],
          [47 * k, 826, -62],
          [51 * k, 758, -78],
          [44 * k, 696, -76],
          [31 * k, 627, -64],
        ],
        5,
        13,
        true,
      )
      lock(
        [
          [0, 979, 3],
          [31 * k, 950, -29],
          [42 * k, 900, -24],
          [43 * k, 874, -22],
          [46 * k, 854, -35],
          [47 * k, 828, -61],
          [49 * k, 768, -79],
          [39 * k, 686, -76],
          [34 * k, 625, -63],
        ],
        6,
        14,
      )
      lock(
        [
          [0, 969, -34],
          [27 * k, 932, -42],
          [32 * k, 886, -48],
          [40 * k, 821, -70],
          [40 * k, 747, -83],
          [31 * k, 685, -80],
          [22 * k, 633, -73],
          [19 * k, 604, -59],
        ],
        6,
        12,
        true,
        3,
      )
      // 颅顶外层的软发从偏分处沿前额向太阳穴弯，发根与鬓角的弧度不完全对称。
      lock(
        [
          [3, 989, 27],
          [16 * k, 985 + k, 38],
          [29 * k, 977, 38 - 2 * k],
          [35 * k, 965, 34],
          [40 * k, 946, 26],
          [41 * k, 922, 24 + 5 * k],
          [42 * k, k > 0 ? 884 : 894, k > 0 ? 23 : 16],
        ],
        10,
        7,
        true,
      )
    }
    // 从头旋向后脑和肩胛逐渐铺开。每束沿同一股长波起伏，局部的散丝仍有独立相位。
    for (let i = -6; i <= 6; i++) {
      const lateral = i / 6
      const theta = 1.25 * lateral
      const dx = Math.sin(theta)
      const dz = Math.cos(theta)
      const wave = Math.cos(i * 1.58)
      lock(
        [
          [2 * dx - 3, 995, -4],
          [24 * dx - 2, 988, -31 * dz],
          [43 * dx, 966, -54 * dz],
          [53 * dx, 936, -63 * dz],
          [50 * dx, 897, -66 * dz],
          [47 * dx + 3 * wave, 861, -65 * dz - 5],
          [51 * lateral - 2 * wave, 823, -76 + 13 * (1 - dz)],
          [53 * lateral + wave, 779, -88 + 12 * (1 - dz)],
          [45 * lateral - 4 * wave, 731, -90 + 9 * (1 - dz)],
          [37 * lateral + 2 * wave, 694 + wave * 13, -84 + 8 * (1 - dz)],
          [32 * lateral - 2 * wave, 653 + wave * 15, -77 + 6 * (1 - dz)],
        ],
        4,
        9,
        i % 3 === 0,
        3,
      )
    }
    // 消除发网底边的整齐截面。发束从网格内侧生出，在外层露出后向背部自然回弯。
    for (const part of [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5]) {
      const x = part * 12
      const edge = Math.abs(part)
      lock(
        [
          [x * 1.23, 757, -86],
          [x * 1.17 + 3, 712, -86 + edge * 2],
          [x * 1.05 + Math.cos(x * 0.45) * 5, 664, -79 + edge * 2],
          [x - Math.sin(0.63 * x) * 5, 631, -73 + edge * 2],
          [x * 0.88 + Math.sin(x) * 6, 603 + edge * 12, -65 + Math.sin(x) * 4],
        ],
        15,
        15,
        false,
        3,
      )
    }
  } else {
    // 短发有重叠的两层发流，左侧颅顶向耳后过渡，主发束侧分后向右下方收拢。
    lock(
      [
        [-7, 992, 27],
        [-21, 991, 29],
        [-33, 982, 25],
        [-40, 971, 24],
        [-48, 953, 19],
        [-45, 932, 11],
      ],
      25,
      6,
    )
    lock(
      [
        [-4, 978, 48],
        [-18, 981, 46],
        [-27, 974, 43],
        [-37, 958, 39],
        [-41, 943, 30],
        [-41, 922, 21],
      ],
      20,
      7,
    )
    lock(
      [
        [-9, 991, 27],
        [3, 993, 38],
        [21, 988, 38],
        [33, 975, 38],
        [41, 965, 33],
        [48, 948, 22],
      ],
      24,
      9,
    )
    // 短发由左前方发根沿颅顶向右梳理，细发贴住鬓角且保留不规则的薄边。
    lock(
      [
        [-28, 964, 46],
        [-19, 980, 48],
        [-6, 983, 52],
        [12, 980, 54],
        [28, 971, 48],
        [36, 958, 39],
        [42, 936, 25],
      ],
      42,
      10,
    )
    lock(
      [
        [-31, 963, 42],
        [-16, 973, 57],
        [-3, 973, 61],
        [14, 969, 63],
        [25, 959, 53],
        [31, 944, 42],
      ],
      26,
      7,
      true,
    )
    lock(
      [
        [-4, 975, 57],
        [-9, 964, 63],
        [-19, 960, 60],
        [-29, 951, 47],
        [-35, 936, 38],
      ],
      25,
      6,
      true,
    )
    lock(
      [
        [-4, 970, 59],
        [2, 966, 64],
        [13, 963, 64],
        [23, 954, 55],
        [31, 946, 44],
      ],
      28,
      5,
      true,
    )
    lock(
      [
        [-24, 988, 11],
        [-1, 999, 18],
        [19, 992, 27],
        [35, 978, 24],
        [43, 959, 19],
      ],
      24,
      7,
    )
    lock(
      [
        [-24, 979, 34],
        [-11, 978, 52],
        [8, 972, 59],
        [23, 965, 54],
        [35, 949, 42],
      ],
      29,
      9,
    )
    lock(
      [
        [-10, 981, 39],
        [-16, 973, 54],
        [-22, 966, 52],
        [-36, 953, 44],
      ],
      27,
      11,
    )
    lock(
      [
        [17, 981, 31],
        [6, 976, 54],
        [-9, 966, 57],
        [-20, 959, 52],
        [-28, 954, 44],
      ],
      18,
      8,
      true,
    )
    for (const k of [-1, 1]) {
      // 短发较窄的鬓角分两股延至耳前，细发掩去发片边缘。
      lock(
        [
          [35 * k, 970, 24],
          [42 * k, 953, 25],
          [45 * k, 939, 22],
          [44 * k, 927, 14],
          [43 * k, 917, 9],
        ],
        19,
        7,
        true,
      )
      lock(
        [
          [40 * k, 977, 8],
          [48 * k, 961, 9],
          [50 * k, 944, 7],
          [45 * k, 931, 8],
          [44 * k, 923, 9],
        ],
        13,
        5,
        false,
        3,
      )
      lock(
        [
          [4, 990, 25],
          [24 * k, 985, 23],
          [42 * k, 965, 24],
          [45 * k, 944, 22],
          [41 * k, 921, 23],
        ],
        21,
        9,
        true,
      )
      lock(
        [
          [-8, 995, 11],
          [16 * k, 994, 17],
          [34 * k, 982, 19],
          [44 * k, 967, 23],
          [45 * k, 946, 18],
        ],
        23,
        7,
        true,
      )
      lock(
        [
          [-9, 980, 42],
          [8 * k, 970, 61],
          [18 * k, 965, 58],
          [29 * k, 958, 52],
          [37 * k, 950, 41],
          [40 * k, 937, 33],
          [40 * k, 928, 30],
        ],
        39,
        9,
      )
    }
  }
  // 用短而细的额发打散发网与额头之间的整齐交界，沿偏分向两侧收束。
  // 分散采样额角与耳侧轮廓，把排序开销控制在每人一万个高斯点以内。
  for (const k of [-1, 1]) {
    const fringe = male ? 9 : 0
    const root = male ? -9 : -3
    for (const spread of [0, 8]) {
      lock(
        [
          [root + k * spread, 974 - spread * 0.3, 51 + fringe],
          [root + k * (8 + spread), 964 - spread * 0.47 + k, 55 + fringe],
          [root + k * (16 + spread), 961 - spread * 0.85, 55 + fringe - spread * 0.32],
          [root + k * (23 + spread), 956 - spread * 0.8, 51 + fringe - spread * 0.61],
        ],
        5,
        4.7,
        true,
        3,
      )
    }
    // 外层飞发掠过鬓角，再转向耳后；内侧短绒从太阳穴自然收细。
    lock(
      [
        [k * 31, 979, 21],
        [k * 45, 965, 23],
        [k * 51, 949, 19],
        [k * (male ? 49 : 54), 934, 14],
        [k * (male ? 46 : 53), male ? 917 : 906, male ? 16 : 19],
      ],
      6,
      5,
      true,
      4,
    )
    lock(
      [
        [k * 35, 957, 38],
        [k * 40, 942, 34],
        [k * 43, 924, 27],
        [k * (male ? 42 : 44), male ? 917 : 905, 22],
        [k * (male ? 40 : 43), male ? 912 : 883, male ? 14 : 25],
      ],
      8,
      6,
      true,
      3,
    )
    if (!male) {
      // 耳廓上缘的碎发向耳后收拢，打散发片的水平截面。
      lock(
        [
          [k * 42, 955, 21],
          [k * 51, 944, 15],
          [k * 54, 938, 6],
          [k * 56, 932, -5],
          [k * 54, 918, -15],
        ],
        6,
        4,
        true,
        3,
      )
      lock(
        [
          [k * 40, 952, 27],
          [k * 46, 917, 29],
          [k * 45, 888, 26],
          [k * 46, 864, 16],
          [k * 47, 847, -8],
          [k * 50, 832, -39],
        ],
        5,
        6,
        true,
        4,
      )
    }
  }
  // 最外层不做左右镜像。长发一侧从前额经耳前垂至下颌再转到颈后，另一侧贴耳。
  if (!male) {
    lock(
      [
        [-4, 980, 48],
        [-22, 966, 54],
        [-34, 947, 48],
        [-40, 925, 36],
        [-42, 899, 32],
        [-48, 875, 25],
        [-52, 857, 11],
        [-51, 839, -17],
      ],
      14,
      6,
      false,
      3,
    )
    lock(
      [
        [-29, 966, 40],
        [-43, 937, 39],
        [-44, 908, 36],
        [-49, 883, 33],
        [-54, 859, 16],
        [-55, 838, -18],
      ],
      11,
      7,
      true,
      3,
    )
    lock(
      [
        [-4, 982, 39],
        [15, 972, 56],
        [33, 955, 49],
        [41, 931, 33],
        [45, 905, 26],
        [43, 879, 23],
      ],
      9,
      6,
      true,
      3,
    )
    // 少量软发从耳后掠过颈侧，沿肩线向后弯，避开前领。
    for (const side of [-1, 1]) {
      lock(
        [
          [side * 46, 923, -15],
          [side * 43, 899, -5],
          [side * 38, 874, 1],
          [side * 35, 852 + side * 3, -14],
          [side * 37, 832, -44],
        ],
        5,
        6,
        true,
        3,
      )
    }
  } else {
    // 短发用弧形额发衔接额角与顶部的侧分，错开外缘的长短。
    for (const lift of [0, 5, 11]) {
      lock(
        [
          [-18, 970 + lift, 48],
          [-8, 973 + lift, 59],
          [9, 967 + lift, 64],
          [21, 956 + lift, 60],
          [29, 948 + lift, 52],
          [37, 941 + lift, 40],
        ],
        16,
        7,
        lift === 0,
        3,
      )
    }
    lock(
      [
        [-13, 974, 54],
        [-22, 964, 57],
        [-29, 953, 49],
        [-31, 948, 45],
      ],
      17,
      8,
      true,
      4,
    )
    // 后发脚与颈部曲面相贴，中央稍长，两侧逐渐收至耳后。
    for (let i = -3; i <= 3; i++) {
      const t = i / 3
      const side = t * t
      lock(
        [
          [t * 34, 919, -55 + 13 * side],
          [t * 31, 904 + 5 * side, -48 + 15 * side],
          [t * 27, 894 + 7 * side, -41 + 13 * side],
          [t * 23, 884 + 10 * side, -34 + 12 * side],
        ],
        5,
        7,
        true,
        3,
      )
    }
  }
  // 少量反光细发沿偏分的弧线绕向两侧，在硬发片与发束之间保留渐变的发际线。
  if (male) {
    lock(
      [
        [-6, 992, 34],
        [-18, 987, 46],
        [-28, 971, 55],
        [-36, 960, 45],
        [-41, 939, 30],
      ],
      13,
      11,
      true,
      4,
    )
    lock(
      [
        [-8, 966, 57],
        [-14, 963, 61],
        [-22, 957, 55],
        [-32, 947, 42],
      ],
      14,
      5,
      true,
      3,
    )
    lock(
      [
        [-24, 977, 45],
        [-16, 971, 59],
        [-8, 967, 62],
        [3, 966, 64],
        [13, 960, 63],
        [22, 951, 58],
      ],
      13,
      5,
      true,
      3,
    )
    lock(
      [
        [8, 997, 22],
        [-9, 989, 45],
        [-23, 972, 53],
        [-33, 950, 48],
        [-38, 939, 39],
      ],
      12,
      8,
      false,
      3,
    )
    lock(
      [
        [-6, 986, 48],
        [12, 980, 56],
        [24, 970, 53],
        [37, 952, 41],
        [42, 939, 24],
      ],
      10,
      6,
      true,
      3,
    )
  } else {
    lock(
      [
        [-4, 976, 51],
        [7, 966, 56],
        [17, 958, 55],
        [26, 950, 51],
        [34, 937, 45],
      ],
      6,
      4,
      true,
      3,
    )
    lock(
      [
        [33, 936, 43],
        [38, 919, 36],
        [38, 901, 31],
        [36, 883, 22],
        [38, 864, 10],
      ],
      6,
      4,
      true,
      3,
    )
    lock(
      [
        [-33, 942, 41],
        [-40, 917, 37],
        [-43, 890, 31],
        [-43, 863, 24],
        [-43, 844, 9],
      ],
      5,
      6,
      true,
      3,
    )
  }
  // 贴近头顶轮廓补一层半透明细发。发根藏在偏分内，越过颅顶后弯回主发网。
  for (const k of [-1, 1]) {
    const top = male ? 1003 : 998
    lock(
      [
        [-4, top - 1, 3],
        [7 * k - 2, top + 2, 2],
        [19 * k - 1, top - 2, 1],
        [33 * k, top - 11, 5],
        [43 * k, top - 23, 7],
        [48 * k, 957, 10],
      ],
      5, 6, true, 3, true,
    )
    // 碎发顺额角落向耳前，打散发片在面颊一侧留下的直边。
    lock(
      [
        [k * 24, 960, 49],
        [k * 30, 949, 46],
        [k * 35, 934, 41],
        [k * 37, 922, 34],
        [k * 40, male ? 914 : 895, male ? 17 : 30],
      ],
      5, 4.5, true, 3,
    )
  }
  return { pts: Float32Array.from(values), count: values.length / 13 }
}
