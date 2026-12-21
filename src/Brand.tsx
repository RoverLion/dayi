import React from 'react'
import Svg, { Circle, Ellipse, Path } from 'react-native-svg'
import { View, Text } from 'react-native'
import { ui } from './ui'

export function Daisy({ size = 27, light = false }: { size?: number; light?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40">
      {[0, 60, 120, 180, 240, 300].map((a) => (
        <Ellipse
          key={a}
          cx={20}
          cy={10.4}
          rx={5.9}
          ry={9.3}
          transform={'rotate(' + a + ' 20 20)'}
          fill={light ? '#fefdf7' : '#8da589'}
        />
      ))}
      <Circle cx={20} cy={20} r={5} fill="#efd18c" />
    </Svg>
  )
}
export function Leaves() {
  return (
    <Svg width={34} height={26} viewBox="0 0 40 30">
      <Path
        d="M3 27 C10 16 22 16 35 6 M8 21 L12 11 M19 15 L24 19"
        stroke="#779678"
        fill="none"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <Path
        d="M10 18 Q3 9 15 2 Q18 13 10 18 M20 15 Q16 6 25 3 Q27 9 20 15 M25 12 Q29 3 39 6 Q34 13 25 12 M17 16 Q28 14 31 23 Q21 25 17 16 M8 23 Q17 18 21 26 Q13 30 8 23"
        fill="#9cb39a"
      />
    </Svg>
  )
}
export function Wordmark() {
  return (
    <View style={[ui.row, { gap: 7 }]}>
      <Daisy size={30} />
      <Text
        style={[
          ui.serif,
          { color: '#425d49', fontSize: 29, fontWeight: '600', fontStyle: 'italic', letterSpacing: -1 },
        ]}
      >
        Dayi
      </Text>
      <Text
        style={{ fontSize: 15, fontWeight: '600', letterSpacing: 2, color: '#516858', marginLeft: 1 }}
      >
        搭衣
      </Text>
    </View>
  )
}
