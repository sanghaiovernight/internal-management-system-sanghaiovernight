import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { SESSION_COOKIE, validSession } from '@/lib/auth-session'
import { sameOriginRequest, publicRequestOrigin } from '@/lib/request-origin'
import {
  createPaymentTransferCode,
  getBankWebhookSecret,
  isValidPaymentTransferCode,
  parseBankNotification,
  webhookSecretMatches,
} from '@/lib/payment-verify'

export const runtime = 'nodejs'

const NO_STORE = { 'Cache-Control': 'no-store' }

type VerifiedRecord = { code: string; amount: number; receivedAt: string; rawText: string }
const recentVerified = new Map<string, VerifiedRecord>()

function rememberVerified(record: VerifiedRecord) {
  const cutoff = Date.now() - 30 * 60 * 1000
  for (const [key, item] of recentVerified.entries()) {
    if (Date.parse(item.receivedAt) < cutoff) recentVerified.delete(key)
  }
  recentVerified.set(record.code, record)
}

async function broadcastAndPersistPayment(record: VerifiedRecord) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return

  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

  // 1. Broadcast over Supabase Realtime so any open POS screen hears & verifies immediately (<1s)
  try {
    await new Promise<void>((resolve) => {
      const channel = supabase.channel('pos-vcb-payment')
      const timeout = setTimeout(() => {
        void supabase.removeChannel(channel)
        resolve()
      }, 2500)
      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          try {
            await channel.send({
              type: 'broadcast',
              event: 'vcb-credit',
              payload: { code: record.code, amount: record.amount, receivedAt: record.receivedAt },
            })
          } catch {}
          clearTimeout(timeout)
          void supabase.removeChannel(channel)
          resolve()
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          clearTimeout(timeout)
          void supabase.removeChannel(channel)
          resolve()
        }
      })
    })
  } catch {}

  // 2. Also persist into optional `pos_payment_signals` table if present (cross-instance serverless fallback)
  try {
    await (supabase as any).from('pos_payment_signals').upsert({
      transfer_code: record.code,
      amount: record.amount,
      raw_text: record.rawText.slice(0, 500),
      received_at: record.receivedAt,
    })
  } catch {}
}

/**
 * GET /api/webhooks/vcb
 * - With `?check=SHxxxxx` (authenticated POS session): returns whether that transfer code was paid,
 *   plus a freshly generated code when `?newCode=1`.
 * - With `?setup=1` (authenticated POS session): returns the ready-to-copy Android webhook URL & secret
 *   for MacroDroid / Notification Forwarder.
 */
export async function GET(request: NextRequest) {
  const authenticated = validSession(request.cookies.get(SESSION_COOKIE)?.value)
  if (!authenticated) {
    return NextResponse.json({ error: 'Phiên đã khóa. Vui lòng đăng nhập.' }, { status: 401, headers: NO_STORE })
  }

  const search = request.nextUrl.searchParams
  if (search.get('setup') === '1') {
    const origin = publicRequestOrigin(request)
    const secret = getBankWebhookSecret()
    const webhookUrl = `${origin}/api/webhooks/vcb?key=${encodeURIComponent(secret)}`
    return NextResponse.json({ ok: true, webhookUrl, secret, newCode: createPaymentTransferCode() }, { headers: NO_STORE })
  }

  const checkCode = search.get('check')?.trim().toUpperCase() || ''
  if (!isValidPaymentTransferCode(checkCode)) {
    return NextResponse.json({ ok: true, newCode: createPaymentTransferCode() }, { headers: NO_STORE })
  }

  const mem = recentVerified.get(checkCode)
  if (mem) {
    return NextResponse.json({ ok: true, verified: true, payment: { code: mem.code, amount: mem.amount, receivedAt: mem.receivedAt } }, { headers: NO_STORE })
  }

  // Optional Supabase table check if running across multiple serverless instances
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (url && key) {
    try {
      const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
      const { data } = await (supabase as any)
        .from('pos_payment_signals')
        .select('transfer_code, amount, received_at')
        .eq('transfer_code', checkCode)
        .maybeSingle()
      if (data && Number(data.amount) > 0) {
        return NextResponse.json(
          { ok: true, verified: true, payment: { code: data.transfer_code, amount: Number(data.amount), receivedAt: data.received_at } },
          { headers: NO_STORE },
        )
      }
    } catch {}
  }

  return NextResponse.json({ ok: true, verified: false }, { headers: NO_STORE })
}

/**
 * POST /api/webhooks/vcb
 * Receives forwarded VCB Digibank balance notifications from the store's Android phone
 * (via MacroDroid / Notification Forwarder) OR an authenticated test trigger from the POS UI.
 */
export async function POST(request: NextRequest) {
  if (Number(request.headers.get('content-length') ?? 0) > 16384) {
    return NextResponse.json({ error: 'Dữ liệu quá lớn.' }, { status: 413, headers: NO_STORE })
  }

  const headerSecret =
    request.headers.get('x-webhook-secret') ??
    request.headers.get('authorization')?.replace(/^(?:Bearer|Apikey)\s+/i, '') ??
    request.nextUrl.searchParams.get('key') ??
    ''

  const sessionAuthenticated = validSession(request.cookies.get(SESSION_COOKIE)?.value) && sameOriginRequest(request)
  const secretAuthenticated = webhookSecretMatches(headerSecret)

  let rawBody = ''
  try {
    rawBody = await request.text()
    if (rawBody.length > 16384) return NextResponse.json({ error: 'Dữ liệu quá lớn.' }, { status: 413, headers: NO_STORE })
  } catch {
    return NextResponse.json({ error: 'Không đọc được nội dung thông báo.' }, { status: 400, headers: NO_STORE })
  }

  let payload: unknown = rawBody
  const contentType = request.headers.get('content-type') ?? ''
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const form = new URLSearchParams(rawBody)
    payload = Object.fromEntries(form.entries())
  } else {
    try {
      payload = JSON.parse(rawBody)
    } catch {
      payload = rawBody
    }
  }

  const bodySecret = payload && typeof payload === 'object' ? (payload as Record<string, unknown>).secret ?? (payload as Record<string, unknown>).key : undefined
  if (!sessionAuthenticated && !secretAuthenticated && !webhookSecretMatches(bodySecret)) {
    return NextResponse.json({ error: 'Mã xác thực Webhook không hợp lệ.' }, { status: 401, headers: NO_STORE })
  }

  const parsed = parseBankNotification(payload)
  if (!parsed) {
    return NextResponse.json({ ok: true, matched: false, reason: 'ignored_non_credit_or_no_code' }, { headers: NO_STORE })
  }
  if (!parsed.accountMatched) {
    return NextResponse.json({ ok: true, matched: false, reason: 'account_mismatch' }, { headers: NO_STORE })
  }

  const receivedAt = new Date().toISOString()
  const records = parsed.codes.map((code) => ({ code, amount: parsed.amount, receivedAt, rawText: parsed.rawText }))
  for (const record of records) {
    rememberVerified(record)
    await broadcastAndPersistPayment(record)
  }

  return NextResponse.json(
    { ok: true, matched: true, amount: parsed.amount, codes: parsed.codes, receivedAt },
    { headers: NO_STORE },
  )
}
