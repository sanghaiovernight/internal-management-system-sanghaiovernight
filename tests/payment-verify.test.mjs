import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createPaymentTransferCode,
  getBankWebhookSecret,
  isValidPaymentTransferCode,
  parseBankNotification,
  webhookSecretMatches,
} from '../lib/payment-verify.ts'

test('payment transfer codes use unambiguous uppercase characters and pass format validation', () => {
  for (let i = 0; i < 30; i++) {
    const code = createPaymentTransferCode()
    assert.equal(isValidPaymentTransferCode(code), true, code)
    assert.equal(/[01IO]/.test(code.slice(2)), false, code)
  }
  assert.equal(isValidPaymentTransferCode('SH4K9P2'), true)
  assert.equal(isValidPaymentTransferCode('sh4k9p2'), true)
  assert.equal(isValidPaymentTransferCode('SH12'), false)
  assert.equal(isValidPaymentTransferCode('ABC12345'), false)
})

test('VCB Digibank incoming OTT notifications extract exact VND amount and SH transfer code across plain text and bank FT formats', () => {
  const vcbSample =
    'VCB Digibank | Số dư TK VCB 0339900010 +60,000 VND lúc 06-12-2026 06:50:02. SD: 12,450,000 VND. Ref MBVCB.72819201.SHW6DN7.CT tu 12345'
  const parsed = parseBankNotification(vcbSample)
  assert.ok(parsed)
  assert.equal(parsed.amount, 60000)
  assert.deepEqual(parsed.codes, ['SHW6DN7'])

  const dotSample = {
    title: 'Biến động số dư VCB',
    text: 'TK 0339900010 +125.000đ ND: khach thanh toan sh3w8x9 tai quay',
  }
  const parsedDot = parseBankNotification(dotSample)
  assert.ok(parsedDot)
  assert.equal(parsedDot.amount, 125000)
  assert.deepEqual(parsedDot.codes, ['SH3W8X9'])

  // Customer cleared transfer note: still parses credit amount with empty codes array
  const noCodeCredit = 'Số dư TK VCB 0339900010 +60,000 VND. Ref Chuyen tien an dem'
  const parsedNoCode = parseBankNotification(noCodeCredit)
  assert.ok(parsedNoCode)
  assert.equal(parsedNoCode.amount, 60000)
  assert.deepEqual(parsedNoCode.codes, [])
})

test('outgoing debit alerts are safely rejected', () => {
  const debitAlert = 'Số dư TK VCB 0339900010 -60,000 VND lúc 06-12-2026 06:51:00. Ref SHW6DN7'
  assert.equal(parseBankNotification(debitAlert), null)

  const outRecord = { transferType: 'out', amount: 60000, text: '+60,000 VND SHW6DN7' }
  assert.equal(parseBankNotification(outRecord), null)
})

test('webhook secret derives deterministically from server secrets and compares in constant time', () => {
  const prevSecret = process.env.POS_WEBHOOK_SECRET
  const prevPin = process.env.POS_INTERNAL_PIN
  try {
    delete process.env.POS_WEBHOOK_SECRET
    process.env.POS_INTERNAL_PIN = '44448888'
    const derived = getBankWebhookSecret()
    assert.ok(derived.length >= 20)
    assert.equal(webhookSecretMatches(derived), true)
    assert.equal(webhookSecretMatches(`${derived}x`), false)
    assert.equal(webhookSecretMatches(''), false)

    process.env.POS_WEBHOOK_SECRET = 'custom-vcb-secret-2026'
    assert.equal(getBankWebhookSecret(), 'custom-vcb-secret-2026')
    assert.equal(webhookSecretMatches('custom-vcb-secret-2026'), true)
    assert.equal(webhookSecretMatches(derived), false)
  } finally {
    if (prevSecret === undefined) delete process.env.POS_WEBHOOK_SECRET
    else process.env.POS_WEBHOOK_SECRET = prevSecret
    if (prevPin === undefined) delete process.env.POS_INTERNAL_PIN
    else process.env.POS_INTERNAL_PIN = prevPin
  }
})
