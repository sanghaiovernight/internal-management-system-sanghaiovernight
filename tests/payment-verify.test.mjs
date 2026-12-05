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

test('VCB Digibank incoming OTT notifications extract exact VND amount and SH transfer code', () => {
  const vcbSample =
    'VCB Digibank | Số dư TK VCB 0339900010 +65,000 VND lúc 05-12-2026 21:15:02. SD: 12,450,000 VND. Ref MBVCB.72819201.SH7K9M2 SangHai'
  const parsed = parseBankNotification(vcbSample)
  assert.ok(parsed)
  assert.equal(parsed.amount, 65000)
  assert.deepEqual(parsed.codes, ['SH7K9M2'])
  assert.equal(parsed.accountMatched, true)

  const dotSample = {
    title: 'Biến động số dư VCB',
    text: 'TK 0339900010 +125.000đ ND: khach thanh toan sh3w8x9 tai quay',
  }
  const parsedDot = parseBankNotification(dotSample)
  assert.ok(parsedDot)
  assert.equal(parsedDot.amount, 125000)
  assert.deepEqual(parsedDot.codes, ['SH3W8X9'])
  assert.equal(parsedDot.accountMatched, true)
})

test('outgoing debit alerts, missing transfer codes, and mismatched accounts are safely rejected', () => {
  // Outgoing transfer from VCB account must never verify an order
  const debitAlert = 'Số dư TK VCB 0339900010 -65,000 VND lúc 05-12-2026 21:20:00. Ref SH7K9M2'
  assert.equal(parseBankNotification(debitAlert), null)

  // Incoming transfer without SH code is ignored
  const noCode = 'Số dư TK VCB 0339900010 +65,000 VND. Ref Chuyen tien an dem'
  assert.equal(parseBankNotification(noCode), null)

  // Different bank account number explicitly mentioned in TK field
  const wrongAccount = 'Số dư TK 9999888877 +65,000 VND. Ref SH7K9M2'
  const parsedWrong = parseBankNotification(wrongAccount, '0339900010')
  assert.ok(parsedWrong)
  assert.equal(parsedWrong.accountMatched, false)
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
