import React, { useEffect, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { green, ink } from './ui'

export type LocalJob = { id: string; started: number; queued: boolean }
type Progress = {
  stage: 'waiting' | 'identity' | 'encoding' | 'denoising' | 'decoding' | 'finishing'
  step: number
  total: number
}

export function createJob(): LocalJob {
  const random = crypto.getRandomValues(new Uint8Array(16))
  const id = Array.from(random, (n) => n.toString(16).padStart(2, '0')).join('')
  return { id, started: Date.now(), queued: false }
}

export function LocalProgress({ job, inline = false }: { job: LocalJob; inline?: boolean }) {
  const [seconds, setSeconds] = useState(() => Math.floor((Date.now() - job.started) / 1000))
  const [info, setInfo] = useState<Progress>()
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - job.started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [job.started])
  useEffect(() => {
    if (job.queued) return
    const ac = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      try {
        const reply = await fetch('/api/local-progress?id=' + job.id, { signal: ac.signal })
        if (reply.ok) {
          const state: Progress = await reply.json()
          if (!ac.signal.aborted && state.stage !== 'waiting') setInfo(state)
        }
      } catch {
        // 进度查询偶尔失败时继续等待原来的生图请求，不重复提交。
      }
      if (!ac.signal.aborted) timer = setTimeout(check, 550)
    }
    timer = setTimeout(check, 300)
    return () => {
      ac.abort()
      clearTimeout(timer)
    }
  }, [job.id, job.queued])
  const phase = job.queued
    ? '排队中'
    : info?.stage === 'identity'
    ? '稳定人物形象'
    : info?.stage === 'encoding'
    ? '解析画面'
    : info?.stage === 'denoising'
    ? '采样 ' + info.step + '/' + info.total
    : info?.stage === 'decoding'
    ? '还原细节'
    : info?.stage === 'finishing'
    ? '正在出图'
    : '准备中'
  // 只计算完成的采样步和解码阶段。尚无回调时使用原生不确定进度。
  const known = !job.queued && info && info.step > 0
  return (
    <View
      pointerEvents="none"
      style={
        inline
          ? { flex: 1, gap: 3, maxWidth: 204 }
          : {
              position: 'absolute',
              left: 11,
              bottom: 10,
              paddingHorizontal: 11,
              paddingVertical: 7,
              borderRadius: 13,
              backgroundColor: '#fffef8f2',
              width: 162,
              gap: 3,
            }
      }
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 12, color: ink, fontWeight: '600' }}>AI · {phase}</Text>
        <Text style={{ fontSize: 12, color: green, fontVariant: ['tabular-nums'] }}>
          {seconds} 秒
        </Text>
      </View>
      {Platform.OS === 'web' && (
        <progress
          aria-label="本机 AI 生图进度"
          aria-valuetext={phase}
          max={known ? info.total + 1 : 1}
          value={known ? info.step + Number(info.stage === 'finishing') : undefined}
          style={{ accentColor: green, width: '100%', height: 8, display: 'block' }}
        />
      )}
    </View>
  )
}
