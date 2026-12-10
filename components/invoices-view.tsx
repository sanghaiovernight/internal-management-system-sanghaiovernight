'use client'

import { useState, useRef } from 'react'
import { getSupabaseClient } from '@/lib/supabase/client'
import { useConfirm } from './confirm-dialog'
import RefundDialog from './refund-dialog'
import { normalizeOrder, filterOrders, parseVietnamDate, type ReceiptOrder, type ReceiptSettings } from '@/lib/receipts'
import { InvoiceDetail, InvoiceHistoryList } from './invoice-history'

const input = 'mt-1 w-full min-w-0 rounded-lg border border-line bg-surface px-3 py-2 text-ink'
type Props = {
  onAdjusted: (order: ReceiptOrder, products: { id: string; stock: number; cost_price: number }[]) => void
  settings: ReceiptSettings
  orders: ReceiptOrder[]
  loading: boolean
  ordersError: boolean
  onRetry?: () => void
  onPrint: (order: ReceiptOrder, settings: ReceiptSettings) => Promise<void>
}

export default function InvoicesView({ onAdjusted, settings, orders, loading, ordersError, onRetry, onPrint }: Props) {
  const confirm = useConfirm()
  const [refundOpen, setRefundOpen] = useState(false)
  const mutation = useRef<{ fingerprint: string; id: string } | null>(null)
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [date, setDate] = useState('')
  const [query, setQuery] = useState('')
  const [methodFilter, setMethodFilter] = useState<'' | 'Tiền mặt' | 'Chuyển khoản'>('')
  const [statusFilter, setStatusFilter] = useState<'' | 'paid' | 'refunded' | 'voided'>('')
  const [selected, setSelected] = useState<ReceiptOrder | null>(null)

  async function print(order: ReceiptOrder, template: ReceiptSettings) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      await onPrint(order, template)
    } catch {
      setMessage('Chưa mở được bản in hoặc chưa tải được QR. Hóa đơn đã lưu không bị thay đổi; hãy thử in lại.')
    } finally {
      setBusy(false)
    }
  }

  async function adjust(action: 'void' | 'refund', quantities: { line_id: string; quantity: number }[]) {
    if (!selected || lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    const fingerprint = JSON.stringify([selected.id, selected.version, action, quantities])
    if (mutation.current?.fingerprint !== fingerprint) mutation.current = { fingerprint, id: crypto.randomUUID() }
    try {
      const { data, error } = await getSupabaseClient().rpc('pos_adjust_order', {
        p_order_id: selected.id,
        p_action: action,
        p_quantities: quantities,
        p_request_id: mutation.current.id,
        p_expected_version: selected.version ?? 0,
      })
      if (error) throw new Error(error.message)
      const order = normalizeOrder(data.order)
      onAdjusted(order, data.products)
      setSelected(order)
      setRefundOpen(false)
      mutation.current = null
      setMessage(action === 'void' ? 'Đã hủy hóa đơn và hoàn tồn kho hàng bán lẻ.' : 'Đã lưu trả hàng và cập nhật tồn kho.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Không lưu được hoàn hàng.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function voidOrder() {
    if (!selected || busy) return
    if (
      await confirm({
        title: 'Hủy hóa đơn?',
        description: `Hóa đơn ${selected.receipt_no} sẽ đổi sang Đã hủy. Chỉ số lượng hàng bán lẻ còn lại trong hóa đơn được hoàn về kho; hàng đã trả trước đó không được cộng lần nữa.`,
        confirmLabel: 'Hủy hóa đơn',
      })
    ) {
      await adjust('void', [])
    }
  }

  const parsedDate = parseVietnamDate(date)
  const visibleOrders =
    parsedDate === null
      ? []
      : filterOrders(orders, parsedDate, query).filter(
          (order) =>
            (!methodFilter || order.payment_method === methodFilter) &&
            (!statusFilter || (order.status ?? 'paid') === statusFilter),
        )
  const visibleTotal = visibleOrders.reduce((sum, order) => sum + (order.status === 'voided' ? 0 : Number(order.total || 0)), 0)

  return (
    <section className="min-w-0 space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Hóa đơn</h1>
        <p className="text-sm text-subtle">Tra cứu lịch sử, xem chi tiết, in lại và hoàn trả hóa đơn</p>
      </div>
      {message && (
        <p role="status" className="break-words rounded-lg bg-tint p-3 text-sm text-accent-ink">
          {message}
        </p>
      )}
      <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block w-full min-w-0 text-sm">
          Ngày thanh toán
          <input
            aria-label="Ngày thanh toán"
            type="text"
            inputMode="numeric"
            placeholder="dd/MM/yyyy"
            maxLength={10}
            aria-describedby="invoice-date-help"
            value={date}
            onChange={(event) => {
              setDate(event.target.value)
              setSelected(null)
            }}
            className={input}
          />
        </label>
        <label className="block w-full min-w-0 text-sm">
          Tìm hóa đơn
          <input
            aria-label="Tìm hóa đơn"
            placeholder="Mã đơn hoặc tên món"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setSelected(null)
            }}
            className={input}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 rounded-lg bg-inset p-1">
            {(
              [
                ['', 'Tất cả PTTT'],
                ['Tiền mặt', 'Tiền mặt'],
                ['Chuyển khoản', 'Chuyển khoản'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setMethodFilter(value)
                  setSelected(null)
                }}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  methodFilter === value ? 'bg-surface text-accent-ink shadow-sm' : 'text-subtle hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1 rounded-lg bg-inset p-1">
            {(
              [
                ['', 'Mọi trạng thái'],
                ['paid', 'Đã thanh toán'],
                ['refunded', 'Đã hoàn'],
                ['voided', 'Đã hủy'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setStatusFilter(value)
                  setSelected(null)
                }}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  statusFilter === value ? 'bg-surface text-accent-ink shadow-sm' : 'text-subtle hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {parsedDate !== null && visibleOrders.length > 0 && (
          <p className="text-subtle">
            <b className="text-ink">{visibleOrders.length}</b> hóa đơn · Tổng thu:{' '}
            <b className="text-price">{Math.round(visibleTotal).toLocaleString('vi-VN')}đ</b>
          </p>
        )}
      </div>
      {ordersError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger-ink">
          <span>Chưa tải được hóa đơn từ máy chủ. Hãy kiểm tra kết nối rồi tải lại.</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:bg-inset"
            >
              Thử lại
            </button>
          )}
        </div>
      )}
      <p id="invoice-date-help" className="text-xs text-subtle">
        Nhập ngày theo định dạng dd/MM/yyyy, ví dụ 01/11/2026. Để trống để xem tất cả.
      </p>
      {parsedDate === null ? (
        <p role="alert" className="text-sm text-danger-ink">
          Ngày không hợp lệ. Hãy nhập dd/MM/yyyy.
        </p>
      ) : (
        <>
          <InvoiceHistoryList orders={visibleOrders} onSelect={setSelected} />
          {!visibleOrders.length && (
            <p className="text-sm text-subtle">
              {ordersError ? 'Không tải được hóa đơn từ máy chủ.' : loading ? 'Đang tải hóa đơn...' : 'Không có hóa đơn phù hợp.'}
            </p>
          )}
        </>
      )}
      {selected && refundOpen && (
        <RefundDialog
          order={selected}
          busy={busy}
          message={message}
          onClose={() => {
            if (!busy) setRefundOpen(false)
          }}
          onSave={(quantities) => void adjust('refund', quantities)}
        />
      )}
      {selected && !refundOpen && (
        <InvoiceDetail
          order={selected}
          settings={selected.receipt_settings ?? settings}
          busy={busy}
          message={message}
          onVoid={() => void voidOrder()}
          onRefund={() => {
            setMessage('')
            setRefundOpen(true)
          }}
          onClose={() => {
            setSelected(null)
            setMessage('')
          }}
          onPrint={() => void print(selected, selected.receipt_settings ?? settings)}
        />
      )}
    </section>
  )
}
