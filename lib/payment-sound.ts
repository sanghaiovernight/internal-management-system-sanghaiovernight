'use client'

/**
 * Plays a crisp two-tone POS payment chime via Web Audio API and announces
 * the received Vietnamese Dong amount on the computer speaker via SpeechSynthesis.
 */
export function announceVerifiedPayment(amount: number) {
  if (typeof window === 'undefined') return

  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (AudioCtx) {
      const ctx = new AudioCtx()
      const now = ctx.currentTime
      const notes = [
        { freq: 880, start: 0, duration: 0.14 },
        { freq: 1318.5, start: 0.13, duration: 0.32 },
      ]
      for (const note of notes) {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(note.freq, now + note.start)
        gain.gain.setValueAtTime(0.001, now + note.start)
        gain.gain.exponentialRampToValueAtTime(0.28, now + note.start + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.001, now + note.start + note.duration)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now + note.start)
        osc.stop(now + note.start + note.duration + 0.02)
      }
      window.setTimeout(() => {
        void ctx.close().catch(() => {})
      }, 900)
    }
  } catch {}

  try {
    if ('speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined') {
      window.speechSynthesis.cancel()
      const cleanAmount = Math.round(amount).toLocaleString('vi-VN')
      const utterance = new SpeechSynthesisUtterance(`Ting ting! Đã nhận ${cleanAmount} đồng`)
      utterance.lang = 'vi-VN'
      utterance.rate = 1.05
      utterance.pitch = 1
      const voices = window.speechSynthesis.getVoices()
      const viVoice = voices.find((voice) => voice.lang?.toLowerCase().startsWith('vi'))
      if (viVoice) utterance.voice = viVoice
      window.setTimeout(() => {
        try {
          window.speechSynthesis.speak(utterance)
        } catch {}
      }, 280)
    }
  } catch {}
}
