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
const PRODUCTION_WEBHOOK_ORIGIN = 'https://internal-management-system-sanghaio.vercel.app'

type VerifiedRecord = { id: string; code: string; amount: number; receivedAt: string; rawText: string }
const recentCredits: VerifiedRecord[] = []
let lastWebhookDebug: { receivedAt: string; rawPreview: string; matched: boolean; amount: number | null; codes: string[] } | null = null

function resolveWebhookOrigin(request: NextRequest): string {
  const configured = process.env.POS_PUBLIC_WEBHOOK_ORIGIN?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  const origin = publicRequestOrigin(request)
  // Vercel preview URLs (`*-<hash>.vercel.app` or `*-sanghaiovernight-*.vercel.app`) are behind
  // Vercel SSO Protection and return 401 to external Android phones! Always prefer production alias.
  if (/\.vercel\.app$/i.test(new URL(origin).hostname) && origin !== PRODUCTION_WEBHOOK_ORIGIN) {
    return PRODUCTION_WEBHOOK_ORIGIN
  }
  return origin
}

function rememberCredit(record: VerifiedRecord) {
  const cutoff = Date.now() - 30 * 60 * 1000
  while (recentCredits.length > 0 && Date.parse(recentCredits[0].receivedAt) < cutoff) {
    recentCredits.shift()
  }
  recentCredits.push(record)
  if (recentCredits.length > 100) recentCredits.shift()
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
              payload: { id: record.id, code: record.code, amount: record.amount, receivedAt: record.receivedAt },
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

  // 2. Also persist into optional `pos_payment_signals` table if present
  if (record.code) {
    try {
      await (supabase as any).from('pos_payment_signals').upsert({
        transfer_code: record.code,
        amount: record.amount,
        raw_text: record.rawText.slice(0, 500),
        received_at: record.receivedAt,
      })
    } catch {}
  }
}

/**
 * GET /api/webhooks/vcb
 * - `?setup=1`: returns the public production Android webhook URL (never a SSO-blocked preview URL) + last webhook diagnostic.
 * - `?check=SHxxxxx&amount=60000&since=<ms>`: checks if a matching transfer arrived.
 */
export async function GET(request: NextRequest) {
  const authenticated = validSession(request.cookies.get(SESSION_COOKIE)?.value)
  if (!authenticated) {
    return NextResponse.json({ error: 'Phiên đã khóa. Vui lòng đăng nhập.' }, { status: 401, headers: NO_STORE })
  }

  const search = request.nextUrl.searchParams
  if (search.get('setup') === '1') {
    const origin = resolveWebhookOrigin(request)
    const secret = getBankWebhookSecret()
    const webhookUrl = `${origin}/api/webhooks/vcb?key=${encodeURIComponent(secret)}`
    let resolvedLastWebhook = lastWebhookDebug
    if (!resolvedLastWebhook) {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL
      const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
      if (url && key) {
        try {
          const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
          const { data } = await (supabase as any)
            .from('pos_payment_signals')
            .select('transfer_code, amount, raw_text, received_at')
            .order('received_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          if (data) {
            resolvedLastWebhook = {
              receivedAt: String(data.received_at),
              rawPreview: String(data.raw_text || '').replace(/\s+/g, ' ').trim().slice(0, 140),
              matched: true,
              amount: Number(data.amount) || null,
              codes: data.transfer_code ? [String(data.transfer_code)] : [],
            }
          }
        } catch {}
      }
    }
    return NextResponse.json(
      { ok: true, webhookUrl, secret, newCode: createPaymentTransferCode(), lastWebhook: resolvedLastWebhook },
      { headers: NO_STORE },
    )
  }

  const checkCode = search.get('check')?.trim().toUpperCase() || ''
  const expectedAmount = Number(search.get('amount') ?? 0)
  const sinceMs = Number(search.get('since') ?? 0)

  if (!isValidPaymentTransferCode(checkCode)) {
    return NextResponse.json({ ok: true, newCode: createPaymentTransferCode() }, { headers: NO_STORE })
  }

  // Match either exact transfer code OR exact amount received after this modal opened (when customer cleared transfer note)
  const matchedMem = [...recentCredits].reverse().find((item) => {
    if (item.code && item.code === checkCode) return true
    if (!item.code && expectedAmount > 0 && item.amount === expectedAmount && sinceMs > 0 && Date.parse(item.receivedAt) >= sinceMs - 5000) {
      return true
    }
    return false
  })

  if (matchedMem) {
    return NextResponse.json(
      { ok: true, verified: true, payment: { id: matchedMem.id, code: matchedMem.code || checkCode, amount: matchedMem.amount, receivedAt: matchedMem.receivedAt } },
      { headers: NO_STORE },
    )
  }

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
          { ok: true, verified: true, payment: { id: data.transfer_code, code: data.transfer_code, amount: Number(data.amount), receivedAt: data.received_at } },
          { headers: NO_STORE },
        )
      }
    } catch {}
  }

  return NextResponse.json({ ok: true, verified: false, lastWebhook: lastWebhookDebug }, { headers: NO_STORE })
}

/**
 * POST /api/webhooks/vcb
 * Receives forwarded VCB Digibank balance notifications from Android (MacroDroid)
 * in ANY format (plain text `text/plain`, raw unescaped JSON, form-urlencoded, or query params).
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

  // Also check query parameter `?text=...` in case user puts notification in URL query
  const queryText = request.nextUrl.searchParams.get('text') ?? ''
  const combinedRaw = [rawBody, queryText].filter(Boolean).join(' ')

  let payload: unknown = combinedRaw
  const contentType = request.headers.get('content-type') ?? ''
  if (contentType.includes('application/x-www-form-urlencoded') && rawBody) {
    const form = new URLSearchParams(rawBody)
    payload = Object.fromEntries(form.entries())
  } else if (rawBody.trim().startsWith('{')) {
    try {
      payload = JSON.parse(rawBody)
    } catch {
      // Important: if MacroDroid substituted unescaped newlines or quotes inside {"text":"..."},
      // JSON.parse throws, so we gracefully fall back to parsing rawBody as plain text!
      payload = combinedRaw
    }
  }

  const bodySecret =
    payload && typeof payload === 'object' ? (payload as Record<string, unknown>).secret ?? (payload as Record<string, unknown>).key : undefined
  if (!sessionAuthenticated && !secretAuthenticated && !webhookSecretMatches(bodySecret)) {
    return NextResponse.json({ error: 'Mã xác thực Webhook không hợp lệ.' }, { status: 401, headers: NO_STORE })
  }

  const receivedAt = new Date().toISOString()
  const parsed = parseBankNotification(payload)
  lastWebhookDebug = {
    receivedAt,
    rawPreview: combinedRaw.replace(/\s+/g, ' ').trim().slice(0, 140),
    matched: Boolean(parsed),
    amount: parsed?.amount ?? null,
    codes: parsed?.codes ?? [],
  }

  if (!parsed) {
    return NextResponse.json({ ok: true, matched: false, reason: 'ignored_non_credit_or_unparseable' }, { headers: NO_STORE })
  }

  const targetCodes = parsed.codes.length ? parsed.codes : ['']
  for (const code of targetCodes) {
    const record: VerifiedRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      code,
      amount: parsed.amount,
      receivedAt,
      rawText: parsed.rawText,
    }
    rememberCredit(record)
    await broadcastAndPersistPayment(record)
  }

  return NextResponse.json(
    { ok: true, matched: true, amount: parsed.amount, codes: parsed.codes, receivedAt },
    { headers: NO_STORE },
  )
}
