'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { Minus, Plus, Search, ShoppingBag, Package, BarChart3, BarChartBig, PieChart, CreditCard, Banknote, Trash2, X, ChevronDown, ReceiptText, AlertTriangle, CircleDollarSign, Users, TrendingUp, Pencil, Sun, Moon, CheckCircle2, AlertCircle, Volume2, Smartphone, Copy } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { getSupabaseClient } from '@/lib/supabase/client'
import ReportsView from './reports-view'
import { parseTransactionItems } from '@/lib/transaction-items'
import InventoryManager from './inventory-manager'
import ActivityLog from './activity-log'
import InvoicesView from './invoices-view'
import ReceiptPrinter, { type ReceiptPrinterHandle } from './receipt-printer'
import { useReceiptSettings, useOrders } from '@/lib/hooks/use-receipts'
import { normalizeOrder } from '@/lib/receipts'
import { announceVerifiedPayment, primePaymentAudio } from '@/lib/payment-sound'

import ThemeToggle from './theme-toggle'
import SessionLock from './session-lock'
import ProductPhoto from './product-photo'
import { isRetail, isIngredient, normalizedProductKind, stockProblem, FALLBACK_CATEGORY } from '@/lib/catalog'
import type { Product } from '@/lib/product'
import { useCategories } from '@/lib/hooks/use-categories'
import { useBarcodeScanner } from '@/lib/hooks/use-barcode-scanner'
import { CameraScanner, ScanButton } from './barcode-scanner'

type CartLine = Product & { quantity: number; note?: string }
type Transaction = { code: string; dateTime: string; items: string | { name:string;quantity:number }[]; total: number; method: string; soldItems: { name: string; quantity: number; price?: number; category?: string }[] }

const emptyProducts: Product[] = []

