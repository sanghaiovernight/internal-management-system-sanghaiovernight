import { NextRequest, NextResponse } from 'next/server'
import { SESSION_COOKIE, validSession } from '@/lib/auth-session'

export const runtime = 'nodejs'

const NO_STORE = { 'Cache-Control': 'no-store' }

/**
 * GET /api/tts?amount=60000
 * Generates clear Northern Vietnamese ("chị Google" Hà Nội standard) MP3 speech
 * for POS payment confirmation, e.g. "Thanh toán thành công 60.000 đồng",
 * so Windows/Edge never defaults to the Southern Microsoft Hoài My / An voice.
 */
export async function GET(request: NextRequest) {
  if (!validSession(request.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: 'Phiên đã khóa.' }, { status: 401, headers: NO_STORE })
  }

  const rawAmount = Number(request.nextUrl.searchParams.get('amount') ?? 0)
  if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 10_000_000_000) {
    return NextResponse.json({ error: 'Số tiền không hợp lệ.' }, { status: 400, headers: NO_STORE })
  }

  const formattedAmount = Math.round(rawAmount).toLocaleString('vi-VN')
  const phrase = `Thanh toán thành công ${formattedAmount} đồng`
  const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(phrase)}&tl=vi&client=tw-ob&ttsspeed=1`

  try {
    const upstream = await fetch(ttsUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Referer: 'https://translate.google.com/',
      },
      signal: AbortSignal.timeout(5000),
    })

    if (!upstream.ok) {
      return NextResponse.json({ error: 'Không tải được âm thanh.' }, { status: 502, headers: NO_STORE })
    }

    const audioBuffer = await upstream.arrayBuffer()
    return new NextResponse(audioBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'private, max-age=86400',
      },
    })
  } catch {
    return NextResponse.json({ error: 'Lỗi kết nối dịch vụ giọng đọc.' }, { status: 502, headers: NO_STORE })
  }
}
