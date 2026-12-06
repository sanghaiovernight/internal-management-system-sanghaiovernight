'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Copy, CreditCard, Printer, RefreshCw, Smartphone, Volume2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { announceVerifiedPayment, primePaymentAudio } from '@/lib/payment-sound'
import { bankQr, hasBankDetails, type ReceiptOrder, type ReceiptSettings } from '@/lib/receipts'
import ThermalReceipt from './thermal-receipt'

export type SettingsTab = 'receipt' | 'bank' | 'speaker'

type WebhookDebug = {
  receivedAt: string
  rawPreview: string
  matched: boolean
  amount: number | null
  codes: string[]
}

const inputClass = 'mt-1.5 w-full min-w-0 rounded-xl border border-line bg-field px-3.5 py-2 text-sm text-ink outline-none transition focus:border-brand'

export default function SettingsView({
  settings,
  pending,
  offline,
  onSave,
  onPrint,
  requestedTab,
}: {
  settings: ReceiptSettings
  pending: boolean
  offline: boolean
  onSave: (next: ReceiptSettings) => Promise<boolean>
  onPrint: (order: ReceiptOrder, settings: ReceiptSettings) => Promise<void>
  requestedTab?: { tab: SettingsTab; seq: number } | null
}) {
  const [tab, setTab] = useState<SettingsTab>(requestedTab?.tab ?? 'receipt')
  const [draft, setDraft] = useState<ReceiptSettings>(settings)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const migratedOldAccount = useRef(false)

  const [webhookUrl, setWebhookUrl] = useState('')
  const [lastWebhook, setLastWebhook] = useState<WebhookDebug | null>(null)
  const [loadingWebhook, setLoadingWebhook] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [copiedBody, setCopiedBody] = useState(false)
  const [testingPing, setTestingPing] = useState(false)

  const macroDroidBody = '{not_title} {notification}'

  useEffect(() => {
    if (requestedTab) {
      setTab(requestedTab.tab)
      setMessage(null)
    }
  }, [requestedTab])

  useEffect(() => {
    if (!dirty) setDraft(settings)
  }, [settings, dirty])

  useEffect(() => {
    if (migratedOldAccount.current) return
    if (settings.bank_account.trim() === '0339900010') {
      migratedOldAccount.current = true
      const next: ReceiptSettings = {
        ...settings,
        bank_name: 'VCB',
        bank_account: '9339900010',
        bank_owner: settings.bank_owner.trim() || 'Dinh Chinh Thanh Sang',
      }
      setDraft((current) => (current.bank_account.trim() === '0339900010' ? { ...current, bank_name: 'VCB', bank_account: '9339900010', bank_owner: next.bank_owner } : current))
      void onSave(next).catch(() => {})
    }
  }, [settings, onSave])

  function edit<K extends keyof ReceiptSettings>(key: K, value: ReceiptSettings[K]) {
    setDirty(true)
    setDraft((current) => ({ ...current, [key]: value }))
  }

  const loadWebhookInfo = async () => {
    setLoadingWebhook(true)
    try {
      const res = await fetch('/api/webhooks/vcb?setup=1', { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      if (data?.webhookUrl) setWebhookUrl(String(data.webhookUrl))
      if (data?.lastWebhook) setLastWebhook(data.lastWebhook)
    } catch {
    } finally {
      setLoadingWebhook(false)
    }
  }

  useEffect(() => {
    if (tab !== 'speaker') return
    void loadWebhookInfo()
    const timer = window.setInterval(() => {
      void fetch('/api/webhooks/vcb?setup=1', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.webhookUrl) setWebhookUrl(String(data.webhookUrl))
          if (data?.lastWebhook) setLastWebhook(data.lastWebhook)
        })
        .catch(() => {})
    }, 4000)
    return () => window.clearInterval(timer)
  }, [tab])

  const sample: ReceiptOrder = {
    id: 'sample',
    receipt_no: 'IN-THU',
    created_at: '2026-11-01T05:00:00Z',
    payment_method: 'Tiền mặt',
    items: [
      { name: 'Cà phê sữa', quantity: 2, price: 25000 },
      { name: 'Bánh mì', quantity: 1, price: 20000 },
    ],
    subtotal: 70000,
    discount: 5000,
    total: 65000,
    cash_received: 100000,
    change_due: 35000,
    qr_url: typeof window !== 'undefined' ? bankQr(65000, 'IN-THU', draft) : null,
  }

  async function saveDraft(successServerMsg: string, errorMsg: string) {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const normalized: ReceiptSettings = {
        ...draft,
        bank_name: draft.bank_name.trim().toUpperCase(),
        bank_account: draft.bank_account.trim(),
        bank_owner: draft.bank_owner.trim(),
      }
      const synced = await onSave(normalized)
      try {
        localStorage.removeItem('vietqr-config')
      } catch {}
      setDraft(normalized)
      setDirty(false)
      setMessage({
        text: synced ? successServerMsg : 'Đã lưu mẫu trên thiết bị. Chưa đồng bộ máy chủ; hãy lưu lại khi có kết nối.',
      })
    } catch {
      setMessage({ text: errorMsg, error: true })
    } finally {
      setBusy(false)
    }
  }

  async function handlePrintSample() {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      await onPrint(sample, draft)
    } catch {
      setMessage({
        text: 'Chưa mở được bản in hoặc chưa tải được QR. Hóa đơn đã lưu không bị thay đổi; hãy thử in lại.',
        error: true,
      })
    } finally {
      setBusy(false)
    }
  }

  async function handleSimulateWebhook() {
    if (testingPing) return
    primePaymentAudio()
    setTestingPing(true)
    try {
      await fetch('/api/webhooks/vcb', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `VCB Digibank Số dư TK VCB ${draft.bank_account.trim() || '9339900010'} +60,000 VND. Ref SH8K9T2 Kiem tra ket noi`,
      })
      announceVerifiedPayment(60000)
      await loadWebhookInfo()
    } finally {
      setTestingPing(false)
    }
  }

  const normalizedBankId = draft.bank_name.trim().toUpperCase()
  const previewQrUrl =
    draft.bank_account.trim() && normalizedBankId
      ? `https://img.vietqr.io/image/${encodeURIComponent(normalizedBankId)}-${encodeURIComponent(draft.bank_account.trim())}-compact2.png?amount=50000&addInfo=${encodeURIComponent('SHDEMO SangHai')}&accountName=${encodeURIComponent(draft.bank_owner.trim())}`
      : null

  return (
    <section className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="mb-1 text-sm font-medium text-subtle">Hệ thống &amp; Tích hợp</p>
          <h1 className="text-2xl font-bold tracking-tight">Cài đặt</h1>
        </div>
        {(pending || offline) && (
          <span className="rounded-full bg-tint px-3 py-1 text-xs font-semibold text-accent-ink">
            {pending ? 'Chưa đồng bộ máy chủ' : 'Chế độ ngoại tuyến'}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-1 rounded-xl bg-inset p-1">
        {(
          [
            ['receipt', 'Thiết kế mẫu in', Printer],
            ['bank', 'Tài khoản & VietQR', CreditCard],
            ['speaker', 'Loa tự động', Volume2],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            disabled={busy}
            onClick={() => {
              setTab(key)
              setMessage(null)
            }}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
              tab === key ? 'bg-surface text-accent-ink shadow-sm' : 'text-subtle hover:text-ink'
            }`}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </div>

      {message && (
        <p
          role="status"
          className={`break-words rounded-xl px-4 py-3 text-sm font-semibold ${
            message.error ? 'bg-danger-soft text-danger-ink' : 'bg-tint text-accent-ink'
          }`}
        >
          {message.text}
        </p>
      )}

      {tab === 'receipt' && (
        <>
          <p className="text-sm text-subtle">
            {pending
              ? 'Mẫu đang lưu trên thiết bị, chưa đồng bộ. Nhấn Lưu mẫu hóa đơn để thử đồng bộ lại.'
              : offline
                ? 'Đang dùng mẫu lưu trên thiết bị vì chưa kết nối được máy chủ.'
                : 'Mẫu dùng chung cho các lần thanh toán tiếp theo.'}
          </p>
          <div className="grid min-w-0 gap-5 lg:grid-cols-2">
            <form
              className="min-w-0 space-y-3 rounded-2xl border border-line bg-surface p-5 text-ink shadow-sm"
              onSubmit={(event) => {
                event.preventDefault()
                void saveDraft('Đã lưu mẫu hóa đơn lên máy chủ.', 'Chưa lưu được mẫu hóa đơn. Vui lòng thử lại.')
              }}
            >
              {(
                [
                  ['store_name', 'Tên cửa hàng'],
                  ['subtitle', 'Dòng mô tả phụ'],
                  ['address', 'Địa chỉ'],
                  ['phone', 'Số điện thoại'],
                  ['wifi_name', 'Tên Wifi'],
                  ['wifi_password', 'Mật khẩu Wifi'],
                  ['footer', 'Lời cảm ơn cuối bill'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="block text-sm font-semibold">
                  {label}
                  <input
                    required={key === 'store_name'}
                    maxLength={500}
                    value={draft[key]}
                    onChange={(event) => edit(key, event.target.value)}
                    className={inputClass}
                  />
                </label>
              ))}

              <div className="space-y-2 rounded-xl bg-inset p-3.5 text-sm">
                <label className="flex cursor-pointer items-center gap-2.5 font-medium">
                  <input
                    type="checkbox"
                    checked={draft.show_qr}
                    onChange={(event) => edit('show_qr', event.target.checked)}
                    className="size-4 accent-[#D97706]"
                  />
                  <span>Hiển thị mã QR chuyển khoản trên bill</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2.5 font-medium">
                  <input
                    type="checkbox"
                    checked={draft.auto_print}
                    onChange={(event) => edit('auto_print', event.target.checked)}
                    className="size-4 accent-[#D97706]"
                  />
                  <span>Tự động in khi thanh toán</span>
                </label>
              </div>

              {draft.show_qr && !hasBankDetails(draft) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-tint px-3.5 py-2.5 text-xs text-accent-ink">
                  <span>Vui lòng nhập đủ mã ngân hàng, số tài khoản và tên chủ tài khoản để hiển thị QR.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('bank')
                      setMessage(null)
                    }}
                    className="font-bold underline underline-offset-2"
                  >
                    Thiết lập tài khoản →
                  </button>
                </div>
              )}

              {draft.show_qr && hasBankDetails(draft) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-field px-3.5 py-2.5 text-xs">
                  <span className="text-subtle">
                    QR trên bill đang dùng:{' '}
                    <b className="text-ink">
                      {draft.bank_name.trim().toUpperCase()} · {draft.bank_account.trim()} · {draft.bank_owner.trim()}
                    </b>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('bank')
                      setMessage(null)
                    }}
                    className="font-bold text-accent-ink hover:underline"
                  >
                    Đổi tài khoản
                  </button>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <button disabled={busy} className="rounded-xl bg-brand px-4 py-2.5 text-sm font-bold text-white hover:bg-brand-hover disabled:opacity-50">
                  Lưu mẫu hóa đơn
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePrintSample()}
                  className="rounded-xl bg-inset px-4 py-2.5 text-sm font-semibold text-ink hover:bg-tint disabled:opacity-50"
                >
                  In thử mẫu này
                </button>
              </div>
            </form>

            <div className="min-w-0 overflow-x-auto rounded-2xl bg-inset p-4" aria-label="Xem trước mẫu hóa đơn">
              <div className="mx-auto w-fit shadow-lg">
                <ThermalReceipt order={sample} settings={draft} />
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'bank' && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <form
            className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-6 text-ink shadow-sm"
            onSubmit={(event) => {
              event.preventDefault()
              void saveDraft('Đã lưu cấu hình tài khoản lên máy chủ.', 'Chưa lưu được cấu hình tài khoản. Vui lòng thử lại.')
            }}
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-tint text-price">
                    <CreditCard className="size-5" />
                  </div>
                  <div>
                    <h2 className="font-bold">Tài khoản nhận chuyển khoản (VietQR)</h2>
                    <p className="text-xs text-subtle">Áp dụng đồng bộ cho màn hình thu ngân POS và mã QR trên hóa đơn K80</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDirty(true)
                    setDraft((current) => ({
                      ...current,
                      bank_name: 'VCB',
                      bank_account: '9339900010',
                      bank_owner: 'Dinh Chinh Thanh Sang',
                      show_qr: true,
                    }))
                  }}
                  className="shrink-0 rounded-xl border border-line bg-inset px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-tint"
                >
                  Điền nhanh VCB · 9339900010
                </button>
              </div>

              <label className="block text-sm font-semibold">
                Tên Ngân hàng (Mã viết tắt, VD: MB, VCB)
                <input
                  maxLength={500}
                  value={draft.bank_name}
                  onChange={(event) => edit('bank_name', event.target.value.toUpperCase())}
                  placeholder="VD: VCB, MB, ACB..."
                  className={inputClass}
                />
              </label>
              <label className="block text-sm font-semibold">
                Số tài khoản
                <input
                  maxLength={500}
                  value={draft.bank_account}
                  onChange={(event) => edit('bank_account', event.target.value)}
                  placeholder="Nhập số tài khoản..."
                  className={`${inputClass} font-mono font-bold`}
                />
              </label>
              <label className="block text-sm font-semibold">
                Tên chủ tài khoản
                <input
                  maxLength={500}
                  value={draft.bank_owner}
                  onChange={(event) => edit('bank_owner', event.target.value)}
                  placeholder="VD: Dinh Chinh Thanh Sang"
                  className={inputClass}
                />
              </label>
            </div>

            <Button type="submit" disabled={busy} className="mt-6 h-11 w-full rounded-xl bg-brand font-bold text-white hover:bg-brand-hover disabled:opacity-50">
              {busy ? 'Đang lưu cấu hình...' : 'Lưu cấu hình tài khoản'}
            </Button>
          </form>

          <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <h3 className="font-bold text-ink">Xem trước mã VietQR tại quầy</h3>
            <p className="mt-1 text-xs text-subtle">Mỗi đơn hàng tại quầy sẽ tự gắn thêm mã đối soát riêng (VD: <code>SH8K9T2</code>) để loa tự xác nhận khi tiền vào.</p>
            {previewQrUrl ? (
              <div className="mt-5 flex flex-col items-center rounded-2xl bg-inset p-6 text-center">
                <img
                  src={previewQrUrl}
                  alt="Xem trước mã QR"
                  className="size-56 rounded-xl border border-line bg-white object-contain"
                />
                <p className="mt-3 text-sm font-bold text-ink">
                  {normalizedBankId} · {draft.bank_account.trim()}
                </p>
                {draft.bank_owner.trim() && <p className="mt-0.5 text-xs text-subtle">{draft.bank_owner.trim()}</p>}
              </div>
            ) : (
              <div className="mt-5 rounded-2xl border border-dashed border-line bg-inset p-8 text-center text-sm text-subtle">
                Nhập đủ mã ngân hàng và số tài khoản ở bên trái để xem trước mã VietQR.
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'speaker' && (
        <div className="max-w-3xl rounded-2xl border border-line bg-surface p-6 shadow-sm">
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-tint text-price">
                  <Smartphone className="size-5" />
                </div>
                <div>
                  <h2 className="font-bold">Tự động xác thực &amp; Loa báo tiền về (0đ)</h2>
                  <p className="text-xs text-subtle">Chuông Ting-Ting + Giọng đọc miền Bắc tự chốt đơn khi VCB Digibank báo biến động số dư</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  primePaymentAudio()
                  announceVerifiedPayment(60000)
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-field px-3.5 py-2 text-xs font-bold text-ink shadow-sm transition hover:bg-tint"
              >
                <Volume2 className="size-4 text-price" />
                Nghe thử loa
              </button>
            </div>

            <div className={`rounded-xl border p-4 text-xs ${lastWebhook ? 'border-emerald-500/30 bg-success-soft' : 'border-line bg-inset'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-bold text-ink">
                  <span className={`size-2.5 rounded-full ${lastWebhook ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`} />
                  {lastWebhook
                    ? `Đã kết nối · Tín hiệu gần nhất lúc ${new Date(lastWebhook.receivedAt).toLocaleTimeString('vi-VN')}`
                    : 'Chưa nhận được gói tin nào từ điện thoại Android'}
                </span>
                <button
                  type="button"
                  disabled={loadingWebhook}
                  onClick={() => void loadWebhookInfo()}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-subtle hover:bg-surface hover:text-ink"
                >
                  <RefreshCw className={`size-3 ${loadingWebhook ? 'animate-spin' : ''}`} />
                  Làm mới
                </button>
              </div>
              {lastWebhook ? (
                <p className="mt-1.5 break-all font-mono text-[11px] text-subtle">
                  Nội dung nhận: <span className="text-ink">{lastWebhook.rawPreview || '(trống)'}</span>
                </p>
              ) : (
                <p className="mt-1.5 text-subtle">
                  Sau khi cài MacroDroid bên dưới, hãy chạm vào hành động <b>Yêu cầu HTTP → Kiểm tra hành động</b> trên điện thoại để kiểm tra kết nối.
                </p>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-ink">1. Webhook URL (Dán vào ô Nhập URL của Yêu cầu HTTP POST)</label>
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    aria-label="Webhook URL cho Android"
                    value={webhookUrl || 'Đang tải link bảo mật...'}
                    className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-field px-3 font-mono text-xs text-ink"
                  />
                  <button
                    type="button"
                    disabled={!webhookUrl}
                    onClick={() => {
                      void navigator.clipboard?.writeText(webhookUrl)
                      setCopiedUrl(true)
                      window.setTimeout(() => setCopiedUrl(false), 2000)
                    }}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-xs font-bold text-white transition hover:bg-brand-hover disabled:opacity-50"
                  >
                    <Copy className="size-3.5" />
                    {copiedUrl ? 'Đã chép' : 'Chép URL'}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-ink">
                  2. Nội dung Body (Tab Nội dung: chọn <code>text/plain</code> rồi dán mẫu dưới)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    aria-label="Nội dung Body cho MacroDroid"
                    value={macroDroidBody}
                    className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-field px-3 font-mono text-xs text-ink"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(macroDroidBody)
                      setCopiedBody(true)
                      window.setTimeout(() => setCopiedBody(false), 2000)
                    }}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-field px-3.5 text-xs font-bold text-ink transition hover:bg-inset"
                  >
                    <Copy className="size-3.5" />
                    {copiedBody ? 'Đã chép' : 'Chép Body'}
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-inset p-4 text-xs leading-relaxed text-subtle">
              <p className="mb-1.5 font-bold text-ink">Lưu ý quan trọng trên điện thoại Android / Xiaomi:</p>
              <ol className="list-decimal space-y-1 pl-4">
                <li>
                  Vào <b>Cài đặt điện thoại → Ứng dụng → Quản lý ứng dụng → MacroDroid</b>: bật <b>Tự khởi chạy</b> và <b>Cho phép cài đặt bị hạn chế</b> (nếu có).
                </li>
                <li>
                  Vào <b>Cài đặt → Quyền riêng tư / Bảo mật → Quyền đặc biệt → Quyền truy cập thiết bị &amp; thông báo (Notification Access)</b> → bật cho <b>MacroDroid</b> (đến khi hết dấu chấm than đỏ trong MacroDroid).
                </li>
                <li>
                  Trigger chọn <b>Thông báo đã nhận → VCB Digibank</b> (chứa dấu <code>+</code>), Action chọn <b>Yêu cầu HTTP (POST)</b> với URL &amp; Body ở trên.
                </li>
              </ol>
            </div>

            <button
              type="button"
              disabled={testingPing}
              onClick={() => void handleSimulateWebhook()}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-brand bg-surface text-xs font-bold text-accent-ink transition hover:bg-tint disabled:opacity-50"
            >
              <CheckCircle2 className="size-4" />
              {testingPing ? 'Đang gửi tín hiệu thử...' : 'Bắn thử tín hiệu +60.000đ & phát loa kiểm tra'}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