const money = (value: number) => `${value.toLocaleString('vi-VN')}đ`
  const formatTransactionItems = (items: { name: string; quantity: number }[], fallback = '') => { if (items.length) return items.map((item) => `${item.name} × ${item.quantity}${(item as { note?: string }).note ? ` (${(item as { note?: string }).note})` : ''}`).join(', '); try { const parsed = JSON.parse(fallback); return Array.isArray(parsed) ? parsed.map((item: { name?: string; quantity?: number }) => `${item.name ?? 'Món hàng'} × ${item.quantity ?? 1}`).join(', ') : fallback } catch { return fallback } }
  const formatTransactionDate = (value: string) => { const date = new Date(value); if (Number.isNaN(date.getTime())) return value; return new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', hourCycle: 'h23' }).format(date).replace(',', ' •') }
const formatCashInput = (value: string) => {
  const digits = value.replace(/\D/g, '')
  return digits ? `${Number(digits).toLocaleString('vi-VN')} đ` : ''
}

export function PosDashboard() {
  const [activeTab, setActiveTab] = useState<'pos' | 'inventory' | 'reports' | 'invoices' | 'activity'>('pos')
  const [inventoryTabRequest, setInventoryTabRequest] = useState<{ tab: 'stock' | 'receiving' | 'audit'; seq: number } | null>(null)
  const receiptConfig = useReceiptSettings()
  const invoices = useOrders()
  const printer = useRef<ReceiptPrinterHandle>(null)
  const [products, setProducts] = useState<Product[]>(emptyProducts)
  const [cart, setCart] = useState<CartLine[]>([])
  const [cartHydrated, setCartHydrated] = useState(false)
  const cartSnapshot = useRef('')
  const cartWriteQueue = useRef<Promise<void>>(Promise.resolve())
  const [cartTabs, setCartTabs] = useState<CartLine[][]>([cart])
  const [activeCartTab, setActiveCartTab] = useState(0)
  const [discount, setDiscount] = useState(0)
  const [discountOpen, setDiscountOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [productFilter, setProductFilter] = useState('')
  const [cameraOpen, setCameraOpen] = useState(false)
  const [scannerToast, setScannerToast] = useState<{ message: string; error?: boolean } | null>(null)
  const [toast, setToast] = useState<{ title: string; description: string; error?: boolean } | null>(null)
  const showToast = (nextToast: { title: string; description: string; error?: boolean }) => { setToast(nextToast); window.setTimeout(() => setToast(null), 2500) }
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paying, setPaying] = useState(false)
  const paymentLock = useRef(false)
  const paymentAttempt = useRef<{ fingerprint: string; requestId: string } | null>(null)
  const [cartSheetOpen, setCartSheetOpen] = useState(false)
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null)
  useEffect(() => { const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && cartSheetOpen) setCartSheetOpen(false) }; window.addEventListener('keydown', onEscape); return () => window.removeEventListener('keydown', onEscape) }, [cartSheetOpen])
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'transfer'>('cash')
  const [cashReceived, setCashReceived] = useState('')
  const [inventoryProducts, setInventoryProducts] = useState<Product[]>([])
  const posProducts = inventoryProducts.filter((product)=>!isIngredient(product))
  const { categories: categoryLabels, createCategory, deleteCategory, categoryError } = useCategories(inventoryProducts)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const supabase = getSupabaseClient()
  const db = supabase as any
  const { data: savedProducts, error: productsError, mutate: refreshProducts } = useSWR('pos-products', async () => {
    const { data, error } = await db.from('pos_products').select('*').order('name').limit(1000)
    if (error) throw error
    return data ?? []
  }, { refreshInterval: 15000 })
  useEffect(() => {
    if (!savedProducts) return
    const mapped: Product[] = savedProducts.map((product: any) => ({
      id: String(product.id), name: String(product.name ?? '').trim(), category: String(product.category ?? product.tag ?? '').trim(),
      ...normalizedProductKind(product.product_type,product.is_imported), price: Number(product.price) || 0,
      cost: Number(product.cost_price ?? product.cost ?? 0), costPrice: Number(product.cost_price ?? product.cost ?? 0),
      barcode: String(product.barcode ?? '').trim(), imageUrl: product.image_url ?? '', stock: Number(product.stock) || 0,
      accent: product.accent ?? 'bg-tint text-accent-ink', tag: product.tag ?? '', brand: product.brand ?? '', distributor: product.distributor ?? '',
    }))
    setProducts(mapped); setInventoryProducts(mapped)
  }, [savedProducts])
  function applyInventoryChange(next: Product[]) {
    setInventoryProducts(next); setProducts(next)
    void refreshProducts((current: any[] | undefined) => next.map((product) => ({
      ...(current?.find((row: any) => String(row.id) === product.id) ?? {}),
      id: product.id, name: product.name, category: product.category, tag: product.tag, price: product.price,
      stock: product.stock, cost_price: product.costPrice, barcode: product.barcode, image_url:product.imageUrl,
      is_imported: product.is_imported === true, product_type: product.productType,
    })), { revalidate: false })
  }
  async function removeCategory(name: string) {
    await deleteCategory(name)
    applyInventoryChange(inventoryProducts.map((product) => product.category === name ? { ...product, category: FALLBACK_CATEGORY, tag: FALLBACK_CATEGORY } : product))
    if (productFilter === name) setProductFilter('')
  }
  const [expenses, setExpenses] = useState<{ id: string; description: string; amount: number; spentAt: string }[]>([])
  const { data: savedExpenses, mutate: refreshExpenses } = useSWR('pos-expenses', async () => {
    const { data, error } = await db.from('pos_expenses').select('id, description, amount, spent_at').order('spent_at', { ascending: false })
    if (error) throw error
    return data ?? []
  })
  useEffect(() => { if (savedExpenses) setExpenses(savedExpenses.map((expense: { id: string; description: string; amount: number; spent_at: string }) => ({ id: expense.id, description: expense.description, amount: expense.amount, spentAt: expense.spent_at }))) }, [savedExpenses])
  
  const { data: persistedState } = useSWR<{ savedCart: { product_id: string; quantity: number }[]; savedTransactions: { code: string; date_time: string; total: number; method: string; items: string; sold_items: { name: string; quantity: number }[] }[] }>('pos-state', async () => {
  if (!supabase) return { savedCart: [], savedTransactions: [] }
  const [{ data: savedCart, error: cartError }, { data: savedTransactions, error: transactionError }] = await Promise.all([
  db.from('pos_cart_lines').select('product_id, quantity'),
  db.from('pos_transactions').select('*').order('date_time', { ascending: false }).limit(1000),
  ])
  if (cartError) throw cartError
  if (transactionError) console.error('[v0] Failed to fetch pos_transactions:', transactionError)
  return { savedCart: savedCart ?? [], savedTransactions: savedTransactions ?? [] }
  })

  useEffect(() => {
    if (!persistedState || !savedProducts || cartHydrated) return
    const serverCart = persistedState.savedCart.map((line) => {
      const product = posProducts.find((candidate) => candidate.id === line.product_id)
      return product ? { ...product, quantity: line.quantity } : null
    }).filter((line): line is CartLine => Boolean(line))
    let restoredTabs: CartLine[][] | null = null
    let restoredActive = 0
    try {
      const raw = localStorage.getItem('sanghai_pos_cart_tabs')
      if (raw) {
        const parsed = JSON.parse(raw) as { tabs?: { id: string; quantity: number; note?: string }[][]; active?: number }
        if (Array.isArray(parsed.tabs) && parsed.tabs.length) {
          restoredTabs = parsed.tabs.slice(0, 3).map((tab) => Array.isArray(tab) ? tab.map((item) => {
            const product = posProducts.find((candidate) => candidate.id === item.id)
            return product ? { ...product, quantity: Math.max(1, Number(item.quantity) || 1), ...(item.note ? { note: String(item.note) } : {}) } : null
          }).filter((line): line is CartLine => Boolean(line)) : [])
          restoredActive = Math.min(Math.max(0, Number(parsed.active) || 0), restoredTabs.length - 1)
        }
      }
    } catch {}
    const initialTabs = restoredTabs ?? [serverCart]
    const activeCart = restoredTabs ? (initialTabs[restoredActive] ?? []) : serverCart
    setCartTabs(initialTabs)
    setActiveCartTab(restoredActive)
    setCart(activeCart)
    cartSnapshot.current = JSON.stringify(activeCart.map((line) => ({ product_id: line.id, quantity: line.quantity })))
    setCartHydrated(true)
    if (persistedState.savedTransactions.length) {
      setTransactions(persistedState.savedTransactions.filter((transaction: any)=>transaction.status!=='voided').map((transaction) => ({
        code: transaction.code,
        dateTime: transaction.date_time,
        total: Number(transaction.total ?? 0),
        method: transaction.method,
        items: typeof transaction.items === 'string' ? transaction.items : '',
        soldItems: parseTransactionItems({ items: transaction.items, soldItems: transaction.sold_items }, products),
      })))
    }
  }, [persistedState, savedProducts, cartHydrated])

  useEffect(() => {
    if (!cartHydrated) return
    const lines = cart.map((line) => ({ product_id: line.id, quantity: line.quantity }))
    const snapshot = JSON.stringify(lines)
    if (cartSnapshot.current === snapshot) return
    cartSnapshot.current = snapshot
    cartWriteQueue.current = cartWriteQueue.current.catch(() => {}).then(async () => {
      const { error: deleteError } = await db.from('pos_cart_lines').delete().neq('product_id', '')
      if (deleteError) throw deleteError
      if (lines.length) {
        const { error } = await db.from('pos_cart_lines').upsert(lines)
        if (error) throw error
      }
    }).catch(() => {
      cartSnapshot.current = ''
      showToast({ title: 'Chưa đồng bộ được giỏ hàng', description: 'Vui lòng kiểm tra kết nối Supabase.', error: true })
    })
  }, [cart, cartHydrated, supabase])

  const safeCart = useMemo(() => Array.isArray(cart) ? cart : [], [cart])
  useEffect(() => { setCartTabs((tabs) => { const currentTab = Array.isArray(tabs[activeCartTab]) ? tabs[activeCartTab] : []; if (JSON.stringify(currentTab) === JSON.stringify(safeCart)) return tabs; return tabs.map((tab, index) => index === activeCartTab ? safeCart : (Array.isArray(tab) ? tab : [])) }) }, [safeCart, activeCartTab])
  useEffect(() => {
    if (!cartHydrated) return
    try {
      const compactTabs = cartTabs.map((tab) => (Array.isArray(tab) ? tab : []).map((line) => ({ id: line.id, quantity: line.quantity, ...(line.note ? { note: line.note } : {}) })))
      localStorage.setItem('sanghai_pos_cart_tabs', JSON.stringify({ tabs: compactTabs, active: activeCartTab }))
    } catch {}
  }, [cartTabs, activeCartTab, cartHydrated])
  const checkoutProblem = stockProblem(safeCart, inventoryProducts)
  const canCheckout = cartHydrated && !paying && !checkoutProblem
  function openCheckout() {
    if (!canCheckout) { showToast({ title: 'Chưa thể thanh toán', description: checkoutProblem ?? 'Vui lòng chờ đồng bộ.', error: true }); return }
    setPaymentOpen(true)
  }
  const scanProduct = (code: string) => {
    setCameraOpen(false)
    if (!cartHydrated) { setScannerToast({ message: 'Chưa tải xong giỏ hàng. Vui lòng kiểm tra kết nối và thử lại.', error: true }); return }
    const matches = posProducts.filter((product) => product.barcode === code)
    if (matches.length === 1) {
      if (!addToCart(matches[0])) return
      setScannerToast({ message: `Đã thêm ${matches[0].name}` })
      setQuery('')
    } else setScannerToast({ message: matches.length > 1 ? 'Mã trùng ở nhiều sản phẩm. Hãy kiểm tra lại.' : `Không tìm thấy sản phẩm cho mã ${code}`, error: true })
    window.setTimeout(() => setScannerToast(null), 2500)
  }
  useBarcodeScanner(scanProduct, activeTab === 'pos' && !paymentOpen && !cameraOpen && !cartSheetOpen && !paying)
  useEffect(() => {
    if (activeTab !== 'pos' || paymentOpen || cameraOpen) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'F9') { event.preventDefault(); openCheckout() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeTab, paymentOpen, cameraOpen, canCheckout, checkoutProblem])

  const subtotal = useMemo(() => safeCart.reduce((sum, line) => sum + line.price * line.quantity, 0), [safeCart])
  const total = Math.max(0, subtotal - discount)
  const received = Number(cashReceived.replace(/\D/g, '')) || 0
  const change = received - total
  const filteredProducts = posProducts.filter((product) => { const matchesQuery = product.name.toLowerCase().includes(query.toLowerCase()) || (product.barcode ?? '').includes(query); const matchesFilter = productFilter === '' || product.category === productFilter; return matchesQuery && matchesFilter })
  const billCode = 'Được cấp khi lưu hóa đơn'
  const suggestions = [total, Math.ceil(total / 1000) * 1000, 100000, 200000, 500000, 1000000].filter((value, index, list) => value >= total && value > 0 && list.indexOf(value) === index).slice(0, 5)

  function addToCart(product: Product) {
    if (!cartHydrated || paying) { showToast({ title: 'Chưa thể thêm hàng', description: 'Vui lòng chờ đồng bộ giỏ hàng.', error: true }); return false }
    const quantity = (cart.find((line) => line.id === product.id)?.quantity ?? 0) + 1
    const problem = stockProblem([{ id: product.id, quantity }], posProducts)
    if (problem) { showToast({ title: 'Không đủ tồn kho', description: problem, error: true }); return false }
    setCart((current) => {
      const found = current.find((line) => line.id === product.id)
      return found ? current.map((line) => line.id === product.id ? { ...line, quantity: line.quantity + 1 } : line) : [...current, { ...product, quantity: 1 }]
    })
    return true
  }

  function updateQuantity(id: string, delta: number) {
    if (paying) return
    const line = cart.find((item) => item.id === id)
    if (!line) return
    if (delta > 0) {
      const problem = stockProblem([{ id, quantity: line.quantity + delta }], posProducts)
      if (problem) { showToast({ title: 'Không đủ tồn kho', description: problem, error: true }); return }
    }
    setCart((current) => current.flatMap((line) => line.id !== id ? [line] : line.quantity + delta <= 0 ? [] : [{ ...line, quantity: line.quantity + delta }]))
  }

  async function completePayment(printRequested = receiptConfig.settings.auto_print, methodOverride?: 'cash' | 'transfer') {
    const effectiveMethod = methodOverride ?? paymentMethod
    if (paymentLock.current || !canCheckout || (effectiveMethod === 'cash' && received < total)) return
    paymentLock.current = true; setPaying(true)
    const dateTime = new Date().toISOString()
    const method = effectiveMethod === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'
    const normalizedItems = safeCart.map((item) => ({ id: item.id, name: item.name, price: Number(item.price), quantity: item.quantity, category: item.category || FALLBACK_CATEGORY, note: String(item.note || '').trim() }))
    const fingerprint = JSON.stringify([normalizedItems, Math.round(total), method])
    if (paymentAttempt.current?.fingerprint !== fingerprint) paymentAttempt.current = { fingerprint, requestId: crypto.randomUUID() }
    const requestId = paymentAttempt.current!.requestId
    const normalizedBankAccount = receiptConfig.settings.bank_account.trim() === '9339900010' ? '0339900010' : receiptConfig.settings.bank_account.trim()
    const checkoutSettings = normalizedBankAccount === '0339900010' && ['','MB','MBBANK','VCB'].includes(receiptConfig.settings.bank_name.trim().toUpperCase())
      ? { ...receiptConfig.settings, bank_name: 'VCB', bank_account: '0339900010', bank_owner: receiptConfig.settings.bank_owner.trim() || 'Dinh Chinh Thanh Sang' }
      : receiptConfig.settings
    try {
      const { data, error } = await supabase.rpc('pos_checkout_order', { p_request_id: requestId, p_items: normalizedItems, p_total: Math.round(total), p_method: method, p_receipt: { cash_received: effectiveMethod === 'cash' ? received : null, settings: checkoutSettings, qr_url: null } })
      if (error) throw new Error(error.message)
      applyInventoryChange(inventoryProducts.map((product) => {
        const saved = data.products.find((row) => row.id === product.id)
        return saved ? { ...product, stock: Number(saved.stock), costPrice: Number(saved.cost_price), cost: Number(saved.cost_price) } : product
      }))
      const code = data.order.receipt_no
      const transaction = { code, dateTime, items: normalizedItems, total: Math.round(total), method, soldItems: normalizedItems }
      setTransactions((current) => [transaction, ...current.filter((item) => item.code !== code)])
      showToast({ title: 'Thanh toán thành công!', description: `Mã đơn ${code} · Tổng tiền: ${money(transaction.total)}` })
      setCart([]); setDiscount(0); setDiscountOpen(false); setCashReceived(''); setPaymentOpen(false)
      paymentAttempt.current = null
      const order = normalizeOrder(data.order)
      void invoices.remember(order)
      if (printRequested) {
        try { await printer.current?.print(order,order.receipt_settings ?? receiptConfig.settings) }
        catch { showToast({ title: 'Đã thanh toán, chưa in được', description: 'Hóa đơn đã lưu. Bạn có thể in lại trong Hóa đơn & Mẫu in.', error: true }) }
      }
    } catch (error) {
      showToast({ title: 'Thanh toán thất bại', description: error instanceof Error ? error.message : 'Không xác định', error: true })
      void refreshProducts()
    } finally { paymentLock.current = false; setPaying(false) }
  }

  async function addExpense(expense: { id: string; description: string; amount: number; spentAt: string }) {
    setExpenses((current) => [expense, ...current])
    const { error } = await db.from('pos_expenses').insert({ id: expense.id, description: expense.description, amount: expense.amount, spent_at: expense.spentAt })
    if (error) {
      setExpenses((current) => current.filter((item) => item.id !== expense.id))
      showToast({ title: 'Chưa lưu được khoản chi', description: error.message || 'Vui lòng kiểm tra kết nối Supabase.', error: true })
      return
    }
    void refreshExpenses()
  }

  async function removeExpense(id: string) {
    const previous = expenses
    setExpenses((current) => current.filter((expense) => expense.id !== id))
    const { error } = await db.from('pos_expenses').delete().eq('id', id)
    if (error) {
      setExpenses(previous)
      showToast({ title: 'Chưa xóa được khoản chi', description: error.message || 'Vui lòng kiểm tra kết nối Supabase.', error: true })
      return
    }
    void refreshExpenses()
  }

  const todayLabel = (() => {
    const text = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())
    return text.charAt(0).toUpperCase() + text.slice(1)
  })()

  return (
    <main data-testid="app-shell" className="min-h-dvh bg-canvas text-ink">{scannerToast && <div role="status" className={`fixed right-5 top-5 z-50 rounded-xl px-4 py-3 text-sm font-bold text-white shadow-lg ${scannerToast.error ? 'bg-[#c03b34]' : 'bg-brand'}`}>{scannerToast.message}</div>}{toast && <div role="status" className={`fixed right-5 top-5 z-50 flex items-center gap-3 rounded-xl border p-4 shadow-lg ${toast.error ? 'border-line bg-surface text-danger-ink' : 'border-line bg-surface text-ink'}`}>{toast.error ? <AlertCircle className="size-5 text-danger-ink" /> : <CheckCircle2 className="size-5 text-success-ink" />}<div><p className="font-bold">{toast.title}</p><p className="text-xs text-subtle">{toast.description}</p></div></div>}
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-3 px-5 py-4 lg:px-8">
          <div className="flex min-w-0 items-center gap-3"><img src="/icon-192.png" alt="SangHai Overnight" className="size-10 shrink-0 rounded-xl object-cover" /><div className="min-w-0"><p className="truncate text-base font-bold tracking-tight sm:text-lg">SangHai Overnight</p><p className="truncate text-[9px] font-medium uppercase tracking-[0.12em] sm:text-[11px] text-subtle">Convenience & F&B</p></div></div>
          <div className="ml-auto flex shrink-0 items-center gap-3"><div className="hidden items-center gap-4 text-sm text-subtle md:flex"><span className="flex items-center gap-2"><span className={`size-2 rounded-full ${productsError ? 'bg-danger-ink' : savedProducts ? 'bg-emerald-500' : 'bg-brand'}`}/>{productsError?'Không kết nối được Supabase':savedProducts?'Đã kết nối Supabase':'Đang kết nối Supabase...'}</span><span className="h-5 w-px bg-line"/><span>Admin</span></div><ThemeToggle/></div>
        </div>
      </header>

      <div className="mx-auto max-w-[1500px] px-5 py-5 lg:px-8">
        <nav className="mb-6 flex w-full flex-wrap gap-1 rounded-xl border border-line bg-surface p-1.5 shadow-sm">
          {([['pos', 'POS', CreditCard], ['inventory', 'Kho hàng', Package], ['reports', 'Báo cáo', BarChart3], ['invoices', 'Hóa đơn & Mẫu in', ReceiptText], ['activity', 'Nhật ký hoạt động', ReceiptText]] as const).map(([key, label, Icon]) => <button key={key} onClick={() => setActiveTab(key)} className={`flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition ${activeTab === key ? 'bg-brand text-white hover:bg-brand-hover shadow-sm' : 'text-subtle hover:bg-inset '}`}><Icon />{label}</button>)}
          <SessionLock disabled={paying}/>
        </nav>

        {productsError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-danger-soft p-3 text-sm text-danger-ink"><span>Không tải được sản phẩm từ Supabase. Kiểm tra kết nối và quyền truy cập, rồi thử lại.</span><button type="button" onClick={() => void refreshProducts()} className="rounded-lg border border-line bg-surface px-3 py-1 text-xs font-semibold text-ink hover:bg-inset">Thử lại</button></div>}
        {categoryError && <p role="alert" className="mb-4 rounded-lg bg-tint p-3 text-sm text-accent-ink">Chưa tải được danh mục đã lưu. Bộ lọc hiện dùng nhóm từ sản phẩm; cần kiểm tra kết nối hoặc migration danh mục.</p>}
        {activeTab === 'pos' && <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_450px]">
          <section className="min-w-0"><div className="mb-3"><ScanButton onClick={() => setCameraOpen(true)} /></div><div className="mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><p suppressHydrationWarning className="mb-1 text-sm font-medium text-subtle">{todayLabel}</p><h1 className="text-2xl font-bold tracking-tight">Bán hàng</h1></div><div className="relative w-full sm:w-72"><Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-subtle" /><input aria-label="Tìm sản phẩm POS" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && query.trim()) { event.preventDefault(); scanProduct(query.trim()) } }} placeholder="Tên hàng hoặc Barcode / QR" className="h-11 w-full rounded-xl border border-line bg-surface pl-10 pr-4 text-sm outline-none transition focus:border-[#D97706] focus:ring-2 focus:ring-[#D97706]/10" /></div></div><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="text-sm font-bold">Tất cả sản phẩm <span className="ml-1 font-normal text-subtle">({filteredProducts.length})</span></h2><div className="flex max-w-full flex-wrap gap-1.5 pb-1"><span className="sr-only">Lọc danh mục sản phẩm</span>{[ ['', 'Tất cả'], ...categoryLabels.map((label) => [label, label] as const) ].map(([value, label]) => <button key={value} type="button" onClick={() => setProductFilter(value as typeof productFilter)} className={`max-w-full break-words rounded-full border px-3 py-1.5 text-xs font-semibold transition ${productFilter === value ? 'border-brand bg-brand text-white' : 'border-line bg-field text-field-ink hover:border-brand   '}`}>{label}</button>)}</div></div>{filteredProducts.length ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">{filteredProducts.map((product) => <button key={product.id} disabled={paying || !cartHydrated || (isRetail(product) && (product.stock ?? 0) <= 0)} onClick={() => addToCart(product)} className="group disabled:cursor-not-allowed disabled:opacity-50 rounded-2xl border border-line bg-surface p-3 text-left text-ink shadow-sm transition hover:-translate-y-0.5 hover:border-[#a5cebe] hover:shadow-md"><div className={`mb-2 flex ${product.imageUrl?'aspect-[4/3]':'h-20'} items-center justify-center overflow-hidden rounded-xl ${product.imageUrl?'bg-inset':'bg-tint text-accent-ink'}`}>{product.imageUrl ? <ProductPhoto src={product.imageUrl} alt={product.name} className="h-full w-full object-cover" fallback={<span className="text-3xl font-black opacity-80">{product.name.slice(0,2).toUpperCase()}</span>}/> : <span className="text-center text-3xl font-black tracking-tighter opacity-80">{product.category === 'recipe' ? 'F&B' : product.name.slice(0, 2).toUpperCase()}</span>}</div><p className="mb-1 truncate text-sm font-bold">{product.name}</p><p className="mb-3 text-[11px] text-subtle">{isRetail(product) && (product.stock ?? 0) <= 0 ? <span className="font-bold text-danger-ink">Hết hàng</span> : isRetail(product) ? `Kho còn: ${product.stock ?? 0}` : 'Đồ chế biến'}</p><div className="flex items-center justify-between"><span className="text-sm font-bold text-price">{money(product.price)}</span><span className="grid size-7 place-items-center rounded-lg bg-tint text-price transition group-hover:bg-brand group-hover:text-white"><Plus /></span></div></button>)}</div> : <div className="rounded-2xl border border-dashed border-line bg-surface p-8 text-center text-sm text-subtle">Chưa có sản phẩm nào phù hợp.</div>}</section>
          <CartPanel checkoutDisabled={!canCheckout} checkoutProblem={safeCart.length ? checkoutProblem : null} cart={safeCart} subtotal={subtotal} discount={discount} setDiscount={setDiscount} discountOpen={discountOpen} setDiscountOpen={setDiscountOpen} cartTabs={cartTabs} setCartTabs={setCartTabs} activeCartTab={activeCartTab} setActiveCartTab={(index) => { setCartTabs((tabs) => tabs.map((tab, i) => i === activeCartTab ? cart : tab)); setCart(Array.isArray(cartTabs[index]) ? cartTabs[index] : []); setActiveCartTab(index) }} setCart={setCart} updateQuantity={updateQuantity} expandedNoteId={expandedNoteId} onToggleNote={(id) => setExpandedNoteId((current) => current === id ? null : id)} onNoteChange={(id, note) => setCart((current) => current.map((line) => line.id === id ? { ...line, note } : line))} onCheckout={openCheckout} />
        </div>}

        {activeTab === 'activity' && <ActivityLog orders={invoices.orders} ordersError={!!invoices.error} onRetryOrders={() => void invoices.retry()} />}
        {activeTab === 'invoices' && <InvoicesView onAdjusted={(order,rows)=>{applyInventoryChange(inventoryProducts.map((product)=>{const row=rows.find((item)=>item.id===product.id);return row?{...product,stock:Number(row.stock),costPrice:Number(row.cost_price),cost:Number(row.cost_price)}:product}));void invoices.remember(order);setTransactions((current)=>order.status==='voided'?current.filter((item)=>item.code!==order.receipt_no&&item.code!==order.transaction_code):current.map((item)=>(item.code===order.receipt_no||item.code===order.transaction_code)?{...item,total:order.total,soldItems:order.items.map((line)=>({name:line.name,quantity:line.quantity}))}:item))}} settings={receiptConfig.settings} pending={receiptConfig.pending} offline={receiptConfig.offline} orders={invoices.orders} loading={invoices.isLoading} ordersError={!!invoices.error} onRetry={() => void invoices.retry()} onSave={receiptConfig.save} onPrint={async(order,settings)=>{await printer.current?.print(order,settings)}} />}
        {activeTab === 'inventory' && <InventoryManager products={inventoryProducts} onChange={applyInventoryChange} categories={categoryLabels} onCreateCategory={createCategory} onDeleteCategory={removeCategory} onReceived={() => { void refreshExpenses() }} requestedTab={inventoryTabRequest} />}
        {activeTab === 'reports' && <div className="min-w-0 reports-layout"><ReportsView categories={categoryLabels} transactions={transactions} products={inventoryProducts} expenses={expenses} onExpenseAdded={addExpense} onDeleteExpense={removeExpense} onOpenInventory={() => { setInventoryTabRequest((current) => ({ tab: 'receiving', seq: (current?.seq ?? 0) + 1 })); setActiveTab('inventory') }} /></div>}
      </div>

      {activeTab === 'pos' && <><div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-2 border-t border-line bg-surface p-3 shadow-2xl md:hidden"><div className="flex min-w-0 items-center gap-2"><div className="relative"><ShoppingBag className="size-5 text-accent-ink" /><span className="absolute -right-2 -top-2 min-w-4 rounded-full bg-brand px-1 text-center text-[10px] font-bold text-white">{safeCart.reduce((sum, line) => sum + line.quantity, 0)}</span></div><strong className="truncate text-base text-price">{money(total)}</strong><button type="button" onClick={() => { if (cartTabs.length < 3) { setCartTabs((tabs) => [...tabs, []]); setCart([]); setActiveCartTab(cartTabs.length) } }} className="rounded-md bg-tint px-2 py-1 text-xs font-bold text-accent-ink">Đơn {Math.min(cartTabs.length + 1, 3)} +</button></div><div className="flex shrink-0 gap-2"><button type="button" onClick={() => setCartSheetOpen(true)} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-accent-ink">Xem giỏ</button><button type="button" disabled={!canCheckout} onClick={openCheckout} className="rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Thanh toán</button></div></div>{cartSheetOpen && <div className="fixed inset-0 z-50 bg-black/40 md:hidden" onClick={() => setCartSheetOpen(false)}><div className="absolute inset-x-0 bottom-0 max-h-[75vh] overflow-y-auto" onClick={(event) => event.stopPropagation()}><CartPanel checkoutDisabled={!canCheckout} checkoutProblem={safeCart.length ? checkoutProblem : null} cart={safeCart} subtotal={subtotal} discount={discount} setDiscount={setDiscount} discountOpen={discountOpen} setDiscountOpen={setDiscountOpen} cartTabs={cartTabs} setCartTabs={setCartTabs} activeCartTab={activeCartTab} setActiveCartTab={(index) => { setCartTabs((tabs) => tabs.map((tab, i) => i === activeCartTab ? cart : tab)); setCart(Array.isArray(cartTabs[index]) ? cartTabs[index] : []); setActiveCartTab(index) }} setCart={setCart} updateQuantity={updateQuantity} expandedNoteId={expandedNoteId} onToggleNote={(id) => setExpandedNoteId((current) => current === id ? null : id)} onNoteChange={(id, note) => setCart((current) => current.map((line) => line.id === id ? { ...line, note } : line))} onCheckout={() => { setCartSheetOpen(false); openCheckout() }} mobile /></div></div>}</>}

      {cameraOpen && activeTab === 'pos' && <CameraScanner onScan={scanProduct} onClose={() => setCameraOpen(false)} />}
      <ReceiptPrinter ref={printer} />
      {paymentOpen && <PaymentModal autoPrint={receiptConfig.settings.auto_print} receiptSettings={receiptConfig.settings} onSaveSettings={receiptConfig.save} disabled={!canCheckout} busy={paying} items={safeCart} subtotal={total} method={paymentMethod} setMethod={setPaymentMethod} received={received} cashReceived={cashReceived} setCashReceived={(value) => setCashReceived(formatCashInput(value))} change={change} suggestions={suggestions} billCode={billCode} onClose={() => { if (!paying) setPaymentOpen(false) }} onComplete={completePayment} />}
    </main>
  )
}

