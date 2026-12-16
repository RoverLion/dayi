import React from 'react'
import {
  Pressable,
  Text,
  View,
  TextInput,
  StyleSheet,
  Image,
  Platform,
  type ViewStyle,
  type StyleProp,
  type TextStyle,
} from 'react-native'
import { ArrowLeft, ChevronRight, Check } from 'lucide-react-native'
import { art } from './media'
import { yuan, type Garment } from './engine'

export const ink = '#303d34',
  green = '#52755b',
  paper = '#fcfbf6',
  fog = '#edf1e8',
  subtle = '#667365',
  red = '#a64b33'
export const ui = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  wrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  t: { color: ink, fontSize: 15, lineHeight: 23 },
  big: { color: ink, fontSize: 25, fontWeight: '600', letterSpacing: 1 },
  h: { color: ink, fontSize: 17, fontWeight: '600', lineHeight: 26 },
  sub: { color: subtle, fontSize: 13, lineHeight: 21 },
  tile: {
    backgroundColor: fog,
    borderRadius: 16,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  block: {
    padding: 18,
    backgroundColor: '#fffffc',
    borderWidth: 1,
    borderColor: '#eeefe7',
    borderRadius: 22,
    gap: 15,
  },
  input: {
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 12,
    fontSize: 15,
    lineHeight: 22,
    color: ink,
    backgroundColor: '#f5f5ee',
    minHeight: 46,
  },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: '#d8dcd6' },
  stack: { gap: 17 },
  flex: { flex: 1, minWidth: 0 },
  chip: {
    paddingVertical: 9,
    paddingHorizontal: 13,
    borderRadius: 25,
    backgroundColor: '#f5f5f0',
    minHeight: 38,
    justifyContent: 'center',
  },
  btn: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: 18,
    borderRadius: 30,
    gap: 7,
  },
  icon: { width: 42, height: 42, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  serif: { fontFamily: Platform.select({ ios: 'Georgia', android: 'serif', web: 'Georgia, serif' }) },
})
export function Hit({
  label,
  children,
  on,
  style,
  disabled = false,
  selected,
}: {
  label: string
  children: React.ReactNode
  on: () => void
  style?: StyleProp<ViewStyle>
  disabled?: boolean
  selected?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={on}
      style={({ pressed }) => [
        style,
        { opacity: disabled ? 0.45 : pressed ? 0.8 : 1, transform: pressed ? [{ scale: 0.985 }] : [] },
      ]}
    >
      {children}
    </Pressable>
  )
}
export function Btn({
  children,
  on,
  alt = false,
  danger = false,
  icon,
  disabled,
  style,
}: {
  children: string
  on: () => void
  alt?: boolean
  danger?: boolean
  icon?: React.ReactNode
  disabled?: boolean
  style?: StyleProp<ViewStyle>
}) {
  return (
    <Hit
      label={children}
      on={on}
      disabled={disabled}
      style={[ui.btn, { backgroundColor: alt ? fog : danger ? red : green }, style]}
    >
      {icon}
      <Text
        style={{ fontSize: 15, fontWeight: '600', color: danger && alt ? red : alt ? green : 'white' }}
      >
        {children}
      </Text>
    </Hit>
  )
}
export function Title({
  text,
  back,
  extra,
}: {
  text: string
  back?: () => void
  extra?: React.ReactNode
}) {
  return (
    <View style={ui.between}>
      <View style={[ui.row, ui.flex]}>
        {back && (
          <Hit label="返回" on={back} style={[ui.icon, { backgroundColor: fog }]}>
            <ArrowLeft color={ink} size={20} />
          </Hit>
        )}
        <Text style={[ui.big, { fontSize: back ? 22 : 27 }]}>{text}</Text>
      </View>
      {extra}
    </View>
  )
}
export function Choice<T extends string>({
  options,
  value,
  on,
}: {
  options: readonly T[]
  value: string
  on: (x: T) => void
}) {
  return (
    <View style={ui.wrap}>
      {options.map((t) => (
        <Hit
          key={t}
          on={() => on(t)}
          label={t}
          selected={value === t}
          style={[ui.chip, value === t && { backgroundColor: '#dfebd9' }]}
        >
          <Text
            style={{
              fontSize: 14,
              fontWeight: value === t ? '600' : '400',
              color: value === t ? '#365c3f' : '#687168',
            }}
          >
            {t}
          </Text>
        </Hit>
      ))}
    </View>
  )
}
export function Field({
  label,
  value,
  on,
  numeric = false,
  placeholder,
  style,
}: {
  label: string
  value: string
  on: (x: string) => void
  numeric?: boolean
  placeholder?: string
  style?: StyleProp<ViewStyle>
}) {
  return (
    <View style={[{ gap: 7 }, style]}>
      <Text style={ui.sub}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        placeholder={placeholder}
        placeholderTextColor="#8a8c85"
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        maxLength={numeric ? 8 : 48}
        style={ui.input}
        onChangeText={on}
      />
    </View>
  )
}
export function Link({ text, on, style }: { text: string; on: () => void; style?: TextStyle }) {
  return (
    <Hit label={text} on={on} style={{ minHeight: 36, justifyContent: 'center' }}>
      <Text style={[ui.t, { fontWeight: '600', color: green, fontSize: 14 }, style]}>{text}</Text>
    </Hit>
  )
}
export function Toggle({ text, on, active }: { text: string; on: () => void; active: boolean }) {
  return (
    <Hit label={text} on={on} selected={active} style={ui.row}>
      <View
        style={{
          width: 21,
          height: 21,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: active ? green : '#b2bbb4',
          backgroundColor: active ? green : 'white',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {active && <Check size={16} color="white" />}
      </View>
      <Text style={ui.t}>{text}</Text>
    </Hit>
  )
}
export function ItemImage({ g, style }: { g: Garment; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[ui.tile, style]}>
      <Image source={art(g)} resizeMode="contain" style={{ width: '100%', height: '100%' }} />
    </View>
  )
}
export function ItemLine({
  g,
  on,
  info,
  extra,
}: {
  g: Garment
  on: () => void
  info?: string
  extra?: React.ReactNode
}) {
  return (
    <View style={ui.row}>
      <Hit label={g.name} on={on} style={[ui.flex, ui.row]}>
        <ItemImage g={g} style={{ width: 70, height: 75, padding: 8, borderRadius: 12 }} />
        <View style={[ui.flex, { gap: 5 }]}>
          <Text numberOfLines={1} style={[ui.t, { fontWeight: '600' }]}>
            {g.name}
          </Text>
          <Text style={ui.sub}>
            {info ?? [g.color, g.fabric, g.owned ? '已拥有' : yuan(g.price)].join(' · ')}
          </Text>
        </View>
        {!extra && <ChevronRight color={subtle} size={17} />}
      </Hit>
      {extra}
    </View>
  )
}
