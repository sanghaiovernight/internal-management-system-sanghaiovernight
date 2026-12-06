'use client'

import { useEffect, useState } from 'react'
import { CheckCircle2, Copy, CreditCard, RefreshCw, Smartphone, Volume2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { announceVerifiedPayment, primePaymentAudio } from '@/lib/payment-sound'
import type { ReceiptSettings } from '@/lib/receipts'

const DEFAULT_VCB = { bankId: 'VCB', accountNo: '9339900010', accountName: 'Dinh Chinh Thanh Sang' } as const

function resolveBank(settings: ReceiptSettings) {
  const rawAccount = settings.bank_account?.trim() || ''
  const accountNo = rawAccount === '0339900010' ? '9339900010' : rawAccount
  const accountName = settings.bank_owner?.trim() || ''
  const rawBank = settings.bank_name?.trim().toUpperCase() || ''
  if (accountNo) {
    return {
      bankId: !rawBank || rawBank === 'MB' || rawBank === 'MBBANK' ? 'VCB' : rawBank,
      accountNo,
      accountName: accountName || (accountNo === DEFAULT_VCB.accountNo ? DEFAULT_VCB.accountName : ''),
    }
  }
  return { ...DEFAULT_VCB }
}

type WebhookDebug = {
  receivedAt: string
  rawPreview: string
  matched: boolean
  amount: number | null
  codes: string[]
}

export default function SettingsView({
  settings,
  pending,
  offline,
  onSave,
}: {
  settings: ReceiptSettings
  pending: boolean
  offline: boolean
  onSave: (next: ReceiptSettings) => Promise<boolean>
}) {
  const initial = resolveBank(settings)
  const [bankId, setBankId] = useState<string>(initial.bankId)
  const [accountNo, setAccountNo] = useState<string>(initial.accountNo)
  const [accountName, setAccountName] = useState<string>(initial.accountName)
  const [showQrOnReceipt, setShowQrOnReceipt] = useState<boolean>(settings.show_qr)
  const [autoPrint, setAutoPrint] = useState<boolean>(settings.auto_print)
  const [saving, setSaving] = useState(false)
  const [saveMsg, setSaveMsg] = useState<{ text: string; error?: boolean } | null>(null)

  const [webhookUrl, setWebhookUrl] = useState('')
  const [lastWebhook, setLastWebhook] = useState<WebhookDebug | null>(null)
  const [loadingWebhook, setLoadingWebhook] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [copiedBody, setCopiedBody] = useState(false)
  const [testingPing, setTestingPing] = useState(false)

  const macroDroidBody = '{not_title} {notification}'

  useEffect(() => {
    const next = resolveBank(settings)
    setBankId(next.bankId)
    setAccountNo(next.accountNo)
    setAccountName(next.accountName)
    setShowQrOnReceipt(settings.show_qr)
    setAutoPrint(settings.auto_print)
  }, [settings])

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
  }, [])

  const handleSaveBank = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!accountNo.trim() || saving) return
    setSaving(true)
    setSaveMsg(null)
    try {
      const nextBank = bankId.trim().toUpperCase() || 'VCB'
      const synced = await onSave({
        ...settings,
        bank_name: nextBank,
        bank_account: accountNo.trim(),
        bank_owner: accountName.trim(),
        show_qr: showQrOnReceipt,
        auto_print: autoPrint,
      })
      try {
        localStorage.removeItem('vietqr-config')
      } catch {}
      setBankId(nextBank)
      setSaveMsg({
        text: synced
          ? 'Đã lưu cấu hình thanh toán & đồng bộ lên máy chủ.'
          : 'Đã lưu tạm trên thiết bị. Sẽ đồng bộ khi có mạng.',
      })
    } catch {
      setSaveMsg({ text: 'Chưa lưu được cấu hình. Vui lòng thử lại.', error: true })
    } finally {
      setSaving(false)
    }
  }

  const handleSimulateWebhook = async () => {
    if (testingPing) return
    primePaymentAudio()
    setTestingPing(true)
    try {
      await fetch('/api/webhooks/vcb', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `VCB Digibank Số dư TK VCB ${accountNo.trim() || '9339900010'} +60,000 VND. Ref SH8K9T2 Kiem tra ket noi`,
      })
      announceVerifiedPayment(60000)
      await loadWebhookInfo()
    } finally {
      setTestingPing(false)
    }
  }

  const previewQrUrl = accountNo.trim()
    ? `https://img.vietqr.io/image/${encodeURIComponent(bankId.trim().toUpperCase() || 'VCB')}-${encodeURIComponent(accountNo.trim())}-compact2.png?amount=50000&addInfo=${encodeURIComponent('SHDEMO SangHai')}&accountName=${encodeURIComponent(accountName.trim())}`
    : null

  return (
    <section className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="mb-1 text-sm font-medium text-subtle">Hệ thống &amp; Tích hợp</p>
          <h1 className="text-2xl font-bold tracking-tight">Cài đặt thanh toán &amp; Loa tự động</h1>
        </div>
        {(pending || offline) && (
          <span className="rounded-full bg-tint px-3 py-1 text-xs font-semibold text-accent-ink">
            {pending ? 'Đang chờ đồng bộ máy chủ' : 'Chế độ ngoại tuyến'}
          </span>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        {/* Card 1: Bank & VietQR Configuration */}
        <form onSubmit={handleSaveBank} className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-6 shadow-sm">
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-tint text-price">
                  <CreditCard className="size-5" />
                </div>
                <div>
                  <h2 className="font-bold">Tài khoản nhận chuyển khoản (VietQR)</h2>
                  <p className="text-xs text-subtle">Áp dụng đồng bộ cho màn hình thu ngân POS và mẫu in hóa đơn</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBankId('VCB')
                  setAccountNo('9339900010')
                  setAccountName('Dinh Chinh Thanh Sang')
                }}
                className="shrink-0 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:bg-tint"
              >
                Mặc định VCB
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold">
                Mã ngân hàng
                <input
                  value={bankId}
                  onChange={(e) => setBankId(e.target.value.toUpperCase())}
                  placeholder="VD: VCB, MB, ACB..."
                  className="mt-1.5 h-11 w-full rounded-xl border border-line bg-field px-3.5 text-sm font-semibold text-ink outline-none transition focus:border-brand"
                />
              </label>
              <label className="block text-sm font-semibold">
                Số tài khoản nhận tiền
                <input
                  required
                  value={accountNo}
                  onChange={(e) => setAccountNo(e.target.value)}
                  placeholder="Nhập số tài khoản..."
                  className="mt-1.5 h-11 w-full rounded-xl border border-line bg-field px-3.5 font-mono text-sm font-bold text-ink outline-none transition focus:border-brand"
                />
              </label>
              <label className="block text-sm font-semibold sm:col-span-2">
                Tên chủ tài khoản
                <input
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="VD: Dinh Chinh Thanh Sang"
                  className="mt-1.5 h-11 w-full rounded-xl border border-line bg-field px-3.5 text-sm font-semibold text-ink outline-none transition focus:border-brand"
                />
              </label>
            </div>

            <div className="space-y-2.5 rounded-xl bg-inset p-3.5 text-sm">
              <label className="flex cursor-pointer items-center gap-2.5 font-medium">
                <input
                  type="checkbox"
                  checked={showQrOnReceipt}
                  onChange={(e) => setShowQrOnReceipt(e.target.checked)}
                  className="size-4 accent-[#D97706]"
                />
                <span>In mã QR chuyển khoản trên hóa đơn giấy K80</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 font-medium">
                <input
                  type="checkbox"
                  checked={autoPrint}
                  onChange={(e) => setAutoPrint(e.target.checked)}
                  className="size-4 accent-[#D97706]"
                />
                <span>Tự động in hóa đơn ngay sau khi chốt thanh toán</span>
              </label>
            </div>

            {previewQrUrl && (
              <div className="flex items-center gap-4 rounded-xl border border-line bg-field p-3">
                <img
                  src={previewQrUrl}
                  alt="Xem trước mã QR"
                  className="size-20 shrink-0 rounded-lg border border-line bg-white object-contain"
                />
                <div className="min-w-0 text-xs">
                  <p className="font-bold text-ink">Xem trước mã VietQR tại quầy</p>
                  <p className="mt-0.5 truncate text-subtle">
                    {(bankId.trim().toUpperCase() || 'VCB')} · {accountNo.trim()} · {accountName.trim() || 'Chưa nhập tên'}
                  </p>
                  <p className="mt-1 text-[11px] text-subtle">Mỗi đơn hàng tại quầy sẽ tự gắn mã đối soát riêng (VD: <code>SH8K9T2</code>).</p>
                </div>
              </div>
            )}

            {saveMsg && (
              <p
                role="status"
                className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold ${
                  saveMsg.error ? 'bg-danger-soft text-danger-ink' : 'bg-success-soft text-success-ink'
                }`}
              >
                {saveMsg.text}
              </p>
            )}
          </div>

          <Button type="submit" disabled={saving || !accountNo.trim()} className="mt-5 h-11 w-full rounded-xl bg-brand font-bold text-white hover:bg-brand-hover">
            {saving ? 'Đang lưu cấu hình...' : 'Lưu cấu hình tài khoản'}
          </Button>
        </form>

        {/* Card 2: Free Android VCB Webhook & KiotViet-style Voice Speaker */}
        <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-6 shadow-sm">
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-tint text-price">
                  <Smartphone className="size-5" />
                </div>
                <div>
                  <h2 className="font-bold">Tự động xác thực &amp; Loa báo tiền về (0đ)</h2>
                  <p className="text-xs text-subtle">Chuông Ting-Ting + Giọng đọc miền Bắc tự chốt đơn khi VCB báo biến động</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  primePaymentAudio()
                  announceVerifiedPayment(60000)
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-field px-3 py-2 text-xs font-bold text-ink shadow-sm transition hover:bg-tint"
              >
                <Volume2 className="size-4 text-price" />
                Nghe thử loa
              </button>
            </div>

            {/* Live Webhook Status Box */}
            <div className={`rounded-xl border p-3.5 text-xs ${lastWebhook ? 'border-emerald-500/30 bg-success-soft' : 'border-line bg-inset'}`}>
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
                <p className="mt-1 text-subtle">
                  Sau khi cài MacroDroid bên dưới, hãy chạm vào hành động <b>Yêu cầu HTTP → Kiểm tra hành động</b> trên điện thoại để kiểm tra kết nối.
                </p>
              )}
            </div>

            {/* Copyable Webhook URL & Body */}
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

            {/* Step-by-step Xiaomi/Android checklist */}
            <div className="rounded-xl bg-inset p-3.5 text-xs leading-relaxed text-subtle">
              <p className="mb-1 font-bold text-ink">Lưu ý quan trọng trên điện thoại Android / Xiaomi:</p>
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
          </div>

          <button
            type="button"
            disabled={testingPing}
            onClick={() => void handleSimulateWebhook()}
            className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-brand bg-surface text-xs font-bold text-accent-ink transition hover:bg-tint disabled:opacity-50"
          >
            <CheckCircle2 className="size-4" />
            {testingPing ? 'Đang gửi tín hiệu thử...' : 'Bắn thử tín hiệu +60.000đ & phát loa kiểm tra'}
          </button>
        </div>
      </div>
    </section>
  )
}