function CartPanel({ checkoutDisabled, checkoutProblem, cart, subtotal, discount, setDiscount, discountOpen, setDiscountOpen, cartTabs, setCartTabs, activeCartTab, setActiveCartTab, setCart, updateQuantity, onCheckout, expandedNoteId, onToggleNote, onNoteChange, mobile }: { checkoutDisabled: boolean; checkoutProblem: string | null; cart: CartLine[]; subtotal: number; discount: number; setDiscount: (value: number) => void; discountOpen: boolean; setDiscountOpen: (value: boolean) => void; cartTabs: CartLine[][]; setCartTabs: React.Dispatch<React.SetStateAction<CartLine[][]>>; activeCartTab: number; setActiveCartTab: (index: number) => void; setCart: (cart: CartLine[]) => void; updateQuantity: (id: string, delta: number) => void; onCheckout: () => void; expandedNoteId: string | null; onToggleNote: (id: string) => void; onNoteChange: (id: string, note: string) => void; mobile?: boolean }) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [customDiscount, setCustomDiscount] = useState('')
  const [extras, setExtras] = useState<Record<string, number>>({})
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount')
  const removeLine = (id: string) => setCart(cart.filter((line) => line.id !== id))
  const toggleExtra = (id: string, amount: number) => setExtras((current) => ({ ...current, [id]: current[id] === amount ? 0 : amount }))
  const cartTotal = subtotal - discount
  const previewDiscount = Math.min(subtotal, discountMode === 'percent' ? subtotal * Math.min(100, Math.max(0, Number(customDiscount) || 0)) / 100 : Math.max(0, Number(customDiscount) || 0))
  const applyDiscount = () => { setDiscount(previewDiscount); setDiscountOpen(false) }
  return <aside className={`${mobile ? 'fixed inset-x-0 bottom-0 z-50 flex max-h-[75vh] rounded-t-2xl shadow-2xl' : 'hidden md:flex sticky'} h-fit flex-col rounded-2xl border border-line bg-surface   shadow-sm lg:top-5`}><div className="flex items-center justify-between border-b border-line p-5"><div><h2 className="font-bold">Giỏ hàng</h2><p className="mt-1 text-xs text-subtle">{cart.reduce((sum, line) => sum + line.quantity, 0)} sản phẩm</p></div><div className="flex items-center gap-1"><div className="flex gap-1">{cartTabs.map((tab, index) => <div key={`cart-tab-${index}`} className={`flex items-center rounded-lg text-xs font-bold ${activeCartTab === index ? 'bg-brand text-white hover:bg-brand-hover' : 'bg-tint text-price'}`}><button onClick={() => setActiveCartTab(index)} className="px-2.5 py-1">Đơn {index + 1}</button><button aria-label={`Đóng Đơn ${index + 1}`} onClick={() => { if (cartTabs.length === 1) setCart([]); else { const nextTabs = cartTabs.filter((_, tabIndex) => tabIndex !== index); setCartTabs(nextTabs); const nextIndex = Math.min(activeCartTab, nextTabs.length - 1); setActiveCartTab(nextIndex); setCart(nextTabs[nextIndex] ?? []) } }} className="px-1.5 py-1 opacity-70 hover:opacity-100">×</button></div>)}</div><button aria-label="Thêm đơn tạm" onClick={() => { if (cartTabs.length < 3) { setCartTabs((tabs) => [...tabs, []]); setCart([]); setActiveCartTab(cartTabs.length) } }} className="grid size-7 place-items-center rounded-lg bg-tint text-price" disabled={cartTabs.length >= 3}>+</button><button aria-label="Xóa giỏ hàng" onClick={() => setCart([])} className="grid size-7 place-items-center rounded-lg text-danger-ink hover:bg-danger-soft"><Trash2 /></button></div></div><div className="flex max-h-[370px] flex-col gap-3 overflow-y-auto p-4">{cart.length === 0 ? <div className="grid min-h-48 place-items-center text-center text-sm text-subtle"><ShoppingBag className="mb-2 text-subtle" /><p>Chưa có sản phẩm</p></div> : cart.map((line) => <div key={line.id} className="rounded-xl bg-inset p-2.5"><div className="flex items-center gap-3"><button onClick={() => onToggleNote(line.id)} className="min-w-0 flex-1 text-left"><p className="text-sm font-semibold leading-5">{line.name}</p><p className="mt-1 text-xs text-subtle">{money(line.price + (extras[line.id] ?? 0))}</p>{line.note && <p className="mt-1 text-xs italic text-accent-ink">{line.note}</p>}</button><div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-0.5"><button aria-label={`Giảm ${line.name}`} onClick={() => updateQuantity(line.id, -1)} className="grid size-6 place-items-center text-subtle"><Minus /></button><span className="w-5 text-center text-xs font-bold">{line.quantity}</span><button aria-label={`Tăng ${line.name}`} onClick={() => updateQuantity(line.id, 1)} className="grid size-6 place-items-center text-price"><Plus /></button></div><p className="w-20 text-right text-sm font-bold">{money((line.price + (extras[line.id] ?? 0)) * line.quantity)}</p><button aria-label={`Xóa ${line.name}`} onClick={() => removeLine(line.id)} className="grid size-7 place-items-center rounded-lg text-danger-ink hover:bg-danger-soft"><X /></button></div>{expandedNoteId === line.id && <input autoFocus value={line.note ?? ''} onChange={(event) => onNoteChange(line.id, event.target.value)} onClick={(event) => event.stopPropagation()} placeholder="Ghi chú món (VD: Ít đá, không cay, mang về...)" className="mt-2 w-full rounded-lg border border-line bg-surface px-2.5 py-2 text-xs outline-none focus:ring-2 focus:ring-amber-200" />}{expandedId === line.id && line.category === 'recipe' && <div className="mt-2 flex flex-wrap gap-1.5 border-t border-line pt-2">{['Không cay','Cấp 1','Cấp 2','Cấp 3','Không hành','Ít đá'].map((chip) => <button key={`${line.id}-${chip}`} onClick={() => undefined} className="rounded-full bg-tint px-2.5 py-1 text-[11px] font-semibold text-price">{chip}</button>)}{[[8000,'+Trứng'],[12000,'+Xúc xích'],[7000,'+Trân châu']].map(([amount, label]) => <button key={`${line.id}-${label}`} onClick={() => toggleExtra(line.id, amount as number)} className="rounded-full bg-tint px-2.5 py-1 text-[11px] font-semibold text-accent-ink">{label} (+{money(amount as number)})</button>)}</div>}</div>)}</div><div className="mt-auto border-t border-line p-5"><div className="mb-4 flex justify-between text-sm text-subtle"><span>Tạm tính</span><span className="font-semibold text-ink">{money(subtotal)}</span></div><div className="mb-3 flex items-center justify-between text-sm"><button type="button" onClick={() => setDiscountOpen(!discountOpen)} className="font-semibold text-danger-ink underline decoration-dashed underline-offset-4 hover:text-danger-ink">Giảm giá <span aria-hidden="true">✎</span></button><span className="font-semibold text-danger-ink">-{money(discount)}</span></div>{discountOpen && <div className="mb-3 flex min-h-[136px] flex-col gap-3 rounded-xl border border-line bg-inset p-3"><div className="flex h-8 w-full shrink-0 items-center gap-2"><div className="flex shrink-0 gap-1"><button type="button" onClick={() => setDiscountMode('amount')} className={`rounded-lg px-2 py-1 text-xs font-bold ${discountMode === 'amount' ? 'bg-brand text-white hover:bg-brand-hover' : 'bg-surface text-subtle  '}`}>VNĐ</button><button type="button" onClick={() => setDiscountMode('percent')} className={`rounded-lg px-2 py-1 text-xs font-bold ${discountMode === 'percent' ? 'bg-brand text-white hover:bg-brand-hover' : 'bg-surface text-subtle  '}`}>%</button></div><input type="number" min="0" max={discountMode === 'amount' ? subtotal : 100} inputMode="decimal" value={customDiscount} onChange={(event) => setCustomDiscount(event.target.value)} placeholder={discountMode === 'amount' ? 'Nhập VNĐ' : 'Nhập %'} className="h-8 min-w-0 flex-1 appearance-none rounded-lg border border-line bg-surface px-2 text-right text-xs outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none [-moz-appearance:_textfield] focus:border-brand focus:ring-2 focus:ring-amber-600/20" /></div><div className="grid h-8 w-full shrink-0 grid-cols-3 gap-2">{(discountMode === 'amount' ? [5000,10000,15000] : [5,10,15]).map((value) => <button key={`discount-${discountMode}-${value}`} onClick={() => { const nextDiscount = discountMode === 'amount' ? Math.min(subtotal, value) : Math.min(subtotal, Math.round(subtotal * value / 100)); setCustomDiscount(String(value)); setDiscount(nextDiscount) }} className="rounded-lg bg-danger-soft px-2 py-1 text-xs font-bold text-danger-ink">-{discountMode === 'amount' ? money(value) : `${value}%`}</button>)} </div><div className="grid h-8 w-full grid-cols-2 gap-2"><button type="button" onClick={() => { setDiscount(0); setCustomDiscount(''); setDiscountOpen(false) }} className="w-full rounded-lg border border-line bg-transparent px-2 py-1 text-xs font-bold text-danger-ink hover:bg-danger-soft">Xóa giảm giá</button><button type="button" onClick={applyDiscount} className="w-full rounded-lg bg-brand px-3 py-1 text-xs font-bold text-white hover:bg-brand-hover">Xác nhận</button></div></div>}<div className="mb-5 flex items-end justify-between"><span className="font-bold">Tổng cộng</span><span className="text-2xl font-black text-price">{money(cartTotal)}</span></div><>{checkoutProblem && <p role="alert" className="mb-2 text-sm text-danger-ink">{checkoutProblem}</p>}<Button disabled={checkoutDisabled} onClick={onCheckout} className="h-12 w-full rounded-xl bg-brand text-base font-bold shadow-[0_8px_20px_-8px_rgba(13,118,85,0.7)] hover:bg-brand-hover"><Banknote data-icon="inline-start" /> Thanh toán (F9)</Button></></div></aside>
}

function calculateCostOfGoodsSold(transactions: Transaction[], productList: Product[]) { return transactions.reduce((sum, transaction) => sum + transaction.soldItems.reduce((lineSum, item) => { const product = productList.find((candidate) => candidate.name === item.name); return lineSum + item.quantity * (product?.costPrice ?? product?.cost ?? Math.round((product?.price ?? 0) * 0.68)) }, 0), 0) }

function LegacyReportsView({ transactions, products }: { transactions: Transaction[]; products: Product[] }) {
  const [period, setPeriod] = useState<'today' | 'yesterday' | 'week' | 'month' | 'all'>('today')
  const [metric, setMetric] = useState<'revenue' | 'count' | 'average'>('revenue')
  const [chartType, setChartType] = useState<'bar' | 'line' | 'pie'>('bar')
  const [trimEmpty, setTrimEmpty] = useState(true)
  const [menuView, setMenuView] = useState<'top' | 'category'>('top')
  const now = new Date()
  const parseDate = (value: string) => new Date(value)
  const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const todayKey = dayKey(now)
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const isInPeriod = (date: Date) => { const key = dayKey(date); if (period === 'today') return key === todayKey; if (period === 'yesterday') return key === dayKey(yesterday); if (period === 'week') return date >= new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6) && date <= now; if (period === 'month') return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth(); return true }
  const filtered = transactions.filter((transaction) => { const date = parseDate(transaction.dateTime); return Boolean(transaction.code) && Number.isFinite(Number(transaction.total)) && !Number.isNaN(date.getTime()) && isInPeriod(date) })
  const revenue = filtered.reduce((sum, transaction) => sum + Number(transaction.total), 0)
  const count = filtered.length
  const average = count ? Math.round(revenue / count) : 0
  const metricLabel = metric === 'revenue' ? 'Doanh thu' : metric === 'count' ? 'TC' : 'TA'
  const metricValue = (items: Transaction[]) => metric === 'revenue' ? items.reduce((sum, item) => sum + Number(item.total || 0), 0) : metric === 'count' ? items.length : items.length ? items.reduce((sum, item) => sum + Number(item.total || 0), 0) / items.length : 0
  const title = period === 'today' ? 'Biểu đồ theo giờ (Hôm nay)' : period === 'yesterday' ? 'Biểu đồ theo giờ (Hôm qua)' : period === 'week' ? 'Biểu đồ 7 ngày qua' : period === 'month' ? 'Biểu đồ trong tháng' : 'Biểu đồ tổng hợp theo tháng/ngày'
  const keys = period === 'today' || period === 'yesterday' ? Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')) : Array.from({ length: period === 'week' ? 7 : now.getDate() }, (_, i) => dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (period === 'week' ? 6 : now.getDate() - i - 1))))
  const points = keys.map((key) => ({ key, value: metricValue(filtered.filter((item) => { const date = parseDate(item.dateTime); return period === 'today' || period === 'yesterday' ? String(date.getHours()).padStart(2, '0') === key : dayKey(date) === key })) }))
  const active = points.filter((point) => point.value > 0); const visible = trimEmpty && active.length ? points.slice(Math.max(0, points.indexOf(active[0]) - 1), points.indexOf(active[active.length - 1]) + 2).filter((point, index, list) => point.value > 0 || list[index - 1]?.value > 0 || list[index + 1]?.value > 0) : points; const maxValue = Math.max(...visible.map((point) => point.value), 1); const step = revenue > 1000000 ? 200000 : revenue > 500000 ? 100000 : revenue > 100000 ? 50000 : 10000; const niceMax = Math.ceil(maxValue / step) * step
  const menu = filtered.flatMap((transaction) => Array.isArray(transaction.soldItems) ? transaction.soldItems : []).reduce<Record<string, number>>((result, item) => { result[item.name] = (result[item.name] || 0) + item.quantity; return result }, {}); const menuRows = Object.entries(menu).sort((a, b) => b[1] - a[1]).slice(0, 8)
  return <section className="mt-5 space-y-5"><div className="grid gap-3 md:grid-cols-3">{[['revenue', 'Tổng doanh thu', money(revenue)], ['count', 'TC · Tổng lượt khách', `${count} lượt`], ['average', 'TA · Trung bình bill', money(average)]].map(([key, label, value]) => <button key={key} onClick={() => setMetric(key as typeof metric)} className={`rounded-2xl border bg-surface p-4 text-left shadow-sm  ${metric === key ? 'border-2 border-brand' : 'border-line'}`}><span className="text-xs text-subtle">{label}</span><p className="mt-2 text-xl font-bold">{value}</p></button>)}</div><div className="rounded-2xl border border-line bg-surface p-5 shadow-sm"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold">{title}</h2><p className="text-xs text-subtle">Trần trục Y: {money(niceMax)} · Chỉ số: {metric === 'revenue' ? 'Doanh thu' : metric === 'count' ? 'TC' : 'TA'}</p></div><div className="flex flex-wrap gap-2"><select value={metric} onChange={(event) => setMetric(event.target.value as typeof metric)} className="rounded-lg border px-2 py-1 text-xs"><option value="revenue">Doanh thu</option><option value="count">TC</option><option value="average">TA</option></select>{([['bar', BarChart3, 'Biểu đồ cột'], ['line', TrendingUp, 'Biểu đồ đường'], ['pie', PieChart, 'Biểu đồ tròn']] as const).map(([type, Icon, label]) => <button key={type} type="button" title={label} aria-label={label} onClick={() => setChartType(type)} className={`rounded-lg border p-2 ${chartType === type ? 'border-brand bg-tint text-accent-ink' : 'border-transparent text-subtle'}`}><Icon className="size-4" /></button>)}<label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={trimEmpty} onChange={(event) => setTrimEmpty(event.target.checked)} /> Thu gọn khoảng trống</label></div></div>{chartType === 'pie' ? <div className="flex items-center gap-6"><div className="size-40 rounded-full" style={{ background: `conic-gradient(#D97706 0 65%, #0f766e 65% 85%, #94a3b8 85% 100%)` }} /><div className="text-xs">{active.map((point) => <p key={point.key}>{point.key} · {metric === 'count' ? `${point.value} bill` : money(Math.round(point.value))}</p>)}</div></div> : <div className="relative flex h-[190px] items-end gap-1 overflow-x-auto border-b border-l border-line px-2 pb-6">{chartType === 'line' && <svg className="pointer-events-none h-[150px] w-full shrink-0" viewBox="0 0 100 100" preserveAspectRatio="none"><polyline fill="none" stroke="#D97706" strokeWidth="1.5" points={visible.map((point, index) => `${visible.length === 1 ? 50 : index * 100 / (visible.length - 1)},${100 - point.value / maxValue * 90}`).join(' ')} />{visible.map((point, index) => <circle key={point.key} cx={visible.length === 1 ? 50 : index * 100 / (visible.length - 1)} cy={100 - point.value / maxValue * 90} r="1.5" fill="#D97706" />)}</svg>}{visible.map((point) => <div key={point.key} className="flex min-w-8 flex-1 flex-col items-center justify-end"><div className={`w-full max-w-8 rounded-t ${point.value ? 'bg-brand' : 'bg-inset'} ${chartType === 'line' ? 'opacity-20' : ''}`} style={{ height: `${point.value ? Math.max(point.value / maxValue * 150, 8) : 2}px` }} /><span className="text-[9px]">{period === 'today' || period === 'yesterday' ? `${point.key}h` : `${point.key.slice(8,10)}-${point.key.slice(5,7)}`}</span></div>)}</div>}</div><div className="rounded-2xl border border-line bg-surface p-5 shadow-sm"><div className="mb-4 flex items-center justify-between"><h2 className="font-bold">Món bán chạy nhất</h2><span className="text-xs text-subtle">Top Món (R&D) · Cơ cấu Danh mục</span></div>{menuRows.map(([name, quantity]) => <div key={name} className="mb-3"><div className="flex justify-between text-xs"><b>{name}</b><span>{quantity} món</span></div><div className="mt-1 h-2 rounded bg-tint"><div className="h-2 rounded bg-brand" style={{ width: `${Math.min(100, quantity / Math.max(...menuRows.map(([, amount]) => amount), 1) * 100)}%` }} /></div><p className="mt-1 text-[10px] text-subtle">{quantity > 3 ? 'Chủ lực (Star)' : 'Món kéo khách'}</p></div>)}</div></section>
}

