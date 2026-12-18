import React, { useEffect, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { green, ink } from './ui'
import type { LocalJob } from './studioJobs'

type Progress = {
  stage: 'waiting' | 'identity' | 'encoding' | 'denoising' | 'decoding' | 'finishing'
  queued?: boolean
  step: number
  total: number
}

export function LocalProgress({ job, inline = false }: { job: LocalJob; inline?: boolean }) {
  const [seconds, setSeconds] = useState(() => Math.floor((Date.now() - job.started) / 1000))
  const [info, setInfo] = useState<Progress | null>()
  useEffect(() => {
    if (Platform.OS !== 'web') return
    let poll: AbortController | undefined
    let timer: ReturnType<typeof setTimeout>
    let deadline: ReturnType<typeof setTimeout>
    let clock: ReturnType<typeof setInterval>
    const tick = () => setSeconds(Math.floor((Date.now() - job.started) / 1000))
    async function check() {
      const request = new AbortController()
      poll = request
      // 单次查询超时只中断这个 GET，原成图请求仍可完成。
      deadline = setTimeout(() => request.abort(), 3000)
      try {
        const reply = await fetch('/api/local-progress?id=' + job.id, { signal: request.signal })
        if (!reply.ok) throw Error('进度暂不可用')
        const state: Progress = await reply.json()
        // 普通 waiting 表示服务没有确认排队，必须覆盖上一次的 queued 标记。
        if (poll === request) setInfo(state)
      } catch {
        if (poll === request) setInfo(null)
      } finally {
        if (poll === request) {
          clearTimeout(deadline)
          timer = setTimeout(check, 550)
        }
      }
    }
    function stop() {
      poll?.abort()
      poll = undefined
      clearTimeout(deadline)
      clearTimeout(timer)
      clearInterval(clock)
    }
    function resume() {
      stop()
      setInfo(undefined)
      if (document.hidden) return
      tick()
      clock = setInterval(tick, 1000)
      if (job.queued) return
      void check()
    }
    resume()
    document.addEventListener('visibilitychange', resume)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', resume)
    }
  }, [job.id, job.started, job.queued])
  const phase =
    job.queued || info?.queued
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
                : info === null ? '进度暂不可用' : '准备中'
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
