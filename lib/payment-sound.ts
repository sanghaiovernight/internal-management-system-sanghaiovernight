'use client'

let sharedAudioCtx: AudioContext | null = null

function getUnlockedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return null
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx()
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {})
  }
  return sharedAudioCtx
}

/**
 * Call on user gesture (e.g. opening PaymentModal or switching to Transfer tab)
 * so Chrome/Edge allows automatic chime + MP3 playback when the webhook arrives seconds later.
 */
export function primePaymentAudio() {
  try {
    getUnlockedAudioContext()
  } catch {}
}

/**
 * Synthesizes a bright metallic two-stroke "Ting-Ting!" bell chime (no spoken "ting ting").
 */
function playTingTingBell(ctx: AudioContext): number {
  const now = ctx.currentTime
  const strikes = [
    { start: 0.0, baseFreq: 1318.51, duration: 0.42 }, // E6 ("Ting")
    { start: 0.22, baseFreq: 1760.0, duration: 0.65 }, // A6 ("Ting!")
  ]

  for (const strike of strikes) {
    // Fundamental + harmonic overtone for crisp bell resonance like KiotViet speaker
    for (const [ratio, peakGain] of [
      [1, 0.34],
      [2.0, 0.12],
      [3.01, 0.05],
    ] as const) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(strike.baseFreq * ratio, now + strike.start)

      gain.gain.setValueAtTime(0.0001, now + strike.start)
      gain.gain.exponentialRampToValueAtTime(peakGain, now + strike.start + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + strike.start + strike.duration)

      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + strike.start)
      osc.stop(now + strike.start + strike.duration + 0.02)
    }
  }

  return 560 // ms delay before voice starts right after the second bell strike
}

function fallbackBrowserVoice(phrase: string) {
  try {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(phrase)
    utterance.lang = 'vi-VN'
    utterance.rate = 1.03
    utterance.pitch = 1
    const voices = window.speechSynthesis.getVoices()
    // Prefer Google Vietnamese voice (Northern accent) over Microsoft HoaiMy/An (Southern accent)
    const preferred =
      voices.find((v) => v.lang?.toLowerCase().startsWith('vi') && /google/i.test(v.name)) ??
      voices.find((v) => v.lang?.toLowerCase().startsWith('vi') && !/hoaimy|hoài my/i.test(v.name)) ??
      voices.find((v) => v.lang?.toLowerCase().startsWith('vi'))
    if (preferred) utterance.voice = preferred
    window.speechSynthesis.speak(utterance)
  } catch {}
}

/**
 * Plays a real metallic "Ting-Ting!" bell sound followed by Northern Vietnamese voice
 * reading "Thanh toán thành công <số tiền> đồng" (KiotViet POS style).
 */
export function announceVerifiedPayment(amount: number) {
  if (typeof window === 'undefined') return

  const cleanAmount = Math.max(0, Math.round(amount))
  const phrase = `Thanh toán thành công ${cleanAmount.toLocaleString('vi-VN')} đồng`

  let voiceDelayMs = 500
  try {
    const ctx = getUnlockedAudioContext()
    if (ctx) {
      voiceDelayMs = playTingTingBell(ctx)
    }
  } catch {}

  window.setTimeout(() => {
    try {
      const audio = new Audio(`/api/tts?amount=${encodeURIComponent(String(cleanAmount))}`)
      audio.preload = 'auto'
      const playPromise = audio.play()
      if (playPromise !== undefined) {
        playPromise.catch(() => {
          fallbackBrowserVoice(phrase)
        })
      }
      audio.onerror = () => {
        fallbackBrowserVoice(phrase)
      }
    } catch {
      fallbackBrowserVoice(phrase)
    }
  }, voiceDelayMs)
}