function ExpenseStockCards({ transactions, products, expenses, onExpenseAdded, onOpenInventory }: { transactions: Transaction[]; products: Product[]; expenses: { id: string; description: string; amount: number; spentAt: string }[]; onExpenseAdded: (expense: { id: string; description: string; amount: number; spentAt: string }) => void; onOpenInventory: () => void }) { const [showForm, setShowForm] = useState(false); const [description, setDescription] = useState(''); const [amount, setAmount] = useState(''); const [query, setQuery] = useState(''); const db = getSupabaseClient(); const totalRevenue = transactions.reduce((sum, transaction) => sum + Number(transaction.total || 0), 0); const totalExpenses = expenses.reduce((sum, expense) => sum + expense.amount, 0); const lowStock = products.filter((product) => (product.stock ?? 0) <= 5 && product.name.toLowerCase().includes(query.toLowerCase())); const addExpense = async () => { const value = Number(amount); if (!description.trim() || !Number.isFinite(value) || value <= 0) return; const expense = { id: crypto.randomUUID(), description: description.trim(), amount: value, spentAt: new Date().toISOString() }; const { error } = await db.from('pos_expenses').insert([{ id: expense.id, description: expense.description, amount: expense.amount, spent_at: expense.spentAt }] as never); if (!error) onExpenseAdded(expense); setDescription(''); setAmount(''); setShowForm(false) }; const removeExpense = async (id: string) => { await db.from('pos_expenses').delete().eq('id', id); onExpenseAdded({ id: `deleted:${id}`, description: '', amount: -1, spentAt: '' }) }; return <div className="mt-5 grid gap-4 md:grid-cols-2"><section className="rounded-2xl border border-line bg-surface p-5 shadow-sm"><div className="flex items-start justify-between"><div><h2 className="font-bold">Lợi nhuận ròng & Sổ chi phí</h2><p className="mt-1 text-xs text-subtle">Lợi nhuận ròng: {money(totalRevenue - totalExpenses)}</p></div><button type="button" onClick={() => setShowForm((value) => !value)} className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white">+ Ghi khoản chi</button></div><div className="mt-3 grid grid-cols-2 gap-2 text-xs"><div className="rounded-lg bg-inset p-2">Tiền mặt: <b>{money(transactions.filter((item) => item.method === 'Tiền mặt').reduce((sum, item) => sum + item.total, 0))}</b></div><div className="rounded-lg bg-inset p-2">Chuyển khoản: <b>{money(transactions.filter((item) => item.method !== 'Tiền mặt').reduce((sum, item) => sum + item.total, 0))}</b></div></div>{showForm && <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_140px_auto]"><input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Nội dung chi" className="rounded-lg border px-2 py-2 text-sm" /><input value={amount} onChange={(event) => setAmount(event.target.value)} type="number" placeholder="Số tiền" className="rounded-lg border px-2 py-2 text-sm" /><button type="button" onClick={addExpense} className="rounded-lg bg-brand px-3 text-xs text-white">Lưu</button></div>}<div className="mt-3 max-h-28 space-y-1 overflow-y-auto">{expenses.filter((expense) => expense.amount >= 0).map((expense) => <div key={expense.id} className="flex items-center justify-between text-xs"><span>{expense.description}</span><span className="flex items-center gap-2">{money(expense.amount)}<button type="button" aria-label="Xóa khoản chi" onClick={() => removeExpense(expense.id)}><Trash2 className="size-3" /></button></span></div>)}</div></section><section className="rounded-2xl border border-line bg-surface p-5 shadow-sm"><div className="flex items-start justify-between gap-3"><div><h2 className="font-bold">Cảnh báo tồn kho</h2><p className="mt-1 text-xs text-subtle">Sản phẩm có tồn kho ≤ 5</p></div><button type="button" onClick={onOpenInventory} className="rounded-lg border px-3 py-1.5 text-xs">Nhập hàng ngay</button></div><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tìm nhanh sản phẩm" className="mt-3 w-full rounded-lg border px-3 py-2 text-sm" /><div className="mt-3 max-h-32 space-y-2 overflow-y-auto">{lowStock.map((product) => <div key={product.id} className="flex items-center justify-between text-sm"><span>{product.name}</span><span className="rounded-full bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger-ink">{product.stock ?? 0}</span></div>)}</div></section></div> }

