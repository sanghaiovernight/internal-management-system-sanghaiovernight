'use client'

import { createElement, useMemo, useState } from 'react'
import {
  Search,
  Plus,
  Trash2,
  BarChart3,
  TrendingUp,
  PieChart as PieChartIcon,
  Wallet,
  Users,
  Receipt,
  PackageSearch,
  FileWarning,
  Download,
  Clock,
  Boxes,
  ArrowUpRight,
  ArrowDownRight,
  CheckCircle2,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { metricLabel, isLowStock, isRetail, isIngredient } from '@/lib/catalog'
import { useConfirm } from './confirm-dialog'
import MoneyInput from './money-input'

const COLORS = ['#f97316', '#fb923c', '#f59e0b', '#10b981', '#6366f1']
const money = (value: number) => `${Math.round(value).toLocaleString('vi-VN')}đ`

type Metric = 'revenue' | 'count' | 'average'
type ChartKind = 'bar' | 'line' | 'pie'
type Period = 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom'

export type ReportTransactionItem = {
  id?: string
  name: string
  quantity: number
  price?: number | null
  category?: string
}

export type ReportTransaction = {
  code: string
  dateTime: string
  total: number
  subtotal?: number
  discount?: number
  status?: 'paid' | 'refunded' | 'voided'
  method: string
  soldItems: ReportTransactionItem[]
}

export type ReportProduct = {
  id: string
  name: string
  category?: string
  price: number
  costPrice?: number
  stock?: number
  productType?: string
  product_type?: string
  is_imported?: boolean | null
}

export type ReportExpense = {
  id: string
  description: string
  amount: number
  spentAt: string
}

type Props = {
  categories: string[]
  transactions: ReportTransaction[]
  products: ReportProduct[]
  expenses: ReportExpense[]
  onExpenseAdded: (expense: ReportExpense) => void
  onOpenInventory: (productId?: string) => void
  onDeleteExpense?: (id: string) => void
}

const Button = ({
  active,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) => (
  <button
    type="button"
    {...props}
    className={`rounded-lg transition ${active ? 'bg-brand text-white shadow-sm' : 'text-subtle hover:bg-inset'} ${props.className ?? ''}`}
  >
    {children}
  </button>
)

const formatCurrencyTick = (value: number) =>
  value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}tr`
    : value >= 1_000
      ? `${Math.round(value / 1_000)}k`
      : `${Math.round(value)}đ`

const formatMetricTick = (value: number, metric: Metric) =>
  metric === 'count' ? metricLabel(value, metric) : formatCurrencyTick(value)

const chartTooltip = (props: any) => {
  if (!props.active || !props.payload?.length) return null
  const row = props.payload[0]?.payload
  return (
    <div className="rounded-xl bg-tooltip px-3 py-2 text-xs text-white shadow-xl">
      <p className="mb-1 font-semibold">{props.label}</p>
      <p>Doanh thu: {money(row?.revenue ?? 0)}</p>
      <p>TC: {row?.count ?? 0} lượt</p>
      <p>TA: {money(row?.average ?? 0)}</p>
    </div>
  )
}

function toVietnamDate(value: string | Date) {
  const dateObj = new Date(value)
  return new Date(dateObj.toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }))
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function endOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999)
}

function parseIsoDay(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return null
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

function csvEscape(value: string | number) {
  const text = String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const EXPENSE_PRESETS = ['Nguyên liệu', 'Điện nước', 'Vận hành', 'Bao bì / Ly hộp']

export default function ReportsView({
  categories,
  transactions,
  products,
  expenses,
  onExpenseAdded,
  onOpenInventory,
  onDeleteExpense,
}: Props) {
  const confirm = useConfirm()
  const now = toVietnamDate(new Date())
  const today = dayKey(now)
  const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const yesterday = dayKey(yesterdayDate)
  const defaultCustomStart = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6))

  const [period, setPeriod] = useState<Period>('today')
  const [customStart, setCustomStart] = useState(defaultCustomStart)
  const [customEnd, setCustomEnd] = useState(today)
  const [activeMetric, setActiveMetric] = useState<Metric>('revenue')
  const [chartKind, setChartKind] = useState<ChartKind>('bar')
  const [compact, setCompact] = useState(true)
  const [menuTab, setMenuTab] = useState<'items' | 'categories'>('items')
  const [menuSort, setMenuSort] = useState<'revenue' | 'quantity'>('revenue')
  const [menuChart, setMenuChart] = useState<ChartKind>('bar')
  const [showExpenseForm, setShowExpenseForm] = useState(false)
  const [stockFilter, setStockFilter] = useState('')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState(0)
  const [query, setQuery] = useState('')

  const activeTransactions = useMemo(
    () => transactions.filter((transaction) => transaction.status !== 'voided'),
    [transactions],
  )

  const matchesRange = (value: string, start: Date, end: Date) => {
    const date = toVietnamDate(value)
    return !Number.isNaN(date.getTime()) && date >= start && date <= end
  }

  const matchesPeriod = (value: string) => {
    const date = toVietnamDate(value)
    if (Number.isNaN(date.getTime())) return false
    const key = dayKey(date)
    if (period === 'today') return key === today
    if (period === 'yesterday') return key === yesterday
    if (period === 'week') return date >= startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)) && date <= endOfDay(now)
    if (period === 'month') return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth()
    if (period === 'custom') {
      const start = parseIsoDay(customStart) ?? startOfDay(now)
      const end = parseIsoDay(customEnd) ?? startOfDay(now)
      const [from, to] = start <= end ? [startOfDay(start), endOfDay(end)] : [startOfDay(end), endOfDay(start)]
      return date >= from && date <= to
    }
    return true
  }

  const previousPeriodInfo = useMemo(() => {
    if (period === 'today') {
      return {
        label: 'hôm qua',
        start: startOfDay(yesterdayDate),
        end: endOfDay(yesterdayDate),
      }
    }
    if (period === 'yesterday') {
      const prev = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2)
      return { label: 'hôm kia', start: startOfDay(prev), end: endOfDay(prev) }
    }
    if (period === 'week') {
      return {
        label: '7 ngày trước',
        start: startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13)),
        end: endOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7)),
      }
    }
    if (period === 'month') {
      const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      const prevEnd = new Date(now.getFullYear(), now.getMonth(), 0)
      return { label: 'tháng trước', start: startOfDay(prevStart), end: endOfDay(prevEnd) }
    }
    return null
  }, [period, today, yesterday])

  const filtered = useMemo(
    () => activeTransactions.filter((transaction) => matchesPeriod(transaction.dateTime)),
    [activeTransactions, period, today, yesterday, customStart, customEnd],
  )

  const previousFiltered = useMemo(() => {
    if (!previousPeriodInfo) return []
    return activeTransactions.filter((transaction) =>
      matchesRange(transaction.dateTime, previousPeriodInfo.start, previousPeriodInfo.end),
    )
  }, [activeTransactions, previousPeriodInfo])

  const filteredExpenses = useMemo(
    () => expenses.filter((expense) => matchesPeriod(expense.spentAt)),
    [expenses, period, today, yesterday, customStart, customEnd],
  )

  const revenue = filtered.reduce((sum, item) => sum + Number(item.total || 0), 0)
  const totalDiscount = filtered.reduce((sum, item) => sum + Math.max(0, Number(item.discount || 0)), 0)
  const count = filtered.length
  const average = count ? revenue / count : 0

  const prevRevenue = previousFiltered.reduce((sum, item) => sum + Number(item.total || 0), 0)
  const prevCount = previousFiltered.length
  const prevAverage = prevCount ? prevRevenue / prevCount : 0

  const deltaPercent = (current: number, previous: number) => {
    if (!previousPeriodInfo || previous <= 0) return null
    return Math.round(((current - previous) / previous) * 100)
  }

  const metricValue = (items: ReportTransaction[]) =>
    activeMetric === 'revenue'
      ? items.reduce((sum, item) => sum + Number(item.total || 0), 0)
      : activeMetric === 'count'
        ? items.length
        : items.length
          ? items.reduce((sum, item) => sum + Number(item.total || 0), 0) / items.length
          : 0

  const title =
    period === 'today'
      ? 'Biểu đồ theo giờ (Hôm nay)'
      : period === 'yesterday'
        ? 'Biểu đồ theo giờ (Hôm qua)'
        : period === 'week'
          ? 'Biểu đồ 7 ngày qua'
          : period === 'month'
            ? 'Biểu đồ trong tháng'
            : period === 'custom'
              ? `Biểu đồ từ ${customStart.slice(8, 10)}/${customStart.slice(5, 7)} đến ${customEnd.slice(8, 10)}/${customEnd.slice(5, 7)}`
              : 'Biểu đồ tổng hợp'

  const allDistinctDays = useMemo(
    () => Array.from(new Set(filtered.map((item) => dayKey(toVietnamDate(item.dateTime))))).sort(),
    [filtered],
  )
  const groupAllByMonth = period === 'all' && allDistinctDays.length > 45

  const keys = useMemo(() => {
    if (period === 'today' || period === 'yesterday') {
      return Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
    }
    if (period === 'week') {
      return Array.from({ length: 7 }, (_, i) =>
        dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i)),
      )
    }
    if (period === 'month') {
      const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
      return Array.from({ length: daysInMonth }, (_, i) => dayKey(new Date(now.getFullYear(), now.getMonth(), i + 1)))
    }
    if (period === 'custom') {
      const s = parseIsoDay(customStart) ?? startOfDay(now)
      const e = parseIsoDay(customEnd) ?? startOfDay(now)
      const [from, to] = s <= e ? [s, e] : [e, s]
      const days: string[] = []
      const cursor = new Date(from)
      while (cursor <= to && days.length < 62) {
        days.push(dayKey(cursor))
        cursor.setDate(cursor.getDate() + 1)
      }
      return days.length ? days : allDistinctDays
    }
    if (groupAllByMonth) {
      return Array.from(new Set(filtered.map((item) => monthKey(toVietnamDate(item.dateTime))))).sort()
    }
    return allDistinctDays
  }, [period, today, customStart, customEnd, allDistinctDays, groupAllByMonth, filtered])

  const chartData = useMemo(
    () =>
      keys.map((key) => {
        const items = filtered.filter((item) => {
          const date = toVietnamDate(item.dateTime)
          if (period === 'today' || period === 'yesterday') {
            return String(date.getHours()).padStart(2, '0') === key
          }
          if (groupAllByMonth) {
            return monthKey(date) === key
          }
          return dayKey(date) === key
        })
        const value = metricValue(items)
        const itemRevenue = items.reduce((sum, item) => sum + Number(item.total || 0), 0)
        return {
          key,
          label:
            period === 'today' || period === 'yesterday'
              ? `${key}h`
              : groupAllByMonth
                ? `${key.slice(5, 7)}/${key.slice(0, 4)}`
                : `${key.slice(8, 10)}-${key.slice(5, 7)}`,
          revenue: itemRevenue,
          count: items.length,
          average: items.length ? itemRevenue / items.length : 0,
          value,
        }
      }),
    [keys, filtered, period, activeMetric, groupAllByMonth],
  )

  const visibleChart = compact
    ? chartData.filter((item, index, rows) => item.value > 0 || rows[index - 1]?.value > 0 || rows[index + 1]?.value > 0)
    : chartData
  const donutData = visibleChart.filter((item) => item.value > 0)

  const productById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products])
  const productByName = useMemo(
    () => new Map(products.map((product) => [product.name.trim().toLowerCase(), product])),
    [products],
  )

  const { itemRows, categoryRows, totalItemRevenue } = useMemo(() => {
    const itemMap = new Map<string, { name: string; quantity: number; revenue: number }>()
    const catMap = new Map<string, { name: string; quantity: number; revenue: number }>()
    let grossItemRevenue = 0

    for (const transaction of filtered) {
      for (const line of transaction.soldItems || []) {
        const qty = Number(line.quantity || 0)
        if (!Number.isFinite(qty) || qty <= 0) continue
        const product = (line.id ? productById.get(line.id) : undefined) ?? productByName.get(line.name.trim().toLowerCase())
        const unitPrice = line.price != null && Number.isFinite(Number(line.price)) ? Number(line.price) : Number(product?.price ?? 0)
        const lineRevenue = qty * unitPrice
        grossItemRevenue += lineRevenue

        const itemEntry = itemMap.get(line.name) ?? { name: line.name, quantity: 0, revenue: 0 }
        itemEntry.quantity += qty
        itemEntry.revenue += lineRevenue
        itemMap.set(line.name, itemEntry)

        const categoryName = (line.category && line.category !== 'Khác' ? line.category : product?.category) || 'Khác'
        const catEntry = catMap.get(categoryName) ?? { name: categoryName, quantity: 0, revenue: 0 }
        catEntry.quantity += qty
        catEntry.revenue += lineRevenue
        catMap.set(categoryName, catEntry)
      }
    }

    const comparator = (a: { quantity: number; revenue: number }, b: { quantity: number; revenue: number }) =>
      menuSort === 'revenue' ? b.revenue - a.revenue || b.quantity - a.quantity : b.quantity - a.quantity || b.revenue - a.revenue

    return {
      itemRows: [...itemMap.values()].sort(comparator).slice(0, 8),
      categoryRows: [...catMap.values()].sort(comparator).slice(0, 8),
      totalItemRevenue: grossItemRevenue,
    }
  }, [filtered, productById, productByName, menuSort])

  const menuData = menuTab === 'items' ? itemRows : categoryRows
  const totalExpenses = filteredExpenses.reduce((sum, item) => sum + Number(item.amount || 0), 0)
  const importExpenses = filteredExpenses
    .filter((item) => item.description.startsWith('Nhập hàng:'))
    .reduce((sum, item) => sum + Number(item.amount || 0), 0)
  const operatingExpenses = Math.max(0, totalExpenses - importExpenses)
  const netCashflow = revenue - totalExpenses

  const cash = filtered.filter((item) => item.method === 'Tiền mặt').reduce((sum, item) => sum + Number(item.total || 0), 0)
  const transfer = Math.max(0, revenue - cash)
  const cashPct = revenue > 0 ? Math.round((cash / revenue) * 100) : 0
  const transferPct = revenue > 0 ? 100 - cashPct : 0

  const peakHour = useMemo(() => {
    if (!filtered.length) return null
    const hours = new Map<number, { count: number; revenue: number }>()
    for (const item of filtered) {
      const h = toVietnamDate(item.dateTime).getHours()
      const current = hours.get(h) ?? { count: 0, revenue: 0 }
      current.count += 1
      current.revenue += Number(item.total || 0)
      hours.set(h, current)
    }
    const best = [...hours.entries()].sort((a, b) => b[1].revenue - a[1].revenue || b[1].count - a[1].count)[0]
    return best ? { hour: best[0], count: best[1].count, revenue: best[1].revenue } : null
  }, [filtered])

  const inventoryValuation = useMemo(() => {
    const tracked = products.filter((product) => isRetail(product) && (product.stock ?? 0) > 0)
    const totalValue = tracked.reduce((sum, product) => sum + Number(product.stock ?? 0) * Number(product.costPrice ?? 0), 0)
    return { totalValue, skuCount: tracked.length }
  }, [products])

  const allLowStock = useMemo(() => products.filter((product) => isLowStock(product)), [products])
  const lowStock = useMemo(
    () =>
      allLowStock.filter(
        (product) =>
          product.name.toLowerCase().includes(query.toLowerCase()) && (!stockFilter || product.category === stockFilter),
      ),
    [allLowStock, query, stockFilter],
  )

  const addExpense = () => {
    if (!description.trim() || !Number.isFinite(amount) || amount <= 0) return
    onExpenseAdded({
      id: crypto.randomUUID(),
      description: description.trim(),
      amount,
      spentAt: new Date().toISOString(),
    })
    setDescription('')
    setAmount(0)
    setShowExpenseForm(false)
  }

  const handleDeleteExpense = async (expense: ReportExpense) => {
    if (!onDeleteExpense) return
    const isImport = expense.description.startsWith('Nhập hàng:')
    const ok = await confirm({
      title: 'Xóa khoản chi này?',
      description: isImport
        ? `“${expense.description}” (${money(expense.amount)}) được tạo từ phiếu nhập hàng. Xóa ở đây chỉ bỏ khỏi Sổ chi phí, không thay đổi tồn kho.`
        : `Xóa khoản chi “${expense.description}” (${money(expense.amount)}) khỏi Sổ chi phí?`,
      confirmLabel: 'Xóa khoản chi',
    })
    if (ok) onDeleteExpense(expense.id)
  }

  const handleExportCsv = () => {
    const lines: string[] = [
      ['Mã đơn', 'Thời gian (VN)', 'Phương thức', 'Tạm tính', 'Giảm giá', 'Tổng thu', 'Món đã bán'].map(csvEscape).join(','),
      ...filtered.map((tx) =>
        [
          tx.code,
          toVietnamDate(tx.dateTime).toLocaleString('vi-VN'),
          tx.method,
          tx.subtotal ?? tx.total,
          tx.discount ?? 0,
          tx.total,
          (tx.soldItems || []).map((item) => `${item.name} x${item.quantity}`).join('; '),
        ]
          .map(csvEscape)
          .join(','),
      ),
      '',
      ['Tổng hợp kỳ', title].map(csvEscape).join(','),
      ['Tổng doanh thu', revenue].map(csvEscape).join(','),
      ['Tổng lượt khách (TC)', count].map(csvEscape).join(','),
      ['Trung bình bill (TA)', Math.round(average)].map(csvEscape).join(','),
      ['Tiền mặt', cash].map(csvEscape).join(','),
      ['Chuyển khoản', transfer].map(csvEscape).join(','),
      ['Tổng chi phí', totalExpenses].map(csvEscape).join(','),
      ['Dòng tiền thuần (Thu - Chi)', netCashflow].map(csvEscape).join(','),
    ]
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `bao-cao-${period}-${today}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const metricUnit = activeMetric === 'count' ? 'TC (lượt)' : activeMetric === 'average' ? 'TA (đ)' : 'Doanh thu (đ)'
  const axisMax = Math.max(...chartData.map((item) => item.value), 0)
  const axisStep =
    activeMetric === 'count'
      ? Math.max(1, Math.ceil(Math.max(axisMax, 1) / 4))
      : axisMax > 1_000_000
        ? 300_000
        : axisMax > 500_000
          ? 100_000
          : 50_000
  const axisDomainMax =
    activeMetric === 'count'
      ? Math.max(4, Math.ceil(Math.max(axisMax, 1) / axisStep) * axisStep)
      : Math.max(axisStep, Math.ceil(Math.max(axisMax, 1) / axisStep) * axisStep)
  const axisTickCount = activeMetric === 'count' ? Math.min(6, Math.floor(axisDomainMax / axisStep) + 1) : 5

  const kpiCards = [
    {
      key: 'revenue' as const,
      label: 'Tổng doanh thu',
      value: money(revenue),
      delta: deltaPercent(revenue, prevRevenue),
      note: totalDiscount > 0 ? `Giảm giá: -${money(totalDiscount)}` : null,
      icon: createElement(Wallet, { className: 'size-4' }),
    },
    {
      key: 'count' as const,
      label: 'TC · Tổng lượt khách',
      value: `${count} lượt`,
      delta: deltaPercent(count, prevCount),
      note: peakHour ? `Cao điểm: ${String(peakHour.hour).padStart(2, '0')}h` : null,
      icon: createElement(Users, { className: 'size-4' }),
    },
    {
      key: 'average' as const,
      label: 'TA · Trung bình bill',
      value: money(average),
      delta: deltaPercent(average, prevAverage),
      note: null,
      icon: createElement(Receipt, { className: 'size-4' }),
    },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Báo cáo</h1>
          <p className="text-sm text-subtle">Tổng quan hiệu suất kinh doanh &amp; dòng tiền</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 rounded-lg bg-inset p-1">
            {(
              [
                ['today', 'Hôm nay'],
                ['yesterday', 'Hôm qua'],
                ['week', '7 ngày qua'],
                ['month', 'Tháng này'],
                ['all', 'Tất cả'],
                ['custom', 'Tùy chọn'],
              ] as const
            ).map(([value, label]) => (
              <Button key={value} active={period === value} onClick={() => setPeriod(value)} className="px-3 py-1.5 text-xs">
                {label}
              </Button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!filtered.length && !filteredExpenses.length}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-inset disabled:opacity-40"
          >
            <Download className="size-3.5" />
            Xuất CSV
          </button>
        </div>
      </div>

      {period === 'custom' && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-xs">
          <label className="flex items-center gap-2 font-medium text-subtle">
            Từ ngày
            <input
              type="date"
              value={customStart}
              onChange={(event) => setCustomStart(event.target.value)}
              className="rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink"
            />
          </label>
          <label className="flex items-center gap-2 font-medium text-subtle">
            Đến ngày
            <input
              type="date"
              value={customEnd}
              onChange={(event) => setCustomEnd(event.target.value)}
              className="rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink"
            />
          </label>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {kpiCards.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => setActiveMetric(card.key)}
            className={`rounded-2xl border bg-surface p-4 text-left shadow-sm transition ${
              activeMetric === card.key ? 'border-brand ring-2 ring-brand' : 'border-line'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex size-9 items-center justify-center rounded-full bg-tint text-accent-ink">{card.icon}</span>
              {card.delta !== null && (
                <span
                  className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    card.delta >= 0 ? 'bg-success-soft text-success-ink' : 'bg-danger-soft text-danger-ink'
                  }`}
                >
                  {card.delta >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                  {card.delta >= 0 ? `+${card.delta}%` : `${card.delta}%`}
                </span>
              )}
            </div>
            <p className="mt-3 text-xs text-subtle">{card.label}</p>
            <p className="mt-1 text-2xl font-bold text-ink">{card.value}</p>
            {(card.note || (card.delta !== null && previousPeriodInfo)) && (
              <p className="mt-1 text-[11px] text-subtle">
                {card.note ?? `So với ${previousPeriodInfo?.label}`}
              </p>
            )}
          </button>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-xs shadow-sm">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-tint text-accent-ink">
            <Clock className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-subtle">Khung giờ cao điểm</p>
            <p className="truncate font-semibold text-ink">
              {peakHour
                ? `${String(peakHour.hour).padStart(2, '0')}h–${String((peakHour.hour + 1) % 24).padStart(2, '0')}h · ${peakHour.count} lượt (${money(peakHour.revenue)})`
                : 'Chưa có dữ liệu'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-xs shadow-sm">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-success-soft text-success-ink">
            <Wallet className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-subtle">Tỷ trọng thanh toán</p>
            <p className="truncate font-semibold text-ink">
              {revenue > 0 ? `Tiền mặt ${cashPct}% · Chuyển khoản ${transferPct}%` : 'Chưa có giao dịch'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-xs shadow-sm">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-info-soft text-info-ink">
            <Boxes className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-subtle">Vốn tồn kho (hàng nhập &amp; nguyên liệu)</p>
            <p className="truncate font-semibold text-ink">
              {money(inventoryValuation.totalValue)} · {inventoryValuation.skuCount} mặt hàng
            </p>
          </div>
        </div>
      </div>

      <section className="rounded-2xl border border-line bg-surface p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-ink">{title}</h2>
            <p className="text-xs text-subtle">
              Chỉ số: {activeMetric === 'revenue' ? 'Doanh thu' : activeMetric === 'count' ? 'TC' : 'TA'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1 text-xs text-subtle">
              <input type="checkbox" checked={compact} onChange={(event) => setCompact(event.target.checked)} /> Thu gọn
              khoảng trống
            </label>
            <div className="flex gap-1 rounded-lg bg-inset p-1">
              {(
                [
                  ['bar', BarChart3, 'Biểu đồ cột'],
                  ['line', TrendingUp, 'Biểu đồ đường'],
                  ['pie', PieChartIcon, 'Biểu đồ tròn'],
                ] as const
              ).map(([kind, Icon, label]) => (
                <Button
                  key={kind}
                  active={chartKind === kind}
                  title={label}
                  aria-label={label}
                  onClick={() => setChartKind(kind)}
                  className="p-2"
                >
                  {createElement(Icon as React.ElementType, { className: 'size-4' })}
                </Button>
              ))}
            </div>
          </div>
        </div>
        <div className="h-[280px] w-full">
          {chartKind === 'pie' ? (
            <DonutChart
              data={donutData}
              metric={activeMetric}
              total={metricValue(filtered)}
              note={activeMetric === 'average' && donutData.length > 0 ? 'Tỷ trọng giá trị trung bình bill theo mốc thời gian' : undefined}
            />
          ) : !filtered.length ? (
            <div className="grid h-full place-items-center rounded-xl border border-dashed border-line text-center text-sm text-subtle">
              <div>
                <p>Chưa có dữ liệu trong kỳ này</p>
                <p className="mt-1 text-xs">{metricUnit}</p>
              </div>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              {chartKind === 'bar' ? (
                <BarChart data={visibleChart} margin={{ top: 12, right: 8, bottom: 4, left: 8 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} />
                  <YAxis
                    width={70}
                    allowDecimals={activeMetric !== 'count'}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11 }}
                    tickFormatter={(value) => formatMetricTick(Number(value), activeMetric)}
                    domain={[0, axisDomainMax]}
                    tickCount={axisTickCount}
                  />
                  <Tooltip content={chartTooltip} />
                  <Legend formatter={() => metricUnit} />
                  <Bar dataKey="value" fill="#f97316" maxBarSize={42} radius={[6, 6, 0, 0]} />
                </BarChart>
              ) : (
                <AreaChart data={visibleChart} margin={{ top: 12, right: 8, bottom: 4, left: 8 }}>
                  <defs>
                    <linearGradient id="orangeGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f97316" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#f97316" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} />
                  <YAxis
                    width={70}
                    allowDecimals={activeMetric !== 'count'}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11 }}
                    tickFormatter={(value) => formatMetricTick(Number(value), activeMetric)}
                    domain={[0, axisDomainMax]}
                    tickCount={axisTickCount}
                  />
                  <Tooltip content={chartTooltip} />
                  <Legend formatter={() => metricUnit} />
                  <Area
                    type="monotone"
                    dataKey="value"
                    stroke="#f97316"
                    strokeWidth={2.5}
                    fill="url(#orangeGradient)"
                    activeDot={{ r: 5, fill: '#f97316' }}
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold">Món bán chạy nhất</h2>
            <p className="text-xs text-subtle">Tính theo đơn giá thực tế tại thời điểm bán</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg bg-inset p-1">
              {(
                [
                  ['items', 'Theo Món'],
                  ['categories', 'Theo Danh mục'],
                ] as const
              ).map(([key, label]) => (
                <Button key={key} active={menuTab === key} onClick={() => setMenuTab(key)} className="px-3 py-1.5 text-xs">
                  {label}
                </Button>
              ))}
            </div>
            <div className="flex rounded-lg bg-inset p-1">
              {(
                [
                  ['revenue', 'Doanh thu'],
                  ['quantity', 'Số lượng'],
                ] as const
              ).map(([key, label]) => (
                <Button key={key} active={menuSort === key} onClick={() => setMenuSort(key)} className="px-2.5 py-1.5 text-xs">
                  {label}
                </Button>
              ))}
            </div>
            <div className="flex rounded-lg bg-inset p-1">
              {(
                [
                  ['bar', BarChart3, 'Biểu đồ cột món bán chạy'],
                  ['line', TrendingUp, 'Biểu đồ đường món bán chạy'],
                  ['pie', PieChartIcon, 'Biểu đồ tròn món bán chạy'],
                ] as const
              ).map(([kind, Icon, label]) => (
                <Button
                  key={kind}
                  active={menuChart === kind}
                  title={label}
                  aria-label={label}
                  onClick={() => setMenuChart(kind)}
                  className="p-2"
                >
                  {createElement(Icon as React.ElementType, { className: 'size-4' })}
                </Button>
              ))}
            </div>
          </div>
        </div>
        {!menuData.length ? (
          <div className="grid h-[180px] place-items-center rounded-xl border border-dashed border-line text-sm text-subtle">
            Chưa có dữ liệu bán hàng trong kỳ này
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
            <div className="h-[260px]">
              {menuChart === 'pie' ? (
                <DonutChart
                  data={menuData}
                  metric={menuSort === 'revenue' ? 'revenue' : 'count'}
                  total={menuData.reduce((sum, item) => sum + (menuSort === 'revenue' ? item.revenue : item.quantity), 0)}
                />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  {menuChart === 'bar' ? (
                    <BarChart data={menuData} layout="vertical" margin={{ left: 20, right: 12 }}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
                      <XAxis
                        type="number"
                        tickFormatter={(value) =>
                          menuSort === 'revenue' ? formatCurrencyTick(Number(value)) : `${Math.round(Number(value))}`
                        }
                        axisLine={false}
                      />
                      <YAxis type="category" dataKey="name" width={100} tick={{ fontSize: 11 }} />
                      <Tooltip
                        formatter={(value: unknown) =>
                          menuSort === 'revenue' ? money(Number(value || 0)) : `${Number(value || 0)} món`
                        }
                      />
                      <Bar dataKey={menuSort} fill="#f97316" radius={[0, 5, 5, 0]} maxBarSize={24} />
                    </BarChart>
                  ) : (
                    <AreaChart data={menuData}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                      <YAxis
                        tickFormatter={(value) =>
                          menuSort === 'revenue' ? formatCurrencyTick(Number(value)) : `${Math.round(Number(value))}`
                        }
                      />
                      <Tooltip
                        formatter={(value: unknown) =>
                          menuSort === 'revenue' ? money(Number(value || 0)) : `${Number(value || 0)} món`
                        }
                      />
                      <Area type="monotone" dataKey={menuSort} stroke="#f97316" fill="url(#orangeGradient)" />
                    </AreaChart>
                  )}
                </ResponsiveContainer>
              )}
            </div>
            <div className="space-y-3">
              {menuData.map((item, index) => {
                const share = totalItemRevenue > 0 ? Math.round((item.revenue / totalItemRevenue) * 100) : 0
                return (
                  <div key={item.name} className="rounded-xl border border-line/70 bg-inset/40 px-3 py-2">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate font-semibold">
                        <span className="mr-1.5 text-xs text-subtle">#{index + 1}</span>
                        {item.name}
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          index === 0 ? 'bg-tint text-accent-ink' : 'bg-inset text-subtle'
                        }`}
                      >
                        {index === 0 ? `Top 1 · ${share}% DT` : `${share}% DT`}
                      </span>
                    </div>
                    <div className="mt-1 flex justify-between text-xs text-subtle">
                      <span>{item.quantity} món</span>
                      <b className="text-ink">{money(item.revenue)}</b>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-bold">Dòng tiền thuần &amp; Sổ chi phí</h2>
              <p className="text-xs text-subtle">Thu bán hàng trừ chi phí phát sinh trong kỳ</p>
              <p className={`mt-1.5 text-3xl font-extrabold ${netCashflow < 0 ? 'text-danger-ink' : 'text-success-ink'}`}>
                {money(netCashflow)}
              </p>
            </div>
            <Button
              onClick={() => setShowExpenseForm((value) => !value)}
              className="flex shrink-0 items-center gap-1 bg-tint px-3 py-1.5 text-xs font-medium text-accent-ink hover:bg-tint"
            >
              <Plus className="size-3" /> Ghi khoản chi
            </Button>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-inset p-3 text-xs">
            <div>
              <p className="text-subtle">Tổng thu</p>
              <p className="mt-0.5 font-bold text-ink">{money(revenue)}</p>
            </div>
            <div>
              <p className="text-subtle">Tổng chi</p>
              <p className="mt-0.5 font-bold text-danger-ink">-{money(totalExpenses)}</p>
            </div>
            <div>
              <p className="text-subtle">Nhập / Khác</p>
              <p className="mt-0.5 font-semibold text-ink">
                {formatCurrencyTick(importExpenses)} / {formatCurrencyTick(operatingExpenses)}
              </p>
            </div>
          </div>

          <div className="mt-4">
            <div className="flex h-2 overflow-hidden rounded-full bg-inset">
              <div className="bg-brand" style={{ width: `${revenue ? (cash / revenue) * 100 : 0}%` }} />
              <div className="bg-emerald-500" style={{ width: `${revenue ? (transfer / revenue) * 100 : 0}%` }} />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <span>
                Tiền mặt <b>{money(cash)}</b> {revenue > 0 && <span className="text-subtle">({cashPct}%)</span>}
              </span>
              <span className="text-right">
                Chuyển khoản <b>{money(transfer)}</b> {revenue > 0 && <span className="text-subtle">({transferPct}%)</span>}
              </span>
            </div>
          </div>

          {showExpenseForm && (
            <div className="mt-4 space-y-2 rounded-xl border border-line bg-inset/50 p-3">
              <div className="flex flex-wrap gap-1.5">
                {EXPENSE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDescription((current) => (current.trim() ? current : preset))}
                    className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-subtle hover:border-brand hover:text-ink"
                  >
                    + {preset}
                  </button>
                ))}
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_140px_auto]">
                <input
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Nội dung chi"
                  className="rounded-lg border border-line px-3 py-2 text-sm"
                />
                <MoneyInput
                  value={amount}
                  onChange={setAmount}
                  placeholder="Số tiền (đ)"
                  className="rounded-lg border border-line px-3 py-2 text-sm"
                />
                <Button onClick={addExpense} className="bg-brand px-3 py-2 text-xs font-semibold text-white">
                  Lưu
                </Button>
              </div>
            </div>
          )}

          <div className="mt-4 max-h-[190px] space-y-2 overflow-y-auto pr-1 text-sm [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-inset">
            {filteredExpenses.length ? (
              filteredExpenses.map((expense) => (
                <div key={expense.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-inset/60">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{expense.description}</p>
                    <p className="text-[11px] text-subtle">{toVietnamDate(expense.spentAt).toLocaleString('vi-VN')}</p>
                  </div>
                  <span className="flex shrink-0 items-center gap-2 font-semibold">
                    {money(expense.amount)}
                    <button
                      type="button"
                      onClick={() => void handleDeleteExpense(expense)}
                      aria-label="Xóa khoản chi"
                      className="rounded p-1 text-subtle hover:bg-danger-soft hover:text-danger-ink"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </span>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed border-line py-5 text-center text-xs text-subtle">
                <FileWarning className="mx-auto mb-1 size-5" />
                Chưa phát sinh khoản chi nào trong kỳ
              </div>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-surface p-5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-bold">Cảnh báo tồn kho</h2>
                {allLowStock.length > 0 && (
                  <span className="rounded-full bg-danger-soft px-2 py-0.5 text-xs font-bold text-danger-ink">
                    {allLowStock.length}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-subtle">Hàng nhập &amp; nguyên liệu có tồn kho ≤ 5 (bấm vào món để nhập nhanh)</p>
            </div>
            <button
              type="button"
              onClick={() => onOpenInventory()}
              className="flex shrink-0 items-center gap-1 rounded-lg bg-tint px-3 py-1.5 text-xs font-medium text-accent-ink hover:bg-tint"
            >
              <PackageSearch className="size-3" /> Nhập hàng ngay
            </button>
          </div>
          <div className="mt-4">
            <div className="mb-2 flex flex-wrap gap-1">
              {['', ...categories].map((name) => (
                <Button
                  key={name}
                  active={stockFilter === name}
                  onClick={() => setStockFilter(name)}
                  className="max-w-full break-words px-2 py-1 text-[11px]"
                >
                  {name || 'Tất cả'}
                </Button>
              ))}
            </div>
            <div className="relative w-full">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-subtle" />
              <input
                aria-label="Tìm nhanh sản phẩm"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Tìm nhanh sản phẩm"
                className="w-full rounded-lg border border-line py-2 pl-10 pr-3 text-sm"
              />
            </div>
          </div>
          <div className="mt-4 max-h-[210px] space-y-1.5 overflow-y-auto pr-1 text-sm [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-inset">
            {lowStock.length ? (
              lowStock.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => onOpenInventory(product.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-inset"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{product.name}</span>
                    {isIngredient(product) && (
                      <span className="shrink-0 rounded-full bg-info-soft px-2 py-0.5 text-[10px] font-semibold text-info-ink">
                        Nguyên liệu
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 rounded-full bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger-ink">
                    {product.stock || 0}
                  </span>
                </button>
              ))
            ) : (
              <div className="rounded-xl border border-dashed border-line py-5 text-center text-xs text-subtle">
                <CheckCircle2 className="mx-auto mb-1 size-5 text-success-ink" />
                {allLowStock.length === 0
                  ? 'Tất cả hàng nhập & nguyên liệu đều đủ tồn kho (> 5).'
                  : 'Không có mặt hàng sắp hết khớp bộ lọc.'}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

function DonutChart({
  data,
  metric,
  total,
  note,
}: {
  data: Array<{ key?: string; label?: string; name?: string; value?: number; revenue?: number; quantity?: number }>
  metric: Metric
  total: number
  note?: string
}) {
  const rows = data
    .map((item) => ({
      ...item,
      value:
        metric === 'revenue'
          ? item.revenue || item.value || 0
          : metric === 'count'
            ? item.quantity || item.value || 0
            : item.value || 0,
    }))
    .filter((item) => item.value > 0)

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center gap-6">
        <div className="relative h-full min-w-0 flex-1">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={rows}
                dataKey="value"
                nameKey="label"
                innerRadius={65}
                outerRadius={95}
                cornerRadius={6}
                paddingAngle={4}
              >
                {rows.map((item, index) => (
                  <Cell key={item.label || item.name || item.key || index} fill={COLORS[index % COLORS.length]} />
                ))}
              </Pie>
              <Tooltip formatter={(value: unknown) => metricLabel(Number(value || 0), metric)} />
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center">
            <span className="text-xs text-subtle">
              Tổng
              <br />
              <b className="text-sm text-ink">{metricLabel(total, metric)}</b>
            </span>
          </div>
        </div>
        {rows.length > 0 && (
          <div className="max-h-full space-y-2 overflow-y-auto text-xs">
            {rows.map((item, index) => (
              <div key={item.label || item.name || item.key || index}>
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full" style={{ background: COLORS[index % COLORS.length] }} />
                  {item.label || item.name || item.key}
                </div>
                <div className="pl-4 text-subtle">{metricLabel(item.value, metric)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
      {note && <p className="mt-1 text-center text-[11px] text-subtle">{note}</p>}
    </div>
  )
}
