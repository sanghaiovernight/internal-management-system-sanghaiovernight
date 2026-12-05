import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'

export const PAYMENT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

export function createPaymentTransferCode(prefix = 'SH', length = 5): string {
  let suffix = ''
  for (let i = 0; i < length; i++) {
    suffix += PAYMENT_CODE_ALPHABET[randomInt(0, PAYMENT_CODE_ALPHABET.length)]
  }
  return `${prefix.toUpperCase()}${suffix}`
}

export function isValidPaymentTransferCode(value: unknown): value is string {
  return typeof value === 'string' && /^SH[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4,10}$/.test(value.trim().toUpperCase())
}

export function getBankWebhookSecret(): string {
  const configured = process.env.POS_WEBHOOK_SECRET?.trim()
  if (configured) return configured
  const pin = process.env.POS_INTERNAL_PIN?.trim() || '44448888'
  return createHmac('sha256', `sanghai-pos-vcb-webhook:v1:${process.env.POS_SESSION_SECRET ?? ''}:${pin}`)
    .update('vcb-android-notification-forwarder')
    .digest('base64url')
    .slice(0, 28)
}

export function webhookSecretMatches(candidate: unknown): boolean {
  if (typeof candidate !== 'string') return false
  const trimmed = candidate.trim()
  if (!trimmed || trimmed.length > 256) return false
  const expected = Buffer.from(getBankWebhookSecret(), 'utf8')
  const actual = Buffer.from(trimmed, 'utf8')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export type ParsedBankCredit = {
  amount: number
  codes: string[]
  accountMatched: boolean
  rawText: string
}

function parseGroupedVnd(digitsWithSeparators: string): number | null {
  const cleaned = digitsWithSeparators.replace(/[.,\s]/g, '')
  if (!/^\d+$/.test(cleaned)) return null
  const amount = Number(cleaned)
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 10_000_000_000 ? amount : null
}

/**
 * Parses incoming Vietnamese bank balance notifications (especially VCB Digibank OTT alerts)
 * and extracts credited VND amount + SangHai transfer codes (`SHxxxxx`).
 *
 * Rejects outgoing/debit notifications (`-50,000 VND`) so spending from the account
 * never falsely verifies a customer order.
 */
export function parseBankNotification(input: unknown, expectedAccount = '0339900010'): ParsedBankCredit | null {
  if (!input) return null

  let directAmount: number | null = null
  const parts: string[] = []

  if (typeof input === 'string') {
    parts.push(input)
  } else if (typeof input === 'object') {
    const record = input as Record<string, unknown>
    const transferType = String(record.transferType ?? record.type ?? record.direction ?? '').trim().toLowerCase()
    if (transferType && ['out', 'debit', 'expense', 'outgoing'].includes(transferType)) {
      return null
    }
    for (const amountKey of ['transferAmount', 'amount', 'money']) {
      const rawVal = record[amountKey]
      if (typeof rawVal === 'number' && Number.isSafeInteger(rawVal) && rawVal > 0) {
        directAmount = rawVal
        break
      }
      if (typeof rawVal === 'string' && rawVal.trim()) {
        if (/^\s*-/.test(rawVal)) return null
        const parsed = parseGroupedVnd(rawVal.trim().replace(/(?:vnd|vnđ|đ)\s*$/i, ''))
        if (parsed) {
          directAmount = parsed
          break
        }
      }
    }
    for (const textKey of ['text', 'message', 'body', 'content', 'notification', 'title', 'bigText', 'subText', 'description', 'code']) {
      const val = record[textKey]
      if (typeof val === 'string' && val.trim()) parts.push(val.trim())
    }
  } else {
    return null
  }

  const rawText = parts.join(' | ').slice(0, 4000)
  if (!rawText && !directAmount) return null

  // Extract explicit + credit amount first: e.g. "+50,000 VND", "+ 125.000đ", "PS:+35,000VND"
  let amount = directAmount
  if (!amount) {
    const plusMatch = rawText.match(/\+\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,10})\s*(?:VND|VNĐ|Đ|d\b)?/i)
    if (plusMatch) {
      amount = parseGroupedVnd(plusMatch[1])
    }
  }

  // Reject explicit debit notifications when there is no `+` credit amount
  if (!amount) {
    if (/-\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,10})\s*(?:VND|VNĐ|Đ)\b/i.test(rawText)) {
      return null
    }
    // Fallback for notifications worded as "nhận được 50,000 VND" or "cộng 50.000đ"
    const creditWordMatch = rawText.match(/(?:nhận(?:\s+được)?|cộng|chuyển\s+đến|vào\s+tk|số\s+tiền)[:\s]+(\d{1,3}(?:[.,]\d{3})+|\d{4,10})\s*(?:VND|VNĐ|Đ)?/i)
    if (creditWordMatch) {
      amount = parseGroupedVnd(creditWordMatch[1])
    }
  }

  if (!amount || amount <= 0) return null

  const normalizedUpper = rawText.toUpperCase()
  const codeMatches = normalizedUpper.match(/\bSH[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4,10}\b/g) ?? []
  const codes = [...new Set(codeMatches)]
  if (!codes.length) return null

  const cleanAccount = expectedAccount.replace(/\D/g, '')
  // If an account number is mentioned in the alert (e.g., "SD TK 0339900010"), check if it matches or is masked;
  // never reject solely because the notification omitted the account number, unless another full VCB account is clearly stated.
  let accountMatched = true
  if (cleanAccount) {
    const tkMatch = rawText.match(/\bTK\s*(\d{8,16})\b/i)
    if (tkMatch && tkMatch[1] !== cleanAccount) {
      accountMatched = false
    }
  }

  return { amount, codes, accountMatched, rawText }
}