function ReportAlerts({ transactions, products, expenses, onExpenseAdded }: { transactions: Transaction[]; products: Product[]; expenses: { id: string; description: string; amount: number; spentAt: string }[]; onExpenseAdded: (expense: { id: string; description: string; amount: number; spentAt: string }) => void }) { const lowStock = products.filter((product) => (product.stock ?? 0) <= 10).length; const revenue = transactions.reduce((sum, transaction) => sum + Number(transaction.total ?? 0), 0); return <section className="mt-5 rounded-2xl border border-line bg-surface p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold">Cảnh báo vận hành</h2><p className="mt-1 text-xs text-subtle">{lowStock} sản phẩm sắp hết hàng · {expenses.length} khoản chi phí · Doanh thu {money(revenue)}</p></div><button type="button" className="rounded-lg border px-3 py-1.5 text-xs" onClick={() => onExpenseAdded({ id: crypto.randomUUID(), description: 'Chi phí vận hành', amount: 0, spentAt: new Date().toISOString() })}>Ghi nhận chi phí</button></div></section> }

function BestSellerTable({ transactions, products }: { transactions: Transaction[]; products: Product[] }) {
  const ranking = transactions.reduce((items, transaction) => {
    transaction.soldItems.forEach((item) => {
      const product = products.find((candidate) => candidate.name === item.name)
      const current = items.get(item.name) ?? { quantity: 0, revenue: 0 }
      items.set(item.name, { quantity: current.quantity + item.quantity, revenue: current.revenue + item.quantity * (product?.price ?? 0) })
    })
    return items
  }, new Map<string, { quantity: number; revenue: number }>())
  const bestSellers = [...ranking.entries()].sort((a, b) => b[1].revenue - a[1].revenue)

  return <section className="mt-5 rounded-2xl border border-line bg-surface p-6 shadow-sm"><div className="mb-5 flex items-center justify-between"><div><h2 className="font-bold">Món bán chạy nhất</h2><p className="mt-1 text-xs text-subtle">Xếp hạng theo số lượng đã bán trong các giao dịch</p></div><TrendingUp className="text-price" /></div><div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm"><thead><tr className="border-b border-line text-xs text-subtle"><th className="pb-3 font-semibold">Món / sản phẩm</th><th className="pb-3 text-right font-semibold">Số lượng bán</th><th className="pb-3 pl-8 text-right font-semibold">Giá trị mang lại</th></tr></thead><tbody>{bestSellers.map(([name, stats], index) => <tr key={name} className="border-b border-line last:border-0"><td className="py-3 font-semibold"><span className="mr-3 inline-grid size-7 place-items-center rounded-lg bg-tint text-xs font-black text-price">{index + 1}</span>{name}</td><td className="py-3 text-right font-black text-price">{stats.quantity}</td><td className="py-3 pl-8 text-right font-black text-ink">{money(stats.revenue)}</td></tr>)}</tbody></table></div></section>
}

