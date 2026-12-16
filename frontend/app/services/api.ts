import type {
  Address,
  Category,
  InventoryMovement,
  Order,
  OrderAddress,
  OrderItem,
  OrderStatusHistory,
  Payment,
  Product,
  User
} from '~/types/entities'
import type {
  CatalogFilters,
  CatalogProductPresentation,
  CartLine,
  CheckoutAddress,
  CheckoutPayment
} from '~/types/commerce'

export type ApiUser = Omit<User, 'password_hash'>

export interface PaginationMetadata {
  page: number
  pageSize: number
  totalItems: number
  totalPages: number
}

export interface ApiMetadata {
  pagination?: PaginationMetadata
  requestId?: string
}

export interface ApiSuccess<T> {
  data: T
  meta?: ApiMetadata
}

export interface ApiFieldError {
  field: string
  message: string
}

export interface ApiFailure {
  error: {
    code: string
    message: string
    fields?: ApiFieldError[]
  }
}

export interface LoginRequest {
  email: string
  password: string
}

export interface RegisterRequest {
  first_name: string
  last_name: string
  email: string
  password: string
}

export interface AuthSessionData {
  user: ApiUser
  token?: string
  accessToken?: string
  access_token?: string
}

export interface CatalogQuery {
  search?: string
  categoryId?: number | null
  sort?: CatalogFilters['sort']
  page?: number
  pageSize?: number
}

export interface CatalogData {
  items: CatalogProductPresentation[]
  categories: Category[]
  pagination: PaginationMetadata
}

export interface CartItemInput {
  productId: number
  quantity: number
}

export interface CartData {
  items: CartLine[]
  subtotal: number
  totalQuantity: number
}

export interface CreateOrderRequest {
  customerId: number
  items: CartItemInput[]
  shippingAddress: CheckoutAddress
  payment: CheckoutPayment
  note?: string
}

export interface OrderDetailData {
  order: Order
  items: OrderItem[]
  address: OrderAddress | null
  payment: Payment | null
  history: OrderStatusHistory[]
}

export interface AdminProductUpsertRequest {
  productId?: number
  categoryId: number
  sku: string
  productName: string
  description: string
  price: number
  stockQuantity: number
  status: Product['status']
  imageUrl?: string
  featured?: boolean
}

export interface AdminInventoryAdjustmentRequest {
  productId: number
  delta: number
  reason: string
  reference?: string
}

export interface AdminOrderStatusUpdateRequest {
  orderId: number
  status: Order['order_status']
  note?: string
}

export interface AdminOverviewData {
  totalUsers: number
  totalProducts: number
  lowStockProducts: number
  totalOrders: number
  pendingOrders: number
  grossRevenue: number
  recentMovements: InventoryMovement[]
}

export type { Address }

const DEFAULT_API_BASE = 'http://localhost:3000/api'
const TOKEN_STORAGE_KEY = 'campuscart.token.v1'

export function getStoredToken(): string {
  if (typeof window === 'undefined') return ''
  return window.localStorage.getItem(TOKEN_STORAGE_KEY) || ''
}

export function setStoredToken(token: string): void {
  if (typeof window === 'undefined') return
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token)
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY)
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    body?: unknown
    headers?: Record<string, string>
  } = {}
): Promise<T> {
  const baseUrl = DEFAULT_API_BASE.replace(/\/+$/, '')
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const token = getStoredToken()

  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {})
  }

  const response = await fetch(`${baseUrl}${cleanPath}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  })

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    const message =
      (data && typeof data === 'object' && 'message' in data && String((data as { message: unknown }).message)) ||
      `Request failed with status ${response.status}`
    const err = new Error(message) as Error & { statusCode?: number; status?: number; data?: unknown }
    err.statusCode = response.status
    err.status = response.status
    err.data = data
    throw err
  }

  return data as T
}
