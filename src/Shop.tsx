import React, { useState } from 'react'
import { View, Text, Image } from 'react-native'

import { covers } from './media'
import { Hit, ItemImage, ItemLine, Btn, Choice, Field, Link, Title, Toggle, ui, green, red } from './ui'
import { quoteRows, similar, sizes, styles, modes, yuan, type Garment, type Criteria } from './engine'
export function Filters({
  q,
  set,
  refImage,
  pins,
  unlock,
  submit,
  pickOwn,
  notify,
}: {
  q: Criteria
  set: (q: Criteria) => void
  refImage: () => void
  pins: Garment[]
  unlock: (x: Garment) => void
  submit: () => void
  pickOwn: () => void
  notify: string
}) {
  const change = (key: keyof Criteria) => (value: any) => set({ ...q, [key]: value })
  return (
    <View style={ui.stack}>
      <Title text="找搭配" extra={<Link text="参考图搭配" on={refImage} />} />
      <View style={ui.block}>
        <Text style={ui.h}>从哪里挑衣服</Text>
        <Choice options={modes} value={q.mode} on={change('mode')} />
        {pins.map((p) => (
          <ItemLine
            g={p}
            key={p.id}
            on={() => unlock(p)}
            extra={<Link text="解锁" on={() => unlock(p)} />}
          />
        ))}
        {q.mode !== '全新购搭' && <Link text="从衣柜选一件锁定  ›" on={pickOwn} />}
        {q.mode !== '我的衣柜' && (
          <Field
            label="新增预算（元）"
            value={q.budget}
            on={change('budget')}
            numeric
            placeholder="不限"
          />
        )}
      </View>
      <View style={ui.block}>
        <Text style={ui.h}>偏好风格</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {styles.map((s, index) => (
            <Hit
              label={s}
              key={s}
              selected={q.style === s}
              on={() => change('style')(s)}
              style={{ flex: 1, gap: 6, alignItems: 'center' }}
            >
              <View
                style={{
                  width: '100%',
                  aspectRatio: 0.73,
                  borderWidth: 2.5,
                  borderColor: q.style === s ? green : 'transparent',
                  padding: 2,
                  borderRadius: 17,
                }}
              >
                <Image
                  source={covers[[0, 4, 2, 3, 1][index]]}
                  resizeMode="cover"
                  style={{ width: '100%', height: '100%', borderRadius: 13 }}
                />
              </View>
              <Text
                style={{
                  color: q.style === s ? green : '#697367',
                  fontWeight: q.style === s ? '600' : '400',
                  fontSize: 13,
                }}
              >
                {s}
              </Text>
            </Hit>
          ))}
        </View>
        {q.preferColors.length > 0 && (
          <Link
            text={'参考色 · ' + q.preferColors.join('、') + '  ×'}
            on={() => change('preferColors')([])}
          />
        )}
        <Text style={ui.sub}>穿着场景</Text>
        <Choice options={['通勤', '周末', '约会', '出游']} value={q.scene} on={change('scene')} />
        <Text style={ui.sub}>今日体感</Text>
        <Choice
          options={['偏冷', '舒适', '炎热']}
          value={q.temp}
          on={(t) => set({ ...q, temp: t, coat: t === '偏冷' })}
        />
      </View>
      <View style={ui.block}>
        <Text style={ui.h}>选择品类</Text>
        <Choice options={['不限', '男装', '女装']} value={q.gender} on={change('gender')} />
        <Choice options={['上下装', '连衣裙']} value={q.dress} on={change('dress')} />
        <View style={[ui.row, { gap: 25, paddingVertical: 5 }]}>
          <Toggle text="搭外套" on={() => change('coat')(!q.coat)} active={q.coat} />
          <Toggle text="配包袋" on={() => change('bag')(!q.bag)} active={q.bag} />
        </View>
        <Field
          label="排除面料（留空不限，填写后也排除成分未知的单品）"
          value={q.avoid}
          on={change('avoid')}
          placeholder="例如 羊毛、牛皮"
        />
      </View>
      {!!notify && <Text style={{ color: red }}>{notify}</Text>}
      <Btn on={submit}>生成搭配</Btn>
      <Text style={ui.sub}>商品与报价均为本地示例。可在结果中锁定、替换单品并逐件核价。</Text>
    </View>
  )
}
export function Pricing({
  tryItem,
  g,
  back,
  open,
  replace,
  canSwap,
  lock,
  locked,
  edit,
  laundry,
  remove,
  add,
  notify,
}: {
  tryItem: () => void
  g: Garment
  back: () => void
  open: (x: Garment) => void
  replace: (x: Garment) => void
  canSwap: boolean
  lock: () => void
  locked: boolean
  edit: () => void
  laundry: () => void
  remove: () => void
  add: () => void
  notify: (s: string) => void
}) {
  const [size, select] = useState(g.size || sizes(g)[g.slot === '包袋' ? 0 : 2]),
    [confirm, setConfirm] = useState(false)
  const rows = quoteRows(g, size)
  return (
    <View style={ui.stack}>
      <Title text={g.owned ? '我的单品' : '单品比价'} back={back} />
      <ItemImage g={g} style={{ height: 245, width: '100%', padding: 23 }} />
      <View style={{ gap: 6 }}>
        <View style={ui.between}>
          <Text style={ui.h}>{g.name}</Text>
          <Text style={ui.h}>{g.owned ? (g.laundry ? '在洗' : '已拥有') : yuan(g.price)}</Text>
        </View>
        <Text style={ui.sub}>{[g.slot, g.color, g.fabric, g.source].join(' · ')}</Text>
      </View>
      <Btn on={tryItem} disabled={g.laundry}>
        3D 试穿这件
      </Btn>
      {g.owned ? (
        <>
          <View style={ui.row}>
            <Btn style={ui.flex} on={lock} disabled={g.laundry}>
              {locked ? '取消锁定' : '用这件搭配'}
            </Btn>
            <Btn alt on={edit}>
              编辑
            </Btn>
            <Btn alt on={laundry}>
              {g.laundry ? '恢复可穿' : '标记在洗'}
            </Btn>
          </View>
          <Text style={ui.sub}>衣柜照片不能单凭外观判定同款。下面仅展示相似的样例商品。</Text>
        </>
      ) : (
        <>
          <View style={ui.row}>
            <Btn style={ui.flex} on={lock}>
              {locked ? '解锁这件' : '锁定搭配'}
            </Btn>
            <Btn alt on={add}>
              我有这件
            </Btn>
          </View>
          {canSwap && <Btn on={() => replace(g)}>替换到当前搭配</Btn>}
          <View style={ui.block}>
            <Text style={ui.h}>同款报价 · 演示</Text>
            <Text style={ui.sub}>
              模拟款号 DY-{100 + Number(g.id.slice(1))} · {g.color} · 单件装 · 默认地区
            </Text>
            <Choice
              options={sizes(g)}
              value={size}
              on={(v) => {
                select(v)
                setConfirm(false)
              }}
            />
            {rows.map((r) => (
              <View key={r.shop} style={ui.between}>
                <View style={ui.flex}>
                  <Text style={ui.t}>
                    {r.shop} · {r.size}
                  </Text>
                  <Text style={ui.sub}>
                    {yuan(r.base)}
                    {r.discount ? ' − 券 ' + yuan(r.discount) : ''}
                    {r.freight === null
                      ? ' · 运费待定'
                      : r.freight
                        ? ' + 运费 ' + yuan(r.freight)
                        : ' · 包邮'}
                  </Text>
                </View>
                <Text style={{ color: r.net == null ? red : green, fontWeight: '600' }}>
                  {r.net === null ? (r.size !== size ? '规格不同' : '暂不可比') : yuan(r.net)}
                </Text>
              </View>
            ))}
            <Btn on={() => (confirm ? notify('模拟购买流程已完成，没有下单或扣款') : setConfirm(true))}>
              {confirm ? '确认模拟跳转' : '核价 · 样例店 A'}
            </Btn>
            {confirm && (
              <Text style={ui.sub}>
                已重新计算样例报价，{size} 码 {yuan(rows[0].net!)}。真实渠道授权前仅演示，不会实际购买。
              </Text>
            )}
          </View>
        </>
      )}
      <Text style={ui.h}>相似款 · 单独比较</Text>
      {similar(g)
        .slice(0, 5)
        .map((item) => (
          <ItemLine key={item.id} g={item} on={() => open(item)} />
        ))}
      {g.owned && (
        <Btn alt danger on={remove}>
          从衣柜删除
        </Btn>
      )}
    </View>
  )
}