function Metric({ icon: Icon, label, value, helper }: { icon: typeof CircleDollarSign; label: string; value: string; helper: string }) { return <div className="rounded-2xl border border-line bg-surface p-5 shadow-sm"><div className="flex items-center gap-3"><div className="grid size-10 place-items-center rounded-xl bg-tint text-price"><Icon /></div><span className="text-sm font-medium text-subtle">{label}</span></div><p className="mt-5 text-2xl font-black tracking-tight">{value}</p><p className="mt-2 text-xs text-success-ink">{helper}</p></div> }

const DEFAULT_VCB_ACCOUNT = { bankId: 'VCB', accountNo: '0339900010', accountName: 'Dinh Chinh Thanh Sang' } as const

function resolveModalBank(receiptSettings: import('@/lib/receipts').ReceiptSettings) {
  const rawAccount = receiptSettings.bank_account?.trim() || ''
  const dbAccount = rawAccount === '9339900010' ? '0339900010' : rawAccount
  const dbOwner = receiptSettings.bank_owner?.trim() || ''
  const dbBank = receiptSettings.bank_name?.trim().toUpperCase() || ''
  if (dbAccount) {
    return {
      bankId: !dbBank || dbBank === 'MB' || dbBank === 'MBBANK' ? 'VCB' : dbBank,
      accountNo: dbAccount,
      accountName: dbOwner || (dbAccount === DEFAULT_VCB_ACCOUNT.accountNo ? DEFAULT_VCB_ACCOUNT.accountName : ''),
    }
  }
  return { ...DEFAULT_VCB_ACCOUNT }
}

const TRANSFER_CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
function makeClientTransferCode() {
  const bytes = new Uint8Array(5)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes)
  else for (let i = 0; i < 5; i++) bytes[i] = Math.floor(Math.random() * 256)
  return `SH${Array.from(bytes, (b) => TRANSFER_CODE_CHARS[b % TRANSFER_CODE_CHARS.length]).join('')}`
}

function PaymentModal({ autoPrint, receiptSettings, onSaveSettings, disabled, busy, items, subtotal, method, setMethod, received, cashReceived, setCashReceived, change, suggestions, billCode, onClose, onComplete }: { autoPrint: boolean; receiptSettings: import('@/lib/receipts').ReceiptSettings; onSaveSettings: (settings: import('@/lib/receipts').ReceiptSettings) => Promise<boolean>; disabled: boolean; busy: boolean; items: { id?: string; name: string; quantity: number; price: number }[]; subtotal: number; method: 'cash' | 'transfer'; setMethod: (method: 'cash' | 'transfer') => void; received: number; cashReceived: string; setCashReceived: (value: string) => void; change: number; suggestions: number[]; billCode: string; onClose: () => void; onComplete: (printRequested: boolean, methodOverride?: 'cash' | 'transfer') => void }) {
  const initialBank = resolveModalBank(receiptSettings)
  const [qrExpanded, setQrExpanded] = useState(false)
  const [bankOpen, setBankOpen] = useState(false)
  const [androidSetupOpen, setAndroidSetupOpen] = useState(false)
  const [webhookSetupUrl, setWebhookSetupUrl] = useState('')
  const [lastWebhookInfo, setLastWebhookInfo] = useState<{ receivedAt: string; rawPreview: string; matched: boolean; amount: number | null; codes: string[] } | null>(null)
  const [copiedWebhook, setCopiedWebhook] = useState(false)
  const [copiedBody, setCopiedBody] = useState(false)
  const [simulating, setSimulating] = useState(false)
  const [savingBank, setSavingBank] = useState(false)
  const [bankId, setBankId] = useState<string>(initialBank.bankId)
  const [accountNo, setAccountNo] = useState<string>(initialBank.accountNo)
  const [accountName, setAccountName] = useState<string>(initialBank.accountName)
  const [transferCode] = useState<string>(() => makeClientTransferCode())
  const [openedAtMs] = useState<number>(() => Date.now())
  const [verifiedAmount, setVerifiedAmount] = useState<number | null>(null)
  const handledVerification = useRef(false)
  const completeRef = useRef(onComplete)
  const autoPrintRef = useRef(autoPrint)
  completeRef.current = onComplete
  autoPrintRef.current = autoPrint

  useEffect(() => {
    primePaymentAudio()
  }, [])

  useEffect(() => {
    const resolved = resolveModalBank(receiptSettings)
    setBankId(resolved.bankId)
    setAccountNo(resolved.accountNo)
    setAccountName(resolved.accountName)
    // Auto-heal saved 9339900010 typo in DB so future receipts & QR codes use 0339900010
    if (receiptSettings.bank_account?.trim() === '9339900010') {
      void onSaveSettings({ ...receiptSettings, bank_name: 'VCB', bank_account: '0339900010', bank_owner: resolved.accountName || 'Dinh Chinh Thanh Sang' })
    }
  }, [receiptSettings.bank_name, receiptSettings.bank_account, receiptSettings.bank_owner])

  useEffect(() => {
    if (!androidSetupOpen) return
    void fetch('/api/webhooks/vcb?setup=1', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.webhookUrl) setWebhookSetupUrl(String(data.webhookUrl))
        if (data?.lastWebhook) setLastWebhookInfo(data.lastWebhook)
      })
      .catch(() => {})
  }, [androidSetupOpen])

  useEffect(() => {
    if (method !== 'transfer' || subtotal <= 0 || handledVerification.current) return
    const requiredAmount = Math.round(subtotal)

    const triggerVerified = (amount: number) => {
      if (handledVerification.current || amount < requiredAmount) return
      handledVerification.current = true
      setVerifiedAmount(amount)
      announceVerifiedPayment(amount)
      window.setTimeout(() => {
        completeRef.current(autoPrintRef.current, 'transfer')
      }, 2200)
    }

    const supabase = getSupabaseClient()
    const channel = supabase
      .channel('pos-vcb-payment')
      .on('broadcast', { event: 'vcb-credit' }, (msg: { payload?: { code?: string; amount?: number; receivedAt?: string } }) => {
        const code = String(msg?.payload?.code ?? '').trim().toUpperCase()
        const amount = Number(msg?.payload?.amount ?? 0)
        const receivedMs = Date.parse(String(msg?.payload?.receivedAt ?? ''))
        if (code === transferCode && amount >= requiredAmount) {
          triggerVerified(amount)
        } else if (!code && amount === requiredAmount && (!Number.isFinite(receivedMs) || receivedMs >= openedAtMs - 5000)) {
          triggerVerified(amount)
        }
      })
      .subscribe()

    const poll = window.setInterval(() => {
      if (handledVerification.current) return
      void fetch(`/api/webhooks/vcb?check=${encodeURIComponent(transferCode)}&amount=${requiredAmount}&since=${openedAtMs}`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.lastWebhook) setLastWebhookInfo(data.lastWebhook)
          if (data?.verified && Number(data?.payment?.amount ?? 0) >= requiredAmount) {
            triggerVerified(Number(data.payment.amount))
          }
        })
        .catch(() => {})
    }, 2000)

    return () => {
      window.clearInterval(poll)
      void supabase.removeChannel(channel)
    }
  }, [method, subtotal, transferCode, openedAtMs])

  const saveBank = async () => {
    if (!accountNo.trim() || savingBank) return
    setSavingBank(true)
    try {
      const nextBank = bankId.trim().toUpperCase() || 'VCB'
      await onSaveSettings({ ...receiptSettings, bank_name: nextBank, bank_account: accountNo.trim(), bank_owner: accountName.trim(), show_qr: accountName.trim() ? true : receiptSettings.show_qr })
      try { localStorage.removeItem('vietqr-config') } catch {}
      setBankId(nextBank)
      setBankOpen(false)
    } finally {
      setSavingBank(false)
    }
  }

  const simulateIncomingTransfer = async () => {
    if (simulating || subtotal <= 0) return
    primePaymentAudio()
    setSimulating(true)
    try {
      await fetch('/api/webhooks/vcb', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `VCB Digibank Số dư TK VCB ${effectiveAccount || '0339900010'} +${Math.round(subtotal).toLocaleString('en-US')} VND. Ref ${transferCode} SangHai Overnight`,
      })
    } finally {
      setSimulating(false)
    }
  }

  const macroDroidBody = '{not_title} {notification}'
  const effectiveBank = bankId.trim().toUpperCase() || 'VCB'
  const effectiveAccount = accountNo.trim()
  const effectiveOwner = accountName.trim()
  const storePrefix = (receiptSettings.store_name?.trim() || 'SangHai').replace(/\s+/g, ' ').slice(0, 18)
  const transferNote = `${transferCode} ${storePrefix}`.trim()
  const qrUrl = effectiveAccount ? `https://img.vietqr.io/image/${encodeURIComponent(effectiveBank)}-${encodeURIComponent(effectiveAccount)}-compact2.png?amount=${subtotal}&addInfo=${encodeURIComponent(transferNote)}&accountName=${encodeURIComponent(effectiveOwner)}` : null
  const bankSummary = effectiveAccount ? `${effectiveBank} · ${effectiveAccount}${effectiveOwner ? ` · ${effectiveOwner}` : ''}` : 'Chưa cấu hình số tài khoản'

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (qrExpanded) { setQrExpanded(false); return }
      onClose()
    }
    window.addEventListener('keydown', onEscape)
    return () => window.removeEventListener('keydown', onEscape)
  }, [qrExpanded, onClose])

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby="payment-title" className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-surface shadow-2xl">
        {verifiedAmount !== null && (
          <div role="status" className="absolute inset-0 z-20 grid place-items-center bg-surface/95 p-6 text-center backdrop-blur-sm">
            <div className="space-y-3">
              <CheckCircle2 className="mx-auto size-16 text-emerald-500 animate-bounce" />
              <h3 className="text-xl font-black text-success-ink">Thanh toán thành công {money(verifiedAmount)}!</h3>
              <p className="text-sm font-medium text-subtle">Mã đối soát <b className="text-ink">{transferCode}</b> khớp thành công · Đang tự động chốt đơn...</p>
            </div>
          </div>
        )}
        {qrExpanded && qrUrl && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-[#2A1810]/55 p-5 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl bg-surface p-6 text-center shadow-2xl">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="font-bold">Mã QR thanh toán</h3>
                <button aria-label="Đóng mã QR" onClick={() => setQrExpanded(false)} className="grid size-8 place-items-center rounded-lg text-subtle hover:bg-inset"><X /></button>
              </div>
              <img src={qrUrl} alt={`Mã QR VietQR ${effectiveBank} ${effectiveAccount}`} className="mx-auto h-auto w-80 rounded-xl border border-line object-contain" />
              <p className="mt-3 text-xs font-medium text-subtle">{bankSummary}</p>
              <p className="mt-1 text-xs text-subtle">Nội dung CK tự động: <b className="text-ink">{transferCode}</b></p>
              <p className="mt-1 text-sm font-semibold">Số tiền cần thanh toán: {money(subtotal)}</p>
              <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-emerald-600"><span className="size-2 rounded-full bg-emerald-500 animate-pulse" />Đang chờ ngân hàng báo tiền về để tự chốt đơn...</p>
              <Button className="mt-4 w-full" onClick={() => setQrExpanded(false)}>Đóng</Button>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between border-b border-line p-5">
          <div>
            <h2 id="payment-title" className="text-lg font-bold">Thanh toán đơn hàng</h2>
            <p className="mt-1 text-xs text-subtle">Mã bill: {billCode}</p>
          </div>
          <button aria-label="Đóng" onClick={onClose} className="grid size-8 place-items-center rounded-lg text-subtle hover:bg-inset"><X /></button>
        </div>
        <div className="p-5">
          <div className="mb-5 rounded-xl bg-success-soft p-4 text-center">
            <p className="text-xs font-medium text-subtle">Tổng cần thanh toán</p>
            <p className="mt-1 text-3xl font-black text-price">{money(subtotal)}</p>
          </div>
          <div className="mb-5 grid grid-cols-2 rounded-xl bg-inset p-1">
            <button onClick={() => setMethod('cash')} className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold ${method === 'cash' ? 'bg-surface text-price shadow-sm' : 'text-subtle'}`}><Banknote /> Tiền mặt</button>
            <button onClick={() => { primePaymentAudio(); setMethod('transfer') }} className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold ${method === 'transfer' ? 'bg-surface text-price shadow-sm' : 'text-subtle'}`}><CreditCard /> Chuyển khoản</button>
          </div>
          {method === 'transfer' && (
            <div className="mb-4 space-y-2">
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!qrUrl} onClick={() => { primePaymentAudio(); setQrExpanded(true) }} className="flex-1 rounded-xl border border-line bg-success-soft px-3 py-2.5 text-sm font-bold text-price hover:bg-success-soft disabled:opacity-50">Hiện mã QR phóng to</button>
                <button type="button" onClick={() => setBankOpen((value) => !value)} className="rounded-xl border border-line px-3 py-2 text-xs font-semibold text-subtle hover:bg-inset">Cấu hình TK</button>
                <button type="button" onClick={() => { primePaymentAudio(); setAndroidSetupOpen((value) => !value) }} className="flex items-center gap-1 rounded-xl border border-line px-3 py-2 text-xs font-semibold text-subtle hover:bg-inset"><Smartphone className="size-3.5" />Loa tự động</button>
              </div>
              {bankOpen && (
                <div className="grid gap-2 rounded-xl border border-line bg-inset p-3 sm:grid-cols-3">
                  <input value={bankId} onChange={(event) => setBankId(event.target.value.toUpperCase())} placeholder="Mã NH: VCB, MB..." className="rounded-lg border px-2 py-2 text-xs" />
                  <input value={accountNo} onChange={(event) => setAccountNo(event.target.value)} placeholder="Số tài khoản" className="rounded-lg border px-2 py-2 text-xs" />
                  <input value={accountName} onChange={(event) => setAccountName(event.target.value)} placeholder="Tên chủ TK" className="rounded-lg border px-2 py-2 text-xs" />
                  <button type="button" disabled={savingBank || !accountNo.trim()} onClick={() => void saveBank()} className="rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 sm:col-span-3">{savingBank ? 'Đang lưu...' : 'Lưu cấu hình'}</button>
                </div>
              )}
              {androidSetupOpen && (
                <div className="space-y-2 rounded-xl border border-line bg-inset p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-ink">Kết nối Android bắt thông báo VCB Digibank (0đ)</p>
                    <button type="button" onClick={() => { primePaymentAudio(); announceVerifiedPayment(Math.max(subtotal, 60000)) }} className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 font-semibold text-ink hover:bg-tint"><Volume2 className="size-3.5" />Thử loa</button>
                  </div>
                  <p className="text-subtle">1. Trong MacroDroid, phải bấm vào dòng <b>Thông báo đã nhận</b> có dấu chấm than đỏ để <b>Bật quyền truy cập thông báo (Notification Access)</b> cho MacroDroid.<br />2. Vào <b>Yêu cầu HTTP (POST)</b> → dán lại URL <b>chính thức</b> bên dưới (không dùng link preview có đuôi ngẫu nhiên).<br />3. Sang tab <b>Nội dung</b>: chọn Loại nội dung <code>text/plain</code>, ô Văn bản bấm nút <code>...</code> chọn <b>Tiêu đề thông báo + Văn bản thông báo</b> (hoặc dán <code>{macroDroidBody}</code>):</p>
                  <div className="flex items-center gap-1.5">
                    <input readOnly aria-label="Webhook URL cho Android" value={webhookSetupUrl || 'Đang tạo link bảo mật...'} className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink" />
                    <button type="button" disabled={!webhookSetupUrl} onClick={() => { void navigator.clipboard?.writeText(webhookSetupUrl); setCopiedWebhook(true); window.setTimeout(() => setCopiedWebhook(false), 2000) }} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-brand px-2.5 py-1.5 font-semibold text-white disabled:opacity-50"><Copy className="size-3" />{copiedWebhook ? 'Đã chép' : 'Chép URL'}</button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input readOnly aria-label="Nội dung Body cho MacroDroid" value={macroDroidBody} className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink" />
                    <button type="button" onClick={() => { void navigator.clipboard?.writeText(macroDroidBody); setCopiedBody(true); window.setTimeout(() => setCopiedBody(false), 2000) }} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-semibold text-ink hover:bg-tint"><Copy className="size-3" />{copiedBody ? 'Đã chép' : 'Chép Body'}</button>
                  </div>
                  {lastWebhookInfo && (
                    <p className="rounded-lg bg-surface px-2.5 py-1.5 text-[11px] text-subtle">
                      Tín hiệu gần nhất ({new Date(lastWebhookInfo.receivedAt).toLocaleTimeString('vi-VN')}): <code className="text-ink">{lastWebhookInfo.rawPreview || '(trống)'}</code>
                    </p>
                  )}
                  <button type="button" disabled={simulating || subtotal <= 0} onClick={() => void simulateIncomingTransfer()} className="w-full rounded-lg border border-brand bg-surface py-1.5 font-semibold text-accent-ink hover:bg-tint disabled:opacity-50">{simulating ? 'Đang giả lập...' : `Giả lập tiền về ${money(subtotal)} (${transferCode}) để test ngay`}</button>
                </div>
              )}
            </div>
          )}
          {method === 'cash' ? (
            <div>
              <label htmlFor="cash" className="mb-2 block text-sm font-semibold">Tiền khách đưa</label>
              <input id="cash" inputMode="numeric" value={cashReceived} onChange={(event) => setCashReceived(event.target.value.replace(/\D/g, ''))} placeholder="Nhập số tiền..." className="h-12 w-full rounded-xl border border-line px-4 text-lg font-bold outline-none focus:border-[#D97706] focus:ring-2 focus:ring-[#D97706]/10" />
              <div className="mt-3 grid grid-cols-4 gap-2">{suggestions.map((amount) => <button key={amount} onClick={() => setCashReceived(String(amount))} className="rounded-lg border border-line py-2 text-xs font-bold text-subtle hover:border-line hover:text-price">{amount >= 1000 ? `${amount / 1000}k` : amount}</button>)}</div>
              <div className={`mt-5 flex items-center justify-between rounded-xl p-4 ${received > 0 && change < 0 ? 'bg-danger-soft text-danger-ink' : 'bg-inset'}`}>
                <span className="text-sm font-medium">{received > 0 && change < 0 ? 'Còn thiếu' : 'Tiền thừa trả khách'}</span>
                <span className="text-xl font-black">{money(Math.abs(received > 0 && change < 0 ? change : Math.max(change, 0)))}</span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              {qrUrl ? (
                <>
                  <img src={qrUrl} onClick={() => setQrExpanded(true)} alt={`Mã QR VietQR ${effectiveBank} ${effectiveAccount}`} className="size-52 cursor-zoom-in rounded-xl border border-line object-contain" />
                  <p className="mt-3 text-sm font-semibold">Quét mã để thanh toán (chạm để phóng to)</p>
                  <p className="mt-1 text-xs text-subtle">{bankSummary}</p>
                  <div className="mt-2 inline-flex items-center gap-2 rounded-full bg-inset px-3 py-1 text-xs">
                    <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                    <span className="text-subtle">Đang chờ tự động xác nhận · Mã CK: <b className="font-mono text-ink">{transferCode}</b></span>
                  </div>
                </>
              ) : (
                <div className="w-full rounded-xl border border-dashed border-line p-6 text-center text-sm text-subtle">
                  <p className="font-semibold text-ink">Chưa có số tài khoản nhận chuyển khoản</p>
                  <p className="mt-1 text-xs">Bấm “Cấu hình TK” ở trên để nhập số tài khoản Vietcombank (VCB).</p>
                </div>
              )}
            </div>
          )}
          <PaymentActions disabled={disabled || busy || verifiedAmount !== null || (method === 'cash' && received < subtotal)} autoPrint={autoPrint} onComplete={onComplete}/>
          {autoPrint && <p className="mt-2 text-center text-xs text-subtle">Đang bật tự động in sau khi thanh toán.</p>}
        </div>
      </div>
    </div>
  )
}

function PaymentActions({ disabled, autoPrint, onComplete }: {disabled:boolean;autoPrint:boolean;onComplete:(printRequested:boolean)=>void}) {
  return <div className="mt-5 flex flex-col gap-2">{(autoPrint?[true,false]:[false,true]).map((printRequested)=><Button key={String(printRequested)} type="button" disabled={disabled} onClick={()=>onComplete(printRequested)} className={`h-12 w-full rounded-xl text-sm font-bold ${printRequested===autoPrint?'bg-brand text-white':'border border-brand bg-surface text-accent-ink'}`}>{printRequested?'Thanh toán & In hóa đơn':'Chỉ thanh toán, không in'}</Button>)}</div>
}
